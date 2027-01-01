// CLIP & GO by SuccessNFB — API (Hono) déployée en fonction Vercel (api/index.js, emballé depuis server/vercel.ts).
// Le rendu vidéo tourne dans le cloud GitHub Actions (sandboxRunner.ts, runner/worker.mjs).

import { Hono } from "hono";
import type {
  AgentChatInput,
  AgentConversationState,
  AgentPlanInput,
  Campaign,
  CampaignBrief,
  CampaignStatus,
  Clip,
  ClipMontageOptions,
  ClipScores,
  ClipWithProject,
  EngineId,
  PlatformId,
  Project,
  ProjectOptions,
  TypographyId,
  AgentStreamEvent,
  StatusInfo,
  StyleId,
  Utterance,
} from "../shared/types";
import { DEFAULT_OPTIONS, isStrictBrief } from "../shared/types";
import {
  analyzeClips,
  transcribeAudio,
  type AnalyzedClip,
} from "./ai";
import { buildAgentPlan } from "./agent";
import { runAgentChat, runAgentStream } from "./agentChat";
import { clearAgentMemory, getAgentMemory } from "./memory";
import { getAgentInsights, insightsText, recordAgentFeedback, recordAgentLaunch } from "./learning";
import { COPYOS_AGENT, copyosRewrite } from "./copyos";
import { buildProjectAssembly } from "./assembly";
import { planClipAssist } from "./assist";
import { sendClipToTelegram } from "./telegram";
import { registerBriefPdfRoutes } from "./briefPdf";
import {
  attachClipEdit,
  claimNextClipJob,
  completeClipJob,
  describeClipEdit,
  failClipJob,
  normalizeClipEditInput,
  queueClipEdit,
  readClipSourceInfo,
  updateClipJobProgress,
} from "./clipEdits";
import type { Bindings, Row } from "./env";
import { withNeon, withWorkspace, type Workspace } from "./neon";
import { createCampaignGeneration, parseGenerateOverrides, registerCampaignRoutes } from "./campaigns";
import { pickOpuscarDa } from "./opuscar";
import { opuscarBySlug } from "../shared/opuscar";
import { proxiedMediaUrl, registerMediaRoutes } from "./media";
import { capitalizeCopy } from "../lib/copyText";
import { activeSandboxName, restartInFreshSandbox, stopSandbox, triggerRunner } from "./sandboxRunner";
import { ACTIVE_STATUSES, MAX_ACTIVE_PROJECTS } from "./constants";
import {
  chainAfterSleep,
  flushDigestIfIdle,
  notifyAutomationFailure,
  recordCampaignCompletion,
  registerAutomationRoutes,
} from "./automation";
import { engineState } from "./engine";
import { automationQualityMin, deleteSetting, getSettings, setSetting } from "./settings";
import {
  campaignClippedKey,
  checkpointKey,
  deleteProjectCheckpoint,
  getCampaignClipped,
  getProjectCheckpoint,
  sanitizeCheckpoint,
} from "./checkpoint";
import { MAX_AUTO_ATTEMPTS, maybeWatchdog, queuedProjectInfo, requeueStaleProjects, runWatchdog } from "./watchdog";
import { applyProjectLive, readProjectLive, recordProjectLiveEvent, type LivePatchInput } from "./live";
import { createConversation, deleteConversation, getConversation, listConversations, updateConversation } from "./conversations";
export type { Bindings } from "./env";
import {
  checkPassword,
  clearSessionCookie,
  createSessionCookie,
  sessionRole,
  type SessionRole,
} from "./auth";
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
    sourceType: r.source_type === "campaign" ? "campaign" : "url",
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    sourceUrl: r.source_url ? String(r.source_url) : null,
    platform: (PLATFORMS.includes(r.platform as PlatformId) ? r.platform : "tiktok") as PlatformId,
    style: (STYLES.includes(r.style as StyleId) ? r.style : "neon") as StyleId,
    language: String(r.language ?? "auto"),
    clipCount: Number(r.clip_count ?? 0),
    minDur: Number(r.min_dur ?? 15),
    maxDur: Number(r.max_dur ?? 60),
    engine: (ENGINES.includes(r.engine as EngineId) ? r.engine : "hyperframes") as EngineId,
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

/** Ajoute les réglages de montage + l'état de re-rendu (table settings) à une liste de clips. */
async function withClipEdits(env: Bindings, clips: Clip[]): Promise<Clip[]> {
  const settings = await getSettings(env);
  return clips.map((clip) => attachClipEdit(clip, settings));
}

async function clipWithEdit(env: Bindings, row: Row): Promise<Clip> {
  return attachClipEdit(mapClip(row, env), await getSettings(env));
}

function mapClip(r: Row, env?: Bindings): Clip {
  const scores = safeJsonParse<ClipScores>(r.scores, {});
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    idx: Number(r.idx ?? 0),
    title: capitalizeCopy(String(r.title ?? "")),
    hook: capitalizeCopy(String(r.hook ?? "")),
    description: capitalizeCopy(String(r.description ?? "")),
    caption: capitalizeCopy(String(r.caption ?? "")),
    hashtags: safeJsonParse<string[]>(r.hashtags, []),
    quote: capitalizeCopy(String(r.quote ?? "")),
    reason: capitalizeCopy(String(r.reason ?? "")),
    startSec: Number(r.start_sec ?? 0),
    endSec: Number(r.end_sec ?? 0),
    score: Number(r.score ?? 0),
    scores,
    videoUrl: proxiedMediaUrl(env, r.video_url ? String(r.video_url) : null),
    coverUrl: proxiedMediaUrl(env, r.cover_url ? String(r.cover_url) : null),
    renderEngine: r.render_engine ? String(r.render_engine) : null,
    width: r.width != null ? Number(r.width) : null,
    height: r.height != null ? Number(r.height) : null,
    durationSec: r.duration_sec != null ? Number(r.duration_sec) : null,
    sizeBytes: r.size_bytes != null ? Number(r.size_bytes) : null,
    createdAt: Number(r.created_at ?? 0),
  };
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

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

app.use("/api/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (
    path === "/api/media" ||
    path.startsWith("/api/runner/") ||
    path.startsWith("/api/auth/") ||
    path.startsWith("/api/cron/")
  ) {
    await next();
    return;
  }
  const role = await sessionRole(c.req.raw, c.env.SESSION_SECRET);
  if (!role) {
    return error("Session expirée. Reconnectez-vous au studio.", 401);
  }
  // Espace ami : toutes les requêtes de la session lisent et écrivent dans son schéma isolé.
  if (role === "friend") {
    const scoped = await withWorkspace(c.env, "friend");
    if (!scoped) return error("L'espace ami n'est pas disponible pour le moment.", 503);
    c.env = scoped;
  }
  await next();
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

// Cron Vercel quotidien (filet de sécurité) : même logique que le watchdog paresseux.
app.get("/api/cron/watchdog", async (c) => {
  const secret = c.env.CRON_SECRET;
  const auth = c.req.header("authorization") || "";
  // Vercel ajoute automatiquement « Authorization: Bearer $CRON_SECRET » à ses crons.
  if (secret && auth !== `Bearer ${secret}`) return error("Non autorisé.", 401);
  return json(await runWatchdog(c.env));
});

app.post("/api/auth/login", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { password?: string };
  const password = str(body.password);
  if (!c.env.STUDIO_PASSWORD || !c.env.SESSION_SECRET) {
    return error("Le studio n'est pas encore configuré (mot de passe manquant).", 503);
  }
  // Code principal = propriétaire (tout le studio) ; second code = ami (espace séparé et isolé).
  const isOwner = password ? await checkPassword(password, c.env.STUDIO_PASSWORD) : false;
  const isFriend = !isOwner && password ? await checkPassword(password, c.env.STUDIO_FRIEND_PASSWORD) : false;
  const role: SessionRole | null = isOwner ? "owner" : isFriend ? "friend" : null;
  if (!role) {
    await new Promise((r) => setTimeout(r, 450));
    return error("Code d'accès incorrect.", 401);
  }
  const cookie = await createSessionCookie(c.env.SESSION_SECRET, new URL(c.req.url).protocol === "https:", role);
  const res = json({ ok: true });
  res.headers.set("set-cookie", cookie);
  return res;
});

app.post("/api/auth/logout", async (c) => {
  const res = json({ ok: true });
  res.headers.set("set-cookie", clearSessionCookie(new URL(c.req.url).protocol === "https:"));
  return res;
});

app.get("/api/auth/me", async (c) => {
  const role = await sessionRole(c.req.raw, c.env.SESSION_SECRET);
  return json({ authed: role !== null, role, appName: c.env.APP_NAME });
});

// Extraction du texte des briefs PDF (envoi par morceaux, lecture pdf.js côté serveur).
registerBriefPdfRoutes(app);

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

