// Bande de montage et données de workflow d'un projet : reconstruit le découpage réel
// de chaque clip (rush, titre, coupes B-roll, CTA final, musique) à partir du manifeste
// privé (manifest/<projet>) et, à défaut, du brief + des fichiers de la campagne.

import type {
  ClipAssembly,
  ClipBrollCut,
  ClipStatus,
  EngineId,
  PlatformId,
  ProjectAssembly,
  StyleId,
} from "../shared/types";
import type { Bindings, Row } from "./env";
import { safeJsonParse } from "./util";

const STYLE_IDS: StyleId[] = ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"];
const ENGINE_IDS: EngineId[] = ["remotion", "hyperframes", "ffmpeg"];
const PLATFORM_IDS: PlatformId[] = ["tiktok", "reels", "shorts"];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function rotate(list: string[], idx: number): string | null {
  if (!list.length) return null;
  return list[Math.abs(Math.trunc(Number(idx) || 0)) % list.length] || null;
}

/**
 * Mêmes fenêtres de coupe que le moteur (runner/lib/render.mjs, buildBrollWindows) :
 * une coupe de 2,2 s vers 18 % du passage, une seconde de 2 s vers 62 % s'il dure au moins 26 s.
 * Le pool tourne d'un clip à l'autre (2 emplacements par clip dès qu'il y a au moins 4 B-rolls).
 */
export function brollWindowsFor(baseSec: number, clipIdx: number, pool: string[]): ClipBrollCut[] {
  const files = (pool || []).filter(Boolean);
  const duration = Number(baseSec);
  if (!files.length || !Number.isFinite(duration) || duration < 10) return [];
  const slots = duration >= 26 ? [{ frac: 0.18, len: 2.2 }, { frac: 0.62, len: 2 }] : [{ frac: 0.18, len: 2.2 }];
  const out: ClipBrollCut[] = [];
  const base = Math.max(0, Math.trunc(Number(clipIdx) || 0));
  const poolWide = files.length >= 4;
  slots.forEach((slot, k) => {
    const name = files[poolWide ? (base * 2 + k) % files.length : (base + k) % files.length] || null;
    const len = Math.max(0.8, Math.min(slot.len, duration - 2));
    if (len < 0.8) return;
    const at = Math.max(0.4, Math.min(duration - len - 0.6, duration * slot.frac));
    if (at < 0.2 || at + len > duration - 0.1) return;
    out.push({ start: round2(at), end: round2(at + len), name });
  });
  return out;
}

/** Durée d'affichage du titre cinétique (même règle que ClipOverlay : sortie vers 3,6 s max). */
export function titleSecondsFor(baseSec: number): number {
  const duration = Math.max(0.2, Number(baseSec) || 1);
  const outStart = Math.max(1.2, Math.min(duration - 0.5, Math.min(3.6, Math.max(1.9, duration * 0.34))));
  return round2(Math.max(1.2, Math.min(duration, outStart + 0.4)));
}

interface ManifestShape {
  brief?: Record<string, unknown>;
  render?: {
    mixing?: {
      broll?: unknown;
      ctas?: unknown;
      musics?: unknown;
      byClip?: unknown;
    };
    inventory?: unknown;
    transcript?: unknown;
    cutSilences?: { applied?: unknown };
  };
}

function stringList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
}

/** Pools de secours sans manifeste : brief + fichiers raw de la campagne. */
async function fallbackPools(
  env: Bindings,
  campaignId: string,
): Promise<{ brolls: string[]; ctas: string[]; musics: string[] }> {
  const empty = { brolls: [], ctas: [], musics: [] };
  if (!campaignId) return empty;
  const camp = await env.DB.prepare("SELECT brief FROM campaigns WHERE id = ?").bind(campaignId).first<Row>();
  if (!camp) return empty;
  const brief = safeJsonParse<Record<string, unknown>>(camp.brief, {}) || {};
  const rolesRaw = brief.mediaRoles && typeof brief.mediaRoles === "object" ? (brief.mediaRoles as Record<string, unknown>) : {};
  const roles: Record<string, string> = {};
  for (const [name, role] of Object.entries(rolesRaw)) roles[name] = String(role);
  const { results } = await env.DB.prepare(
    "SELECT name FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND status = 'ready' ORDER BY name",
  )
    .bind(campaignId)
    .all<Row>();
  const names = (results || []).map((r) => String(r.name)).sort((a, b) => a.localeCompare(b, "fr"));
  const brolls = names.filter((n) => roles[n] === "broll");
  const ctas = names.filter((n) => roles[n] === "cta");
  const musics = stringList(Array.isArray(brief.musics) ? brief.musics : brief.music ? [brief.music] : []);
  return { brolls, ctas, musics };
}

