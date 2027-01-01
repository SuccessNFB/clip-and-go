// Reprise des générations de campagne sur plusieurs sessions de rendu (sandbox 40 min).
// Un point de reprise (checkpoint) est enregistré après chaque talk : les clips déjà rendus
// sont publiés et enregistrés au fil de l'eau, et la session suivante reprend au talk suivant.
// Une liste par campagne retient aussi les talks déjà clippés (toutes générations confondues)
// pour ne jamais refaire deux fois le même talk.

import type { Bindings } from "./env";
import { deleteSetting, setSetting } from "./settings";
import { nowMs, safeJsonParse, str } from "./util";

export interface CampaignClipMeta {
  idx: number;
  engine: string;
  layout: string | null;
  width: number;
  height: number;
  durationSec: number;
  overlayScale: number | null;
  broll: number;
  cta: boolean;
  ctaName: string | null;
  musicName: string | null;
}

export interface CampaignCheckpoint {
  /** Noms des vidéos raw/ déjà traitées (clips publiés ou aucun clip retenu). */
  doneVideos: string[];
  /** Talks analysés une fois pour toutes (clip produit ou aucun clip retenu), pour traiter tout le dossier. */
  treatedVideos: string[];
  /** Prochain index de clip (les clips déjà publiés gardent leurs index). */
  nextIdx: number;
  /** Nombre de clips publiés pour ce projet (toutes sessions confondues). */
  totalClips: number;
  inventory: unknown[];
  skippedRaw: unknown[];
  transcriptSources: unknown[];
  clipMetas: CampaignClipMeta[];
  firstDuration: number;
  anyCut: boolean;
  qualityEmpty: { minScore: number; raws: number } | null;
  sessions: number;
  updatedAt: number;
}

export function checkpointKey(projectId: string): string {
  return `campaign_checkpoint_${projectId}`;
}

export function campaignClippedKey(campaignId: string): string {
  return `campaign_clipped_${campaignId}`;
}

export function emptyCheckpoint(): CampaignCheckpoint {
  return {
    doneVideos: [],
    treatedVideos: [],
    nextIdx: 0,
    totalClips: 0,
    inventory: [],
    skippedRaw: [],
    transcriptSources: [],
    clipMetas: [],
    firstDuration: 0,
    anyCut: false,
    qualityEmpty: null,
    sessions: 0,
    updatedAt: 0,
  };
}

function list(v: unknown, max = 4000): unknown[] {
  return Array.isArray(v) ? v.slice(0, max) : [];
}

function names(v: unknown, max = 500): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = str(x).slice(0, 200).trim();
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

function clipMetas(v: unknown): CampaignClipMeta[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 2000)
    .filter((x) => x && typeof x === "object")
    .map((x) => {
      const o = x as Record<string, unknown>;
      return {
        idx: Number.isFinite(Number(o.idx)) ? Math.round(Number(o.idx)) : 0,
        engine: str(o.engine).slice(0, 30) || "hyperframes",
        layout: typeof o.layout === "string" ? o.layout.slice(0, 30) : null,
        width: Number.isFinite(Number(o.width)) ? Number(o.width) : 1080,
        height: Number.isFinite(Number(o.height)) ? Number(o.height) : 1920,
        durationSec: Number.isFinite(Number(o.durationSec)) ? Number(o.durationSec) : 0,
        overlayScale: o.overlayScale != null && Number.isFinite(Number(o.overlayScale)) ? Number(o.overlayScale) : null,
        broll: Number.isFinite(Number(o.broll)) ? Math.max(0, Math.round(Number(o.broll))) : 0,
        cta: o.cta === true,
        ctaName: typeof o.ctaName === "string" ? o.ctaName.slice(0, 200) : null,
        musicName: typeof o.musicName === "string" ? o.musicName.slice(0, 200) : null,
      };
    });
}

