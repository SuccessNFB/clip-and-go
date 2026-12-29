// CLIP & GO by SuccessNFB — API (Hono) déployée en fonction Vercel (api/index.js, emballé depuis server/vercel.ts).
// Le rendu vidéo est exécuté dans le cloud par une sandbox Vercel (sandboxRunner.ts, runner/worker.mjs).

import { Hono } from "hono";
import type {
  AgentPlanInput,
  Campaign,
  CampaignStatus,
  Clip,
  ClipScores,
  ClipWithProject,
  EngineId,
  PlatformId,
  PostizIntegration,
  Project,
  ProjectOptions,
  ScheduledPost,
  StatusInfo,
  StyleId,
  Utterance,
} from "../shared/types";
import { DEFAULT_OPTIONS, isStrictBrief } from "../shared/types";
import {
  analyzeClips,
  transcribeAudio,
  type AiBinding,
  type AnalyzedClip,
} from "./ai";
import { buildAgentPlan } from "./agent";
import { recopyClip } from "./copy";
import type { Bindings, Row } from "./env";
import { withNeon } from "./neon";
import { registerCampaignRoutes } from "./campaigns";
import { base64ToBytes, bytesToBase64 } from "./github";
import { stopSandbox, triggerRunner, type TriggerResult } from "./sandboxRunner";
import { ACTIVE_STATUSES } from "./constants";
import { engineState } from "./engine";
import { deleteSetting, getSettings, setSetting } from "./settings";
import { maybeWatchdog, requeueStaleProjects, runWatchdog } from "./watchdog";
export type { Bindings } from "./env";
import {
  checkPassword,
  clearSessionCookie,
  createSessionCookie,
  isAuthenticated,
} from "./auth";
import {
  createPostizPost,
  listIntegrations,
  parsePostizIds,
  resolvePostizBase,
  uploadMedia,
} from "./postiz";
import {
  clamp,
  error,
  int,
  json,
  newId,
  nowMs,
  round,
  safeEqual,
  safeJsonParse,
  str,
} from "./util";

type D1Prepared = import("./env").D1Prepared;
type Ctx = { env: Bindings };

const app = new Hono<{ Bindings: Bindings }>();

// ---------------------------------------------------------------------------
// Mappers & settings
// ---------------------------------------------------------------------------


const PLATFORMS: PlatformId[] = ["tiktok", "reels", "shorts"];
const STYLES: StyleId[] = ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"];
const ENGINES: EngineId[] = ["remotion", "hyperframes", "ffmpeg"];

function mapProject(r: Row, withTranscript = false): Project {
  const p: Project = {
    id: String(r.id),
    title: String(r.title ?? ""),
    sourceType: r.source_type === "upload" ? "upload" : r.source_type === "campaign" ? "campaign" : "url",
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    sourceUrl: r.source_url ? String(r.source_url) : null,
    fileName: r.file_name ? String(r.file_name) : null,
    fileSize: Number(r.file_size ?? 0),
    platform: (PLATFORMS.includes(r.platform as PlatformId) ? r.platform : "tiktok") as PlatformId,
    style: (STYLES.includes(r.style as StyleId) ? r.style : "neon") as StyleId,
    language: String(r.language ?? "auto"),
    clipCount: Number(r.clip_count ?? 5),
    minDur: Number(r.min_dur ?? 15),
    maxDur: Number(r.max_dur ?? 60),
    engine: (ENGINES.includes(r.engine as EngineId) ? r.engine : "remotion") as EngineId,
    options: { ...DEFAULT_OPTIONS, ...safeJsonParse<Partial<ProjectOptions>>(r.options, {}) },
    status: String(r.status ?? "queued") as Project["status"],
    progress: Number(r.progress ?? 0),
    stage: String(r.stage ?? ""),
    error: r.error ? String(r.error) : null,
    durationSec: r.duration_sec != null ? Number(r.duration_sec) : null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
    clipsCount: r.clips_count != null ? Number(r.clips_count) : undefined,
  };
  if (withTranscript) {
    p.transcript = safeJsonParse<Utterance[] | null>(r.transcript, null);
  }
  return p;
}

function mapClip(r: Row): Clip {
  const scores = safeJsonParse<ClipScores>(r.scores, {});
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    idx: Number(r.idx ?? 0),
    title: String(r.title ?? ""),
    hook: String(r.hook ?? ""),
    description: String(r.description ?? ""),
    caption: String(r.caption ?? ""),
    hashtags: safeJsonParse<string[]>(r.hashtags, []),
    quote: String(r.quote ?? ""),
    reason: String(r.reason ?? ""),
    startSec: Number(r.start_sec ?? 0),
    endSec: Number(r.end_sec ?? 0),
    score: Number(r.score ?? 0),
    scores,
    videoUrl: r.video_url ? String(r.video_url) : null,
    coverUrl: r.cover_url ? String(r.cover_url) : null,
    renderEngine: r.render_engine ? String(r.render_engine) : null,
    width: r.width != null ? Number(r.width) : null,
    height: r.height != null ? Number(r.height) : null,
    durationSec: r.duration_sec != null ? Number(r.duration_sec) : null,
    sizeBytes: r.size_bytes != null ? Number(r.size_bytes) : null,
    createdAt: Number(r.created_at ?? 0),
  };
}

function chunkSizeBytes(env: Bindings): number {
  return int(env.CHUNK_MB, 4, 1, 20) * 1024 * 1024;
}

async function cleanupUploads(env: Bindings, projectId: string, chunkCount: number): Promise<void> {
  const jobs: Promise<void>[] = [];
  const total = Math.min(chunkCount, 100);
  for (let i = 0; i < total; i++) {
    jobs.push(env.UPLOADS.delete(`up/${projectId}/${i}`).catch(() => undefined));
  }
  await Promise.all(jobs);
}

const GITHUB_HEADERS = {
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": "clip-and-go-worker",
  "content-type": "application/json",
};

/** Supprime la release GitHub (et son tag) qui héberge les clips d'un projet supprimé. */
async function deleteReleaseAssets(env: Bindings, projectId: string): Promise<void> {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) return;
  const repo = env.GITHUB_REPO || "SuccessNFB/clip-and-go";
  const tag = `media-${projectId}`;
  const headers = { ...GITHUB_HEADERS, authorization: `Bearer ${token}` };
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (res.ok) {
      const rel = (await res.json()) as { id?: number };
      if (rel.id) {
        await fetch(`https://api.github.com/repos/${repo}/releases/${rel.id}`, { method: "DELETE", headers });
      }
    }
    await fetch(`https://api.github.com/repos/${repo}/git/refs/tags/${encodeURIComponent(tag)}`, {
      method: "DELETE",
      headers,
    });
  } catch {
    // Nettoyage au mieux : la suppression du projet en base reste prioritaire.
  }
}

