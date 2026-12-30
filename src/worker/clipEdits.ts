// Actions Clipio sur le montage d'un clip : réglages cumulés (musique, CTA, B-roll, silences),
// file de re-rendu ciblé (table settings, aucune migration) et état exposé au studio.

import type { Bindings, Row } from "./env";
import type { Clip, ClipEditInput, ClipEditState, ClipRerenderState } from "../shared/types";
import { newId, nowMs, safeJsonParse, str } from "./util";
import { deleteSetting, getSettings, setSetting } from "./settings";
import { triggerRunner } from "./sandboxRunner";

export interface ClipEditJob {
  id: string;
  clipId: string;
  projectId: string;
  edits: ClipEditState;
  /** Réglage d'avant la tâche : restauré si le rendu échoue (pas de montage fantôme). */
  prevEdit?: ClipEditState | null;
  createdAt: number;
  status: "queued" | "running";
  claimedAt?: number;
  heartbeatAt?: number;
}

const EDIT_PREFIX = "clip_edit_";
const RERENDER_PREFIX = "clip_rerender_";
const QUEUE_KEY = "clip_rerender_queue";
const JOB_STALE_MS = 20 * 60 * 1000;

const editKey = (clipId: string) => `${EDIT_PREFIX}${clipId}`;
const rerenderKey = (clipId: string) => `${RERENDER_PREFIX}${clipId}`;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === "object") return raw as T;
  return safeJsonParse<T>(raw, fallback);
}

export function clipJobQueue(settings: Record<string, string>): ClipEditJob[] {
  const parsed = parseJson<unknown>(settings[QUEUE_KEY], []);
  return Array.isArray(parsed) ? (parsed as ClipEditJob[]).filter((j) => j && typeof j === "object" && j.id) : [];
}

export function pendingClipJobs(settings: Record<string, string>): ClipEditJob[] {
  return clipJobQueue(settings).filter((j) => j.status === "queued" || j.status === "running");
}

function editActive(edit: ClipEditState | null | undefined): boolean {
  if (!edit) return false;
  return (
    edit.music === "off" ||
    Number(edit.musicShift || 0) !== 0 ||
    edit.cta === "off" ||
    edit.brollOff === true ||
    Number(edit.brollShift || 0) !== 0 ||
    edit.cutSilences === true ||
    edit.cutSilences === false
  );
}

export function readClipEditState(settings: Record<string, string>, clipId: string): ClipEditState | null {
  const raw = settings[editKey(clipId)];
  if (!raw) return null;
  const edit = parseJson<ClipEditState | null>(raw, null);
  return edit && typeof edit === "object" && editActive(edit) ? edit : null;
}

export function readClipRerenderState(settings: Record<string, string>, clipId: string): ClipRerenderState | null {
  const raw = settings[rerenderKey(clipId)];
  if (!raw) return null;
  const st = parseJson<ClipRerenderState | null>(raw, null);
  return st && typeof st === "object" ? st : null;
}

/** Ajoute l'état d'édition et de re-rendu au clip ; la version relancée contourne le cache média. */
export function attachClipEdit(clip: Clip, settings: Record<string, string>): Clip {
  const edit = readClipEditState(settings, clip.id);
  const rerender = readClipRerenderState(settings, clip.id);
  const out: Clip = { ...clip, edit: edit || null, rerender: rerender || null };
  if (rerender?.status === "done" && rerender.finishedAt) {
    const stamp = `v=${rerender.finishedAt}`;
    if (out.videoUrl) out.videoUrl = `${out.videoUrl}${out.videoUrl.includes("?") ? "&" : "?"}${stamp}`;
    if (out.coverUrl) out.coverUrl = `${out.coverUrl}${out.coverUrl.includes("?") ? "&" : "?"}${stamp}`;
  }
  return out;
}

/** Valide le corps de POST /api/clips/:id/edit (champs connus uniquement). */
export function normalizeClipEditInput(raw: unknown): { input?: ClipEditInput; error?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Modification invalide." };
  const src = raw as Record<string, unknown>;
  const input: ClipEditInput = {};
  if (src.reset === true) input.reset = true;
  if (src.music !== undefined) {
    const v = str(src.music).trim().toLowerCase();
    if (!["off", "original", "next"].includes(v)) return { error: "Réglage musique invalide." };
    input.music = v as ClipEditInput["music"];
  }
  if (src.cta !== undefined) {
    const v = str(src.cta).trim().toLowerCase();
    if (!["off", "original"].includes(v)) return { error: "Réglage CTA invalide." };
    input.cta = v as ClipEditInput["cta"];
  }
  if (src.broll !== undefined) {
    const v = str(src.broll).trim().toLowerCase();
    if (!["off", "original", "next"].includes(v)) return { error: "Réglage B-roll invalide." };
    input.broll = v as ClipEditInput["broll"];
  }
  if (src.cutSilences !== undefined) {
    if (typeof src.cutSilences !== "boolean") return { error: "Réglage silences invalide." };
    input.cutSilences = src.cutSilences;
  }
  if (!Object.keys(input).length) return { error: "Aucune modification du montage demandée." };
  return { input };
}