/** Fusionne un checkpoint reçu du moteur avec le précédent (les champs absents sont conservés). */
export function sanitizeCheckpoint(input: unknown, prev: CampaignCheckpoint = emptyCheckpoint()): CampaignCheckpoint {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const out: CampaignCheckpoint = {
    doneVideos: o.doneVideos !== undefined ? names(o.doneVideos) : [...prev.doneVideos],
    treatedVideos:
      o.treatedVideos !== undefined ? names(o.treatedVideos) : o.doneVideos !== undefined ? names(o.doneVideos) : [...prev.treatedVideos],
    nextIdx: o.nextIdx !== undefined && Number.isFinite(Number(o.nextIdx)) ? Math.max(0, Math.round(Number(o.nextIdx))) : prev.nextIdx,
    totalClips:
      o.totalClips !== undefined && Number.isFinite(Number(o.totalClips)) ? Math.max(0, Math.round(Number(o.totalClips))) : prev.totalClips,
    inventory: o.inventory !== undefined ? list(o.inventory) : prev.inventory,
    skippedRaw: o.skippedRaw !== undefined ? list(o.skippedRaw) : prev.skippedRaw,
    transcriptSources: o.transcriptSources !== undefined ? list(o.transcriptSources) : prev.transcriptSources,
    clipMetas: o.clipMetas !== undefined ? clipMetas(o.clipMetas) : prev.clipMetas,
    firstDuration:
      o.firstDuration !== undefined && Number.isFinite(Number(o.firstDuration)) ? Math.max(0, Number(o.firstDuration)) : prev.firstDuration,
    anyCut: o.anyCut !== undefined ? o.anyCut === true : prev.anyCut,
    qualityEmpty:
      o.qualityEmpty !== undefined
        ? o.qualityEmpty && typeof o.qualityEmpty === "object"
          ? {
              minScore: Math.max(0, Math.min(100, Math.round(Number((o.qualityEmpty as Record<string, unknown>).minScore)) || 70)),
              raws: Math.max(0, Math.round(Number((o.qualityEmpty as Record<string, unknown>).raws)) || 0),
            }
          : null
        : prev.qualityEmpty,
    sessions: o.sessions !== undefined && Number.isFinite(Number(o.sessions)) ? Math.max(0, Math.round(Number(o.sessions))) : prev.sessions,
    updatedAt: prev.updatedAt,
  };
  return out;
}

async function readSetting(env: Bindings, key: string): Promise<string> {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value?: string }>();
    return String(row?.value ?? "");
  } catch {
    return "";
  }
}

export async function getProjectCheckpoint(env: Bindings, projectId: string): Promise<CampaignCheckpoint> {
  const raw = await readSetting(env, checkpointKey(projectId));
  return sanitizeCheckpoint(safeJsonParse<unknown>(raw, null), emptyCheckpoint());
}

export async function saveProjectCheckpoint(env: Bindings, projectId: string, cp: CampaignCheckpoint): Promise<CampaignCheckpoint> {
  const saved: CampaignCheckpoint = { ...cp, updatedAt: nowMs() };
  await setSetting(env, checkpointKey(projectId), JSON.stringify(saved));
  return saved;
}

export async function deleteProjectCheckpoint(env: Bindings, projectId: string): Promise<void> {
  try {
    await deleteSetting(env, checkpointKey(projectId));
  } catch {
    // Nettoyage au mieux.
  }
}

/** Talks déjà clippés dans cette campagne (toutes générations confondues). */
export async function getCampaignClipped(env: Bindings, campaignId: string): Promise<string[]> {
  const raw = await readSetting(env, campaignClippedKey(campaignId));
  return names(safeJsonParse<unknown>(raw, []));
}

export async function addCampaignClipped(env: Bindings, campaignId: string, name: string): Promise<string[]> {
  const clean = str(name).slice(0, 200).trim();
  const current = await getCampaignClipped(env, campaignId);
  if (!clean || current.includes(clean)) return current;
  if (current.length >= 2000) current.shift();
  current.push(clean);
  await setSetting(env, campaignClippedKey(campaignId), JSON.stringify(current));
  return current;
}

/**
 * Vrai si le fichier raw/ est une vidéo principale (talk) : ni CTA, ni B-roll, ni musique/logo.
 * Un fichier d'un projet classique (sans Drive, sans rôle déclaré) reste une vidéo à clipper.
 */
export function isCampaignMainVideo(name: string, brief: Record<string, unknown> | null): boolean {
  const roles =
    brief && brief.mediaRoles && typeof brief.mediaRoles === "object" ? (brief.mediaRoles as Record<string, unknown>) : {};
  const driveFiles =
    brief && brief.driveFiles && typeof brief.driveFiles === "object" ? (brief.driveFiles as Record<string, unknown>) : {};
  const declared = str(roles[name]).trim();
  const role = declared || (Object.prototype.hasOwnProperty.call(driveFiles, name) ? "auto" : "");
  return !role || role === "auto";
}

/**
 * Vidéos principales (talks) d'une campagne qui n'ont encore aucun clip :
 * les fichiers raw/ vidéo principaux absents de la liste des talks déjà clippés.
 * Sert à l'agent quotidien pour ne pas relancer une campagne dont tous les talks sont traités.
 */
export async function unclippedCampaignMainVideos(
  env: Bindings,
  campaignId: string,
  brief: Record<string, unknown> | null,
): Promise<string[]> {
  const clipped = new Set(await getCampaignClipped(env, campaignId));
  let rows: { name?: string }[] = [];
  try {
    const res = await env.DB.prepare(
      "SELECT name FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND kind = 'video' AND status = 'ready'",
    )
      .bind(campaignId)
      .all<{ name?: string }>();
    rows = res.results || [];
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const row of rows) {
    const name = str(row?.name).trim();
    if (!name || clipped.has(name)) continue;
    if (!isCampaignMainVideo(name, brief)) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}