/** Un import resté "uploading" pendant plus de 2 h est abandonné (onglet fermé, réseau coupé…). */
async function failStaleUploads(env: Bindings): Promise<void> {
  const now = nowMs();
  const cutoff = now - 2 * 60 * 60 * 1000;
  await env.DB.prepare(
    `UPDATE projects SET status='error', stage='Erreur', lease_until=NULL, updated_at=?,
       error='Envoi interrompu : le fichier n''a pas été reçu en entier. Relancez l''import.'
     WHERE status='uploading' AND updated_at < ?`,
  )
    .bind(now, cutoff)
    .run();
}

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

async function authed(c: { req: { raw: Request }; env: Bindings }): Promise<boolean> {
  return isAuthenticated(c.req.raw, c.env.SESSION_SECRET);
}

app.use("/api/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (
    path.startsWith("/api/runner/") ||
    path.startsWith("/api/auth/") ||
    path.startsWith("/api/cron/") ||
    path === "/api/public/status"
  ) {
    await next();
    return;
  }
  if (!(await authed(c))) {
    return error("Session expirée. Reconnectez-vous au studio.", 401);
  }
  await next();
});

// ---------------------------------------------------------------------------
// Public + auth
// ---------------------------------------------------------------------------

app.get("/api/public/status", async (c) => {
  await maybeWatchdog(c.env);
  const engine = engineState(await getSettings(c.env));
  const counts = await c.env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM projects) AS projects, (SELECT COUNT(*) FROM clips WHERE video_url IS NOT NULL) AS clips",
  ).first<{ projects: number; clips: number }>();
  return json({
    appName: c.env.APP_NAME,
    runnerOnline: engine.runnerOnline,
    stats: { projects: Number(counts?.projects ?? 0), clips: Number(counts?.clips ?? 0) },
  });
});

// Cron Vercel quotidien (filet de sécurité) : même logique que le watchdog paresseux.
app.get("/api/cron/watchdog", async (c) => {
  const secret = c.env.CRON_SECRET;
  const auth = c.req.header("authorization") || "";
  const vercelCron = Boolean(c.req.header("x-vercel-cron"));
  if (secret && auth !== `Bearer ${secret}` && !vercelCron) return error("Non autorisé.", 401);
  return json(await runWatchdog(c.env));
});

app.post("/api/auth/login", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { password?: string };
  const password = str(body.password);
  if (!c.env.STUDIO_PASSWORD || !c.env.SESSION_SECRET) {
    return error("Le studio n'est pas encore configuré (mot de passe manquant).", 503);
  }
  if (!password || !(await checkPassword(password, c.env.STUDIO_PASSWORD))) {
    await new Promise((r) => setTimeout(r, 450));
    return error("Code d'accès incorrect.", 401);
  }
  const cookie = await createSessionCookie(c.env.SESSION_SECRET, new URL(c.req.url).protocol === "https:");
  const res = json({ ok: true });
  res.headers.set("set-cookie", cookie);
  return res;
});

app.post("/api/auth/logout", async (c) => {
  const res = json({ ok: true });
  res.headers.set("set-cookie", clearSessionCookie(new URL(c.req.url).protocol === "https:"));
  return res;
});

app.get("/api/auth/me", async (c) => json({ authed: await authed(c), appName: c.env.APP_NAME }));

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