app.get("/api/projects", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM clips c WHERE c.project_id = p.id AND c.video_url IS NOT NULL) AS clips_count
     FROM projects p ORDER BY p.created_at DESC LIMIT 60`,
  ).all<Row>();
  return json({ projects: (results || []).map((r) => mapProject(r)) });
});

app.post("/api/projects", async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Requête invalide.");
  const env = c.env;
  const id = newId("prj");
  const now = nowMs();

  // Limite de projets actifs pour ne pas saturer le moteur (plusieurs campagnes en parallèle).
  const active = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${ACTIVE_STATUSES.map(() => "?").join(",")})`,
  )
    .bind(...ACTIVE_STATUSES)
    .first<{ n: number }>();
  if (Number(active?.n ?? 0) >= MAX_ACTIVE_PROJECTS) {
    return error(
      `${MAX_ACTIVE_PROJECTS} projets sont déjà en file. Attendez qu'ils se terminent avant d'en lancer un nouveau.`,
      429,
    );
  }

  const platform = (PLATFORMS.includes(body.platform as PlatformId) ? body.platform : "tiktok") as PlatformId;
  const style = (STYLES.includes(body.style as StyleId) ? body.style : "neon") as StyleId;
  const engine = (ENGINES.includes(body.engine as EngineId) ? body.engine : "hyperframes") as EngineId;
  const language = /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(str(body.language, "auto")) ? str(body.language, "auto").toLowerCase() : "auto";
  const clipCount = int(body.clipCount, 0, 0, 10000);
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
  // Seuil qualité global (réglage de l'agent automatique, 90 par défaut) : seuls les clips au-dessus sont gardés.
  const projectQualityMin = int(rawOptions.qualityMin, automationQualityMin(await getSettings(env)), 0, 100);
  if (projectQualityMin > 0) options.qualityMin = projectQualityMin;

  let title = str(body.title).trim().slice(0, 110);
  const sourceUrl = str(body.sourceUrl).trim();
  if (!/^https?:\/\/[^\s]+$/i.test(sourceUrl) || sourceUrl.length > 1200) {
    return error("Collez un lien vidéo valide (YouTube, TikTok, Instagram, ou un lien .mp4).");
  }
  try {
    if (!title) title = new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {
    return error("Lien invalide.");
  }
  if (!title) title = "Projet sans titre";

  await env.DB.prepare(
    `INSERT INTO projects (id, title, source_type, source_url, file_name, file_size, chunk_count, platform, style, language,
      clip_count, min_dur, max_dur, engine, options, status, progress, stage, created_at, updated_at)
     VALUES (?, ?, 'url', ?, NULL, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, 'En file d’attente', ?, ?)`,
  )
    .bind(
      id, title, sourceUrl, platform, style, language,
      clipCount, minDur, maxDur, engine, JSON.stringify(options), now, now,
    )
    .run();

  await triggerRunner(env);

  const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  const project = mapProject(row || ({} as Row));
  return json({ project }, 201);
});

app.get("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  await maybeWatchdog(c.env);
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all<Row>();
  const clips = await withClipEdits(c.env, (results || []).map((r) => mapClip(r, c.env)));
  const project = mapProject(row, true);
  if (project.status === "queued") project.queue = await queuedProjectInfo(c.env, Date.now(), project.stage);
  // Conversation Clipio à l'origine du projet (bouton « Continuer avec Clipio » dans la session).
  try {
    const conv = await c.env.DB.prepare("SELECT id FROM agent_conversations WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1")
      .bind(id)
      .first<{ id?: string }>();
    if (conv?.id) project.conversationId = String(conv.id);
  } catch {
    // Table pas encore créée : aucun lien de conversation, la session reste intacte.
  }
  return json({ project, clips, live: await readProjectLive(c.env, id) });
});

// Montage d'un projet : découpage réel de chaque clip (rush, titre, B-rolls, CTA, musique).
app.get("/api/projects/:id/assembly", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all<Row>();
  const assembly = await buildProjectAssembly(c.env, row, results || []);
  return json({ assembly });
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

async function loadAgentCampaigns(env: Bindings): Promise<Campaign[]> {
  const { results } = await env.DB.prepare(
    `SELECT c.*,
      (SELECT COUNT(*) FROM campaign_files f WHERE f.campaign_id = c.id AND f.folder = 'raw' AND f.kind = 'video' AND f.status = 'ready') AS raw_videos
     FROM campaigns c ORDER BY c.created_at DESC LIMIT 60`,
  ).all<Row>();
  return (results || []).map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name ?? ""),
    status: (["draft", "generating", "done", "error"].includes(String(r.status)) ? String(r.status) : "draft") as CampaignStatus,
    error: r.error ? String(r.error) : null,
    generationId: r.generation_id ? String(r.generation_id) : null,
    folder: `campaigns/${String(r.slug)}`,
    rawVideos: r.raw_videos != null ? Number(r.raw_videos) : 0,
    brief: safeJsonParse<CampaignBrief | undefined>(r.brief, undefined),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  }));
}

// Agent Clipio conversationnel : cerveau LLM en streaming + mémoire persistante.
app.post("/api/agent/chat", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<AgentChatInput>;
  const campaigns = await loadAgentCampaigns(c.env);
  const response = await runAgentChat(
    c.env,
    { ...body, message: String(body.message ?? "") } as AgentChatInput,
    campaigns,
  );
  return json(response);
});

// Même conversation, mais la réponse arrive en temps réel (NDJSON : meta → delta* → done).
app.post("/api/agent/chat/stream", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<AgentChatInput>;
  const campaigns = await loadAgentCampaigns(c.env);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: AgentStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };
      try {
        await runAgentStream({
          env: c.env,
          body: { ...body, message: String(body.message ?? "") } as AgentChatInput,
          campaigns,
          emit: send,
        });
      } catch (e) {
        send({ type: "error", error: (e as Error)?.message || "L'agent n'a pas pu répondre." });
      } finally {
        if (!closed) {
          try {
            controller.close();
          } catch {
            // Flux déjà fermé par le client.
          }
        }
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
});

// Mémoire apprise par Clipio (préférences + faits) : consultation et oubli.
app.get("/api/agent/memory", async (c) => json({ memory: await getAgentMemory(c.env) }));
app.delete("/api/agent/memory", async (c) => json({ ok: true, memory: await clearAgentMemory(c.env) }));

// Apprentissage terrain de Clipio : lancements enregistrés et retours de performance.
app.get("/api/agent/insights", async (c) => json({ insights: await getAgentInsights(c.env) }));

// --- Conversations persistantes avec Clipio (reprises à tout moment) ---
app.get("/api/agent/conversations", async (c) => json({ conversations: await listConversations(c.env) }));

app.post("/api/agent/conversations", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const conversation = await createConversation(c.env, {
    ...(typeof body.title === "string" && body.title.trim() ? { title: body.title } : {}),
    ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
    ...(typeof body.campaignId === "string" ? { campaignId: body.campaignId } : {}),
  });
  return json({ conversation }, 201);
});

app.get("/api/agent/conversations/:cid", async (c) => {
  const data = await getConversation(c.env, c.req.param("cid"));
  if (!data) return error("Conversation introuvable.", 404);
  return json(data);
});

app.patch("/api/agent/conversations/:cid", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const conversation = await updateConversation(c.env, c.req.param("cid"), {
    ...(typeof body.title === "string" ? { title: body.title } : {}),
    ...(body.projectId === null || typeof body.projectId === "string" ? { projectId: body.projectId as string | null } : {}),
    ...(body.campaignId === null || typeof body.campaignId === "string" ? { campaignId: body.campaignId as string | null } : {}),
    ...(body.state !== undefined ? { state: (body.state as AgentConversationState | null) ?? null } : {}),
  });
  if (!conversation) return error("Conversation introuvable.", 404);
  return json({ conversation });
});

app.delete("/api/agent/conversations/:cid", async (c) => {
  const ok = await deleteConversation(c.env, c.req.param("cid"));
  if (!ok) return error("Conversation introuvable.", 404);
  return json({ ok: true });
});

app.post("/api/agent/launches", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const launch = await recordAgentLaunch(c.env, {
    projectId: typeof body.projectId === "string" ? body.projectId : null,
    campaignId: typeof body.campaignId === "string" ? body.campaignId : null,
    title: typeof body.title === "string" ? body.title : "",
    request: typeof body.request === "string" ? body.request : "",
    style: typeof body.style === "string" ? body.style : undefined,
    platform: typeof body.platform === "string" ? body.platform : undefined,
    minDur: Number(body.minDur),
    maxDur: Number(body.maxDur),
    brandName: typeof body.brandName === "string" ? body.brandName : undefined,
    brandCategory: typeof body.brandCategory === "string" ? body.brandCategory : undefined,
    sound: typeof body.sound === "string" ? body.sound : undefined,
  });
  // Lie le projet et la campagne à la conversation d'origine (reprise + bouton dans la session).
  const launchConvId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  if (launchConvId) {
    try {
      await updateConversation(c.env, launchConvId, {
        ...(launch.projectId ? { projectId: launch.projectId } : {}),
        ...(launch.campaignId ? { campaignId: launch.campaignId } : {}),
        touch: false,
      });
    } catch {
      // Lien facultatif : le lancement reste valide.
    }
  }
  return json({ ok: true, launch }, 201);
});

app.post("/api/agent/feedback", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const out = await recordAgentFeedback(c.env, {
    launchId: typeof body.launchId === "string" ? body.launchId : null,
    projectId: typeof body.projectId === "string" ? body.projectId : null,
    rating: typeof body.rating === "string" ? body.rating : undefined,
    note: typeof body.note === "string" ? body.note : undefined,
    views: body.views as number | string | null | undefined,
    sound: typeof body.sound === "string" ? body.sound : undefined,
  });
  if (!out.ok) return error("Retour invalide : indique si le clip a marché (top), moyen (ok) ou flop.", 400);
  return json({ ok: true, insights: out.insights });
});

// Agent Copyos : réécrit le copy (titre, accroche, description, légende, hashtags) anti-slop
// des clips d'un projet. Utilise le modèle configuré s'il existe, sinon le moteur extractif local.
app.get("/api/copyos", (c) => json({ ok: true, agent: COPYOS_AGENT }));