export async function buildProjectAssembly(
  env: Bindings,
  projectRow: Row,
  clipRows: Row[],
): Promise<ProjectAssembly> {
  const projectId = String(projectRow.id);
  const style = (STYLE_IDS.includes(projectRow.style as StyleId) ? projectRow.style : "neon") as StyleId;
  const platform = (PLATFORM_IDS.includes(projectRow.platform as PlatformId) ? projectRow.platform : "tiktok") as PlatformId;
  const engine = (ENGINE_IDS.includes(projectRow.engine as EngineId) ? projectRow.engine : "remotion") as EngineId;
  const status = String(projectRow.status ?? "queued") as ClipStatus;

  let manifest: ManifestShape | null = null;
  try {
    const raw = await env.UPLOADS.get(`manifest/${projectId}`, "text");
    if (typeof raw === "string" && raw.trim()) manifest = safeJsonParse<ManifestShape | null>(raw, null);
  } catch {
    manifest = null;
  }
  const render = manifest?.render || {};
  const mixing = render.mixing || {};

  let pools = {
    brolls: stringList(mixing.broll),
    ctas: stringList(mixing.ctas),
    musics: stringList(mixing.musics),
  };
  if (!pools.brolls.length && !pools.ctas.length && !pools.musics.length && projectRow.campaign_id) {
    pools = await fallbackPools(env, String(projectRow.campaign_id));
  }

  const byClipRaw = Array.isArray(mixing.byClip) ? (mixing.byClip as Record<string, unknown>[]) : [];
  const byClip = new Map<
    number,
    { cta: string | null; music: string | null; brollShift: number; brollOff: boolean }
  >();
  for (const entry of byClipRaw) {
    const idx = Number(entry?.idx);
    if (!Number.isFinite(idx)) continue;
    byClip.set(Math.trunc(idx), {
      cta: entry?.cta ? String(entry.cta) : null,
      music: entry?.music ? String(entry.music) : null,
      brollShift: Math.trunc(Number(entry?.brollShift) || 0),
      brollOff: entry?.brollOff === true,
    });
  }

  const inventory = Array.isArray(render.inventory)
    ? (render.inventory as Record<string, unknown>[]).map((it) => ({
        file: String(it?.file ?? ""),
        role: String(it?.role ?? ""),
        use: String(it?.use ?? ""),
      }))
    : [];

  const transcriptRaw = Array.isArray(render.transcript) ? (render.transcript as Record<string, unknown>[]) : [];
  const engines = Array.from(new Set(transcriptRaw.map((t) => String(t?.transcript ?? "").trim()).filter(Boolean)));
  const transcription = {
    engine: engines.length ? engines.join(", ") : null,
    files: transcriptRaw.length,
  };

  const clips: ClipAssembly[] = clipRows.map((row) => {
    const idx = Math.trunc(Number(row.idx ?? 0) || 0);
    const startSec = Number(row.start_sec ?? 0) || 0;
    const endSec = Number(row.end_sec ?? 0) || 0;
    const spoken = Math.max(1, endSec - startSec);
    const published = Number(row.duration_sec ?? 0) || 0;
    // CTA ajouté à la fin (15 s max) : la durée publiée dépasse alors le passage parlé.
    const ctaSec = published > spoken + 0.5 ? round2(Math.min(15, published - spoken)) : 0;
    const baseSec = round2(ctaSec > 0 ? Math.max(1, published - ctaSec) : published > 0 ? published : spoken);
    const totalSec = round2(published > 0 ? published : baseSec);
    const manifestClip = byClip.get(idx);
    const ctaName = manifestClip ? manifestClip.cta : ctaSec > 0 ? rotate(pools.ctas, idx) : null;
    const musicName = manifestClip ? manifestClip.music : rotate(pools.musics, idx);
    return {
      idx,
      baseSec,
      ctaSec,
      totalSec,
      ctaName,
      musicName,
      brolls: manifestClip?.brollOff
        ? []
        : brollWindowsFor(baseSec, idx + (manifestClip?.brollShift || 0), pools.brolls),
      titleSec: titleSecondsFor(baseSec),
      quote: String(row.quote ?? ""),
    };
  });

  return {
    projectId,
    style,
    platform,
    engine,
    status,
    hasManifest: Boolean(manifest),
    pools,
    inventory,
    transcription,
    cutSilences: Boolean(render.cutSilences?.applied),
    clips,
  };
}
