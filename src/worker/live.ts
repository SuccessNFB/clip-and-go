// Studio live : état réel de l'édition en cours, écrit par le moteur de rendu et lu par la
// session (polling 2 s). Aucun texte inventé : ce sont les vrais rushs, la vraie transcription,
// les vrais moments retenus, le vrai copy écrit par Copyos et les vrais clips en cours de montage.
// Table créée à la demande (comme learning.ts / memory.ts) ; le worker écrit en tâche de fond
// (fire-and-forget) pour ne jamais ralentir la production.

import type { Bindings } from "./env";
import type { ProjectLive, Utterance } from "../shared/types";
import { nowMs, safeJsonParse, str } from "./util";

const ensured = new WeakSet<object>();

async function ensureTables(env: Bindings): Promise<void> {
  const key = env.DB as unknown as object;
  if (ensured.has(key)) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS project_live (
      project_id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at DOUBLE PRECISION NOT NULL
    )`,
  ).run();
  ensured.add(key);
}

const LIVE_VERSION = 1;
const MAX_ACTIVITY = 80;
const MAX_TRANSCRIPT = 140;
const MAX_CANDIDATES = 24;
const MAX_CLIPS = 40;

function clampText(v: unknown, max: number): string {
  return str(v).replace(/\s+/g, " ").trim().slice(0, max);
}

function num(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function emptyLive(): ProjectLive {
  return { v: LIVE_VERSION, updatedAt: nowMs(), activity: [], clips: [] };
}

function cleanTranscript(raw: unknown): Utterance[] {
  if (!Array.isArray(raw)) return [];
  const out: Utterance[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const text = clampText(o.text, 280);
    const s = num(o.s);
    const e = num(o.e);
    if (!text || s == null || e == null || e <= s) continue;
    out.push({ s: Math.max(0, s), e: Math.max(0, e), text });
    if (out.length >= MAX_TRANSCRIPT) break;
  }
  return out;
}

function cleanCandidate(raw: unknown, i: number): ProjectLive["candidates"] extends (infer T)[] | undefined ? T : never {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    idx: num(o.idx) ?? i,
    title: clampText(o.title, 140),
    hook: clampText(o.hook, 160),
    score: num(o.score) ?? 0,
    startSec: num(o.startSec) ?? 0,
    endSec: num(o.endSec) ?? 0,
    agent: o.agent === "copyos" ? ("copyos" as const) : ("clipio" as const),
    reason: clampText(o.reason, 180) || undefined,
  };
}

function cleanClipPatch(raw: Record<string, unknown>): NonNullable<ProjectLive["clips"]>[number] {
  const out: NonNullable<ProjectLive["clips"]>[number] = {};
  if (num(raw.idx) != null) out.idx = Math.trunc(num(raw.idx) as number);
  if (raw.title !== undefined) out.title = clampText(raw.title, 140);
  if (raw.hook !== undefined) out.hook = clampText(raw.hook, 160);
  if (raw.caption !== undefined) out.caption = clampText(raw.caption, 300);
  if (raw.description !== undefined) out.description = clampText(raw.description, 260);
  if (Array.isArray(raw.hashtags)) {
    out.hashtags = raw.hashtags.map((h) => clampText(h, 40)).filter(Boolean).slice(0, 8);
  }
  if (num(raw.score) != null) out.score = num(raw.score);
  if (num(raw.startSec) != null) out.startSec = num(raw.startSec);
  if (num(raw.endSec) != null) out.endSec = num(raw.endSec);
  if (num(raw.durationSec) != null) out.durationSec = num(raw.durationSec);
  if (raw.stage !== undefined) {
    const st = str(raw.stage);
    if (["candidate", "copy", "rendering", "rendered", "published", "error"].includes(st)) {
      out.stage = st as typeof out.stage;
    }
  }
  if (raw.videoUrl !== undefined) out.videoUrl = str(raw.videoUrl).slice(0, 600) || undefined;
  if (raw.coverUrl !== undefined) out.coverUrl = str(raw.coverUrl).slice(0, 600) || undefined;
  if (raw.music !== undefined) out.music = clampText(raw.music, 80) || undefined;
  if (raw.cta !== undefined) out.cta = clampText(raw.cta, 80) || undefined;
  if (num(raw.brolls) != null) out.brolls = Math.max(0, Math.trunc(num(raw.brolls) as number));
  if (raw.reason !== undefined) out.reason = clampText(raw.reason, 180) || undefined;
  if (raw.engine !== undefined) out.engine = clampText(raw.engine, 24) || undefined;
  if (raw.copyAgent !== undefined) out.copyAgent = raw.copyAgent === "copyos" ? "copyos" : undefined;
  return out;
}

export async function readProjectLive(env: Bindings, projectId: string): Promise<ProjectLive | null> {
  try {
    await ensureTables(env);
    const row = await env.DB.prepare("SELECT data FROM project_live WHERE project_id = ?")
      .bind(projectId)
      .first<{ data?: string }>();
    const parsed = safeJsonParse<ProjectLive | null>(row?.data, null);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    // Le studio live est un bonus : une erreur de lecture ne casse jamais la session.
    return null;
  }
}

async function save(env: Bindings, projectId: string, live: ProjectLive): Promise<void> {
  live.updatedAt = nowMs();
  await env.DB.prepare(
    `INSERT INTO project_live (project_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(projectId, JSON.stringify(live), live.updatedAt)
    .run();
}

function addActivity(live: ProjectLive, agent: unknown, kind: unknown, label: unknown, detail?: unknown): void {
  const text = clampText(label, 200);
  if (!text) return;
  const activity = live.activity || (live.activity = []);
  const last = activity[activity.length - 1];
  if (last && last.agent === (agent === "copyos" ? "copyos" : "clipio") && last.label === text) return;
  activity.push({
    id: `ev_${nowMs().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    agent: agent === "copyos" ? "copyos" : "clipio",
    kind: clampText(kind, 32) || "step",
    label: text,
    ...(detail ? { detail: clampText(detail, 240) } : {}),
    at: nowMs(),
  });
  if (activity.length > MAX_ACTIVITY) activity.splice(0, activity.length - MAX_ACTIVITY);
}

export interface LivePatchInput {
  reset?: boolean;
  projectId?: string;
  event?: { agent?: unknown; kind?: unknown; label?: unknown; detail?: unknown } | null;
  source?: Record<string, unknown> | null;
  transcript?: unknown;
  candidates?: unknown;
  clipsReset?: boolean;
  clips?: unknown;
  clip?: Record<string, unknown> | null;
  editing?: Record<string, unknown> | null;
  phase?: { label?: unknown; detail?: unknown; clipIdx?: unknown } | null;
}

// Sérialisation par projet : les poussées fire-and-forget du runner (rendu ×3, événements)
// arrivent en parallèle ; un lire-modifier-écrire simultané perdrait des faits. Une file
// par projet dans l'isolate suffit (un seul runner écrit pour un projet donné).
const lockTails = new Map<string, Promise<void>>();

/** Applique un patch réel au studio live (fusion bornée, sérialisée par projet, un seul upsert). */
export function applyProjectLive(env: Bindings, projectId: string, input: LivePatchInput): Promise<ProjectLive> {
  const prev = lockTails.get(projectId) ?? Promise.resolve();
  const run = prev.then(
    () => applyProjectLiveNow(env, projectId, input),
    () => applyProjectLiveNow(env, projectId, input),
  );
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  lockTails.set(projectId, tail);
  void tail.then(() => {
    if (lockTails.get(projectId) === tail) lockTails.delete(projectId);
  });
  return run;
}

async function applyProjectLiveNow(env: Bindings, projectId: string, input: LivePatchInput): Promise<ProjectLive> {
  await ensureTables(env);
  const live = input.reset ? emptyLive() : (await readProjectLive(env, projectId)) || emptyLive();
  live.v = LIVE_VERSION;

  if (input.source && typeof input.source === "object") {
    const s = input.source;
    live.source = {
      ...(live.source || {}),
      ...(s.title !== undefined ? { title: clampText(s.title, 140) } : {}),
      ...(s.url !== undefined ? { url: str(s.url).slice(0, 600) } : {}),
      ...(num(s.durationSec) != null ? { durationSec: num(s.durationSec) } : {}),
      ...(s.engine !== undefined ? { engine: clampText(s.engine, 24) } : {}),
      ...(s.platform !== undefined ? { platform: clampText(s.platform, 24) } : {}),
      ...(s.style !== undefined ? { style: clampText(s.style, 32) } : {}),
      ...(s.da !== undefined ? { da: clampText(s.da, 48) } : {}),
      ...(s.filename !== undefined ? { filename: clampText(s.filename, 120) } : {}),
    };
  }
  if (input.transcript !== undefined) {
    const nextTranscript = cleanTranscript(input.transcript);
    const grew = nextTranscript.length > (live.transcript?.length || 0);
    live.transcript = nextTranscript;
    // La transcription complète (tous les talks) est aussi conservée sur le projet : la session,
    // le recopy et Copyos lisent le texte intégral, même en lot rapide (analyse dryRun).
    if (grew && nextTranscript.length > 0) {
      try {
        await env.DB.prepare("UPDATE projects SET transcript = ? WHERE id = ?")
          .bind(JSON.stringify(nextTranscript.slice(0, 3000)), projectId)
          .run();
      } catch {
        // Persistance facultative : le studio live reste la source de secours.
      }
    }
  }
  if (input.candidates !== undefined) {
    const list = Array.isArray(input.candidates) ? input.candidates : [];
    live.candidates = list.slice(0, MAX_CANDIDATES).map((c, i) => cleanCandidate(c, i));
    live.selectionDone = true;
  }
  if (input.clipsReset) live.clips = [];
  if (Array.isArray(input.clips)) {
    const clips = live.clips || (live.clips = []);
    for (const raw of input.clips) {
      if (!raw || typeof raw !== "object") continue;
      const patch = cleanClipPatch(raw as Record<string, unknown>);
      if (patch.idx == null) continue;
      const at = clips.findIndex((c) => c.idx === patch.idx);
      if (at >= 0) clips[at] = { ...clips[at], ...patch };
      else clips.push(patch);
    }
    clips.sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));
    if (clips.length > MAX_CLIPS) clips.splice(0, clips.length - MAX_CLIPS);
  }
  if (input.clip && typeof input.clip === "object") {
    const patch = cleanClipPatch(input.clip);
    if (patch.idx != null) {
      const clips = live.clips || (live.clips = []);
      const at = clips.findIndex((c) => c.idx === patch.idx);
      if (at >= 0) clips[at] = { ...clips[at], ...patch };
      else {
        clips.push(patch);
        clips.sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));
      }
    }
  }
  if (input.editing && typeof input.editing === "object") {
    const e = input.editing;
    const ed = { ...(live.editing || {}) };
    if (num(e.clipIdx) != null) ed.clipIdx = Math.trunc(num(e.clipIdx) as number);
    else if (e.clipIdx === null) ed.clipIdx = undefined;
    if (e.title !== undefined) ed.title = clampText(e.title, 140);
    if (e.hook !== undefined) ed.hook = clampText(e.hook, 160);
    if (e.music !== undefined) ed.music = clampText(e.music, 80) || undefined;
    if (e.cta !== undefined) ed.cta = clampText(e.cta, 80) || undefined;
    if (e.phase !== undefined) ed.phase = clampText(e.phase, 120) || undefined;
    if (num(e.brolls) != null) ed.brolls = Math.max(0, Math.trunc(num(e.brolls) as number));
    if (e.brollWindows !== undefined) {
      const list = Array.isArray(e.brollWindows) ? e.brollWindows : [];
      ed.brollWindows = list
        .slice(0, 8)
        .map((w) => {
          const o = (w && typeof w === "object" ? w : {}) as Record<string, unknown>;
          return { at: num(o.at) ?? 0, dur: num(o.dur) ?? 0 };
        })
        .filter((w) => w.dur > 0);
    }
    live.editing = ed;
  }
  if (input.phase && typeof input.phase === "object") {
    const label = clampText(input.phase.label, 160);
    if (label) addActivity(live, "clipio", "step", label, input.phase.detail);
    if (num(input.phase.clipIdx) != null && live.editing) live.editing.clipIdx = Math.trunc(num(input.phase.clipIdx) as number);
  }
  if (input.event && typeof input.event === "object") {
    addActivity(live, input.event.agent, input.event.kind, input.event.label, input.event.detail);
  }
  await save(env, projectId, live);
  return live;
}

/** Ajoute une activité réelle au studio live (sans bloquer l'appelant). */
export async function recordProjectLiveEvent(
  env: Bindings,
  projectId: string,
  ev: { agent?: "clipio" | "copyos"; kind?: string; label: string; detail?: string },
): Promise<void> {
  await applyProjectLive(env, projectId, { event: ev });
}