app.post("/api/projects/:id/recopy", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as { clipId?: string; seed?: number | string };
  const project = mapProject(row);
  let projectTranscript: Utterance[] | null = null;
  try {
    const rawTr = typeof row.transcript === "string" ? row.transcript : null;
    if (rawTr) {
      const parsed = JSON.parse(rawTr);
      if (Array.isArray(parsed)) projectTranscript = parsed as Utterance[];
    }
  } catch {
    projectTranscript = null;
  }
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all<Row>();
  const clips = await withClipEdits(c.env, (results || []).map((r) => mapClip(r, c.env)));
  if (!clips.length) return error("Aucun clip à réécrire pour ce projet.", 409);
  const seedNum = Number(body.seed);
  const seed = Number.isFinite(seedNum) ? Math.floor(seedNum) : Math.floor(nowMs() / 1000);
  const stmts: D1Prepared[] = [];
  const updated: Clip[] = [];
  const targets = clips.filter((clip) => !body.clipId || clip.id === body.clipId);
  if (!targets.length) return error("Clip introuvable dans ce projet.", 404);
  for (let i = 0; i < targets.length; i++) {
    const clip = targets[i];
    const copy = await copyosRewrite(c.env, {
      clip: { ...clip, startSec: clip.startSec, endSec: clip.endSec },
      project: { platform: project.platform, language: project.language, title: project.title },
      round: seed + i,
      transcript: projectTranscript,
    });
    stmts.push(
      c.env.DB.prepare("UPDATE clips SET title = ?, hook = ?, description = ?, caption = ?, hashtags = ?, reason = ? WHERE id = ?").bind(
        copy.title,
        copy.hook,
        copy.description,
        copy.caption,
        JSON.stringify(copy.hashtags),
        copy.reason,
        clip.id,
      ),
    );
    updated.push({ ...clip, title: copy.title, hook: copy.hook, description: copy.description, caption: copy.caption, hashtags: copy.hashtags, reason: copy.reason });
  }
  await c.env.DB.batch(stmts);
  return json({ ok: true, agent: COPYOS_AGENT, clips: updated, updated: updated.length });
});

app.delete("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const delStmts: D1Prepared[] = [
    c.env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(id),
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
  await c.env.UPLOADS.delete(`manifest/${id}`).catch(() => undefined);
  await deleteReleaseAssets(c.env, id);
  return json({ ok: true });
});

// Changer de style à volonté : relance un nouveau montage (nouveau projet, même source).
app.post("/api/projects/:id/restyle", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const parsed = parseGenerateOverrides({ style: body.style });
  if (!parsed.ok || !parsed.value.style) return error("Style visuel invalide.");
  const nextStyle = parsed.value.style;
  const project = mapProject(row);

  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await env.DB.prepare("SELECT * FROM campaigns WHERE id = ?")
      .bind(String(row.campaign_id))
      .first<Row>();
    if (!camp) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse<CampaignBrief | null>(camp.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    const out = await createCampaignGeneration(env, { triggerRunner, activeStatuses: ACTIVE_STATUSES }, camp, brief, {
      style: nextStyle,
      // Changer de style refait tous les talks (ce n'est pas une reprise « talks suivants »).
      regenerateAll: true,
      platform: project.platform,
      engine: project.engine,
      language: project.language,
      minDur: project.minDur,
      maxDur: project.maxDur,
      // Montage créé depuis un lien : on garde la même source pour le nouveau style.
      ...(project.sourceUrl && /^https?:\/\//i.test(project.sourceUrl) ? { sourceUrl: project.sourceUrl } : {}),
    });
    if (!out.ok) return error(out.error, out.status);
    const newRow = await runnerProject(env, out.pid);
    return json({ ok: true, project: mapProject(newRow || ({} as Row)) }, 201);
  }

  const active = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${ACTIVE_STATUSES.map(() => "?").join(",")})`,
  )
    .bind(...ACTIVE_STATUSES)
    .first<{ n: number }>();
  if (Number(active?.n ?? 0) >= MAX_ACTIVE_PROJECTS) {
    return error(
      `${MAX_ACTIVE_PROJECTS} projets sont déjà en file. Attendez qu'ils se terminent avant d'en lancer un nouveau.`,
      429,
    );
  }
  const pid = newId("prj");
  const now = nowMs();
  const sourceUrl = String(row.source_url ?? "");
  if (!/^https?:\/\/[^\s]+$/i.test(sourceUrl)) return error("Lien source introuvable pour relancer ce projet.", 400);
  const title = String(row.title ?? "Projet sans titre").slice(0, 110);
  const options = { ...DEFAULT_OPTIONS, ...safeJsonParse<Partial<Project["options"]>>(row.options, {}) };
  await env.DB.prepare(
    `INSERT INTO projects (id, title, source_type, source_url, file_name, file_size, chunk_count, platform, style, language,
      clip_count, min_dur, max_dur, engine, options, status, progress, stage, created_at, updated_at)
     VALUES (?, ?, 'url', ?, NULL, 0, 0, ?, ?, ?, 0, ?, ?, ?, ?, 'queued', 0, 'En file d’attente', ?, ?)`,
  )
    .bind(
      pid,
      title,
      sourceUrl,
      project.platform,
      nextStyle,
      project.language,
      project.minDur,
      project.maxDur,
      project.engine,
      JSON.stringify(options),
      now,
      now,
    )
    .run();
  await triggerRunner(env);
  const newRow = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(pid).first<Row>();
  return json({ ok: true, project: mapProject(newRow || ({} as Row)) }, 201);
});

app.post("/api/projects/:id/retry", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "error") return error("Ce projet n'est pas en erreur.", 409);
  // Campagne en pause : refuser la relance (le worker ne pourrait pas enregistrer de progression).
  if (row.source_type === "campaign" && row.campaign_id) {
    const campRow = await c.env.DB.prepare("SELECT brief FROM campaigns WHERE id = ?")
      .bind(String(row.campaign_id))
      .first<Row>();
    const campBrief = safeJsonParse<Record<string, unknown>>(campRow?.brief, {});
    if (campBrief.paused === true) {
      return error("Campagne en pause : reprends la campagne avant de relancer la création.", 409);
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
  await triggerRunner(c.env);
  return json({ ok: true });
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
  const settings = await getSettings(c.env);
  const clips: ClipWithProject[] = (results || []).map((r) => ({
    ...attachClipEdit(mapClip(r, c.env), settings),
    projectTitle: String(r.project_title ?? ""),
    projectPlatform: r.project_platform as PlatformId,
  }));
  return json({ clips });
});

// Clips prêts d'une campagne, toutes générations confondues (affichés sur la page projet).
app.get("/api/campaigns/:id/clips", async (c) => {
  const id = c.req.param("id");
  const { results } = await c.env.DB.prepare(
    `SELECT cl.*, p.title AS project_title, p.platform AS project_platform
     FROM clips cl JOIN projects p ON p.id = cl.project_id
     WHERE p.campaign_id = ? AND cl.video_url IS NOT NULL ORDER BY p.created_at DESC, cl.idx ASC LIMIT 200`,
  )
    .bind(id)
    .all<Row>();
  const settings = await getSettings(c.env);
  const clips: ClipWithProject[] = (results || []).map((r) => ({
    ...attachClipEdit(mapClip(r, c.env), settings),
    projectTitle: String(r.project_title ?? ""),
    projectPlatform: r.project_platform as PlatformId,
  }));
  return json({ clips });
});

// Options de montage d'un clip : B-rolls du projet (aperçus lisibles) + DA Opuscar suggérée.
app.get("/api/clips/:id/options", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  const projectRow = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?")
    .bind(String(row.project_id ?? ""))
    .first<Row>();
  const settings = await getSettings(c.env);
  const clip = attachClipEdit(mapClip(row, c.env), settings);
  const campaignId = str(projectRow?.campaign_id).trim();
  const projectEngine: EngineId = (["hyperframes", "remotion", "ffmpeg"] as string[]).includes(String(projectRow?.engine))
    ? (String(projectRow?.engine) as EngineId)
    : "hyperframes";
  const projectTypo: TypographyId | null = (["display", "sans", "condensed", "editorial", "serif", "script"] as string[]).includes(
    String(projectRow?.typography),
  )
    ? (String(projectRow?.typography) as TypographyId)
    : null;
  const options: ClipMontageOptions = {
    brolls: [],
    da: { current: String(clip.edit?.da || ""), suggested: null, brief: null },
    hasCampaign: Boolean(campaignId),
    defaults: { engine: projectEngine, typography: projectTypo, burnedSubtitles: null },
  };
  if (campaignId) {
    const camp = await c.env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(campaignId).first<Row>();
    const brief = safeJsonParse<Record<string, unknown> | null>(camp?.brief, null) || {};
    const daBrief = typeof brief.da === "string" && opuscarBySlug(brief.da) ? brief.da : null;
    // Manifeste : DA réellement rendue (source unique), pool B-roll et rush source du clip.
    const pool = new Set<string>();
    let manifestDa: string | null = null;
    let sourceFile = "";
    let burnedSubtitles: boolean | null = null;
    try {
      const rawManifest = await c.env.UPLOADS.get(`manifest/${clip.projectId}`, "text");
      const manifest = safeJsonParse<Record<string, unknown> | null>(rawManifest, null);
      const render = (manifest?.render && typeof manifest.render === "object" ? manifest.render : {}) as Record<string, unknown>;
      const graphics = (render.graphics && typeof render.graphics === "object" ? render.graphics : {}) as Record<string, unknown>;
      if (typeof graphics.da === "string" && opuscarBySlug(graphics.da)) manifestDa = graphics.da;
      const mixing = (render.mixing && typeof render.mixing === "object" ? render.mixing : {}) as Record<string, unknown>;
      if (Array.isArray(mixing.broll)) for (const n of mixing.broll as unknown[]) pool.add(String(n));
      const byClip = Array.isArray(mixing.byClip) ? (mixing.byClip as Record<string, unknown>[]) : [];
      const mine = byClip.find((e) => Number(e?.idx) === clip.idx);
      if (mine?.sourceFile) sourceFile = String(mine.sourceFile);
      if (typeof mine?.burnedSubtitles === "boolean") burnedSubtitles = mine.burnedSubtitles;
    } catch {
      // Manifeste absent ou illisible : on continue avec le brief seul.
    }
    const suggested =
      manifestDa ||
      daBrief ||
      pickOpuscarDa([brief.name, brief.notes, brief.style, camp?.name, brief.tags, brief.brandKit].filter(Boolean).join(" ")) ||
      "swiss-motion";
    options.da = { current: String(clip.edit?.da || ""), suggested, brief: daBrief || manifestDa };
    const briefEngine = (["hyperframes", "remotion", "ffmpeg"] as string[]).includes(String(brief.engine))
      ? (String(brief.engine) as EngineId)
      : projectEngine;
    const briefTypo = (["display", "sans", "condensed", "editorial", "serif", "script"] as string[]).includes(String(brief.typography))
      ? (String(brief.typography) as TypographyId)
      : projectTypo;
    options.defaults = { engine: briefEngine, typography: briefTypo, burnedSubtitles };
    try {
      const mediaRoles = brief.mediaRoles && typeof brief.mediaRoles === "object" ? (brief.mediaRoles as Record<string, string>) : {};
      const driveFiles = brief.driveFiles && typeof brief.driveFiles === "object" ? (brief.driveFiles as Record<string, unknown>) : {};
      const BROLL_RE =
        /(?:^|[^a-z0-9])(b[\s_-]?rolls?|brolls?|cutaways?|inserts?|illustrations?|plans?[\s_-]*de[\s_-]*coupe)(?=$|[^a-z0-9])/i;
      const { results } = await c.env.DB.prepare(
        "SELECT id, name FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND kind = 'video' AND status = 'ready' ORDER BY name LIMIT 600",
      )
        .bind(campaignId)
        .all<Row>();
      // Toute vidéo du projet peut servir de B-roll : pool et rôles B-roll d'abord, puis le reste.
      options.brolls = (results || [])
        .map((f) => ({ id: String(f.id), name: String(f.name || "") }))
        .filter((f) => f.name && f.name !== sourceFile)
        .map((f) => {
          const role = mediaRoles[f.name];
          const isPool = pool.has(f.name);
          const isBroll = role === "broll" || (!role && Object.prototype.hasOwnProperty.call(driveFiles, f.name) && BROLL_RE.test(f.name));
          return { ...f, excluded: role === "cta" || role === "music" || role === "logo", rank: isPool ? 0 : role === "broll" ? 1 : isBroll ? 2 : 3 };
        })
        .filter((f) => !f.excluded)
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
        .slice(0, 80)
        .map((f) => ({
          name: f.name,
          url: `/api/campaigns/${campaignId}/files/${encodeURIComponent(f.id)}/content`,
        }));
    } catch {
      // Pool illisible : la fiche clip reste utilisable avec le montage automatique.
    }
  }
  return json({ options });
});

// Fiche d'un clip (rafraîchie pendant un re-rendu lancé par Clipio).
app.get("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  return json({ clip: await clipWithEdit(c.env, row) });
});

// Action sur le montage du clip (musique, CTA, B-roll, silences) : réglages + relance du rendu.
app.post("/api/clips/:id/edit", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const norm = normalizeClipEditInput(body);
  if (norm.error || !norm.input) return error(norm.error || "Modification invalide.", 400);
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  if (!row.video_url) return error("Ce clip n'a pas encore de rendu à modifier.", 409);
  const projectRow = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?")
    .bind(String(row.project_id ?? ""))
    .first<Row>();
  if (!projectRow) return error("Projet introuvable.", 404);
  const clip = mapClip(row, c.env);
  const settings = await getSettings(c.env);
  const res = await queueClipEdit(c.env, {
    clip: attachClipEdit(clip, settings),
    projectRow,
    edits: norm.input,
  });
  if (!res.ok || !res.clip) return error(res.error || "Relance du rendu impossible.", 409);
  return json({
    ok: true,
    queued: true,
    reply: `C'est parti : ${describeClipEdit(norm.input, clip.edit)}. Je relance le rendu du clip.`,
    clip: res.clip,
  });
});