export function mergeClipEdits(prev: ClipEditState | null, input: ClipEditInput, now = nowMs()): ClipEditState {
  const next: ClipEditState = input.reset ? {} : { ...(prev || {}) };
  if (input.music === "off") {
    next.music = "off";
  } else if (input.music === "original") {
    next.music = "original";
    next.musicShift = 0;
  } else if (input.music === "next") {
    const base = input.reset || prev?.music === "off" ? 0 : Math.trunc(Number(prev?.musicShift) || 0);
    next.music = "original";
    next.musicShift = base + 1;
  }
  if (input.cta === "off" || input.cta === "original") next.cta = input.cta;
  if (input.broll === "next") {
    next.brollOff = false;
    next.brollShift = (input.reset ? 0 : Math.trunc(Number(prev?.brollShift) || 0)) + 1;
  } else if (input.broll === "off") {
    next.brollOff = true;
  } else if (input.broll === "original") {
    next.brollOff = false;
    next.brollShift = 0;
  }
  if (typeof input.cutSilences === "boolean") next.cutSilences = input.cutSilences;
  next.updatedAt = now;
  return next;
}

/** Libellé court d'une modification pour les réponses et toasts. */
export function describeClipEdit(input: ClipEditInput, prev?: ClipEditState | null): string {
  const parts: string[] = [];
  if (input.reset) return "montage d'origine remis";
  if (input.music === "off") parts.push("musique retirée");
  else if (input.music === "next") parts.push("musique changée");
  else if (input.music === "original") parts.push(prev?.music === "off" ? "musique remise" : "musique d'origine");
  if (input.cta === "off") parts.push("CTA retiré");
  else if (input.cta === "original") parts.push("CTA remis");
  if (input.broll === "next") parts.push("B-roll changé");
  else if (input.broll === "off") parts.push("B-roll retiré");
  else if (input.broll === "original") parts.push("B-roll d'origine");
  if (input.cutSilences === true) parts.push("silences coupés");
  else if (input.cutSilences === false) parts.push("coupe des silences retirée");
  return parts.join(", ") || "montage modifié";
}

export interface QueueClipResult {
  ok: boolean;
  error?: string;
  clip?: Clip;
  job?: ClipEditJob;
}

/** Enregistre les réglages, met le re-rendu en file et réveille le moteur cloud. */
export async function queueClipEdit(
  env: Bindings,
  params: { clip: Clip; projectRow: Row; edits: ClipEditInput },
): Promise<QueueClipResult> {
  const { clip, projectRow, edits } = params;
  if (!str(projectRow.campaign_id).trim() && !/^https?:\/\//i.test(str(projectRow.source_url))) {
    return { ok: false, error: "Ce clip ne provient pas d'une campagne : le montage ne peut pas être relancé." };
  }
  const settings = await getSettings(env);
  const current = readClipRerenderState(settings, clip.id);
  if (current && (current.status === "queued" || current.status === "running")) {
    return { ok: false, error: "Un nouveau montage est déjà en cours pour ce clip. Patiente quelques instants." };
  }
  const now = nowMs();
  const prev = readClipEditState(settings, clip.id);
  const merged = mergeClipEdits(prev, edits, now);
  await setSetting(env, editKey(clip.id), JSON.stringify(merged));

  const job: ClipEditJob = {
    id: newId("cjb"),
    clipId: clip.id,
    projectId: clip.projectId,
    edits: merged,
    prevEdit: prev || null,
    createdAt: now,
    status: "queued",
  };
  const fresh = await getSettings(env);
  const queue = clipJobQueue(fresh);
  queue.push(job);
  await setSetting(env, QUEUE_KEY, JSON.stringify(queue));
  const st: ClipRerenderState = {
    status: "queued",
    jobId: job.id,
    progress: 2,
    stage: "En attente du moteur de rendu",
    at: now,
    finishedAt: null,
  };
  await setSetting(env, rerenderKey(clip.id), JSON.stringify(st));
  try {
    await triggerRunner(env);
  } catch {
    // Le moteur sera réveillé par le watchdog : la tâche reste en file.
  }
  return { ok: true, job, clip: attachClipEdit(clip, await getSettings(env)) };
}