app.get("/api/projects", async (c) => {
  await failStaleUploads(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM clips c WHERE c.project_id = p.id AND c.video_url IS NOT NULL) AS clips_count
     FROM projects p ORDER BY p.created_at DESC LIMIT 60`,
  ).all<Row>();
  return json({ projects: (results || []).map((r) => mapProject(r)) });
});

app.post("/api/projects", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Requête invalide.");
  const sourceType = body.sourceType === "upload" ? "upload" : "url";
  const env = c.env;
  const maxUploadMb = int(env.MAX_UPLOAD_MB, 400, 10, 2000);
  const chunkBytes = chunkSizeBytes(env);
  const id = newId("prj");
  const now = nowMs();
  await failStaleUploads(env);

  // Limite de projets actifs pour ne pas saturer le moteur.
  const active = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${ACTIVE_STATUSES.map(() => "?").join(",")})`,
  )
    .bind(...ACTIVE_STATUSES)
    .first<{ n: number }>();
  if (Number(active?.n ?? 0) >= 3) {
    return error("3 projets sont déjà en file. Attendez qu'ils se terminent avant d'en lancer un nouveau.", 429);
  }

  const platform = (PLATFORMS.includes(body.platform as PlatformId) ? body.platform : "tiktok") as PlatformId;
  const style = (STYLES.includes(body.style as StyleId) ? body.style : "neon") as StyleId;
  const engine = (ENGINES.includes(body.engine as EngineId) ? body.engine : "remotion") as EngineId;
  const language = /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(str(body.language, "auto")) ? str(body.language, "auto").toLowerCase() : "auto";
  const clipCount = int(body.clipCount, 5, 1, 10);
  let minDur = int(body.minDur, 15, 10, 90);
  let maxDur = int(body.maxDur, 60, 12, 120);
  if (maxDur <= minDur + 4) maxDur = minDur + 15;
  if (maxDur > 120) maxDur = 120;
  const rawOptions = (body.options && typeof body.options === "object" ? body.options : {}) as Record<string, unknown>;
  const options: ProjectOptions = {
    captions: rawOptions.captions !== false,
    hook: rawOptions.hook !== false,
    progress: rawOptions.progress !== false,
    watermark: rawOptions.watermark !== false,
  };

  let title = str(body.title).trim().slice(0, 110);
  let sourceUrl: string | null = null;
  let fileName: string | null = null;
  let fileSize = 0;
  let chunks = 0;
  let status: Project["status"] = "queued";
  let stage = "En file d’attente";

  if (sourceType === "url") {
    sourceUrl = str(body.sourceUrl).trim();
    if (!/^https?:\/\/[^\s]+$/i.test(sourceUrl) || sourceUrl.length > 1200) {
      return error("Collez un lien vidéo valide (YouTube, TikTok, Instagram, ou un lien .mp4).");
    }
    try {
      if (!title) title = new URL(sourceUrl).hostname.replace(/^www\./, "");
    } catch {
      return error("Lien invalide.");
    }
  } else {
    fileName = str(body.fileName).trim().slice(0, 160) || "video.mp4";
    const rawFileSize = Number(body.fileSize);
    if (!Number.isFinite(rawFileSize) || rawFileSize < 1024) return error("Fichier vide ou invalide.");
    if (rawFileSize > maxUploadMb * 1024 * 1024) return error(`Fichier trop lourd (max ${maxUploadMb} Mo).`);
    fileSize = Math.round(rawFileSize);
    chunks = Math.ceil(fileSize / chunkBytes);
    const maxChunksMb = Math.min(maxUploadMb, 100 * Math.round(chunkBytes / 1048576));
    if (chunks > 100) return error(`Fichier trop lourd pour l'envoi direct (max ${maxChunksMb} Mo).`);
    status = "uploading";
    stage = "Envoi de la vidéo";
    if (!title) title = fileName.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, 100);
  }
  if (!title) title = "Projet sans titre";

  await env.DB.prepare(
    `INSERT INTO projects (id, title, source_type, source_url, file_name, file_size, chunk_count, platform, style, language,
      clip_count, min_dur, max_dur, engine, options, status, progress, stage, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, title, sourceType, sourceUrl, fileName, fileSize, chunks, platform, style, language,
      clipCount, minDur, maxDur, engine, JSON.stringify(options), status, 0, stage, now, now,
    )
    .run();

  let dispatch: TriggerResult = { ok: false };
  if (sourceType === "url") dispatch = await triggerRunner(env);

  const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  const project = mapProject(row || ({} as Row));
  return json(
    {
      project,
      upload:
        sourceType === "upload"
          ? { chunkSize: chunkBytes, chunks, chunkUrl: `/api/projects/${id}/upload` }
          : null,
      dispatch,
    },
    201,
  );
});

app.get("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  await maybeWatchdog(c.env);
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all<Row>();
  const project = mapProject(row, true);
  const clips = (results || []).map(mapClip);
  const chunkBytes = chunkSizeBytes(c.env);
  return json({
    project,
    clips,
    upload: project.status === "uploading"
      ? { chunkSize: chunkBytes, chunks: Number(row.chunk_count ?? 0), chunkUrl: `/api/projects/${id}/upload` }
      : null,
  });
});

// Agent Clipio : transforme le prompt de l'Accueil en plan d'exécution (campagne, style, format…).
app.post("/api/agent/plan", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const { results } = await c.env.DB.prepare("SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 60").all<Row>();
  const campaigns: Campaign[] = (results || []).map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name ?? ""),
    status: (["draft", "generating", "done", "error"].includes(String(r.status)) ? String(r.status) : "draft") as CampaignStatus,
    error: r.error ? String(r.error) : null,
    generationId: r.generation_id ? String(r.generation_id) : null,
    folder: `campaigns/${String(r.slug)}`,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  }));
  const plan = buildAgentPlan(body as AgentPlanInput, campaigns);
  return json({ plan });
});

// Agent Clipio : refait le copy (titre, accroche, description, légende, hashtags) des clips d'un projet.
app.post("/api/projects/:id/recopy", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as { clipId?: string; seed?: number | string };
  const project = mapProject(row);
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all<Row>();
  const clips = (results || []).map(mapClip);
  if (!clips.length) return error("Aucun clip à réécrire pour ce projet.", 409);
  const seedNum = Number(body.seed);
  const seed = Number.isFinite(seedNum) ? Math.floor(seedNum) : Math.floor(nowMs() / 1000);
  const stmts: D1Prepared[] = [];
  const updated: Clip[] = [];
  clips.forEach((clip, i) => {
    if (body.clipId && clip.id !== body.clipId) return;
    const copy = recopyClip({ clip, project, round: seed + i });
    stmts.push(
      c.env.DB.prepare("UPDATE clips SET title = ?, hook = ?, description = ?, caption = ?, hashtags = ? WHERE id = ?").bind(
        copy.title,
        copy.hook,
        copy.description,
        copy.caption,
        JSON.stringify(copy.hashtags),
        clip.id,
      ),
    );
    updated.push({ ...clip, ...copy });
  });
  if (!stmts.length) return error("Clip introuvable dans ce projet.", 404);
  await c.env.DB.batch(stmts);
  return json({ ok: true, clips: updated, updated: updated.length });
});

app.delete("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const delStmts: D1Prepared[] = [
    c.env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM posts WHERE project_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(id),
  ];
  // Projet de campagne supprimé seul : la campagne redevient un brouillon sans génération morte.
  if (row.source_type === "campaign" && row.campaign_id) {
    delStmts.push(
      c.env.DB.prepare("UPDATE campaigns SET generation_id = NULL, status = 'draft', error = NULL, updated_at = ? WHERE id = ? AND generation_id = ?").bind(
        nowMs(),
        String(row.campaign_id),
        id,
      ),
    );
  }
  await c.env.DB.batch(delStmts);
  await cleanupUploads(c.env, id, Number(row.chunk_count ?? 0));
  await c.env.UPLOADS.delete(`manifest/${id}`).catch(() => undefined);
  await deleteReleaseAssets(c.env, id);
  return json({ ok: true });
});

app.post("/api/projects/:id/retry", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "error") return error("Ce projet n'est pas en erreur.", 409);
  if (row.source_type === "upload") {
    const first = await c.env.UPLOADS.get(`up/${id}/0`, "arrayBuffer");
    if (!first) {
      return error("Le fichier source a été nettoyé après le traitement. Relancez un nouvel import.", 410);
    }
  }
  const now = nowMs();
  const retryStmts = [
    c.env.DB.prepare("DELETE FROM clips WHERE project_id = ? AND video_url IS NULL").bind(id),
    c.env.DB.prepare(
      "UPDATE projects SET status='queued', error=NULL, progress=0, stage='En file d’attente', lease_until=NULL, attempts=0, updated_at=? WHERE id=?",
    ).bind(now, id),
  ];
  // Projet de campagne relancé : la campagne repasse « génération en cours ».
  if (row.source_type === "campaign" && row.campaign_id) {
    retryStmts.push(
      c.env.DB.prepare("UPDATE campaigns SET status='generating', error=NULL, updated_at=? WHERE id=?").bind(now, String(row.campaign_id)),
    );
  }
  await c.env.DB.batch(retryStmts);
  const dispatch = await triggerRunner(c.env);
  return json({ ok: true, dispatch });
});

// --- Upload par morceaux (stockage privé Neon) ---

app.put("/api/projects/:id/upload/:index", async (c) => {
  const id = c.req.param("id");
  const index = int(c.req.param("index"), -1, -1, 100);
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "uploading") return error("Cet envoi est déjà terminé.", 409);
  const chunks = Number(row.chunk_count ?? 0);
  if (index < 0 || index >= chunks) return error("Morceau invalide.", 400);
  const chunkBytes = chunkSizeBytes(c.env);
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength <= 0) return error("Morceau vide.", 400);
  if (buf.byteLength > chunkBytes) return error("Morceau trop volumineux.", 413);

  await c.env.UPLOADS.put(`up/${id}/${index}`, buf, { expirationTtl: 60 * 60 * 24 * 7 });
  const uploaded = safeJsonParse<number[]>(row.uploaded_chunks, []);
  if (!uploaded.includes(index)) {
    uploaded.push(index);
    uploaded.sort((a, b) => a - b);
    await c.env.DB.prepare("UPDATE projects SET uploaded_chunks = ?, progress = ?, stage = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(uploaded), Math.min(95, Math.round((uploaded.length / chunks) * 100)), "Envoi de la vidéo", nowMs(), id)
      .run();
  }
  return json({ ok: true, index, received: uploaded.length, chunks });
});

app.post("/api/projects/:id/upload/complete", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "uploading") return json({ ok: true, project: mapProject(row) });
  const chunks = Number(row.chunk_count ?? 0);
  const uploaded = new Set(safeJsonParse<number[]>(row.uploaded_chunks, []));
  const missing: number[] = [];
  for (let i = 0; i < chunks; i++) if (!uploaded.has(i)) missing.push(i);
  if (missing.length) return error("Il manque des morceaux de la vidéo.", 400, { missing });
  const now = nowMs();
  await c.env.DB.prepare(
    "UPDATE projects SET status='queued', progress=0, stage='En file d’attente', updated_at=? WHERE id=? AND status='uploading'",
  )
    .bind(now, id)
    .run();
  const dispatch = await triggerRunner(c.env);
  const updated = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  return json({ ok: true, project: mapProject(updated || row), dispatch });
});

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------

app.get("/api/clips", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, p.title AS project_title, p.platform AS project_platform
     FROM clips c JOIN projects p ON p.id = c.project_id
     WHERE c.video_url IS NOT NULL ORDER BY c.created_at DESC, c.idx ASC LIMIT 200`,
  ).all<Row>();
  const clips: ClipWithProject[] = (results || []).map((r) => ({
    ...mapClip(r),
    projectTitle: String(r.project_title ?? ""),
    projectPlatform: r.project_platform as PlatformId,
  }));
  return json({ clips });
});