// Envoi direct d'un clip sur Telegram avec le bot assistant.
app.post("/api/clips/:id/telegram", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  const clip = mapClip(row, c.env);
  if (!row.video_url) return error("Ce clip n'a pas encore de fichier vidéo.", 409);
  const projectRow = await c.env.DB.prepare("SELECT title FROM projects WHERE id = ?")
    .bind(String(row.project_id ?? ""))
    .first<Row>();
  const settings = await getSettings(c.env);
  const res = await sendClipToTelegram(
    c.env,
    settings,
    clip,
    String(row.video_url),
    projectRow?.title ? String(projectRow.title) : undefined,
  );
  if (!res.ok) return error(res.error || "Envoi Telegram impossible.", res.configured ? 502 : 400);
  return json({ ok: true, mode: res.mode || "video", warning: res.warning || null });
});

app.patch("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  const clip = mapClip(row, c.env);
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
  return json({ clip: await clipWithEdit(c.env, updated || row) });
});

// Agent Clipio sur un clip : comprend la demande, modifie les champs ou renvoie l'action à lancer.
app.post("/api/clips/:id/assist", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const message = str(body.message).trim().slice(0, 600);
  if (!message) return error("Écris à Clipio ce que tu veux changer.");
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  if (!row) return error("Clip introuvable.", 404);
  const projectRow = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?")
    .bind(String(row.project_id ?? ""))
    .first<Row>();
  const platform = (PLATFORMS.includes(projectRow?.platform as PlatformId) ? projectRow?.platform : "tiktok") as PlatformId;
  const clip = await clipWithEdit(c.env, row);
  const plan = planClipAssist(message, clip, platform);
  if (plan.action?.type === "edit") {
    if (!row.video_url) return json({ reply: "Ce clip n'est pas encore rendu : le montage ne peut pas être relancé.", changed: false, clip });
    if (!projectRow) return json({ reply: "Projet introuvable : impossible de relancer le montage.", changed: false, clip });
    const res = await queueClipEdit(c.env, { clip, projectRow, edits: plan.action.edits });
    if (!res.ok || !res.clip) {
      return json({ reply: res.error || "Impossible de relancer le rendu de ce clip.", changed: false, clip });
    }
    return json({ reply: plan.reply, changed: false, clip: res.clip, action: plan.action });
  }
  if (plan.action) {
    return json({ reply: plan.reply, changed: false, clip, action: plan.action });
  }
  const patch = plan.patch || {};
  const keys = Object.keys(patch);
  if (!keys.length) return json({ reply: plan.reply, changed: false, clip });
  const title = patch.title !== undefined ? String(patch.title).trim().slice(0, 90) : clip.title;
  if (!title) return error("Le titre ne peut pas être vide.");
  const hook = patch.hook !== undefined ? String(patch.hook).trim().slice(0, 90) : clip.hook;
  const caption = patch.caption !== undefined ? String(patch.caption).trim().slice(0, 1200) : clip.caption;
  const description = patch.description !== undefined ? String(patch.description).trim().slice(0, 400) : clip.description;
  const hashtags = patch.hashtags !== undefined ? patch.hashtags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10) : clip.hashtags;
  await c.env.DB.prepare("UPDATE clips SET title = ?, hook = ?, caption = ?, description = ?, hashtags = ? WHERE id = ?")
    .bind(title, hook, caption, description, JSON.stringify(hashtags), id)
    .run();
  const updated = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first<Row>();
  return json({ reply: plan.reply, changed: true, clip: await clipWithEdit(c.env, updated || row) });
});

app.delete("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM clips WHERE id = ?").bind(id).run();
  return json({ ok: true });
});