/** Réclame la première tâche de re-rendu en attente (reprise d'une tâche interrompue après 20 min). */
export async function claimNextClipJob(env: Bindings, settings: Record<string, string>): Promise<ClipEditJob | null> {
  const queue = clipJobQueue(settings);
  if (!queue.length) return null;
  const now = nowMs();
  let idx = queue.findIndex((j) => j.status === "queued");
  if (idx < 0) {
    idx = queue.findIndex(
      (j) => j.status === "running" && now - Number(j.heartbeatAt || j.claimedAt || j.createdAt || now) > JOB_STALE_MS,
    );
    if (idx >= 0) queue[idx].status = "queued";
  }
  if (idx < 0) return null;
  const job = queue[idx];
  job.status = "running";
  job.claimedAt = now;
  job.heartbeatAt = now;
  await setSetting(env, QUEUE_KEY, JSON.stringify(queue));
  const st: ClipRerenderState = {
    status: "running",
    jobId: job.id,
    progress: 4,
    stage: "Préparation du nouveau montage",
    at: now,
    startedAt: now,
    finishedAt: null,
  };
  await setSetting(env, rerenderKey(job.clipId), JSON.stringify(st));
  return job;
}

function findJob(queue: ClipEditJob[], jobId: string): { job: ClipEditJob; index: number } | null {
  const index = queue.findIndex((j) => j.id === jobId);
  return index >= 0 ? { job: queue[index], index } : null;
}

export async function updateClipJobProgress(
  env: Bindings,
  jobId: string,
  body: { status?: string; progress?: number; stage?: string },
): Promise<boolean> {
  const settings = await getSettings(env);
  const queue = clipJobQueue(settings);
  const found = findJob(queue, jobId);
  if (!found) return false;
  const now = nowMs();
  found.job.status = "running";
  found.job.heartbeatAt = now;
  await setSetting(env, QUEUE_KEY, JSON.stringify(queue));
  const progress = Math.max(0, Math.min(99, Math.round(Number(body.progress) || 0)));
  const st: ClipRerenderState = {
    status: "running",
    jobId,
    progress,
    stage: str(body.stage).slice(0, 160) || "Nouveau montage en cours",
    at: now,
    startedAt: found.job.claimedAt || now,
    finishedAt: null,
  };
  await setSetting(env, rerenderKey(found.job.clipId), JSON.stringify(st));
  return true;
}

export interface ClipJobCompleteInput {
  videoUrl?: string;
  coverUrl?: string;
  renderEngine?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  sizeBytes?: number;
  meta?: Record<string, unknown>;
}

async function updateManifestAfterEdit(
  env: Bindings,
  job: ClipEditJob,
  clipIdx: number,
  meta: Record<string, unknown>,
): Promise<void> {
  try {
    const key = `manifest/${job.projectId}`;
    const raw = await env.UPLOADS.get(key, "text");
    const manifest = parseJson<Record<string, unknown> | null>(raw, null);
    if (!manifest || typeof manifest !== "object") return;
    const render = (manifest.render && typeof manifest.render === "object" ? manifest.render : {}) as Record<string, unknown>;
    const mixing = (render.mixing && typeof render.mixing === "object" ? render.mixing : {}) as Record<string, unknown>;
    const byClip = Array.isArray(mixing.byClip) ? (mixing.byClip as Record<string, unknown>[]) : [];
    const idx = byClip.findIndex((e) => Number(e?.idx) === clipIdx);
    const prev = idx >= 0 ? byClip[idx] : { idx: clipIdx };
    const nextEntry = {
      ...prev,
      idx: clipIdx,
      music: meta.music ? String(meta.music) : null,
      cta: meta.cta ? String(meta.cta) : null,
      sourceFile: prev?.sourceFile ?? (meta.sourceFile || null),
      rawStart: prev?.rawStart ?? (meta.rawStart ?? null),
      rawEnd: prev?.rawEnd ?? (meta.rawEnd ?? null),
      cut: meta.cutSilences ?? prev?.cut ?? null,
      brollShift: Number(meta.brollShift || 0),
      brollOff: Boolean(meta.brollDisabled),
      editedAt: nowMs(),
    };
    if (idx >= 0) byClip[idx] = nextEntry;
    else byClip.push(nextEntry);
    mixing.byClip = byClip;
    render.mixing = mixing;
    manifest.render = render;
    manifest.clipEdits = {
      ...((manifest.clipEdits && typeof manifest.clipEdits === "object" ? manifest.clipEdits : {}) as Record<string, unknown>),
      [String(clipIdx)]: { edits: job.edits, meta, at: nowMs() },
    };
    await env.UPLOADS.put(key, `${JSON.stringify(manifest, null, 2)}\n`);
  } catch (e) {
    console.error(`manifeste privé non mis à jour après retouche clip : ${(e as Error)?.message || e}`);
  }
}