app.patch("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  const clip = mapClip(row);
  const title = body.title !== undefined ? str(body.title).trim().slice(0, 90) : clip.title;
  const hook = body.hook !== undefined ? str(body.hook).trim().slice(0, 90) : clip.hook;
  const caption = body.caption !== undefined ? str(body.caption).trim().slice(0, 1200) : clip.caption;
  const description = body.description !== undefined ? str(body.description).trim().slice(0, 400) : clip.description;
  let hashtags = clip.hashtags;
  if (Array.isArray(body.hashtags)) {
    hashtags = body.hashtags
      .map((t) => String(t).trim())
      .filter(Boolean)
      .map((t) => (t.startsWith("#") ? t : `#${t}`))
      .slice(0, 10);
  }
  if (!title) return error("Le titre ne peut pas être vide.");
  await c.env.DB.prepare("UPDATE clips SET title=?, hook=?, caption=?, description=?, hashtags=? WHERE id=?")
    .bind(title, hook, caption, description, JSON.stringify(hashtags), id)
    .run();
  const updated = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  return json({ clip: mapClip(updated || row) });
});

app.delete("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM clips WHERE id = ?").bind(id).run();
  return json({ ok: true });
});

// ---------------------------------------------------------------------------
// Settings / Postiz / posts
// ---------------------------------------------------------------------------

function postizBaseFromSettings(s: Record<string, string>): string {
  try {
    return resolvePostizBase(s.postiz_base || "https://api.postiz.com");
  } catch {
    return "https://api.postiz.com/public/v1";
  }
}

function channelsFromSettings(s: Record<string, string>): PostizIntegration[] {
  return safeJsonParse<PostizIntegration[]>(s.postiz_integrations, []);
}

function settingsPayload(s: Record<string, string>) {
  return {
    postizBase: s.postiz_base ? postizBaseFromSettings(s) : "https://api.postiz.com",
    hasPostizKey: Boolean(s.postiz_key),
    channels: channelsFromSettings(s),
    lastPostizTest: s.postiz_last_test ? Number(s.postiz_last_test) : null,
    hasYtCookies: Boolean(s.yt_cookies_b64),
    ytCookiesUpdatedAt: s.yt_cookies_updated_at ? Number(s.yt_cookies_updated_at) : null,
  };
}

app.get("/api/settings", async (c) => {
  return json(settingsPayload(await getSettings(c.env)));
});

app.put("/api/settings", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof body.postizBase === "string" && body.postizBase.trim()) {
    let base: string;
    try {
      base = resolvePostizBase(body.postizBase);
    } catch (e) {
      return error((e as Error).message);
    }
    await setSetting(c.env, "postiz_base", base);
  }
  if (typeof body.postizKey === "string" && body.postizKey.trim()) {
    await setSetting(c.env, "postiz_key", body.postizKey.trim());
  }
  if (body.clearPostizKey === true) {
    await deleteSetting(c.env, "postiz_key");
    await deleteSetting(c.env, "postiz_integrations");
  }
  if (typeof body.ytCookiesText === "string" && body.ytCookiesText.trim()) {
    const txt = body.ytCookiesText.trim();
    if (txt.length < 20 || txt.length > 400000 || !/youtube\.com/i.test(txt) || !/\t/.test(txt)) {
      return error("Fichier cookies YouTube invalide : exportez cookies.txt au format Netscape depuis votre navigateur.");
    }
    await setSetting(c.env, "yt_cookies_b64", bytesToBase64(new TextEncoder().encode(txt)));
    await setSetting(c.env, "yt_cookies_updated_at", String(nowMs()));
  }
  if (body.clearYtCookies === true) {
    await deleteSetting(c.env, "yt_cookies_b64");
    await deleteSetting(c.env, "yt_cookies_updated_at");
  }
  return json(settingsPayload(await getSettings(c.env)));
});

app.post("/api/postiz/test", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const s = await getSettings(c.env);
  let base: string;
  try {
    base = resolvePostizBase(str(body.postizBase) || s.postiz_base || "https://api.postiz.com");
  } catch (e) {
    return error((e as Error).message);
  }
  const key = str(body.postizKey).trim() || s.postiz_key || "";
  if (!key) return error("Ajoutez d'abord votre clé API Postiz (Réglages → API).");
  try {
    const channels = await listIntegrations({ base, key });
    await setSetting(c.env, "postiz_base", base);
    await setSetting(c.env, "postiz_key", key);
    await setSetting(c.env, "postiz_integrations", JSON.stringify(channels));
    await setSetting(c.env, "postiz_last_test", String(nowMs()));
    return json({ ok: true, base, channels });
  } catch (e) {
    return error((e as Error).message, 502);
  }
});