app.get("/api/status", async (c) => {
  const env = c.env;
  await maybeWatchdog(env);
  const s = await getSettings(env);
  const counts = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM projects) AS projects,
            (SELECT COUNT(*) FROM clips WHERE video_url IS NOT NULL) AS clips`,
  ).first<{ projects: number; clips: number }>();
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
    github: { dispatchConfigured: Boolean(env.GITHUB_DISPATCH_TOKEN), repo: env.GITHUB_REPO || "SuccessNFB/clip-and-go" },
    watchdog: {
      lastRun: s.watchdog_last_run ? Number(s.watchdog_last_run) : null,
      lastDispatch: s.watchdog_last_dispatch ? Number(s.watchdog_last_dispatch) : null,
      lastStatus: safeJsonParse<Record<string, unknown> | null>(s.watchdog_last_status, null),
    },
    storage: "github-releases",
    limits: {
      chunkMb: int(env.CHUNK_MB, 4, 1, 20),
      maxSourceMin: int(env.MAX_SOURCE_MIN, 45, 5, 180),
    },
    stats: { projects: Number(counts?.projects ?? 0), clips: Number(counts?.clips ?? 0) },
  };
  return json(info);
});

// ---------------------------------------------------------------------------
// Runner interne (Bearer RUNNER_SECRET) — moteur cloud : sandbox Vercel
// ---------------------------------------------------------------------------

/** Espace qui possède une ligne de la table indiquée (propriétaire d'abord, puis ami). */
async function runnerTableWorkspace(env: Bindings, table: "projects" | "campaigns", id: string): Promise<Workspace> {
  if (!env.NEON_DATABASE_URL) return "owner";
  const ownerRow = await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first<Row>();
  if (ownerRow) return "owner";
  const scoped = await withWorkspace(env, "friend");
  if (!scoped) return "owner";
  const friendRow = await scoped.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first<Row>();
  return friendRow ? "friend" : "owner";
}

/** Espace qui possède une tâche de retouche de clip (file rangée dans les réglages). */
async function runnerClipJobWorkspace(env: Bindings, jobId: string): Promise<Workspace> {
  if (!env.NEON_DATABASE_URL) return "owner";
  const hasJob = async (e: Bindings): Promise<boolean> => {
    const row = await e.DB.prepare("SELECT value FROM settings WHERE key = ?").bind("clip_rerender_queue").first<Row>();
    if (!row || typeof row.value !== "string") return false;
    try {
      const q = JSON.parse(row.value) as { id?: string }[];
      return Array.isArray(q) && q.some((j) => j && String(j.id) === jobId);
    } catch {
      return false;
    }
  };
  if (await hasJob(env)) return "owner";
  const scoped = await withWorkspace(env, "friend");
  if (!scoped) return "owner";
  return (await hasJob(scoped)) ? "friend" : "owner";
}

app.use("/api/runner/*", async (c, next) => {
  const auth = c.req.header("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  const okCloud = Boolean(c.env.RUNNER_SECRET) && (await safeEqual(token, c.env.RUNNER_SECRET as string));
  if (!token || !okCloud) {
    return error("Runner non autorisé.", 401);
  }
  // Le runner ne porte pas de session : l'espace se déduit de l'identifiant visé (projet, campagne, tâche).
  const parts = new URL(c.req.url).pathname.split("/");
  let workspace: Workspace = "owner";
  try {
    if (parts[3] === "projects" && parts[4]) workspace = await runnerTableWorkspace(c.env, "projects", decodeURIComponent(parts[4]));
    else if (parts[3] === "campaigns" && parts[4]) workspace = await runnerTableWorkspace(c.env, "campaigns", decodeURIComponent(parts[4]));
    else if (parts[3] === "clip-jobs" && parts[4]) workspace = await runnerClipJobWorkspace(c.env, decodeURIComponent(parts[4]));
  } catch (e) {
    console.error("runner espace de travail", e);
  }
  if (workspace === "friend") {
    const scoped = await withWorkspace(c.env, "friend");
    if (!scoped) return error("Espace ami indisponible.", 503);
    c.env = scoped;
  }
  await next();
});

// Médias des clips (relais vidéo/images avec bon type MIME et Range) + campagnes (studio + routes runner).
registerMediaRoutes(app);
registerCampaignRoutes(app, { triggerRunner, activeStatuses: ACTIVE_STATUSES });
registerAutomationRoutes(app, { triggerRunner, activeStatuses: ACTIVE_STATUSES }, { runWatchdog });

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

app.get("/api/runner/ping", async (c) => {
  const now = nowMs();
  // Heartbeat du moteur cloud (sandbox Vercel) : le watchdog sait qu'un worker est vivant.
  await setSetting(c.env, "cloud_runner_last_seen", String(now));
  await setSetting(c.env, "runner_last_seen", String(now));
  await setSetting(c.env, "runner_mode", "cloud");
  // Même heartbeat dans l'espace ami : le moteur de rendu est partagé par les deux espaces.
  try {
    const friend = await withWorkspace(c.env, "friend");
    if (friend) {
      await Promise.all([
        setSetting(friend, "cloud_runner_last_seen", String(now)),
        setSetting(friend, "runner_last_seen", String(now)),
        setSetting(friend, "runner_mode", "cloud"),
      ]);
    }
  } catch (e) {
    console.warn("ping espace ami", e);
  }
  const counts = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status = 'queued' ").first<{ n: number }>();
  return json({ ok: true, now, mode: "cloud", queued: Number(counts?.n ?? 0) });
});

// Passage manuel du watchdog (même logique que le cron Vercel et le watchdog paresseux).
app.post("/api/runner/watchdog", async (c) => json(await runWatchdog(c.env)));

// Fin de file côté worker : heartbeat remis à zéro, puis sandbox stoppée (snapshot automatique).
// Un ancien worker (sandbox remplacée par une sandbox fraîche) ne doit jamais arrêter la nouvelle.
app.post("/api/runner/sleep", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { name?: string };
  const caller = str(body.name).trim();
  const active = activeSandboxName(c.env, await getSettings(c.env));
  if (caller && caller !== active) {
    return json({ ok: true, stopped: false, ignored: true, active });
  }
  await setSetting(c.env, "cloud_runner_last_seen", "0").catch(() => undefined);
  await setSetting(c.env, "sandbox_boot_until", "0").catch(() => undefined);
  try {
    const friend = await withWorkspace(c.env, "friend");
    if (friend) await setSetting(friend, "cloud_runner_last_seen", "0");
  } catch (e) {
    console.warn("sleep espace ami", e);
  }
  const stop = stopSandbox(c.env, active).catch(() => false);
  // L'arrêt (snapshot) prend environ 5 à 10 s : on attend la fin pour ne pas geler la fonction
  // avant que la sandbox soit réellement arrêtée. Le worker patiente 75 s de son côté.
  const stopped = await Promise.race([
    stop,
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 90000)),
  ]);
  if (!stopped) console.warn("sleep : sandbox non arrêtée dans le délai");
  // File encore garnie (plusieurs campagnes) et agent automatique ON : nouvelle session chaînée.
  let chain: { chained: boolean; queued: number; detail?: string } | null = null;
  if (stopped) {
    try {
      chain = await chainAfterSleep(c.env, { triggerRunner: (e) => triggerRunner(e, { force: true }) });
    } catch (e) {
      console.error("chaînage sandbox", e);
    }
  }
  return json({ ok: true, stopped, chain });
});

/** Réclame un projet (ou une retouche de clip) dans l'espace donné ; 204 si rien à faire. */
async function claimRunnerWork(env: Bindings): Promise<Response> {
  const now = nowMs();
  const lease = now + 30 * 60 * 1000;
  // Projets bloqués (runner mort) : remis en file, ou en erreur après 3 interruptions.
  const settings = await getSettings(env);
  const engine = engineState(settings, now);
  await requeueStaleProjects(env, now, engine.runnerOnline);
  // Retouche d'un clip (action Clipio) : prioritaire sur les gros projets en file.
  const clipJob = await claimNextClipJob(env, settings);
  if (clipJob) {
    const projRow = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(clipJob.projectId).first<Row>();
    const clipRow = await env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(clipJob.clipId).first<Row>();
    if (projRow && clipRow) {
      const project = mapProject(projRow, true);
      let campaign: { id: string; slug: string; name: string } | null = null;
      if (projRow.campaign_id) {
        const camp = await env.DB.prepare("SELECT id, slug, name FROM campaigns WHERE id = ?")
          .bind(String(projRow.campaign_id))
          .first<Row>();
        if (camp) campaign = { id: String(camp.id), slug: String(camp.slug), name: String(camp.name) };
      }
      const sourceInfo = await readClipSourceInfo(env, clipJob.projectId);
      return json({
        project: {
          ...project,
          campaign,
          clipEditJob: { ...clipJob, clip: mapClip(clipRow, env), sourceInfo },
        },
      });
    }
    await failClipJob(
      env,
      clipJob.id,
      !clipRow ? "Clip introuvable pour la retouche." : "Projet introuvable pour la retouche.",
    );
  }
  // Campagnes en pause : leurs projets en file ne sont pas réclamés. Sinon le worker travaille
  // dans le vide (progression ignorée par l'API), le verrou expire et le watchdog finit par
  // marquer le projet « interrompu plusieurs fois ».
  const pausedCampsRes = await env.DB.prepare(
    "SELECT DISTINCT c.id AS id, c.brief AS brief FROM campaigns c JOIN projects p ON p.campaign_id = c.id WHERE p.status='queued'",
  ).all<Row>();
  const pausedCampaignIds = (pausedCampsRes.results || [])
    .filter((r) => safeJsonParse<Record<string, unknown>>(r.brief, {}).paused === true)
    .map((r) => String(r.id));
  const claimFilter = pausedCampaignIds.length
    ? `AND (campaign_id IS NULL OR campaign_id NOT IN (${pausedCampaignIds.map(() => "?").join(", ")}))`
    : "";
  const res = await env.DB.prepare(
    `UPDATE projects SET status='claimed', stage='Moteur connecté', progress=3, lease_until=?, attempts=attempts+1, updated_at=?
     WHERE id = (SELECT id FROM projects WHERE status='queued' ${claimFilter} ORDER BY created_at ASC LIMIT 1) AND status='queued'
     RETURNING *`,
  )
    .bind(lease, now, ...pausedCampaignIds)
    .run();
  const row = (res as unknown as { results?: Row[] }).results?.[0];
  if (!row) return new Response(null, { status: 204 });
  // Un run cloud a repris le travail : la relance anti-robot GitHub est terminée, on efface
  // l'état de grâce pour qu'il ne reste pas actif après ce projet.
  if (String(settings.fresh_mode || "") === "github") {
    await setSetting(env, "fresh_mode", "").catch(() => undefined);
    await setSetting(env, "sandbox_boot_until", "0").catch(() => undefined);
  }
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
    },
  });
}

app.post("/api/runner/claim", async (c) => {
  // Priorité au propriétaire ; si sa file est vide, on sert l'espace ami.
  const ownerRes = await claimRunnerWork(c.env);
  if (ownerRes.status !== 204) return ownerRes;
  const friend = await withWorkspace(c.env, "friend");
  if (!friend) return ownerRes;
  return claimRunnerWork(friend);
});

// Retouche d'un clip (musique, CTA, B-roll, silences) : progression, succès et échec ciblés.
app.post("/api/runner/clip-jobs/:jobId/progress", async (c) => {
  const jobId = c.req.param("jobId");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const ok = await updateClipJobProgress(c.env, jobId, {
    status: str(body.status),
    progress: Number(body.progress) || 0,
    stage: str(body.stage),
  });
  if (!ok) return error("Tâche de rendu introuvable.", 404);
  return json({ ok: true });
});

app.post("/api/runner/clip-jobs/:jobId/complete", async (c) => {
  const jobId = c.req.param("jobId");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await completeClipJob(c.env, jobId, {
    videoUrl: body.videoUrl ? str(body.videoUrl) : undefined,
    coverUrl: body.coverUrl ? str(body.coverUrl) : undefined,
    renderEngine: body.renderEngine ? str(body.renderEngine) : undefined,
    width: body.width != null ? Number(body.width) : undefined,
    height: body.height != null ? Number(body.height) : undefined,
    durationSec: body.durationSec != null ? Number(body.durationSec) : undefined,
    sizeBytes: body.sizeBytes != null ? Number(body.sizeBytes) : undefined,
    meta: body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : {},
  });
  if (!res.ok) return error(res.error || "Finalisation impossible.", 404);
  return json({ ok: true });
});

app.post("/api/runner/clip-jobs/:jobId/fail", async (c) => {
  const jobId = c.req.param("jobId");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  await failClipJob(c.env, jobId, str(body.error) || "Le moteur de rendu a échoué.");
  return json({ ok: true });
});

app.post("/api/runner/projects/:id/progress", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  // Campagne en pause : le projet reste en pause (un rendu déjà lancé ne réécrit pas son statut).
  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await c.env.DB.prepare("SELECT brief FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first<Row>();
    const campBrief = safeJsonParse<Record<string, unknown>>(camp?.brief, {});
    if (campBrief.paused === true) return json({ ok: true, paused: true });
  }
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

// Studio live : le moteur pousse ici les faits réels de l'édition (rushs, transcription,
// moments retenus, copy, montage en cours). Écriture légère, jamais bloquante côté runner.
app.post("/api/runner/projects/:id/live", async (c) => {
  const id = c.req.param("id");
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as LivePatchInput;
  await applyProjectLive(c.env, id, body);
  return json({ ok: true });
});

// Blocage anti-robot YouTube dans la sandbox : le projet est remis en file et relancé
// automatiquement sur une sandbox fraîche (nouveau nom, sans snapshot), dans la limite
// de MAX_AUTO_ATTEMPTS tentatives au total (1er essai + 2 relances).
app.post("/api/runner/projects/:id/anti-bot", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const now = nowMs();
  const status = String(row.status ?? "");
  const stage = String(row.stage ?? "");
  const maxRelaunches = Math.max(0, MAX_AUTO_ATTEMPTS - 1);
  const settings = await getSettings(env);
  const relaunchStageRe = /Relance automatique/i;
  const acceptAlreadyQueued = (rowNow: Row | null = row, sandbox: string = activeSandboxName(env, settings)) =>
    json({
      ok: true,
      accepted: true,
      alreadyQueued: true,
      relaunch: Number(rowNow?.attempts ?? 0),
      maxRelaunches,
      sandbox,
    });
  // Appel répété (retry ou ancien worker) après une relance déjà enregistrée ou en cours : idempotent.
  if ((status === "queued" || status === "claimed") && relaunchStageRe.test(stage)) {
    return acceptAlreadyQueued();
  }
  if (!ACTIVE_STATUSES.includes(status as (typeof ACTIVE_STATUSES)[number]) || status === "queued") {
    return json({ ok: true, accepted: false, reason: "not-active" });
  }
  const attempts = Number(row.attempts ?? 0);
  if (attempts >= MAX_AUTO_ATTEMPTS) {
    return json({ ok: true, accepted: false, reason: "exhausted", relaunch: attempts, maxRelaunches });
  }
  const relaunch = Math.max(1, attempts);
  const nextStage = `Relance automatique sur une sandbox fraîche (anti-robot YouTube ${relaunch}/${maxRelaunches})`;
  // Réserve le projet de façon atomique (non réclamable) pendant la création de la sandbox fraîche.
  // RETURNING id : fiable sur Neon (où meta.changes vaut 0 pour un UPDATE sans RETURNING) comme sur D1.
  const claim = await env.DB.prepare(
    `UPDATE projects SET status='claimed', stage=?, error=NULL, progress=0, lease_until=NULL, updated_at=?
     WHERE id=? AND status IN ('downloading','transcribing','analyzing','rendering') RETURNING id`,
  )
    .bind(nextStage, now, id)
    .run();
  const claimRows = (claim as { results?: { id?: string }[] })?.results || [];
  if (!claimRows.length) {
    const current = await runnerProject(env, id);
    const curStatus = String(current?.status ?? "");
    const curStage = String(current?.stage ?? "");
    if ((curStatus === "queued" || curStatus === "claimed") && relaunchStageRe.test(curStage)) {
      return acceptAlreadyQueued(current, activeSandboxName(env, await getSettings(env)));
    }
    return json({ ok: true, accepted: false, reason: "not-active" });
  }
  const fresh = await restartInFreshSandbox(env);
  if (!fresh.ok) {
    // Relance impossible : le projet retrouve son état actif pour que l'ancien worker signale l'échec.
    await env.DB.prepare(
      `UPDATE projects SET status=?, stage=?, error=?, progress=?, lease_until=?, updated_at=?
       WHERE id=? AND status='claimed' AND stage=?`,
    )
      .bind(status, stage, row.error ?? null, Number(row.progress ?? 0), row.lease_until ?? null, Number(row.updated_at ?? now), id, nextStage)
      .run()
      .catch(() => undefined);
    return json({
      ok: true,
      accepted: false,
      reason: "sandbox-failed",
      error: fresh.detail || "Relance sur une sandbox fraîche impossible.",
    });
  }
  const queuedAt = nowMs();
  // GitHub Actions : le run neuf n'a pas de « sandbox » à attendre, l'étape le dit clairement.
  const github = Boolean(fresh.github);
  const finalStage = github
    ? `Relance automatique (anti-robot YouTube ${relaunch}/${maxRelaunches}) — nouveau run cloud`
    : nextStage;
  const stmts: D1Prepared[] = [
    env.DB.prepare(
      github
        ? "UPDATE projects SET status='queued', progress=8, stage=?, error=NULL, lease_until=NULL, updated_at=? WHERE id=? AND status='claimed'"
        : "UPDATE projects SET status='queued', progress=0, stage=?, error=NULL, lease_until=NULL, updated_at=? WHERE id=? AND status='claimed'",
    ).bind(finalStage, queuedAt, id),
  ];
  await recordProjectLiveEvent(env, id, {
    agent: "clipio",
    kind: "antibot",
    label: github
      ? `YouTube a demandé une vérification anti-robot : relance automatique sur un run neuf (${relaunch}/${maxRelaunches})`
      : `YouTube a demandé une vérification anti-robot : relance sur une sandbox fraîche (${relaunch}/${maxRelaunches})`,
  }).catch(() => undefined);
  if (row.source_type === "campaign" && row.campaign_id) {
    stmts.push(
      env.DB.prepare("UPDATE campaigns SET status='generating', error=NULL, updated_at=? WHERE id=?").bind(
        queuedAt,
        String(row.campaign_id),
      ),
    );
  }
  await env.DB.batch(stmts);
  return json({
    ok: true,
    accepted: true,
    relaunch,
    maxRelaunches,
    sandbox: fresh.sandboxName,
    previousSandbox: fresh.previousName,
    deletedOld: fresh.deletedOld,
  });
});

app.post("/api/runner/projects/:id/transcribe", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const project = mapProject(row);
  const offset = Math.max(0, parseFloat(c.req.query("offset") || "0") || 0);
  // Transcription éphémère (retouche d'un clip) : ne touche pas au statut du projet d'origine.
  const ephemeral = c.req.query("ephemeral") === "1";
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength < 200) return error("Audio vide.", 400);
  const now = nowMs();
  if (!ephemeral) {
    await env.DB.prepare("UPDATE projects SET status='transcribing', lease_until=?, updated_at=? WHERE id=?")
      .bind(now + 20 * 60 * 1000, now, id)
      .run();
  }
  try {
    const t = await transcribeAudio(env, buf, project.language);
    const words = t.words.map((w) => ({ w: w.w, s: round(w.s + offset, 3), e: round(w.e + offset, 3) }));
    const segments = t.segments.map((s) => ({ s: round(s.s + offset, 3), e: round(s.e + offset, 3), text: s.text }));
    return json({ text: t.text, words, segments });
  } catch (e) {
    return error((e as Error).message || "Transcription impossible", 502);
  }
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
    words?: { w?: string; s?: number; e?: number }[];
    append?: boolean;
    idxOffset?: number;
    brief?: Record<string, unknown> | null;
    targetClips?: number;
    dryRun?: boolean;
  };
  const duration = Number(body.duration || 0);
  const utterances = Array.isArray(body.utterances) ? body.utterances : [];
  const words = (Array.isArray(body.words) ? body.words : [])
    .filter((w) => w && typeof w.w === "string" && w.w.trim() && Number.isFinite(Number(w.s)) && Number.isFinite(Number(w.e)) && Number(w.e) > Number(w.s))
    .map((w) => ({ w: String(w.w).trim().slice(0, 80), s: Math.max(0, Number(w.s)), e: Math.max(0, Number(w.e)) }))
    .slice(0, 40000);
  const append = body.append === true;
  const idxOffset = int(body.idxOffset, 0, 0, 100000);
  const targetClips = int(body.targetClips, 0, 0, 50);
  // dryRun : analyse seule (sélection globale des meilleurs moments) sans écrire ni effacer de clips.
  const dryRun = body.dryRun === true;
  const briefRaw = body.brief && typeof body.brief === "object" ? body.brief : null;
  // Campagne stricte : le Worker relit le brief en base et force l'analyse extractive
  // (aucun appel LLM) même si le corps de la requête ne le demande pas.
  const dbBrief = await campaignBriefForProject(env, row);
  const strict = isStrictBrief(dbBrief) || briefRaw?.strict === true;
  // Le brief en base complète celui du runner (nom de marque, catégorie… absents du brief moteur).
  const briefSrc: Record<string, unknown> | null = briefRaw || dbBrief || null;
  const rawBrandKit = briefRaw?.brandKit ?? dbBrief?.brandKit;
  const brandKitRaw = rawBrandKit && typeof rawBrandKit === "object" ? (rawBrandKit as Record<string, unknown>) : null;
  const campaign = briefSrc
    ? {
        strict,
        name: str(briefSrc.name).slice(0, 90) || undefined,
        notes: str(briefSrc.notes).replace(/\s+/g, " ").trim().slice(0, 2000) || undefined,
        cpm: briefSrc.cpm != null && Number.isFinite(Number(briefSrc.cpm)) ? Number(briefSrc.cpm) : null,
        geo: Array.isArray(briefSrc.geo) ? briefSrc.geo.map((x) => String(x).slice(0, 24)).slice(0, 12) : [],
        tags: Array.isArray(briefSrc.tags) ? briefSrc.tags.map((x) => String(x).slice(0, 40)).slice(0, 15) : [],
        forbidden: Array.isArray(briefSrc.forbidden) ? briefSrc.forbidden.map((x) => String(x).slice(0, 140)).slice(0, 20) : [],
        accounts: Array.isArray(briefSrc.accounts)
          ? briefSrc.accounts
              .map((a) => ({ network: str((a as Row)?.network).slice(0, 24), handle: str((a as Row)?.handle).slice(0, 60) }))
              .filter((a) => a.handle)
              .slice(0, 12)
          : [],
        brandName: str(brandKitRaw?.name).slice(0, 80) || undefined,
        brandCategory: str(brandKitRaw?.categoryLabel).slice(0, 60) || str(brandKitRaw?.category).slice(0, 60) || undefined,
      }
    : null;
  const clean = utterances
    .filter((u) => u && typeof u.text === "string" && Number.isFinite(Number(u.s)) && Number.isFinite(Number(u.e)))
    .map((u) => ({ s: Math.max(0, Number(u.s)), e: Math.max(0, Number(u.e)), text: String(u.text).slice(0, 2000) }))
    .slice(0, 3000);
  if (!clean.length) return error("Transcription vide.", 400);
  const now = nowMs();
  if (!dryRun) {
    // Transcription complète : en mode append (talk suivant), on ajoute au lieu d'écraser.
    let transcriptPayload = clean;
    if (append) {
      try {
        const prevTr = typeof row.transcript === "string" ? JSON.parse(row.transcript) : null;
        if (Array.isArray(prevTr) && prevTr.length) transcriptPayload = [...prevTr, ...clean];
      } catch {
        transcriptPayload = clean;
      }
    }
    await env.DB.prepare(
      "UPDATE projects SET status='analyzing', duration_sec=?, transcript=?, lease_until=?, updated_at=? WHERE id=?",
    )
      .bind(duration || null, JSON.stringify(transcriptPayload.slice(0, 3000)), now + 15 * 60 * 1000, now, id)
      .run();
  }
  // Seuil qualité du projet (campagnes : 70 par défaut) : seuls les clips au-dessus sont retenus.
  const qualityMin = int(project.options?.qualityMin, 0, 0, 100);
  // Retours réels du studio (notes des lancements passés) transmis à l'analyse.
  let performance: string | undefined;
  try {
    const insights = await getAgentInsights(env);
    if (insights && insights.totalLaunches > 0) performance = insightsText(insights).slice(0, 1800);
  } catch {}
  try {
    const { clips, source, strict: strictApplied, minScore } = await analyzeClips(env, {
      utterances: clean,
      words: words.length ? words : undefined,
      duration: duration || clean[clean.length - 1].e,
      minDur: project.minDur,
      maxDur: project.maxDur,
      platform: project.platform,
      language: project.language,
      videoTitle: project.title,
      campaign,
      strict,
      minScore: qualityMin > 0 ? qualityMin : undefined,
      targetClips: targetClips > 0 ? targetClips : undefined,
      performance,
    });
    const created = nowMs();
    if (dryRun) {
      const previewClips: Clip[] = clips.map((cl, i) =>
        clipRowToClip(`dry_${i}`, id, idxOffset + i, cl, created + i),
      );
      // Studio live : transcription réelle + copy réel écrit par Copyos pour les moments du
      // premier talk. Fire-and-forget : n'ajoute AUCUNE latence à la réponse attendue par le
      // runner. Les talks suivants (idxOffset > 0) ont déjà leurs clips sélectionnés : on
      // n'écrase rien avec un aperçu.
      if (idxOffset === 0) void applyProjectLive(env, id, {
        transcript: clean,
        candidates: previewClips.slice(0, 12).map((cl) => ({
          idx: cl.idx,
          title: cl.title,
          hook: cl.hook,
          score: cl.score,
          startSec: cl.startSec,
          endSec: cl.endSec,
          agent: "copyos",
          reason: cl.reason,
        })),
        clips: previewClips.slice(0, 14).map((cl) => ({
          idx: cl.idx,
          title: cl.title,
          hook: cl.hook,
          caption: cl.caption,
          description: cl.description,
          hashtags: cl.hashtags,
          score: cl.score,
          startSec: cl.startSec,
          endSec: cl.endSec,
          stage: "copy",
          copyAgent: "copyos",
        })),
        event: previewClips.length
          ? {
              agent: "copyos",
              kind: "copy",
              label: `Copyos a écrit ${previewClips.length} titre(s), accroche(s) et légende(s)`,
              detail: previewClips[0]?.hook || undefined,
            }
          : undefined,
      }).catch(() => undefined);
      return json({ clips: previewClips, source, strict: strictApplied, count: previewClips.length, minScore, dryRun: true });
    }
    // Reprise multi-session : les clips déjà publiés (video_url renseignée) sont conservés ;
    // les lignes restées sans vidéo (talk interrompu avant publication) sont nettoyées.
    const stmts: D1Prepared[] = append
      ? [env.DB.prepare("DELETE FROM clips WHERE project_id = ? AND video_url IS NULL").bind(id)]
      : [env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(id)];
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
    // Studio live : transcription + copy réellement écrits pour les clips retenus.
    // Fire-and-forget : la réponse au runner (et donc le rendu) n'attend pas l'écriture live.
    void applyProjectLive(env, id, {
      transcript: clean,
      candidates: outClips.slice(0, 12).map((cl) => ({
        idx: cl.idx,
        title: cl.title,
        hook: cl.hook,
        score: cl.score,
        startSec: cl.startSec,
        endSec: cl.endSec,
        agent: "copyos",
        reason: cl.reason,
      })),
      clips: outClips.slice(0, 20).map((cl) => ({
        idx: cl.idx,
        title: cl.title,
        hook: cl.hook,
        caption: cl.caption,
        description: cl.description,
        hashtags: cl.hashtags,
        score: cl.score,
        startSec: cl.startSec,
        endSec: cl.endSec,
        stage: "copy",
        copyAgent: "copyos",
      })),
      event: {
        agent: "copyos",
        kind: "copy",
        label: `Copyos a écrit le copy de ${outClips.length} clip(s)`,
        detail: outClips[0]?.hook || undefined,
      },
    }).catch(() => undefined);
    return json({ clips: outClips, source, strict: strictApplied, count: outClips.length, minScore });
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

interface RenderedClipInput {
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
}

/** Requêtes d'enregistrement des clips rendus (upsert par index) — partagé par /complete et /checkpoint. */
function clipUpsertStatements(
  env: Bindings,
  projectId: string,
  rendered: RenderedClipInput[],
  existingByIdx: Map<number, string>,
  now: number,
): { stmts: D1Prepared[]; count: number } {
  const stmts: D1Prepared[] = [];
  let count = 0;
  // Les clips issus de l'analyse ont déjà leur ligne ; upsert pour les autres chemins
  // sont créés ici pour apparaître dans le projet et la bibliothèque.
  for (const cl of rendered) {
    const idx = int(cl.idx, -1, -1, 100000);
    const videoUrl = str(cl.videoUrl);
    const coverUrl = str(cl.coverUrl);
    if (idx < 0 || !/^https:\/\//i.test(videoUrl)) continue;
    const engine = str(cl.renderEngine, "hyperframes");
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
        ).bind(videoUrl, cover, engine, width, height, durationSec, sizeBytes, projectId, idx),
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
          newId("clip"), projectId, idx, title,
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
  return { stmts, count };
}

app.post("/api/runner/projects/:id/complete", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  let pausedCampaign = false;
  if (row.source_type === "campaign" && row.campaign_id) {
    const campRow = await env.DB.prepare("SELECT brief FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first<Row>();
    const campBrief = safeJsonParse<Record<string, unknown>>(campRow?.brief, {});
    if (campBrief.paused === true) pausedCampaign = true;
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    clips?: RenderedClipInput[];
    durationSec?: number;
    meta?: Record<string, unknown>;
    /** Projet terminé sans clip car aucun n'atteint le seuil qualité (seuil 90…). */
    emptyOk?: boolean;
    minScore?: number;
    /** Finalisation d'un projet multi-sessions : les clips ont déjà été publiés talk par talk. */
    final?: boolean;
  };
  const rendered = Array.isArray(body.clips) ? body.clips : [];
  const now = nowMs();
  const allowEmpty = body.emptyOk === true;
  const isFinal = body.final === true;
  const { results: existingClipRows } = await env.DB.prepare("SELECT id, idx FROM clips WHERE project_id = ?")
    .bind(id)
    .all<Row>();
  const existingByIdx = new Map((existingClipRows || []).map((r) => [Number(r.idx ?? 0), String(r.id)]));
  const { stmts, count } = clipUpsertStatements(env, id, rendered, existingByIdx, now);
  let totalPublished = count;
  if (!count && !allowEmpty && !isFinal) return error("Aucun clip valide à enregistrer.", 400);
  if (isFinal && !count) {
    const published = await env.DB.prepare("SELECT COUNT(*) AS n FROM clips WHERE project_id = ? AND video_url IS NOT NULL")
      .bind(id)
      .first<{ n?: number }>();
    totalPublished = Number(published?.n ?? 0);
    if (!totalPublished && !allowEmpty) return error("Aucun clip valide à enregistrer.", 400);
  }
  const rowOptions = safeJsonParse<Record<string, unknown>>(row.options, {});
  const qualityThreshold =
    body.minScore != null && Number.isFinite(Number(body.minScore))
      ? Math.round(Number(body.minScore))
      : int(rowOptions.qualityMin, 70, 0, 100);
  const doneStage =
    totalPublished === 0 && allowEmpty ? `Aucun clip au-dessus de ${qualityThreshold}/100`.slice(0, 120) : "Clips prêts";
  stmts.push(
    env.DB.prepare(
      pausedCampaign
        ? "UPDATE projects SET status='error', stage='Campagne mise en pause.', error='Campagne mise en pause.', lease_until=NULL, duration_sec=COALESCE(?, duration_sec), updated_at=? WHERE id=?"
        : "UPDATE projects SET status='done', progress=100, stage=?, error=NULL, lease_until=NULL, duration_sec=COALESCE(?, duration_sec), updated_at=? WHERE id=?",
    ).bind(
      ...(pausedCampaign
        ? [body.durationSec != null ? Number(body.durationSec) : null, now, id]
        : [doneStage, body.durationSec != null ? Number(body.durationSec) : null, now, id]),
    ),
  );
  await env.DB.batch(stmts);
  await deleteProjectCheckpoint(env, id);

  // Projet de campagne : statut de la campagne + manifeste en stockage privé (manifest/<projet>).
  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first<Row>();
    if (camp) {
      const slug = String(camp.slug);
      if (!pausedCampaign) {
        await env.DB.prepare("UPDATE campaigns SET status='done', error=NULL, updated_at=? WHERE id=?").bind(now, String(camp.id)).run();
      }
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
          // Voix-off IA retirée : l'audio reste celui du rush.
          voiceover: false,
          platform: brief.platform,
          style: brief.style,
          engine: brief.engine,
          clipCount: brief.clipCount,
          sfx: brief.sfx !== false,
          cutSilences: brief.cutSilences !== false,
          music: brief.music || "",
          musics: Array.isArray(brief.musics) ? brief.musics : brief.music ? [brief.music] : [],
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
      // Message « X clips prêts pour Y campagnes » : mémorisé puis envoyé dès que la file est vide.
      try {
        await recordCampaignCompletion(env, {
          projectId: id,
          campaignId: String(camp.id),
          campaignName: String(camp.name ?? "Campagne"),
          at: now,
          clips: (clipRows || []).map((cl) => ({
            title: String(cl.title ?? ""),
            hook: String(cl.hook ?? ""),
            score: Number(cl.score ?? 0),
          })),
          minScore: qualityThreshold,
        });
      } catch (e) {
        console.error("notification clips prêts", e);
      }
    }
  }
  return json({ ok: true, clips: count });
});

// Point de reprise d'une campagne multi-sessions : le moteur publie les clips talk par talk
// et enregistre ici la progression (vidéos traitées, prochain index, inventaire).
app.get("/api/runner/projects/:id/checkpoint", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const checkpoint = await getProjectCheckpoint(env, id);
  const campaignClipped =
    row.source_type === "campaign" && row.campaign_id ? await getCampaignClipped(env, String(row.campaign_id)) : [];
  return json({ ok: true, checkpoint, campaignClipped });
});

app.post("/api/runner/projects/:id/checkpoint", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    doneVideo?: string;
    doneVideos?: unknown;
    clips?: RenderedClipInput[];
    checkpoint?: Record<string, unknown>;
  };
  const now = nowMs();
  const prev = await getProjectCheckpoint(env, id);
  const merged = sanitizeCheckpoint(body.checkpoint, prev);
  const doneVideo = str(body.doneVideo).slice(0, 200).trim();
  const doneList = [
    ...(doneVideo ? [doneVideo] : []),
    ...(Array.isArray(body.doneVideos) ? body.doneVideos.map((v) => str(v).slice(0, 200).trim()).filter(Boolean) : []),
  ];
  for (const name of doneList) {
    if (!merged.doneVideos.includes(name)) merged.doneVideos.push(name);
  }
  const rendered = Array.isArray(body.clips) ? body.clips : [];
  let count = 0;
  const batch: D1Prepared[] = [];
  if (rendered.length) {
    const { results: existingClipRows } = await env.DB.prepare("SELECT id, idx FROM clips WHERE project_id = ?")
      .bind(id)
      .all<Row>();
    const existingByIdx = new Map((existingClipRows || []).map((r) => [Number(r.idx ?? 0), String(r.id)]));
    const up = clipUpsertStatements(env, id, rendered, existingByIdx, now);
    count = up.count;
    batch.push(...up.stmts);
  }
  batch.push(
    env.DB.prepare("UPDATE projects SET lease_until=?, updated_at=? WHERE id=?").bind(now + 30 * 60 * 1000, now, id),
  );
  merged.updatedAt = now;
  // Clips + point de reprise + liste des talks clippés dans le MÊME batch atomique : un arrêt
  // de la sandbox ne peut pas laisser des clips publiés sans point de reprise (ou l'inverse).
  const settingUpsert =
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";
  batch.push(env.DB.prepare(settingUpsert).bind(checkpointKey(id), JSON.stringify(merged), now));
  if (doneList.length && row.source_type === "campaign" && row.campaign_id) {
    const cid = String(row.campaign_id);
    const clipped = await getCampaignClipped(env, cid);
    for (const name of doneList) if (!clipped.includes(name)) clipped.push(name);
    batch.push(env.DB.prepare(settingUpsert).bind(campaignClippedKey(cid), JSON.stringify(clipped.slice(-2000)), now));
  }
  await env.DB.batch(batch);
  if (rendered.length) {
    // Studio live : clips réellement publiés (URL vidéo + couverture) visibles dans la session.
    // Fire-and-forget : le checkpoint répond immédiatement au runner.
    void applyProjectLive(env, id, {
      clips: rendered.map((cl) => ({
        idx: Number(cl.idx ?? 0),
        ...(cl.videoUrl ? { stage: "published" as const, videoUrl: cl.videoUrl } : {}),
        ...(cl.coverUrl ? { coverUrl: cl.coverUrl } : {}),
        ...(cl.durationSec != null ? { durationSec: Number(cl.durationSec) } : {}),
        ...(cl.title ? { title: cl.title } : {}),
        ...(cl.hook ? { hook: cl.hook } : {}),
      })),
      event: { agent: "clipio", kind: "publish", label: `${rendered.filter((cl) => cl.videoUrl).length} clip(s) publié(s) dans la bibliothèque` },
    }).catch(() => undefined);
  }
  return json({ ok: true, clips: count, checkpoint: merged });
});

// Fin de session de rendu : le projet retourne en file (même campagne, même projet) et la
// sandbox s'endort ; une nouvelle session est enchaînée pour reprendre au talk suivant.
app.post("/api/runner/projects/:id/yield", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  if (row.status === "done" || row.status === "error") return json({ ok: true, ignored: true, reason: "already-finished" });
  const body = (await c.req.json().catch(() => ({}))) as { stage?: string; progress?: number };
  const now = nowMs();
  const pct =
    body.progress != null && Number.isFinite(Number(body.progress))
      ? clamp(Math.round(Number(body.progress)), 0, 99)
      : clamp(Math.round(Number(row.progress ?? 0)), 0, 99);
  const stage = str(body.stage).slice(0, 140) || "Suite au prochain passage";
  await env.DB.prepare(
    "UPDATE projects SET status='queued', progress=?, stage=?, error=NULL, lease_until=NULL, attempts=0, updated_at=? WHERE id=?",
  )
    .bind(pct, stage, now, id)
    .run();
  if (row.source_type === "campaign" && row.campaign_id) {
    await env.DB.prepare("UPDATE campaigns SET status='generating', error=NULL, updated_at=? WHERE id=?")
      .bind(now, String(row.campaign_id))
      .run();
  }
  return json({ ok: true, queued: true, stage, progress: pct });
});

app.post("/api/runner/projects/:id/fail", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = (await c.req.json().catch(() => ({}))) as { error?: string; sandbox?: string };
  // Échec tardif d'une ancienne sandbox (remplacée par une sandbox fraîche) : ne jamais écraser la relance.
  const callerSandbox = str(body.sandbox).trim();
  if (callerSandbox) {
    const active = activeSandboxName(env, await getSettings(env));
    if (callerSandbox !== active) return json({ ok: true, ignored: true, reason: "old-sandbox" });
  }
  // Projet déjà relancé, en cours de relance ou terminé : l'échec tardif est ignoré.
  if (row.status === "queued" || row.status === "done") return json({ ok: true, ignored: true });
  if (row.status === "claimed" && /Relance automatique/i.test(String(row.stage ?? ""))) {
    return json({ ok: true, ignored: true, reason: "relaunch-in-progress" });
  }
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
  // Digest en attente (autres campagnes) + alerte si un projet de l'agent automatique échoue.
  try {
    if (row.source_type === "campaign" && row.campaign_id) {
      const opts = safeJsonParse<Record<string, unknown>>(row.options, {});
      if (opts.auto === true) {
        const campRow = await env.DB.prepare("SELECT name FROM campaigns WHERE id = ?")
          .bind(String(row.campaign_id))
          .first<Row>();
        await notifyAutomationFailure(env, {
          campaignName: String(campRow?.name ?? "Campagne"),
          error: message,
        });
      }
    }
    await flushDigestIfIdle(env);
  } catch (e) {
    console.error("notification échec", e);
  }
  // Le projet reste relançable via POST /api/projects/:id/retry.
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
  scheduled: (event: unknown, env: Bindings, ctx: { waitUntil(promise: Promise<unknown>): void }) => {
    // Crons Cloudflare (wrangler.jsonc) : « */5 * * * * » = watchdog, « 0 6 * * * » = agent
    // automatique + veille du jour (même logique que la route /api/cron/auto).
    const e = withNeon(env);
    const cron = String((event as { cron?: string } | null)?.cron || "");
    ctx.waitUntil(
      (async () => {
        if (cron === "0 6 * * *") {
          const secret = e.CRON_SECRET || "";
          try {
            const res = await app.fetch(
              new Request("https://cron.internal/api/cron/auto", {
                headers: secret ? { authorization: `Bearer ${secret}` } : {},
              }),
              e,
            );
            if (!res.ok) console.error("cron auto", res.status, (await res.text().catch(() => "")).slice(0, 200));
          } catch (err) {
            console.error("cron auto error", err);
          }
          return;
        }
        await maybeWatchdog(e, 0).catch((err) => {
          console.error("watchdog error", err);
        });
      })(),
    );
  },
};
