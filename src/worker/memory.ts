// Mémoire persistante de Clipio : préférences et faits retenus d'une conversation à l'autre.
// Stockée dans la table `agent_memory` (Neon en production, D1 en secours), créée à la demande.

import type { AgentMemoryFact, AgentMemoryProfile, AgentRememberedPrefs, PlatformId, StyleId } from "../shared/types";
import { PLATFORMS, STYLES } from "../shared/types";
import type { Bindings, D1Prepared } from "./env";
import { nowMs } from "./util";

export interface AgentMemoryPatch {
  preferences?: AgentRememberedPrefs;
  facts?: { key?: string; value: string }[];
}

const ensured = new WeakSet<object>();
const FACT_LIMIT = 40;
const FACT_MAX_CHARS = 260;

export function emptyMemory(): AgentMemoryProfile {
  return { preferences: {}, facts: [] };
}

function validStyle(raw: unknown): StyleId | null {
  return STYLES.some((s) => s.id === raw) ? (raw as StyleId) : null;
}

function validPlatform(raw: unknown): PlatformId | null {
  return PLATFORMS.some((p) => p.id === raw) ? (raw as PlatformId) : null;
}

function validDuration(raw: unknown, min: number, max: number): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= min && r <= max ? r : null;
}

function validLanguage(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(v) ? v : v === "auto" ? "auto" : null;
}

/** Signature normalisée d'un fait : sert à éviter les doublons ("j'aime les clips courts" = "Aime les clips courts"). */
export function factSignature(value: string): string {
  const stop = new Set([
    "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "j", "l", "d", "c", "s", "n", "m", "t",
    "aime", "aimes", "aimer", "prefere", "preferes", "preferer", "veux", "veut", "voudrais", "toujours",
    "like", "likes", "love", "loves", "prefer", "prefers", "always", "want",
    "que", "qui", "quoi", "dont", "les", "des", "le", "la", "un", "une", "de", "du", "au", "aux",
    "en", "et", "est", "sont", "pour", "avec", "dans", "sur", "par", "mes", "mon", "ma", "tes", "ton", "ta",
    "son", "sa", "ses", "leur", "leurs", "ce", "cette", "ces", "ca", "cela", "plus", "bien", "tres",
    "the", "and", "for", "with", "that", "this", "some", "very", "really",
  ]);
  const normalized = String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ");
  const words = normalized
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
  const uniq = Array.from(new Set(words)).sort().slice(0, 8);
  return uniq.length ? uniq.join(" ") : normalized.replace(/\s+/g, " ").trim().slice(0, 80);
}

export function cleanFactKey(raw: string | undefined, fallbackSeed: string): string | null {
  const fromRaw = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const seed = String(fallbackSeed || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) + h + seed.charCodeAt(i)) >>> 0;
  const hash = h.toString(36);
  if (fromRaw && fromRaw.length >= 2) return fromRaw;
  return `note_${hash}`;
}