app.post("/api/postiz/schedule", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const clipId = str(body.clipId);
  const integrationId = str(body.integrationId);
  const content = str(body.content).trim().slice(0, 2200);
  const scheduledAt = body.scheduledAt ? str(body.scheduledAt) : null;
  if (!clipId || !integrationId) return error("Clip et chaîne sont obligatoires.");
  if (!content) return error("La légende ne peut pas être vide.");
  if (scheduledAt) {
    const d = new Date(scheduledAt);
    if (Number.isNaN(d.getTime())) return error("Date de publication invalide.");
    if (d.getTime() < Date.now() + 30 * 1000) return error("Choisissez une date dans le futur (ou publiez maintenant).");
  }
  const s = await getSettings(c.env);
  const key = s.postiz_key || "";
  if (!key) return error("Postiz n'est pas connecté. Ajoutez votre clé API dans Publier → Connexion Postiz.", 412);
  const cfg = { base: postizBaseFromSettings(s), key };
  const clipRow = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(clipId).first<Row>();
  if (!clipRow) return error("Clip introuvable.", 404);
  const clip = mapClip(clipRow);
  if (!clip.videoUrl) return error("Ce clip n'a pas encore de fichier vidéo.", 409);

  const postId = newId("post");
  const now = nowMs();
  try {
    let channels = channelsFromSettings(s);
    let channel = channels.find((ch) => ch.id === integrationId);
    if (!channel) {
      channels = await listIntegrations(cfg);
      await setSetting(c.env, "postiz_integrations", JSON.stringify(channels));
      channel = channels.find((ch) => ch.id === integrationId);
    }
    if (!channel) throw new Error("Chaîne introuvable dans Postiz. Reconnectez vos réseaux puis actualisez.");
    if (channel.disabled) throw new Error("Cette chaîne est désactivée dans Postiz. Reconnectez-la.");

    const media = await uploadMedia(cfg, clip.videoUrl, `${clip.id}.mp4`);
    const res = await createPostizPost(cfg, {
      integrationId,
      provider: channel.identifier,
      content,
      media,
      title: clip.title,
      hashtags: clip.hashtags,
      scheduledAt,
    });
    const postizIds = parsePostizIds(res);
    await c.env.DB.prepare(
      `INSERT INTO posts (id, clip_id, project_id, provider, integration_id, integration_name, content, scheduled_at, status, postiz_post_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        postId, clip.id, clip.projectId, channel.identifier, integrationId, channel.name, content,
        scheduledAt ? new Date(scheduledAt).toISOString() : new Date(now).toISOString(),
        scheduledAt ? "scheduled" : "published", postizIds, now,
      )
      .run();
    return json({ ok: true, id: postId, postiz: res });
  } catch (e) {
    const message = (e as Error).message || "Erreur Postiz";
    await c.env.DB.prepare(
      `INSERT INTO posts (id, clip_id, project_id, provider, integration_id, integration_name, content, scheduled_at, status, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'error', ?, ?)`,
    )
      .bind(postId, clip.id, clip.projectId, null, integrationId, null, content, scheduledAt, message.slice(0, 500), now)
      .run();
    return error(message, 502);
  }
});

app.get("/api/posts", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT po.*, c.title AS clip_title, c.cover_url AS clip_cover
     FROM posts po LEFT JOIN clips c ON c.id = po.clip_id
     ORDER BY po.created_at DESC LIMIT 60`,
  ).all<Row>();
  const posts: ScheduledPost[] = (results || []).map((r) => ({
    id: String(r.id),
    clipId: r.clip_id ? String(r.clip_id) : null,
    projectId: r.project_id ? String(r.project_id) : null,
    provider: r.provider ? String(r.provider) : null,
    integrationId: r.integration_id ? String(r.integration_id) : null,
    integrationName: r.integration_name ? String(r.integration_name) : null,
    content: String(r.content ?? ""),
    scheduledAt: r.scheduled_at ? String(r.scheduled_at) : null,
    status: String(r.status ?? "scheduled"),
    postizPostId: r.postiz_post_id ? String(r.postiz_post_id) : null,
    error: r.error ? String(r.error) : null,
    createdAt: Number(r.created_at ?? 0),
    clipTitle: r.clip_title ? String(r.clip_title) : null,
    clipCover: r.clip_cover ? String(r.clip_cover) : null,
  }));
  return json({ posts });
});