export async function completeClipJob(
  env: Bindings,
  jobId: string,
  body: ClipJobCompleteInput,
): Promise<{ ok: boolean; error?: string; clipId?: string }> {
  const settings = await getSettings(env);
  const queue = clipJobQueue(settings);
  const found = findJob(queue, jobId);
  if (!found) return { ok: false, error: "Tâche de rendu introuvable." };
  const job = found.job;
  const clipRow = await env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(job.clipId).first<Row>();
  if (!clipRow) {
    queue.splice(found.index, 1);
    await setSetting(env, QUEUE_KEY, JSON.stringify(queue));
    return { ok: false, error: "Clip introuvable." };
  }
  const now = nowMs();
  await env.DB.prepare(
    `UPDATE clips SET video_url = COALESCE(?, video_url), cover_url = COALESCE(?, cover_url),
       render_engine = COALESCE(?, render_engine), width = COALESCE(?, width), height = COALESCE(?, height),
       duration_sec = COALESCE(?, duration_sec), size_bytes = COALESCE(?, size_bytes) WHERE id = ?`,
  )
    .bind(
      body.videoUrl ? String(body.videoUrl) : null,
      body.coverUrl ? String(body.coverUrl) : null,
      body.renderEngine ? String(body.renderEngine) : null,
      body.width != null && Number.isFinite(Number(body.width)) ? Number(body.width) : null,
      body.height != null && Number.isFinite(Number(body.height)) ? Number(body.height) : null,
      body.durationSec != null && Number.isFinite(Number(body.durationSec)) ? Number(body.durationSec) : null,
      body.sizeBytes != null && Number.isFinite(Number(body.sizeBytes)) ? Number(body.sizeBytes) : null,
      job.clipId,
    )
    .run();
  queue.splice(found.index, 1);
  await setSetting(env, QUEUE_KEY, JSON.stringify(queue));
  const st: ClipRerenderState = {
    status: "done",
    jobId,
    progress: 100,
    stage: "Nouveau montage en ligne",
    error: null,
    at: now,
    startedAt: job.claimedAt || now,
    finishedAt: now,
  };
  await setSetting(env, rerenderKey(job.clipId), JSON.stringify(st));
  await updateManifestAfterEdit(env, job, Math.trunc(Number(clipRow.idx) || 0), body.meta || {});
  return { ok: true, clipId: job.clipId };
}

export async function failClipJob(
  env: Bindings,
  jobId: string,
  errorMessage: string,
): Promise<{ ok: boolean; clipId?: string }> {
  const settings = await getSettings(env);
  const queue = clipJobQueue(settings);
  const found = findJob(queue, jobId);
  if (!found) return { ok: false };
  const job = found.job;
  const now = nowMs();
  queue.splice(found.index, 1);
  await setSetting(env, QUEUE_KEY, JSON.stringify(queue));
  const st: ClipRerenderState = {
    status: "error",
    jobId,
    progress: 0,
    stage: "Rendu impossible",
    error: str(errorMessage).slice(0, 400) || "Le moteur de rendu a échoué.",
    at: now,
    startedAt: job.claimedAt || now,
    finishedAt: now,
  };
  await setSetting(env, rerenderKey(job.clipId), JSON.stringify(st));
  // Échec du rendu : le réglage affiché revient à l'état précédent (aucune retouche fantôme).
  if (!queue.some((j) => j.clipId === job.clipId)) {
    if (editActive(job.prevEdit)) await setSetting(env, editKey(job.clipId), JSON.stringify(job.prevEdit));
    else await deleteSetting(env, editKey(job.clipId));
  }
  return { ok: true, clipId: job.clipId };
}

/** Extrait du manifeste privé ce qui sert à rejouer le montage d'un clip (rush, coupe, pools). */
export async function readClipSourceInfo(env: Bindings, projectId: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await env.UPLOADS.get(`manifest/${projectId}`, "text");
    const manifest = parseJson<Record<string, unknown> | null>(raw, null);
    if (!manifest || typeof manifest !== "object") return null;
    const render = (manifest.render && typeof manifest.render === "object" ? manifest.render : {}) as Record<string, unknown>;
    return {
      transcript: Array.isArray(render.transcript) ? render.transcript : [],
      mixing: render.mixing && typeof render.mixing === "object" ? render.mixing : {},
      inventory: Array.isArray(render.inventory) ? render.inventory : [],
      cutSilences: render.cutSilences && typeof render.cutSilences === "object" ? render.cutSilences : null,
      music: render.music ?? null,
      musics: Array.isArray(render.musics) ? render.musics : [],
      drive: render.drive ?? null,
      sourceUrl: render.sourceUrl ?? null,
    };
  } catch {
    return null;
  }
}