async function ensureTable(env: Bindings): Promise<void> {
  const key = env.DB as unknown as object;
  if (ensured.has(key)) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS agent_memory (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'fact',
      confidence DOUBLE PRECISION NOT NULL DEFAULT 0.8,
      source TEXT,
      updated_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  ensured.add(key);
}

export async function getAgentMemory(env: Bindings): Promise<AgentMemoryProfile> {
  try {
    await ensureTable(env);
    const { results } = await env.DB.prepare(
      "SELECT key, value, kind, updated_at FROM agent_memory ORDER BY updated_at DESC LIMIT 80",
    ).all<Record<string, unknown>>();
    const rows = results || [];
    const prefs: AgentRememberedPrefs = {};
    const facts: AgentMemoryFact[] = [];
    let updatedAt = 0;
    for (const row of rows) {
      const key = String(row.key ?? "");
      const value = String(row.value ?? "");
      const at = Number(row.updated_at ?? 0);
      if (at > updatedAt) updatedAt = at;
      if (key === "pref.style") {
        const v = validStyle(value);
        if (v) prefs.style = v;
      } else if (key === "pref.platform") {
        const v = validPlatform(value);
        if (v) prefs.platform = v;
      } else if (key === "pref.minDur") {
        const v = validDuration(value, 10, 90);
        if (v != null) prefs.minDur = v;
      } else if (key === "pref.maxDur") {
        const v = validDuration(value, 12, 120);
        if (v != null) prefs.maxDur = v;
      } else if (key === "pref.language") {
        const v = validLanguage(value);
        if (v) prefs.language = v;
      } else if (String(row.kind ?? "fact") === "fact" && value) {
        facts.push({ key, value, updatedAt: at || undefined });
      }
    }
    if (prefs.minDur != null && prefs.maxDur != null && prefs.maxDur <= prefs.minDur + 4) {
      prefs.maxDur = Math.min(120, prefs.minDur + 15);
    }
    return { preferences: prefs, facts: facts.slice(0, 24), updatedAt: updatedAt || undefined };
  } catch (e) {
    console.warn("Mémoire Clipio illisible", (e as Error)?.message || e);
    return emptyMemory();
  }
}

function prefEntries(prefs: AgentRememberedPrefs): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const style = validStyle(prefs.style);
  if (style) out.push({ key: "pref.style", value: style });
  const platform = validPlatform(prefs.platform);
  if (platform) out.push({ key: "pref.platform", value: platform });
  const min = validDuration(prefs.minDur, 10, 90);
  const max = validDuration(prefs.maxDur, 12, 120);
  if (min != null) out.push({ key: "pref.minDur", value: String(min) });
  if (max != null) out.push({ key: "pref.maxDur", value: String(max > (min ?? 0) + 4 ? max : Math.min(120, (min ?? 20) + 15)) });
  const lang = validLanguage(prefs.language);
  if (lang) out.push({ key: "pref.language", value: lang });
  return out;
}

export async function mergeAgentMemory(env: Bindings, patch: AgentMemoryPatch): Promise<AgentMemoryProfile> {
  try {
    await ensureTable(env);
    const now = nowMs();
    const entries = new Map<string, { value: string; kind: string; source: string }>();
    for (const p of prefEntries(patch.preferences || {})) entries.set(p.key, { value: p.value, kind: "pref", source: "prefs" });
    const current = await getAgentMemory(env);
    const existingKeys = new Map(current.facts.map((f) => [f.key, f.value]));
    const seenSigs = new Set(current.facts.map((f) => factSignature(f.value)));
    for (const fact of (patch.facts || []).slice(0, 8)) {
      const value = String(fact.value || "").replace(/\s+/g, " ").trim().slice(0, FACT_MAX_CHARS);
      if (value.length < 2) continue;
      const key = cleanFactKey(fact.key, value);
      if (!key || key.startsWith("pref_")) continue;
      const sig = factSignature(value);
      const sameKey = existingKeys.get(key);
      // Un fait déjà connu sous une autre clé (ou formulé presque pareil) n'est pas dupliqué.
      if (seenSigs.has(sig) && sameKey?.toLowerCase() !== value.toLowerCase()) continue;
      entries.set(key, { value, kind: "fact", source: "chat" });
      seenSigs.add(sig);
      existingKeys.set(key, value);
    }
    if (!entries.size) return getAgentMemory(env);
    const stmts: D1Prepared[] = [];
    for (const [key, entry] of entries) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO agent_memory (key, value, kind, confidence, source, updated_at)
           VALUES (?, ?, ?, 0.9, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, kind = excluded.kind,
             confidence = excluded.confidence, source = excluded.source, updated_at = excluded.updated_at`,
        ).bind(key, entry.value, entry.kind, entry.source, now),
      );
    }
    await env.DB.batch(stmts);
    // Garde la mémoire bornée : on ne conserve que les faits les plus récents.
    try {
      await env.DB.prepare(
        `DELETE FROM agent_memory WHERE kind = 'fact' AND key NOT IN (
           SELECT key FROM agent_memory WHERE kind = 'fact' ORDER BY updated_at DESC LIMIT ${FACT_LIMIT}
         )`,
      ).run();
    } catch {
      // Nettoyage facultatif : la mémoire reste utilisable même si la requête échoue.
    }
    return getAgentMemory(env);
  } catch (e) {
    console.warn("Mémoire Clipio non enregistrée", (e as Error)?.message || e);
    return getAgentMemory(env);
  }
}

export async function clearAgentMemory(env: Bindings): Promise<AgentMemoryProfile> {
  try {
    await ensureTable(env);
    await env.DB.prepare("DELETE FROM agent_memory").run();
  } catch (e) {
    console.warn("Mémoire Clipio non effacée", (e as Error)?.message || e);
  }
  return emptyMemory();
}