app.get("/api/status", async (c) => {
  const env = c.env;
  await maybeWatchdog(env);
  const s = await getSettings(env);
  const counts = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM projects) AS projects,
            (SELECT COUNT(*) FROM clips WHERE video_url IS NOT NULL) AS clips,
            (SELECT COUNT(*) FROM posts) AS posts`,
  ).first<{ projects: number; clips: number; posts: number }>();
  const engine = engineState(s);
  const info: StatusInfo = {
    appName: env.APP_NAME,
    appUrl: env.APP_URL,
    runner: {
      online: engine.runnerOnline,
      lastSeen: engine.lastSeen,
      mode: engine.mode,
      cloudOnline: engine.cloudOnline,
    },
    postiz: {
      configured: Boolean(s.postiz_key),
      base: postizBaseFromSettings(s),
      channels: channelsFromSettings(s),
    },
    github: { dispatchConfigured: Boolean(env.GITHUB_DISPATCH_TOKEN), repo: env.GITHUB_REPO || "SuccessNFB/clip-and-go" },
    watchdog: {
      lastRun: s.watchdog_last_run ? Number(s.watchdog_last_run) : null,
      lastDispatch: s.watchdog_last_dispatch ? Number(s.watchdog_last_dispatch) : null,
      lastStatus: safeJsonParse<Record<string, unknown> | null>(s.watchdog_last_status, null),
    },
    storage: "github-releases",
    limits: {
      maxUploadMb: int(env.MAX_UPLOAD_MB, 400, 10, 2000),
      chunkMb: int(env.CHUNK_MB, 4, 1, 20),
      maxSourceMin: int(env.MAX_SOURCE_MIN, 45, 5, 180),
    },
    stats: { projects: Number(counts?.projects ?? 0), clips: Number(counts?.clips ?? 0), posts: Number(counts?.posts ?? 0) },
  };
  return json(info);
});

app.post("/api/dispatch", async (c) => {
  const res = await triggerRunner(c.env);
  return json(res, res.ok ? 200 : 502);
});

// ---------------------------------------------------------------------------
// Runner interne (Bearer RUNNER_SECRET) — moteur cloud : sandbox Vercel
// ---------------------------------------------------------------------------

app.use("/api/runner/*", async (c, next) => {
  const auth = c.req.header("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  const okCloud = Boolean(c.env.RUNNER_SECRET) && (await safeEqual(token, c.env.RUNNER_SECRET as string));
  if (!token || !okCloud) {
    return error("Runner non autorisé.", 401);
  }
  await next();
});

// Campagnes (studio + routes runner /api/runner/campaigns/*), protégées par les middlewares ci-dessus.
registerCampaignRoutes(app, { triggerRunner, activeStatuses: ACTIVE_STATUSES });

async function runnerProject(env: Bindings, id: string): Promise<Row | null> {
  return env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
}

/** Brief de la campagne liée à un projet runner (stockage privé Neon), ou null. */
async function campaignBriefForProject(env: Bindings, row: Row): Promise<Record<string, unknown> | null> {
  if (row.source_type !== "campaign" || !row.campaign_id) return null;
  const camp = await env.DB.prepare("SELECT brief FROM campaigns WHERE id = ?")
    .bind(String(row.campaign_id))
    .first<Row>();
  const brief = safeJsonParse<Record<string, unknown> | null>(camp?.brief, null);
  return brief && typeof brief === "object" ? brief : null;
}

// Cookies YouTube enregistrés depuis le studio (Accueil) : lus uniquement par le runner cloud.
app.get("/api/runner/yt-cookies", async (c) => {
  const s = await getSettings(c.env);
  return json({ ytCookiesB64: s.yt_cookies_b64 || "" });
});

app.get("/api/runner/ping", async (c) => {
  const now = nowMs();
  // Heartbeat du moteur cloud (sandbox Vercel) : le watchdog sait qu'un worker est vivant.
  await setSetting(c.env, "cloud_runner_last_seen", String(now));
  await setSetting(c.env, "runner_last_seen", String(now));
  await setSetting(c.env, "runner_mode", "cloud");
  const counts = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status = 'queued' ").first<{ n: number }>();
  return json({ ok: true, now, mode: "cloud", queued: Number(counts?.n ?? 0) });
});

// Passage manuel du watchdog (même logique que le cron Vercel et le watchdog paresseux).
app.post("/api/runner/watchdog", async (c) => json(await runWatchdog(c.env)));

// Fin de file côté worker : heartbeat remis à zéro, puis sandbox stoppée (snapshot automatique).
app.post("/api/runner/sleep", async (c) => {
  await setSetting(c.env, "cloud_runner_last_seen", "0").catch(() => undefined);
  const stop = stopSandbox(c.env, c.env.RENDER_SANDBOX_NAME || undefined).catch(() => false);
  // L'arrêt (snapshot) prend environ 5 à 10 s : on attend la fin pour ne pas geler la fonction
  // avant que la sandbox soit réellement arrêtée. Le worker patiente 75 s de son côté.
  const stopped = await Promise.race([
    stop,
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 90000)),
  ]);
  if (!stopped) console.warn("sleep : sandbox non arrêtée dans le délai");
  return json({ ok: true, stopped });
});

app.post("/api/runner/claim", async (c) => {
  const env = c.env;
  const now = nowMs();
  const lease = now + 30 * 60 * 1000;
  // Projets bloqués (runner mort) : remis en file, ou en erreur après 3 interruptions.
  const engine = engineState(await getSettings(env), now);
  await requeueStaleProjects(env, now, engine.runnerOnline);
  const res = await env.DB.prepare(
    `UPDATE projects SET status='claimed', stage='Moteur connecté', progress=3, lease_until=?, attempts=attempts+1, updated_at=?
     WHERE id = (SELECT id FROM projects WHERE status='queued' ORDER BY created_at ASC LIMIT 1) AND status='queued'
     RETURNING *`,
  )
    .bind(lease, now)
    .run();
  const row = (res as unknown as { results?: Row[] }).results?.[0];
  if (!row) return c.body(null, 204);
  const project = mapProject(row, true);
  let campaign: { id: string; slug: string; name: string } | null = null;
  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await env.DB.prepare("SELECT id, slug, name FROM campaigns WHERE id = ?")
      .bind(String(row.campaign_id))
      .first<Row>();
    if (camp) campaign = { id: String(camp.id), slug: String(camp.slug), name: String(camp.name) };
  }
  return json({
    project: {
      ...project,
      campaign,
      upload: project.sourceType === "upload" ? { chunks: Number(row.chunk_count ?? 0), fileSize: Number(row.file_size ?? 0) } : null,
    },
  });
});

app.get("/api/runner/projects/:id/source", async (c) => {
  const id = c.req.param("id");
  const index = int(c.req.query("chunk"), 0, 0, 100);
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const data = (await c.env.UPLOADS.get(`up/${id}/${index}`, "arrayBuffer")) as ArrayBuffer | null;
  if (!data) return error("Morceau source introuvable.", 404);
  return new Response(data, {
    status: 200,
    headers: { "content-type": "application/octet-stream", "content-length": String(data.byteLength) },
  });
});

app.post("/api/runner/projects/:id/progress", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const allowed = ["downloading", "transcribing", "analyzing", "rendering"];
  const status = allowed.includes(str(body.status)) ? str(body.status) : null;
  const progress = clamp(int(body.progress, Number(row.progress ?? 0), 0, 99), 0, 99);
  const stage = str(body.stage, String(row.stage ?? "")).slice(0, 160);
  const leaseSec = int(body.leaseSec, 1200, 60, 3600);
  const now = nowMs();
  await c.env.DB.prepare(
    `UPDATE projects SET status = COALESCE(?, status), progress = ?, stage = ?, lease_until = ?,
       duration_sec = COALESCE(?, duration_sec), updated_at = ? WHERE id = ?`,
  )
    .bind(status, progress, stage, now + leaseSec * 1000, body.durationSec != null ? Number(body.durationSec) : null, now, id)
    .run();
  return json({ ok: true });
});

app.post("/api/runner/projects/:id/transcribe", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const project = mapProject(row);
  const offset = Math.max(0, parseFloat(c.req.query("offset") || "0") || 0);
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength < 200) return error("Audio vide.", 400);
  const now = nowMs();
  await env.DB.prepare("UPDATE projects SET status='transcribing', lease_until=?, updated_at=? WHERE id=?")
    .bind(now + 20 * 60 * 1000, now, id)
    .run();
  try {
    const t = await transcribeAudio(env, buf, project.language);
    const words = t.words.map((w) => ({ w: w.w, s: round(w.s + offset, 3), e: round(w.e + offset, 3) }));
    const segments = t.segments.map((s) => ({ s: round(s.s + offset, 3), e: round(s.e + offset, 3), text: s.text }));
    return json({ text: t.text, words, segments });
  } catch (e) {
    return error((e as Error).message || "Transcription impossible", 502);
  }
});

app.post("/api/runner/projects/:id/tts", async (c) => {
  // Voix-off IA (optionnelle) : refusée côté Worker pour une campagne stricte ou « Sans voix-off ».
  const id = c.req.param("id");
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const brief = await campaignBriefForProject(c.env, row);
  if (brief && (isStrictBrief(brief) || brief.voiceover === false)) {
    return error("Voix-off IA désactivée pour cette campagne (campagne stricte ou Sans voix-off).", 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { text?: string; lang?: string };
  const text = str(body.text).replace(/\s+/g, " ").trim().slice(0, 240);
  if (text.length < 2) return error("Texte de voix-off vide.", 400);
  const lang = str(body.lang, "fr").slice(0, 2).toLowerCase();
  const model = lang === "es" ? "@cf/deepgram/aura-2-es" : lang === "en" ? "@cf/deepgram/aura-2-en" : null;
  if (!model) return error(`Voix-off IA indisponible pour la langue « ${lang} » (anglais et espagnol uniquement).`, 422);
  const aiBinding = c.env.AI;
  if (!aiBinding) {
    return error("Voix-off IA indisponible : aucun modèle cloud n'est configuré (utilisez la voix originale du clip).", 503);
  }
  let out: unknown;
  try {
    // returnRawResponse : le binding renvoie une Response (corps MP3) au lieu d'un objet vide.
    const inputs = lang === "es" ? { text } : { text, speaker: "luna" };
    const aiRun = aiBinding.run.bind(aiBinding) as (
      m: string,
      i: Record<string, unknown>,
      o?: { returnRawResponse?: boolean },
    ) => Promise<unknown>;
    out = await aiRun(model, inputs, { returnRawResponse: true });
  } catch (e) {
    return error(`Voix-off IA indisponible : ${(e as Error).message}`, 502);
  }
  let bytes: Uint8Array | null = null;
  try {
    const stream = out && typeof (out as { getReader?: unknown }).getReader === "function" ? (out as ReadableStream<Uint8Array>) : null;
    if (out && typeof (out as { arrayBuffer?: unknown }).arrayBuffer === "function" && !stream) {
      bytes = new Uint8Array(await (out as Response).arrayBuffer());
    } else if (out instanceof ArrayBuffer) bytes = new Uint8Array(out);
    else if (out instanceof Uint8Array) bytes = out;
    else if (stream) {
      const reader = stream.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.length) {
          parts.push(value);
          total += value.length;
        }
      }
      bytes = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        bytes.set(p, off);
        off += p.length;
      }
    } else if (out && typeof (out as { audio?: unknown }).audio === "string") {
      bytes = base64ToBytes((out as { audio: string }).audio);
    }
  } catch {
    bytes = null;
  }
  if (!bytes || bytes.length < 500) return error("Voix-off IA : réponse vide du modèle.", 502);
  return json({ ok: true, model, mime: "audio/mpeg", audio: bytesToBase64(bytes) });
});

app.post("/api/runner/projects/:id/analyze", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const project = mapProject(row);
  const body = (await c.req.json().catch(() => ({}))) as {
    duration?: number;
    utterances?: Utterance[];
    append?: boolean;
    idxOffset?: number;
    brief?: Record<string, unknown> | null;
  };
  const duration = Number(body.duration || 0);
  const utterances = Array.isArray(body.utterances) ? body.utterances : [];
  const append = body.append === true;
  const idxOffset = int(body.idxOffset, 0, 0, 50);
  const briefRaw = body.brief && typeof body.brief === "object" ? body.brief : null;
  // Campagne stricte : le Worker relit le brief en base et force l'analyse extractive
  // (aucun appel LLM) même si le corps de la requête ne le demande pas.
  const dbBrief = await campaignBriefForProject(env, row);
  const strict = isStrictBrief(dbBrief) || briefRaw?.strict === true;
  const campaign = briefRaw
    ? {
        strict,
        name: str(briefRaw.name).slice(0, 90) || undefined,
        notes: str(briefRaw.notes).replace(/\s+/g, " ").trim().slice(0, 2000) || undefined,
        cpm: briefRaw.cpm != null && Number.isFinite(Number(briefRaw.cpm)) ? Number(briefRaw.cpm) : null,
        geo: Array.isArray(briefRaw.geo) ? briefRaw.geo.map((x) => String(x).slice(0, 24)).slice(0, 12) : [],
        tags: Array.isArray(briefRaw.tags) ? briefRaw.tags.map((x) => String(x).slice(0, 40)).slice(0, 15) : [],
        forbidden: Array.isArray(briefRaw.forbidden) ? briefRaw.forbidden.map((x) => String(x).slice(0, 140)).slice(0, 20) : [],
        accounts: Array.isArray(briefRaw.accounts)
          ? briefRaw.accounts
              .map((a) => ({ network: str((a as Row)?.network).slice(0, 24), handle: str((a as Row)?.handle).slice(0, 60) }))
              .filter((a) => a.handle)
              .slice(0, 12)
          : [],
      }
    : null;
  const clean = utterances
    .filter((u) => u && typeof u.text === "string" && Number.isFinite(Number(u.s)) && Number.isFinite(Number(u.e)))
    .map((u) => ({ s: Math.max(0, Number(u.s)), e: Math.max(0, Number(u.e)), text: String(u.text).slice(0, 2000) }))
    .slice(0, 3000);
  if (!clean.length) return error("Transcription vide.", 400);
  const now = nowMs();
  await env.DB.prepare(
    "UPDATE projects SET status='analyzing', duration_sec=?, transcript=?, lease_until=?, updated_at=? WHERE id=?",
  )
    .bind(duration || null, JSON.stringify(clean.slice(0, 1500)), now + 15 * 60 * 1000, now, id)
    .run();
  try {
    const { clips, source, strict: strictApplied } = await analyzeClips(env, {
      utterances: clean,
      duration: duration || clean[clean.length - 1].e,
      clipCount: project.clipCount,
      minDur: project.minDur,
      maxDur: project.maxDur,
      platform: project.platform,
      language: project.language,
      videoTitle: project.title,
      campaign,
      strict,
    });
    const created = nowMs();
    const stmts: D1Prepared[] = append ? [] : [env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(id)];
    const outClips: Clip[] = [];
    clips.forEach((cl, i) => {
      const clipId = newId("clip");
      const idx = idxOffset + i;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO clips (id, project_id, idx, title, hook, description, caption, hashtags, quote, reason,
             start_sec, end_sec, score, scores, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          clipId, id, idx, cl.title, cl.hook, cl.description, cl.caption, JSON.stringify(cl.hashtags), cl.quote, cl.reason,
          cl.startSec, cl.endSec, cl.score, JSON.stringify(cl.scores), created + idx,
        ),
      );
      outClips.push(clipRowToClip(clipId, id, idx, cl, created + idx));
    });
    await env.DB.batch(stmts);
    return json({ clips: outClips, source, strict: strictApplied, count: outClips.length });
  } catch (e) {
    return error((e as Error).message || "Analyse impossible", 502);
  }
});

function clipRowToClip(clipId: string, projectId: string, idx: number, cl: AnalyzedClip, createdAt: number): Clip {
  return {
    id: clipId,
    projectId,
    idx,
    title: cl.title,
    hook: cl.hook,
    description: cl.description,
    caption: cl.caption,
    hashtags: cl.hashtags,
    quote: cl.quote,
    reason: cl.reason,
    startSec: cl.startSec,
    endSec: cl.endSec,
    score: cl.score,
    scores: cl.scores,
    videoUrl: null,
    coverUrl: null,
    renderEngine: null,
    width: null,
    height: null,
    durationSec: cl.durationSec,
    sizeBytes: null,
    createdAt,
  };
}

app.post("/api/runner/projects/:id/complete", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    clips?: {
      idx?: number;
      videoUrl?: string;
      coverUrl?: string;
      renderEngine?: string;
      width?: number;
      height?: number;
      durationSec?: number;
      sizeBytes?: number;
      title?: string;
      hook?: string;
      description?: string;
      caption?: string;
      hashtags?: unknown;
      quote?: string | null;
      reason?: string | null;
      startSec?: number;
      endSec?: number;
      score?: number;
    }[];
    durationSec?: number;
    meta?: Record<string, unknown>;
  };
  const rendered = Array.isArray(body.clips) ? body.clips : [];
  const now = nowMs();
  const stmts: D1Prepared[] = [];
  let count = 0;
  // Les clips issus de l'analyse ont déjà leur ligne ; upsert pour les autres chemins
  // sont créés ici pour apparaître dans le projet et la bibliothèque.
  const { results: existingClipRows } = await env.DB.prepare("SELECT id, idx FROM clips WHERE project_id = ?")
    .bind(id)
    .all<Row>();
  const existingByIdx = new Map((existingClipRows || []).map((r) => [Number(r.idx ?? 0), String(r.id)]));
  for (const cl of rendered) {
    const idx = int(cl.idx, -1, -1, 50);
    const videoUrl = str(cl.videoUrl);
    const coverUrl = str(cl.coverUrl);
    if (idx < 0 || !/^https:\/\//i.test(videoUrl)) continue;
    const engine = str(cl.renderEngine, "remotion");
    const width = cl.width != null ? Number(cl.width) : null;
    const height = cl.height != null ? Number(cl.height) : null;
    const durationSec = cl.durationSec != null ? Number(cl.durationSec) : null;
    const sizeBytes = cl.sizeBytes != null ? Number(cl.sizeBytes) : null;
    const cover = /^https:\/\//i.test(coverUrl) ? coverUrl : null;
    if (existingByIdx.has(idx)) {
      stmts.push(
        env.DB.prepare(
          `UPDATE clips SET video_url=?, cover_url=?, render_engine=?, width=?, height=?, duration_sec=?, size_bytes=?
           WHERE project_id=? AND idx=?`,
        ).bind(videoUrl, cover, engine, width, height, durationSec, sizeBytes, id, idx),
      );
    } else {
      const title = str(cl.title).slice(0, 200) || str(cl.hook).slice(0, 200) || "Clip";
      const hashtags = Array.isArray(cl.hashtags) ? cl.hashtags.map((h) => String(h).slice(0, 60)).slice(0, 30) : [];
      stmts.push(
        env.DB.prepare(
          `INSERT INTO clips (id, project_id, idx, title, hook, description, caption, hashtags, quote, reason,
             start_sec, end_sec, score, scores, video_url, cover_url, render_engine, width, height, duration_sec, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          newId("clip"), id, idx, title,
          str(cl.hook).slice(0, 300) || title,
          str(cl.description).slice(0, 1000) || null,
          str(cl.caption).slice(0, 2000) || null,
          JSON.stringify(hashtags),
          str(cl.quote).slice(0, 500) || null,
          str(cl.reason).slice(0, 500) || null,
          cl.startSec != null && Number.isFinite(Number(cl.startSec)) ? Number(cl.startSec) : 0,
          cl.endSec != null && Number.isFinite(Number(cl.endSec)) ? Number(cl.endSec) : (durationSec ?? 0),
          cl.score != null && Number.isFinite(Number(cl.score)) ? Math.round(Number(cl.score)) : 0,
          videoUrl, cover, engine, width, height, durationSec, sizeBytes, now + idx,
        ),
      );
      existingByIdx.set(idx, "new");
    }
    count++;
  }
  if (!count) return error("Aucun clip valide à enregistrer.", 400);
  stmts.push(
    env.DB.prepare(
      "UPDATE projects SET status='done', progress=100, stage='Clips prêts', error=NULL, lease_until=NULL, duration_sec=COALESCE(?, duration_sec), updated_at=? WHERE id=?",
    ).bind(body.durationSec != null ? Number(body.durationSec) : null, now, id),
  );
  await env.DB.batch(stmts);
  await cleanupUploads(env, id, Number(row.chunk_count ?? 0));

  // Projet de campagne : statut de la campagne + manifeste en stockage privé (manifest/<projet>).
  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first<Row>();
    if (camp) {
      const slug = String(camp.slug);
      await env.DB.prepare("UPDATE campaigns SET status='done', error=NULL, updated_at=? WHERE id=?").bind(now, String(camp.id)).run();
      const brief = safeJsonParse<Record<string, unknown>>(camp.brief, {});
      const strictBrief = isStrictBrief(brief);
      const { results: clipRows } = await env.DB.prepare("SELECT * FROM clips WHERE project_id = ? AND video_url IS NOT NULL ORDER BY idx ASC")
        .bind(id)
        .all<Row>();
      const manifest = {
        campaign: { slug, name: String(camp.name) },
        projectId: id,
        generatedAt: new Date(now).toISOString(),
        source: { brief: "brief.json", raw: "raw/" },
        brief: {
          strict: strictBrief,
          voiceover: strictBrief ? false : brief.voiceover !== false,
          platform: brief.platform,
          style: brief.style,
          engine: brief.engine,
          clipCount: brief.clipCount,
          sfx: brief.sfx !== false,
          cutSilences: brief.cutSilences !== false,
          music: brief.music || "",
        },
        render: body.meta && typeof body.meta === "object" ? body.meta : {},
        clips: (clipRows || []).map((cl) => ({
          idx: Number(cl.idx ?? 0),
          title: String(cl.title ?? ""),
          hook: String(cl.hook ?? ""),
          durationSec: cl.duration_sec != null ? Number(cl.duration_sec) : null,
          score: Number(cl.score ?? 0),
          renderEngine: cl.render_engine ? String(cl.render_engine) : null,
          videoUrl: String(cl.video_url),
          coverUrl: cl.cover_url ? String(cl.cover_url) : null,
        })),
      };
      try {
        await env.UPLOADS.put(`manifest/${id}`, `${JSON.stringify(manifest, null, 2)}\n`);
      } catch (e) {
        // Les clips sont publiés et la campagne reste « prête » : on journalise seulement l'échec du manifeste.
        console.error(`manifeste privé manifest/${id} non écrit : ${(e as Error)?.message || e}`);
      }
    }
  }
  return json({ ok: true, clips: count });
});

app.post("/api/runner/projects/:id/fail", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as { error?: string };
  const message = str(body.error, "Le rendu a échoué.").slice(0, 600);
  const now = nowMs();
  const failStmts: D1Prepared[] = [
    env.DB.prepare("DELETE FROM clips WHERE project_id = ? AND video_url IS NULL").bind(id),
    env.DB.prepare("UPDATE projects SET status='error', stage='Erreur', error=?, lease_until=NULL, updated_at=? WHERE id=?")
      .bind(message, now, id),
  ];
  if (row.source_type === "campaign" && row.campaign_id) {
    failStmts.push(
      env.DB.prepare("UPDATE campaigns SET status='error', error=?, updated_at=? WHERE id=?").bind(message, now, String(row.campaign_id)),
    );
  }
  await env.DB.batch(failStmts);
  // Les morceaux importés sont conservés pour permettre une relance (TTL stockage 7 jours,
  // nettoyage immédiat à la fin du projet ou à sa suppression).
  return json({ ok: true });
});

// ---------------------------------------------------------------------------
// Fallback
// ---------------------------------------------------------------------------

app.notFound(async (c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/")) return error("Route introuvable.", 404);
  if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  return error("Route introuvable.", 404);
});

app.onError((err, c) => {
  console.error("worker error", err);
  return error(`Erreur interne : ${err.message || "inconnue"}`, 500);
});

export { app };

export default {
  // Neon (PostgreSQL) porte la base de données et le stockage privé des médias quand
  // NEON_DATABASE_URL est configuré ; sinon les bindings D1/KV restent un secours.
  fetch: (request: Request, env: Bindings, ctx: unknown) => app.fetch(request, withNeon(env), ctx as never),
  scheduled: (_event: unknown, env: Bindings, ctx: { waitUntil(promise: Promise<unknown>): void }) => {
    // Conservé pour les tests et un éventuel déploiement hors Vercel (sur Vercel : /api/cron/watchdog).
    ctx.waitUntil(
      maybeWatchdog(withNeon(env), 0).catch((e) => {
        console.error("watchdog error", e);
      }),
    );
  },
};
