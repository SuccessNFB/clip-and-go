// CLIP & GO by SuccessNFB — moteur de rendu cloud (sandbox Vercel).
// Boucle : récupère un projet via l'API du Worker, télécharge la source,
// transcrit avec Whisper local (faster-whisper, repli API), analyse via LLM
// (ou règles extractives en campagne stricte), rend les clips en 4K minimum
// (2160×3840 : Remotion par défaut, HyperFrames ou FFmpeg/ASS), publie les
// fichiers en GitHub Release et prévient le Worker.

import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, copyFile, rm, stat, writeFile, appendFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildBrollContext,
  buildBrollWindows,
  buildUtterances,
  clipSpeechEnd,
  pickRotating,
  probe,
  renderClip,
  run,
} from "./lib/render.mjs";
import {
  applyCutPlan,
  applyProjectRunSettings,
  buildCutPlan,
  listRawVideos,
  looksLikeCtaText,
  normalizeBrief,
  resolveVideoRole,
  roleFromFileName,
  remapTime,
  remapWords,
  resolveRawFile,
  transcribeWithWhisperX,
  unmapTime,
} from "./lib/campaign.mjs";
import { buildSfxBank, sfxCuesForClip } from "./lib/sfx.mjs";
import {
  buildClipMetaEntries,
  buildPublishedClipPayload,
  campaignMusicNames,
  checkpointSnapshot,
  clipTextWithWords,
  initCampaignCheckpoint,
  loadMusicItems,
  pickMusicForClip,
  planFastAssetSelection,
  resolveFastAssets,
  probeCampaignAssets,
} from "./lib/pipeline.mjs";
import { analyzeAudioMedia, analyzeVideoMedia } from "./lib/mediaAnalysis.mjs";
import { fetchDriveDirect, isTemporaryDriveError } from "./lib/drive.mjs";
import { opuscarInfo, pickOpuscarDa } from "./lib/opuscar.mjs";
import { analyzeReferenceUrl, mergeReferenceProfiles } from "./lib/reference.mjs";
import { rotateWarpProxy, ytdlpExtraArgs, ytProxyFor } from "./lib/ytdlp.mjs";
import {
  YOUTUBE_ANTIBOT_FINAL_MESSAGE,
  YOUTUBE_ANTIBOT_GH_COOKIES_MESSAGE,
  YOUTUBE_ANTIBOT_GH_MESSAGE,
  YOUTUBE_ANTIBOT_MESSAGE,
  YOUTUBE_ANTIBOT_RETRY_FAILED_MESSAGE,
  isYouTubeAntiBotError,
} from "./lib/youtube.mjs";

// Moteur de rendu 100 % cloud : lancé par le workflow GitHub Actions (.github/workflows/render-worker.yml).
const APP_URL = (process.env.APP_URL || "https://clip-and-go.fagebisson-nollan.workers.dev").replace(/\/+$/, "");
const RUNNER_SECRET = process.env.RUNNER_SECRET || "";
const GITHUB_REPO = process.env.GITHUB_REPO || "SuccessNFB/clip-and-go";
const MAX_SOURCE_MIN = Number(process.env.MAX_SOURCE_MIN || 45);
// Une session GitHub Actions s'arrête après 540 s / 60 s d'inactivité (le projet en cours va au bout).
const MAX_RUN_SECONDS = Number(process.env.MAX_RUN_SECONDS || 540);
const IDLE_EXIT_SECONDS = Number(process.env.IDLE_EXIT_SECONDS || 60);
const AUDIO_CHUNK_SEC = 900;
const QUALITY = process.env.HYPERFRAMES_QUALITY || "delivery";
const WORKER_ID = `${os.hostname()}-${String(process.env.VERCEL_SANDBOX_ID || process.env.GITHUB_RUN_ID || "cloud")}`;
const RUNNER_SANDBOX_NAME = process.env.RUNNER_SANDBOX_NAME || "";
// Sortie propre : à la fin de la session, demande au Worker de mettre la sandbox en veille.
const STOP_ON_EXIT = process.env.STOP_ON_EXIT === "1";
// Transcription locale faster-whisper (sandbox) : script à côté de worker.mjs.
const WHISPER_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "whisper_local.py");
const WHISPER_VENV_PY = "/home/ubuntu/whisper-env/bin/python";

// ---------------------------------------------------------------------------
// Habillage Lemo-Opuscar automatique : chaque campagne reçoit une direction artistique
// (banque Opuscar) même quand le brief n'en précise pas. Déterministe par campagne.
// ---------------------------------------------------------------------------
const DA_FALLBACKS = ["swiss-motion", "dark-keynote", "caption-news", "blueprint", "halftone-dossier", "silkscreen-poster", "glass-product", "art-deco"];
function autoDaForBrief(brief) {
  if (brief?.da && opuscarInfo(brief.da)) return brief.da;
  const text = [
    brief?.name,
    brief?.notes,
    brief?.style,
    brief?.campaignName,
    brief?.campaignId,
    Array.isArray(brief?.tags) ? brief.tags.join(" ") : "",
    brief?.brandKit ? JSON.stringify(brief.brandKit) : "",
  ]
    .filter(Boolean)
    .join(" ");
  const hit = pickOpuscarDa(text);
  if (hit) return hit;
  const pool = DA_FALLBACKS.filter((slug) => opuscarInfo(slug));
  if (!pool.length) return "";
  const seed = String(brief?.campaignId || brief?.name || brief?.brand || "clip-and-go");
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return pool[h % pool.length];
}

// ---------------------------------------------------------------------------
// Réparation du transcript français après Whisper : élisions coupées (« l » + « image »,
// « j' » + « ai ») et petits mots avalés (« C l'habitude » → « c'est l'habitude »,
// « tu n pas » → « tu n'as pas »). On ne touche jamais aux timestamps.
// ---------------------------------------------------------------------------
const ELISION_HEAD_RE = /^(?:l|d|j|n|m|t|s|c|qu|jusqu|lorsqu|puisqu|quoiqu)$/i;
const NEG_WORDS_RE = /^(?:pas|plus|jamais|rien|que\b|qu['’]|besoin|envie)/i;
export function repairTranscriptWords(words) {
  const src = (Array.isArray(words) ? words : [])
    .filter((w) => w && String(w.w ?? "").trim() && Number.isFinite(Number(w.s)) && Number.isFinite(Number(w.e)))
    .map((w) => ({ w: String(w.w).trim(), s: Number(w.s), e: Number(w.e) }))
    .sort((a, b) => a.s - b.s);
  const merged = [];
  for (let i = 0; i < src.length; i++) {
    const cur = src[i];
    const next = src[i + 1];
    const apos = /['’]$/.test(cur.w);
    const head = cur.w.replace(/['’]+$/, "");
    if (next && head && (apos || ELISION_HEAD_RE.test(cur.w))) {
      const tail = next.w.replace(/^['’]+/, "");
      const startsApos = /^['’]/.test(next.w);
      const startsVowel = /^[aeiouyàâäéèêëîïôöùûüh]/i.test(tail);
      if (startsApos || startsVowel) {
        merged.push({ w: `${head}'${tail}`, s: cur.s, e: next.e });
        i++;
        continue;
      }
    }
    merged.push(apos && head ? { ...cur, w: head } : cur);
  }
  const out = [];
  for (let i = 0; i < merged.length; i++) {
    const cur = merged[i];
    const next = merged[i + 1];
    const prev = out[out.length - 1];
    const low = cur.w.toLowerCase();
    if (low === "c" && next) {
      out.push({ ...cur, w: "c'est" });
      continue;
    }
    if (low === "j" && next) {
      out.push({ ...cur, w: "j'ai" });
      continue;
    }
    if ((low === "n" || low === "ne") && next && NEG_WORDS_RE.test(next.w)) {
      const subj = prev ? prev.w.toLowerCase().replace(/['’].*$/, "") : "";
      out.push({ ...cur, w: subj === "tu" ? "n'as" : subj === "je" || subj === "j" ? "n'ai" : "n'a" });
      continue;
    }
    out.push(cur);
  }
  return out;
}

function log(...args) {
  console.log(`[${new Date().toISOString()}] [${WORKER_ID}]`, ...args);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let workerState = {
  running: false,
  activeProject: null,
  processed: 0,
  startedAt: 0,
  lastPingOk: null,
  lastPingAt: 0,
  lastError: "",
  handingOff: false,
};

/** Pause simple entre deux passages de la boucle de claim. */
function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class UserError extends Error {}

/** Blocage anti-robot YouTube : dépend de la sandbox, donc relançable sur une sandbox fraîche. */
class YouTubeAntiBotError extends UserError {
  constructor(message = YOUTUBE_ANTIBOT_MESSAGE, detail = "") {
    super(message);
    this.name = "YouTubeAntiBotError";
    this.code = "YOUTUBE_ANTIBOT";
    this.detail = detail;
  }
}

function fmtDur(sec) {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function api(pathname, { method = "GET", body, raw, headers = {}, allowFail = false } = {}) {
  const h = { authorization: `Bearer ${RUNNER_SECRET}`, ...headers };
  if (body !== undefined && !raw) h["content-type"] = "application/json";
  if (raw) h["content-type"] = h["content-type"] || "application/octet-stream";
  let res;
  try {
    res = await fetch(`${APP_URL}${pathname}`, {
      method,
      headers: h,
      body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if (allowFail) return { ok: false, status: 0, error: String(e) };
    throw new Error(`API injoignable (${method} ${pathname}) : ${e.message}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (allowFail) return { ok: false, status: res.status, error: data?.error || text };
    throw new Error(`API ${method} ${pathname} → ${res.status} : ${String(data?.error || text).slice(0, 300)}`);
  }
  return data;
}

async function progress(projectId, status, pct, stage, leaseSec = 1500, durationSec) {
  log(`progress ${pct}% [${status}] ${stage}`);
  await api(`/api/runner/projects/${projectId}/progress`, {
    method: "POST",
    body: { status, progress: pct, stage, leaseSec, ...(durationSec ? { durationSec } : {}) },
  }).catch((e) => log("progress update failed", e.message));
}

/**
 * Studio live : pousse l'état réel de l'édition (rushs, transcription, moments retenus, copy,
 * montage en cours) vers la session. Volontairement fire-and-forget : n'attend jamais le réseau
 * et n'interrompt jamais le rendu — zéro ralentissement de la production.
 */
function live(projectId, patch) {
  if (!projectId || !patch) return;
  api(`/api/runner/projects/${projectId}/live`, { method: "POST", body: patch, allowFail: true }).catch(() => undefined);
}

function liveEvent(projectId, agent, kind, label, detail) {
  live(projectId, { event: { agent, kind, label, ...(detail ? { detail: String(detail).slice(0, 240) } : {}) } });
}

/** Progression d'une retouche de clip (sans toucher au statut du projet d'origine). */
async function clipJobProgress(jobId, pct, stage) {
  log(`retouche ${pct}% ${stage}`);
  await api(`/api/runner/clip-jobs/${jobId}/progress`, {
    method: "POST",
    body: { status: "running", progress: pct, stage },
  }).catch((e) => log("progress retouche non envoyée", e.message));
}

async function mapLimit(items, limit, fn) {
  const queue = items.map((item, i) => ({ item, i }));
  const results = new Array(items.length);
  async function next() {
    const job = queue.shift();
    if (!job) return;
    results[job.i] = await fn(job.item, job.i);
    await next();
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

async function findSourceFile(dir) {
  const files = await readdir(dir);
  const candidates = [];
  for (const f of files) {
    if (!f.startsWith("source.")) continue;
    if (f.endsWith(".part") || f.endsWith(".ytdl")) continue;
    const st = await stat(path.join(dir, f));
    if (st.size > 1024) candidates.push({ name: f, size: st.size });
  }
  candidates.sort((a, b) => b.size - a.size);
  if (!candidates.length) throw new Error("Aucun fichier source téléchargé");
  return path.join(dir, candidates[0].name);
}

async function tryFindSourceFile(dir) {
  try {
    return await findSourceFile(dir);
  } catch {
    return null;
  }
}

// Dernier recours pour les liens directs (.mp4, .mov, .webm…) : téléchargement HTTP simple
// quand yt-dlp ne produit rien (fichiers servis en application/octet-stream, etc.).
async function directDownload(url, dir) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const m = u.pathname.match(/\.(mp4|mov|m4v|mkv|webm)$/i);
  if (!m) return null;
  const out = path.join(dir, `source.${m[1].toLowerCase()}`);
  try {
    const res = await fetch(u.toString(), {
      redirect: "follow",
      signal: AbortSignal.timeout(10 * 60 * 1000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; ClipAndGo/1.0)" },
    });
    if (!res.ok || !res.body) {
      log(`téléchargement direct : HTTP ${res.status}`);
      return null;
    }
    const ct = res.headers.get("content-type") || "";
    if (/text\/html/i.test(ct)) return null;
    await pipeline(Readable.fromWeb(res.body), createWriteStream(out));
    const st = await stat(out).catch(() => null);
    if (st && st.size > 1024) {
      log(`téléchargement direct ok (${(st.size / 1048576).toFixed(1)} Mo)`);
      return out;
    }
  } catch (e) {
    log(`téléchargement direct impossible : ${e.message}`);
    await rm(out, { force: true }).catch(() => {});
  }
  return null;
}

// Options yt-dlp (cookies, proxy, deno, bgutil, rotation WARP) : voir lib/ytdlp.mjs.

// curl_cffi (impersonation navigateur) n'est pas toujours installé (sandbox cloud notamment).
// On ne tente --impersonate chrome que si yt-dlp annonce une cible Chrome disponible.
let impersonateCheck = null;
async function hasChromeImpersonation() {
  if (!impersonateCheck) {
    impersonateCheck = run("yt-dlp", ["--list-impersonate-targets"], { allowFail: true, timeoutMs: 15000 })
      .then((r) => {
        const text = `${r.stdout || ""}\n${r.stderr || ""}`;
        const line = text.split("\n").find((l) => /^\s*Chrome\s+/i.test(l)) || "";
        return Boolean(line) && !/unavailable/i.test(line);
      })
      .catch(() => false);
  }
  return impersonateCheck;
}

async function downloadUrl(url, dir) {
  const baseArgs = [
    "--no-playlist",
    "--no-warnings",
    "--no-progress",
    "--restrict-filenames",
    ...ytdlpExtraArgs(url),
    "-f",
    "bv*[height<=2160][ext=mp4]+ba[ext=m4a]/bv*[height<=2160][ext=mp4]+ba/b[height<=2160][ext=mp4]/bv*[height<=2160]+ba/b[height<=2160]/b",
    "--merge-output-format",
    "mp4",
    "-o",
    path.join(dir, "source.%(ext)s"),
  ];
  // Téléchargement sans cookies : yt-dlp récent (yt-dlp-ejs) + PO token bgutil + clients récents,
  // puis replis successifs (aucune saisie de cookies demandée à l'utilisateur).
  const attempts = [
    [],
    ["--extractor-args", "youtube:player_client=web_embedded,android_vr,ios"],
    ["--extractor-args", "youtube:player_client=mweb,tv,web_safari"],
    ["--extractor-args", "youtube:player_client=web,web_creator"],
  ];
  if (await hasChromeImpersonation()) attempts.push(["--impersonate", "chrome"]);
  // Proxy WARP du runner : nouvelle série d'essais après rotation de l'IP (3 IP au maximum).
  const warpEligible = ytProxyFor(url).source === "warp";
  if (warpEligible) log("yt-dlp : YouTube via le proxy WARP du runner");
  const maxRounds = warpEligible ? 3 : 1;
  let lastErr = "";
  let antiBotErr = "";
  for (let round = 0; round < maxRounds; round++) {
    let roundAntiBot = false;
    let fatalHit = false;
    for (let i = 0; i < attempts.length; i++) {
      const res = await run("yt-dlp", [...baseArgs, ...attempts[i], url], { allowFail: true, timeoutMs: 12 * 60 * 1000 });
      if (res.code === 0) {
        const file = await tryFindSourceFile(dir);
        if (file) {
          const st = await stat(file);
          log(`yt-dlp ok (${(st.size / 1048576).toFixed(1)} Mo) essai ${i + 1}`);
          return file;
        }
        lastErr = "yt-dlp n'a produit aucun fichier téléchargeable";
      } else {
        lastErr = res.stderr || res.stdout || "";
      }
      // Nettoie les fichiers partiels avant un nouvel essai.
      for (const f of await readdir(dir)) {
        if (f.startsWith("source.")) await rm(path.join(dir, f), { force: true }).catch(() => {});
      }
      const tail = String(lastErr).trim().split("\n").filter(Boolean).slice(-1)[0] || "";
      const antiBot = isYouTubeAntiBotError(url, lastErr);
      if (antiBot) {
        antiBotErr = lastErr;
        roundAntiBot = true;
      }
      // Erreurs définitives (vidéo privée, supprimée, lien inconnu) : inutile d'essayer d'autres clients.
      const fatal = !antiBot && /video is unavailable|video unavailable|private video|has been removed|is not available|unsupported url|is not a valid url|not found|404/i.test(lastErr);
      if (fatal) {
        // L'erreur définitive prime sur un échec anti-robot précédent : pas de rotation WARP.
        fatalHit = true;
        roundAntiBot = false;
        antiBotErr = "";
        break;
      }
      if (!antiBot && !/youtube|sign in|bot|cookies|nsig|player|impersonate|drm|too many requests|try again/i.test(lastErr)) break;
      log(`yt-dlp essai ${i + 1} échoué : ${tail.slice(0, 180)}`);
    }
    if (fatalHit) break;
    if (roundAntiBot && round + 1 < maxRounds && (await rotateWarpProxy(log))) continue;
    break;
  }
  // Liens directs vers un fichier vidéo : téléchargement HTTP simple.
  const direct = await directDownload(url, dir);
  if (direct) return direct;
  if (antiBotErr) throw new YouTubeAntiBotError(YOUTUBE_ANTIBOT_MESSAGE, String(antiBotErr).slice(-500));
  const ytdlpMissing = /ENOENT|not found|introuvable/i.test(lastErr);
  const isYouTube = /youtube\.com|youtu\.be/i.test(url);
  const hint = ytdlpMissing
    ? "Le moteur de rendu cloud n'a pas pu lancer yt-dlp. Réessayez dans quelques minutes."
    : /unsupported url|is not a valid url/i.test(lastErr)
      ? "Ce lien n'est pas reconnu. Utilisez un lien YouTube, TikTok, Instagram ou un lien direct vers un fichier .mp4."
      : /video is unavailable|video unavailable|private video|has been removed|is not available|not found/i.test(lastErr)
        ? "Cette vidéo est indisponible ou privée sur la plateforme source. Vérifiez le lien ou importez le fichier vidéo MP4."
        : /sign in|bot|cookies|login|age-restricted|drm/i.test(lastErr)
          ? isYouTube
            ? "YouTube n'a pas livré cette vidéo depuis le moteur cloud (anti-robot). Réessayez dans un instant ou importez le fichier MP4."
            : "La plateforme source demande une connexion (anti-robot) pour cette vidéo. Importez le fichier vidéo MP4."
          : `Téléchargement impossible depuis ce lien. Importez le fichier vidéo MP4. (${String(lastErr).trim().split("\n").slice(-1)[0].slice(0, 160)})`;
  throw new UserError(hint);
}

// ---------------------------------------------------------------------------
// Audio + transcription
// ---------------------------------------------------------------------------

async function extractAudioChunks(sourcePath, meta, dir, projectId) {
  const full = path.join(dir, "audio.mp3");
  await run("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", sourcePath, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", full]);
  const chunks = [];
  const total = meta.duration;
  for (let start = 0, idx = 0; start < total - 0.3; start += AUDIO_CHUNK_SEC, idx++) {
    const out = path.join(dir, `audio-${String(idx).padStart(2, "0")}.mp3`);
    await run("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error",
      "-ss", String(start), "-t", String(AUDIO_CHUNK_SEC), "-i", full, "-c", "copy", out,
    ]);
    const st = await stat(out).catch(() => null);
    if (st && st.size > 500) chunks.push({ path: out, offset: start, index: idx });
  }
  if (!chunks.length) throw new UserError("La vidéo ne contient pas d'audio exploitable.");
  return chunks;
}

function whisperPython() {
  if (process.env.WHISPER_PY) return process.env.WHISPER_PY;
  if (existsSync(WHISPER_VENV_PY)) return WHISPER_VENV_PY;
  return "python3";
}

let whisperLocalChecked = null;
/** Vérifie une seule fois que faster-whisper local est utilisable (modèle chargé). */
async function localWhisperAvailable() {
  if (process.env.WHISPER_LOCAL === "0") return false;
  if (whisperLocalChecked !== null) return whisperLocalChecked;
  if (!existsSync(WHISPER_SCRIPT)) {
    whisperLocalChecked = false;
    return false;
  }
  try {
    const res = await run(whisperPython(), [WHISPER_SCRIPT, "--check"], { allowFail: true, timeoutMs: 180000 });
    let data = null;
    const lastLine = String(res.stdout || "").trim().split("\n").filter((l) => l.trim().startsWith("{")).pop();
    try {
      data = JSON.parse(lastLine || "null");
    } catch {
      data = null;
    }
    whisperLocalChecked = res.code === 0 && Boolean(data && data.ok);
    if (!whisperLocalChecked) {
      log(`Whisper local indisponible (code ${res.code}) → repli API transcription : ${String(res.stderr || res.stdout || "").trim().split("\n").slice(-2).join(" | ").slice(0, 200)}`);
    }
  } catch (e) {
    whisperLocalChecked = false;
    log(`Whisper local indisponible (${String(e.message).slice(0, 160)}) → repli API transcription`);
  }
  return whisperLocalChecked;
}

/** Dernier moteur de transcription utilisé par transcribeAll (« local » ou « api »). */
let lastTranscriptEngine = "api";

/** Transcrit un morceau audio avec faster-whisper local et décale les timestamps du chunk. */
async function transcribeChunkLocal(chunk, language) {
  const args = [WHISPER_SCRIPT, chunk.path];
  if (language) args.push(String(language));
  const res = await run(whisperPython(), args, { allowFail: true, timeoutMs: 20 * 60 * 1000 });
  if (res.code !== 0) {
    throw new Error(`whisper local code ${res.code} : ${String(res.stderr || res.stdout || "").trim().split("\n").slice(-2).join(" | ").slice(0, 240)}`);
  }
  const line = String(res.stdout || "").trim().split("\n").filter((l) => l.trim().startsWith("{")).pop();
  let data = null;
  try {
    data = JSON.parse(line || "null");
  } catch {
    data = null;
  }
  if (!data || data.ok === false) throw new Error(String(data?.error || "réponse Whisper locale illisible").slice(0, 240));
  const offset = Number(chunk.offset) || 0;
  const words = [];
  for (const w of data.words || []) {
    if (!w) continue;
    const text = String(w.w || "").trim();
    const s = Number(w.s);
    const e = Number(w.e);
    if (!text || !Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    words.push({ w: text, s: Number((s + offset).toFixed(3)), e: Number((e + offset).toFixed(3)) });
  }
  return words;
}

async function transcribeAll(project, chunks, range = null, hooks = null) {
  const allWords = [];
  let done = 0;
  let useLocal = await localWhisperAvailable();
  const language = project?.language || "auto";
  if (useLocal) log(`transcription locale faster-whisper (modèle ${process.env.WHISPER_MODEL || "large-v3-turbo"}, langue ${language}) sur ${chunks.length} morceau(x)`);
  let localOk = 0;
  let apiOk = 0;
  await mapLimit(chunks, useLocal ? 1 : 2, async (chunk) => {
    let words = null;
    if (useLocal) {
      try {
        words = await transcribeChunkLocal(chunk, language);
        localOk++;
      } catch (e) {
        log(`Whisper local en échec sur un morceau : ${String(e.message).slice(0, 200)} → repli API`);
        useLocal = false;
      }
    }
    if (words === null) {
      const buf = await readFile(chunk.path);
      const transcribePath = hooks?.transcribeUrl
        ? `/api/runner/projects/${project.id}/transcribe?ephemeral=1&offset=${chunk.offset}`
        : `/api/runner/projects/${project.id}/transcribe?offset=${chunk.offset}`;
      const res = await api(transcribePath, {
        method: "POST",
        raw: true,
        body: buf,
        headers: { "content-type": "audio/mpeg" },
      });
      words = [];
      for (const w of res.words || []) {
        if (w && w.w && Number.isFinite(w.s) && Number.isFinite(w.e)) words.push(w);
      }
      apiOk++;
    }
    for (const w of words) allWords.push(w);
    done++;
    const pct = range
      ? Math.round(range.from + (done / chunks.length) * (range.to - range.from))
      : 18 + Math.round((done / chunks.length) * 22);
    if (hooks?.onProgress) {
      await hooks
        .onProgress(pct, `Transcription Whisper ${done}/${chunks.length}${chunks.length > 1 ? " du plan de parole" : " de l’audio"}`)
        .catch(() => {});
    } else {
      await progress(
        project.id,
        "transcribing",
        pct,
        `Transcription Whisper ${done}/${chunks.length}${chunks.length > 1 ? " du plan de parole" : " de l’audio"}`,
        1200,
      ).catch(() => {});
    }
  });
  lastTranscriptEngine = localOk > 0 && apiOk === 0 ? "local" : "api";
  const repaired = repairTranscriptWords(allWords);
  const dedup = [];
  for (const w of repaired) {
    const prev = dedup[dedup.length - 1];
    if (prev && Math.abs(prev.s - w.s) < 0.03 && String(prev.w).toLowerCase() === String(w.w).toLowerCase()) continue;
    dedup.push({ w: String(w.w).trim(), s: Number(w.s), e: Number(w.e) });
  }
  return dedup;
}

// ---------------------------------------------------------------------------
// Publication des rendus (GitHub Release publique = stockage open-source)
// ---------------------------------------------------------------------------

async function gh(args, opts = {}) {
  // Jeton GitHub du run (création des releases de clips) : ne pas écraser avec un GH_TOKEN vide.
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
  const env = { ...process.env };
  if (token) env.GH_TOKEN = token;
  else {
    delete env.GH_TOKEN;
    delete env.GITHUB_TOKEN;
  }
  return run("gh", args, {
    allowFail: true,
    env,
    timeoutMs: 6 * 60 * 1000,
    ...opts,
  });
}

async function publishAssets(project, rendered, logFn) {
  const repo = process.env.GITHUB_REPO || GITHUB_REPO;
  const vis = await gh(["repo", "view", repo, "--json", "visibility", "-q", ".visibility"]);
  if (vis.code !== 0) {
    throw new Error(`Dépôt GitHub introuvable ou jeton sans accès (${repo}).`);
  }
  if (vis.stdout.trim().toLowerCase() === "private") {
    throw new UserError("Le dépôt GitHub du moteur doit être public pour héberger les clips (stockage et lecture gratuits).");
  }
  const tag = `media-${project.id}`;
  const existing = await gh(["release", "view", tag, "--repo", repo]);
  if (existing.code !== 0) {
    const created = await gh([
      "release", "create", tag, "--repo", repo,
      "--title", `Clips — ${String(project.title || project.id).slice(0, 80)}`,
      "--notes", `Clips générés automatiquement par CLIP & GO by SuccessNFB.\nProjet : ${project.id}`,
      "--latest=false",
    ]);
    if (created.code !== 0) throw new Error(`Création de la release impossible : ${(created.stderr || "").slice(0, 200)}`);
  }
  const uploads = [];
  for (const r of rendered) {
    // gh release upload conserve le nom de base du fichier local : on renomme
    // explicitement pour que l'URL publique corresponde au nom d'asset attendu.
    const videoName = `clip-${r.idx + 1}-${project.id}.mp4`;
    const coverName = `cover-${r.idx + 1}-${project.id}.jpg`;
    const videoPath = path.join(path.dirname(r.finalPath), videoName);
    const coverPath = path.join(path.dirname(r.coverPath), coverName);
    try {
      await rename(r.finalPath, videoPath);
    } catch {
      await copyFile(r.finalPath, videoPath);
    }
    try {
      await rename(r.coverPath, coverPath);
    } catch {
      await copyFile(r.coverPath, coverPath);
    }
    uploads.push({ r, videoName, coverName, videoPath, coverPath });
  }
  const args = ["release", "upload", tag, "--repo", repo, "--clobber"];
  for (const u of uploads) args.push(u.videoPath, u.coverPath);
  logFn(`upload ${uploads.length * 2} fichiers vers la release ${tag}`);
  const up = await gh(args);
  if (up.code !== 0) {
    throw new Error(`Envoi des clips vers GitHub impossible : ${(up.stderr || up.stdout || "").slice(0, 240)}`);
  }
  const base = `https://github.com/${repo}/releases/download/${tag}`;
  return uploads.map((u) => ({
    idx: u.r.idx,
    videoUrl: `${base}/${encodeURIComponent(u.videoName)}`,
    coverUrl: `${base}/${encodeURIComponent(u.coverName)}`,
  }));
}

// ---------------------------------------------------------------------------
// Traitement d'un projet
// ---------------------------------------------------------------------------

/** Publie les clips rendus puis efface les MP4/couvertures locaux (communs aux deux pipelines). */
async function publishAndCleanup(project, rendered, logFn) {
  const urls = await publishAssets(project, rendered, logFn);
  for (const r of rendered) {
    await rm(r.finalPath, { force: true }).catch(() => {});
    await rm(r.coverPath, { force: true }).catch(() => {});
  }
  return urls;
}

function friendlyError(e) {
  const msg = String(e?.message || e || "Erreur inconnue");
  if (e instanceof UserError) return msg;
  if (/Sign in to confirm|not a bot|cookies/i.test(msg)) {
    return "La plateforme source demande une connexion (anti-robot). Réessayez dans un instant ou importez le fichier MP4.";
  }
  if (/HTTP Error 429|Too Many Requests/i.test(msg)) {
    return "La plateforme source limite les téléchargements pour le moment. Réessayez plus tard ou importez le fichier MP4.";
  }
  if (/No space left|ENOSPC/i.test(msg)) return "Espace disque insuffisant sur le moteur de rendu.";
  return `Le moteur de rendu a échoué : ${msg.slice(0, 300)}`;
}

/** Demande au Worker de relancer le projet sur une sandbox fraîche après un blocage anti-robot. */
async function requestFreshSandbox(projectId, err) {
  workerState.handingOff = true;
  const res = await api(`/api/runner/projects/${projectId}/anti-bot`, {
    method: "POST",
    body: {
      reason: "youtube-antibot",
      detail: String(err?.detail || err?.message || "").slice(0, 500),
    },
    allowFail: true,
  }).catch((e) => ({ ok: false, error: e.message }));
  if (res && res.ok && res.accepted) {
    log(
      `blocage anti-robot YouTube → relance automatique sur une sandbox fraîche` +
        (res.sandbox ? ` (${res.sandbox})` : "") +
        (res.relaunch != null ? ` — relance ${res.relaunch}/${res.maxRelaunches ?? "?"}` : ""),
    );
    return { outcome: "fresh-sandbox" };
  }
  workerState.handingOff = false;
  if (res && res.ok && res.reason === "not-active") {
    log("relance sur sandbox fraîche ignorée : projet déjà repris ou supprimé");
    return { outcome: "ignored" };
  }
  if (res && res.ok && res.reason === "exhausted") {
    return { outcome: "failed", message: YOUTUBE_ANTIBOT_FINAL_MESSAGE };
  }
  const detail = String(res?.error || res?.detail || "").trim();
  return {
    outcome: "failed",
    message: `${YOUTUBE_ANTIBOT_RETRY_FAILED_MESSAGE}${detail ? ` (${detail.slice(0, 180)})` : ""}`,
  };
}

/** Handoff anti-robot, sinon signalement d'échec classique (avec le nom de la sandbox appelante). */
async function handleJobFailure(projectId, e, label) {
  let err = e;
  if (e instanceof YouTubeAntiBotError) {
    if (String(process.env.GITHUB_ACTIONS || "") === "true") {
      // GitHub Actions : les IP des runners sont bloquées par YouTube, relancer un run ne change rien.
      // Échec immédiat avec la marche à suivre (MP4 dans la médiathèque ou secret YT_COOKIES).
      const hasCookies = Boolean(String(process.env.YT_COOKIES || "").trim());
      err = new YouTubeAntiBotError(hasCookies ? YOUTUBE_ANTIBOT_GH_COOKIES_MESSAGE : YOUTUBE_ANTIBOT_GH_MESSAGE, e.detail);
    } else {
      const handoff = await requestFreshSandbox(projectId, e);
      if (handoff.outcome === "fresh-sandbox" || handoff.outcome === "ignored") return handoff.outcome;
      err = new YouTubeAntiBotError(handoff.message);
    }
  }
  const message = friendlyError(err);
  log(`échec ${label}`, message);
  if (err?.stack) console.log(String(err.stack).split("\n").slice(0, 6).join("\n"));
  await api(`/api/runner/projects/${projectId}/fail`, {
    method: "POST",
    body: { error: message, sandbox: RUNNER_SANDBOX_NAME || undefined },
  }).catch((e2) => log("fail report failed", e2.message));
  return undefined;
}

async function processJob(project) {
  if (project.clipEditJob) return processClipEditJob(project);
  if (project.sourceType === "campaign") return processCampaignJob(project);
  const id = project.id;
  const dir = await mkdtemp(path.join(os.tmpdir(), "cg-"));
  log(`projet ${id} « ${project.title} » — ${project.platform}/${project.style}/${project.engine}, tous les passages viraux ${project.minDur}-${project.maxDur}s`);
  try {
    // Clip propre : aucun filigrane ni barre de progression (les options du projet ne peuvent plus les remettre).
    const options = { captions: true, hook: true, ...(project.options || {}), progress: false, watermark: false };

    await progress(id, "downloading", 4, "Préparation de la source", 1800);
    live(id, { source: { title: project.title || "", url: project.sourceUrl || "", platform: project.platform || "", style: project.style || "", engine: project.engine || "" } });
    const sourcePath = await downloadUrl(project.sourceUrl, dir);
    liveEvent(id, "clipio", "download", "Source téléchargée", path.basename(sourcePath));

    const meta = await probe(sourcePath);
    live(id, { source: { durationSec: round2(meta.duration) } });
    log(`source ${meta.width}x${meta.height}, ${fmtDur(meta.duration)}, audio=${meta.hasAudio}`);
    if (meta.duration > MAX_SOURCE_MIN * 60 + 8) {
      throw new UserError(`Vidéo trop longue (${fmtDur(meta.duration)}). La limite est de ${MAX_SOURCE_MIN} minutes.`);
    }
    if (meta.duration < 8) throw new UserError("Vidéo trop courte : il faut au moins 8 secondes de contenu.");
    if (!meta.hasAudio) throw new UserError("Aucune piste audio détectée : impossible de transcrire la vidéo et de créer les sous-titres.");

    await progress(id, "transcribing", 16, "Extraction de la piste audio", 1800, meta.duration);
    const audioChunks = await extractAudioChunks(sourcePath, meta, dir, id);
    const words = await transcribeAll(project, audioChunks);
    if (words.length < 12) {
      throw new UserError("Pas assez de parole détectée dans cette vidéo. CLIP & GO a besoin de dialogue pour trouver des moments forts.");
    }
    const utterances = buildUtterances(words);
    if (!utterances.length) throw new UserError("Transcription vide : aucun texte exploitable.");

    await progress(id, "analyzing", 43, `Analyse de ${utterances.length} phrases • détection des moments forts`, 900);
    live(id, {
      transcript: utterances.map((u) => ({ s: round2(u.s), e: round2(u.e), text: u.text })),
      event: { agent: "clipio", kind: "transcribe", label: `Transcription prête : ${utterances.length} phrases (${fmtDur(meta.duration)})` },
    });
    const analysis = await api(`/api/runner/projects/${id}/analyze`, {
      method: "POST",
      body: { duration: meta.duration, utterances, words: words.map((w) => ({ w: w.w, s: w.s, e: w.e })) },
    });
    const clips = analysis.clips || [];
    if (!clips.length) {
      // Seuil qualité (90 par défaut) : aucun clip ne passe → projet terminé proprement, rien n'est publié.
      if (analysis.minScore) {
        const threshold = Number(analysis.minScore) || 70;
        log(`aucun clip au-dessus de ${threshold}/100 — rien publié`);
        await api(`/api/runner/projects/${id}/complete`, {
          method: "POST",
          body: {
            durationSec: meta.duration || null,
            clips: [],
            emptyOk: true,
            minScore: threshold,
            meta: { quality: { minScore: threshold, retained: 0 } },
          },
        });
        return;
      }
      throw new Error("L'analyse n'a produit aucun clip.");
    }
    log(`analyse : ${clips.length} clips (source=${analysis.source}) — ${clips.map((c) => `${c.score}`).join(", ")}`);

    const rendered = [];
    let lastClipError = null;
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const pct = 48 + Math.round((i / clips.length) * 42);
      await progress(
        id,
        "rendering",
        pct,
        `Rendu du clip ${i + 1}/${clips.length} • score ${clip.score}/100 • ${String(clip.title).slice(0, 42)}`,
        1800,
      );
      live(id, {
        editing: { clipIdx: clip.idx, title: clip.title || "", hook: clip.hook || "", phase: "Montage 4K • titre, sous-titres, habillage" },
        clip: { idx: clip.idx, stage: "rendering" },
        event: { agent: "clipio", kind: "render", label: `Montage du clip ${i + 1}/${clips.length} : ${String(clip.title || "").slice(0, 60)}` },
      });
      try {
        const res = await renderClip({
          source: sourcePath,
          meta,
          clip: { ...clip, words },
          workDir: dir,
          styleId: project.style,
          options,
          engine: project.engine,
          quality: QUALITY,
          // Projet sans campagne : DA Opuscar choisie automatiquement à partir du titre.
          da: autoDaForBrief({ name: project.title, campaignId: project.id }) || null,
          log: (m) => log(`clip ${i + 1}: ${m}`),
        });
        rendered.push(res);
        log(`clip ${i + 1} rendu (${res.engine}, ${res.durationSec}s, ${(res.sizeBytes / 1048576).toFixed(1)} Mo)`);
        // Libère les gros intermédiaires, garde le MP4 final et la couverture pour l'envoi.
        await rm(path.join(dir, `base-${clip.idx}.mp4`), { force: true }).catch(() => {});
        await rm(path.join(dir, `comp-${clip.idx}`), { recursive: true, force: true }).catch(() => {});
      } catch (e) {
        lastClipError = e;
        log(`clip ${i + 1} en échec`, e.message);
      }
    }
    if (!rendered.length) {
      throw new Error(`Aucun clip n'a pu être rendu. ${lastClipError ? String(lastClipError.message).slice(0, 260) : ""}`);
    }

    await progress(id, "rendering", 93, `Publication de ${rendered.length} clip(s) prêts à poster`, 1200);
    const urls = await publishAssets(project, rendered, (m) => log(m));
    for (const r of rendered) {
      await rm(r.finalPath, { force: true }).catch(() => {});
      await rm(r.coverPath, { force: true }).catch(() => {});
    }
    const urlByIdx = new Map(urls.map((u) => [u.idx, u]));
    const payload = rendered.map((r) => {
      const u = urlByIdx.get(r.idx) || {};
      return {
        idx: r.idx,
        videoUrl: u.videoUrl,
        coverUrl: u.coverUrl,
        renderEngine: r.engine,
        width: r.width || 1080,
        height: r.height || 1920,
        durationSec: r.durationSec,
        sizeBytes: r.sizeBytes,
      };
    });
    live(id, {
      clips: payload.map((c) => ({
        idx: c.idx,
        stage: c.videoUrl ? "published" : "error",
        ...(c.videoUrl ? { videoUrl: c.videoUrl } : {}),
        ...(c.coverUrl ? { coverUrl: c.coverUrl } : {}),
        durationSec: c.durationSec,
      })),
      editing: { clipIdx: null, phase: "Clips publiés dans la bibliothèque" },
      event: { agent: "clipio", kind: "publish", label: `${payload.filter((c) => c.videoUrl).length} clip(s) publié(s) dans la bibliothèque` },
    });
    await api(`/api/runner/projects/${id}/complete`, {
      method: "POST",
      body: { durationSec: meta.duration, clips: payload },
    });
    log(`projet ${id} terminé : ${rendered.length} clip(s) en ligne`);
  } catch (e) {
    const outcome = await handleJobFailure(id, e, "projet");
    if (outcome) return outcome;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Campagnes : la génération lit UNIQUEMENT le brief et les fichiers raw/ de la
// campagne, servis par l'API du Worker depuis le stockage privé (D1 + KV).
// ---------------------------------------------------------------------------

/** Télécharge un fichier de campagne (lien Drive direct, ou stockage privé morceau par morceau). */
async function fetchCampaignChunks(campaignId, f, dest, { quiet = false } = {}) {
  await mkdir(path.dirname(dest), { recursive: true });
  if (f.driveId) {
    await fetchDriveDirect(f, dest);
    if (!quiet) log(`raw/${f.name} récupéré depuis le Drive`);
    return true;
  }
  const chunks = Number(f.chunkCount || 0);
  if (!chunks) return false;
  await writeFile(dest, new Uint8Array(0));
  for (let i = 0; i < chunks; i++) {
    let ok = false;
    for (let attempt = 0; attempt < 4 && !ok; attempt++) {
      let res = null;
      try {
        res = await fetch(`${APP_URL}/api/runner/campaigns/${campaignId}/files/${encodeURIComponent(f.id)}/chunk?index=${i}`, {
          headers: { authorization: `Bearer ${RUNNER_SECRET}` },
        });
      } catch {
        res = null;
      }
      if (res && res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) throw new Error("Morceau vide");
        await appendFile(dest, buf);
        ok = true;
      } else {
        await sleep(1500 * (attempt + 1));
      }
    }
    if (!ok) throw new Error(`Morceau ${i + 1}/${chunks} du fichier raw/${f.name} introuvable`);
  }
  if (!quiet) log(`raw/${f.name} récupéré (${chunks} morceau(x))`);
  return true;
}

async function materializeCampaignFiles(campaign, campDir, { skipVideo = false, skipNames = null, onlyNames = null, remoteVideos = null, eagerNames = null } = {}) {
  const list = await api(`/api/runner/campaigns/${campaign.id}/files`, { allowFail: true });
  const files = Array.isArray(list?.files) ? list.files : [];
  const rawDir = path.join(campDir, "raw");
  await mkdir(rawDir, { recursive: true });
  for (const f of files) {
    if (f.folder !== "raw") continue;
    if (onlyNames && !onlyNames.has(f.name)) continue;
    // Montage depuis un lien : on ne télécharge que les assets utiles (logo, musique…), pas les vidéos raw/.
    if (skipVideo && f.kind === "video") continue;
    // Reprise multi-sessions : les talks déjà clippés ne sont pas retéléchargés.
    if (f.kind === "video" && skipNames && skipNames.has(f.name)) {
      log(`raw/${f.name} déjà traité — non retéléchargé`);
      continue;
    }
    const chunks = Number(f.chunkCount || 0);
    if (!chunks) continue;
    const dest = path.join(rawDir, f.name);
    // Tous les fichiers du Drive sont reliés à la campagne : les vidéos sont téléchargées une
    // par une juste avant leur traitement (pas de copie de dizaines de Go au démarrage) ;
    // musiques, logo et autres assets sont prêts tout de suite.
    // Tous les audios du projet sont matérialisés : la musique est choisie par clip selon son humeur.
    const eager = eagerNames
      ? eagerNames.has(f.name) || f.kind === "image" || f.kind === "audio"
      : f.kind !== "video";
    if (!eager) {
      // Musique ou document hors brief : relié à la campagne mais inutile au rendu, pas téléchargé.
      if (f.kind !== "video" || !remoteVideos) continue;
      remoteVideos.push({ id: f.id, name: f.name, size: Number(f.size || 0), chunkCount: chunks, driveId: f.driveId || "" });
      continue;
    }
    try {
      await fetchCampaignChunks(campaign.id, { id: f.id, name: f.name, chunkCount: chunks, driveId: f.driveId || "" }, dest);
    } catch (e) {
      log(`asset raw/${f.name} non téléchargé : ${e.message}`);
    }
  }
  return files;
}

/** Logo de campagne (raw/) → data URL pour le filigrane Remotion (images ≤ 600 Ko uniquement). */
async function imageDataUrl(file) {
  if (!file || !/\.(png|jpe?g|webp)$/i.test(file)) return null;
  const st = await stat(file).catch(() => null);
  if (!st || !st.isFile() || st.size < 16 || st.size > 600 * 1024) return null;
  const ext = path.extname(file).toLowerCase();
  const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  const buf = await readFile(file);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

// ---------------------------------------------------------------------------
// Helpers partagés entre le rendu de campagne et la retouche d'un clip
// ---------------------------------------------------------------------------

/** Options de rendu communes : sous-titres et accroche du projet, sans filigrane ni barre de progression. */
function clipRenderOptions(project) {
  return {
    captions: project.options?.captions !== false,
    hook: project.options?.hook !== false,
    progress: false,
    watermark: false,
  };
}

/**
 * Transcription d'une vidéo : WhisperX si disponible, sinon Whisper local en morceaux,
 * sinon repli API. Retourne les mots horodatés et indique si le repli a servi.
 */
async function transcribeMedia(project, filePath, fileMeta, dir, language, range, hooks = null) {
  let words = null;
  if (process.env.WHISPER_LOCAL_ONLY !== "1") {
    words = await transcribeWithWhisperX(filePath, dir, language, (m) => log(m));
  }
  let fallback = false;
  if (!words || words.length < 8) {
    fallback = true;
    const chunks = await extractAudioChunks(filePath, fileMeta, dir, project.id);
    words = await transcribeAll(project, chunks, range, hooks);
  }
  return { words: words || [], fallback };
}


// ---------------------------------------------------------------------------
// Lot rapide : les 10 meilleurs clips en une passe (au lieu de talk par talk).
// 1. Classe les fichiers par rôle sans rien télécharger (parole vs B-roll/CTA/musique).
// 2. Télécharge et transcrit quelques talks principaux jusqu'à avoir assez de candidats.
// 3. Analyse chaque talk en dryRun (meilleurs moments classés par les données 2026),
//    puis garde les N meilleurs clips globaux.
// 4. Ne télécharge que les B-rolls dont le nom correspond au texte des clips, 2 CTA et
//    2 musiques max (rotation), synthétise les SFX localement.
// 5. Rend les clips en parallèle (CLIP_CONCURRENCY) en 1080×1920, publie en une fois.
// ---------------------------------------------------------------------------

/** Classe les fichiers raw/ par rôle sans télécharger les vidéos. */
function classifyRawFiles(files, brief) {
  const driveFiles = brief.driveFiles && typeof brief.driveFiles === "object" ? brief.driveFiles : {};
  const manualCats = brief.fileCategories && typeof brief.fileCategories === "object" ? brief.fileCategories : {};
  const out = { mains: [], brolls: [], ctas: [], audios: [], images: [] };
  for (const f of files) {
    if (!f || f.folder !== "raw" || !f.name) continue;
    if (f.kind === "audio") {
      out.audios.push(f);
      continue;
    }
    if (f.kind === "image") {
      out.images.push(f);
      continue;
    }
    if (f.kind !== "video") continue;
    const fromDrive = Object.prototype.hasOwnProperty.call(driveFiles, f.name);
    const manual = manualCats[f.name];
    // Catégorie choisie dans la médiathèque : elle prime toujours sur le nom et le rôle Drive.
    if (manual === "music" || manual === "logo" || manual === "consignes" || manual === "other") continue;
    if (manual === "broll") {
      out.brolls.push(f);
      continue;
    }
    if (manual === "cta") {
      out.ctas.push(f);
      continue;
    }
    let role = manual === "talks" ? "auto" : resolveVideoRole(f.name, brief.mediaRoles, fromDrive);
    // Fichier uploadé sans rôle Drive : les indices du nom (broll_…, cta_…) servent au classement,
    // comme dans la médiathèque, pour ne pas traiter un B-roll ou un CTA comme un talk.
    if (role === "auto" && !fromDrive && manual !== "talks") {
      const byName = roleFromFileName(f.name);
      if (byName === "broll" || byName === "cta") role = byName;
    }
    if (role === "broll") out.brolls.push(f);
    else if (role === "cta") out.ctas.push(f);
    else if (role === "auto") out.mains.push(f);
  }
  return out;
}

/** Télécharge un fichier raw/ de campagne s'il n'est pas déjà là. */
async function ensureCampaignRaw(campaign, campDir, f, logFn = () => {}) {
  const dest = path.join(campDir, "raw", f.name);
  const st = await stat(dest).catch(() => null);
  if (st && st.isFile() && st.size > 1024) return dest;
  const chunks = Number(f.chunkCount || 0);
  if (!chunks) return null;
  await fetchCampaignChunks(campaign.id, { id: f.id, name: f.name, chunkCount: chunks, driveId: f.driveId || "" }, dest, { quiet: false });
  return dest;
}

/** Instant du premier mot « chiffre » du clip (pour un tick discret), en secondes relatives. */
function keywordCueAt(words, start, end) {
  for (const w of words || []) {
    if (!w || !(w.s > start + 0.9) || !(w.s < end - 1.2)) continue;
    if (/\d/.test(String(w.w || ""))) return round2(w.s - start);
  }
  return undefined;
}

/** Texte d'un clip (champs copy + paroles de la plage) pour choisir un B-roll pertinent. */
async function runFastCampaignBatch({ project, campaign, dir, campDir, pack, brief, linkedUrl }) {
  const id = project.id;
  const targetClips = Math.max(1, Math.min(50, Math.round(Number(project.options?.targetClips) || 10)));
  const clipConcurrency = Math.max(1, Math.min(4, Math.round(Number(process.env.CLIP_CONCURRENCY) || 3)));
  const scanBudgetMs = Math.max(60, Number(process.env.FAST_SCAN_BUDGET_SEC || 210)) * 1000;
  const startedAt = Date.now();
  if (!campaign?.slug) throw new Error("Campagne introuvable pour ce projet.");
  log(`lot rapide ${campaign.slug} : objectif ${targetClips} clip(s), rendu ×${clipConcurrency}, style=${brief.referenceStyle ? "appris (référence)" : brief.style}`);
  await progress(id, "downloading", 4, `Lot rapide • objectif ${targetClips} meilleurs clips`, 1800);
  live(id, {
    source: {
      title: project.title || campaign.name || "",
      url: linkedUrl || "",
      engine: brief.engine || project.engine || "",
      platform: brief.platform || project.platform || "",
      style: brief.style || project.style || "",
      da: brief.da || "",
    },
  });

  const cpRes = await api(`/api/runner/projects/${id}/checkpoint`, { allowFail: true }).catch(() => null);
  const savedCp = cpRes?.checkpoint && typeof cpRes.checkpoint === "object" ? cpRes.checkpoint : {};
  const skipClipped = project.options?.skipClipped !== false && !linkedUrl;
  const cp = initCampaignCheckpoint(savedCp, {
    campaignClipped: cpRes?.campaignClipped,
    skipClipped,
    fastBatch: true,
  });
  const { doneSet, treatedSet, transcriptSources, skippedRaw, inventory, clipMetas } = cp;
  const blockedTalks = [];
  const treatedBefore = treatedSet.size;
  let idxOffset = cp.idxOffset;
  const publishedBefore = cp.publishedBefore;
  const sessions = cp.sessions;
  let firstDuration = cp.firstDuration;
  let anyCut = cp.anyCut;
  let qualityEmpty = cp.qualityEmpty;
  const scannedNames = [];
  const scanMeta = []; // { name, path, meta, words }
  const talksByName = new Map();
  let lastError = null;

  const saveCheckpoint = async (extra = {}) => {
    await api(`/api/runner/projects/${id}/checkpoint`, {
      method: "POST",
      body: {
        ...(extra.clips ? { clips: extra.clips } : {}),
        ...(Array.isArray(extra.doneVideos) && extra.doneVideos.length ? { doneVideos: extra.doneVideos } : {}),
        checkpoint: checkpointSnapshot(
          {
            doneSet,
            treatedSet,
            idxOffset,
            totalClips: publishedBefore + (extra.published || 0),
            inventory,
            skippedRaw,
            transcriptSources,
            clipMetas,
            firstDuration,
            anyCut,
            qualityEmpty,
            sessions,
          },
          { fastBatch: true },
        ),
      },
    });
  };

  // 1. Classement des médias sans téléchargement.
  await progress(id, "downloading", 6, "Classement des médias (sans téléchargement)", 1800);
  let rawFiles = [];
  try {
    const listRes = await api(`/api/runner/campaigns/${campaign.id}/files`);
    rawFiles = (Array.isArray(listRes?.files) ? listRes.files : []).filter((f) => f.folder === "raw");
  } catch (e) {
    if (!linkedUrl) throw e;
    log(`liste des médias indisponible en mode lien : ${String(e?.message || e).slice(0, 140)}`);
  }
  const sets = classifyRawFiles(rawFiles, brief);
  log(`médias classés : ${sets.mains.length} talk(s), ${sets.brolls.length} B-roll(s), ${sets.ctas.length} CTA, ${sets.audios.length} audio(s)`);

  // 2. Style appris sur la vidéo de référence (une seule fois, puis réutilisé depuis le brief).
  let styleProfile = brief.referenceStyle && typeof brief.referenceStyle === "object" ? brief.referenceStyle : null;
  const refUrls = Array.isArray(brief.referenceUrls)
    ? [...new Set(brief.referenceUrls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)))].slice(0, 3)
    : [];
  const cachedRefs = styleProfile
    ? (Array.isArray(styleProfile.sourceUrls) && styleProfile.sourceUrls.length
        ? styleProfile.sourceUrls
        : [styleProfile.sourceUrl].filter(Boolean))
    : [];
  const sameRefs =
    refUrls.length > 0 &&
    cachedRefs.length === refUrls.length &&
    refUrls.every((u) => cachedRefs.includes(u));
  if (refUrls.length && (!styleProfile || !sameRefs || !styleProfile.accentHex)) {
    const profiles = [];
    for (let i = 0; i < refUrls.length; i++) {
      const refUrl = refUrls[i];
      try {
        await progress(id, "analyzing", 8, `Analyse de la vidéo de référence ${i + 1}/${refUrls.length} (rythme, palette)`, 1800);
        const refDir = path.join(dir, "ref", `r${i}`);
        await mkdir(refDir, { recursive: true });
        profiles.push(await analyzeReferenceUrl(refUrl, { dir: refDir, log: (m) => log(`référence ${i + 1}: ${m}`) }));
      } catch (e) {
        log(`référence ${i + 1} ignorée : ${String(e?.message || e).slice(0, 200)}`);
      }
    }
    const merged = mergeReferenceProfiles(profiles);
    if (merged) {
      styleProfile = merged;
      await api(`/api/runner/campaigns/${campaign.id}/reference-style`, {
        method: "POST",
        body: { profile: merged, sourceUrl: merged.sourceUrl, referenceUrls: refUrls },
      }).catch((e) => log(`profil de référence non enregistré : ${e.message}`));
      log(
        `style de référence appris (${profiles.length}/${refUrls.length}) : ${merged.cutsPerMin} coupes/min, accent ${merged.accentHex}, plan médian ${merged.shotLengthSec} s`,
      );
    } else {
      styleProfile = brief.referenceStyle || null;
      log("aucune référence exploitable, montage sobre par défaut");
    }
  }

  // 3. Talks candidats : liens ou talks principaux (les plus gros fichiers d'abord : ce sont les talks).
  const candidates = [];
  if (linkedUrl) {
    await progress(id, "downloading", 10, "Téléchargement de la vidéo depuis le lien", 1800);
    const linkDir = path.join(dir, "link");
    await mkdir(linkDir, { recursive: true });
    const linkPath = await downloadUrl(linkedUrl, linkDir);
    const linkStat = await stat(linkPath);
    candidates.push({ name: path.basename(linkPath), path: linkPath, size: linkStat.size, linked: true });
  } else {
    const seen = skipClipped ? treatedSet : new Set();
    const mains = sets.mains
      .filter((f) => !seen.has(f.name))
      .sort((a, b) => Number(b.size || 0) - Number(a.size || 0));
    if (!mains.length && skipClipped && sets.mains.length) {
      // Tous les talks du dossier ont été analysés (clips produits ou aucun clip retenu) :
      // le projet se termine proprement au lieu de rester en attente.
      await saveCheckpoint({ published: 0 });
      const all = sets.mains.length;
      await api(`/api/runner/projects/${id}/complete`, {
        method: "POST",
        body: {
          durationSec: firstDuration || null,
          clips: [],
          final: true,
          emptyOk: true,
          minScore: Number(qualityEmpty?.minScore || project.options?.qualityMin || 0),
          meta: {
            fastBatch: true,
            treatedTalks: all,
            totalTalks: all,
            remainingTalks: 0,
            quality: { minScore: Number(qualityEmpty?.minScore || project.options?.qualityMin || 0), retained: publishedBefore, filteredRaws: qualityEmpty?.raws || 0 },
            sessions,
          },
        },
      });
      log(`tous les talks de la campagne ont été traités (${all}/${all})`);
      return "done";
    }
    for (const f of mains) candidates.push({ ...f, path: null, file: f });
  }
  if (!candidates.length) {
    throw new UserError(
      `Le projet « ${campaign.name || campaign.slug} » ne contient aucune vidéo principale à clipper. Ajoutez une vidéo ou un lien, puis relancez la création des clips.`,
    );
  }
  const perTalkTarget = candidates.length === 1 ? targetClips : Math.max(2, Math.min(6, Math.ceil(targetClips / 2)));
  const scanMax = Math.min(candidates.length, Math.max(6, targetClips * 2));
  const pool = [];
  let scanned = 0;
  for (const cand of candidates) {
    if (scanned >= scanMax) break;
    if (pool.length >= targetClips * 1.6 && scanned >= 2) break;
    if (scanned >= 2 && Date.now() - startedAt > scanBudgetMs && pool.length > 0) {
      log(`budget de repérage atteint (${Math.round((Date.now() - startedAt) / 1000)} s) — on garde les ${pool.length} candidat(s)`);
      break;
    }
    let rawPath = cand.path;
    if (!cand.linked) {
      const f = cand.file;
      await progress(id, "downloading", 10, `Téléchargement du talk ${scanned + 1} • ${String(f.name).slice(0, 40)}`, 1800);
      try {
        rawPath = await ensureCampaignRaw(campaign, campDir, f, (m) => log(m));
      } catch (e) {
        const msg = String(e?.message || e);
        if (isTemporaryDriveError(e)) {
          if (!blockedTalks.some((b) => b.name === f.name)) blockedTalks.push({ name: f.name, reason: msg.slice(0, 140) });
          skippedRaw.push({ file: f.name, reason: "Drive temporairement indisponible — nouvelle tentative automatique" });
          log(`raw/${f.name} bloqué temporairement par Drive (${msg.slice(0, 100)}) — retenté automatiquement`);
        } else {
          skippedRaw.push({ file: f.name, reason: msg.slice(0, 120) });
          log(`raw/${f.name} indisponible : ${msg.slice(0, 140)}`);
          treatedSet.add(f.name);
        }
        continue;
      }
      if (!rawPath) {
        skippedRaw.push({ file: f.name, reason: "fichier introuvable" });
        treatedSet.add(f.name);
        continue;
      }
    }
    let meta;
    try {
      meta = await probe(rawPath);
    } catch (e) {
      lastError = new Error(`raw/${cand.name} illisible : ${e.message}`);
      skippedRaw.push({ file: cand.name, reason: "illisible" });
      treatedSet.add(cand.name);
      continue;
    }
    if (!firstDuration) firstDuration = meta.duration;
    if (meta.duration > MAX_SOURCE_MIN * 60 + 8) {
      lastError = new UserError(`Vidéo raw/${cand.name} trop longue (${fmtDur(meta.duration)}). Limite : ${MAX_SOURCE_MIN} minutes.`);
      skippedRaw.push({ file: cand.name, reason: "trop longue" });
      treatedSet.add(cand.name);
      continue;
    }
    if (!meta.hasAudio) {
      if (!cand.linked && meta.duration >= 0.8 && meta.duration <= 300) {
        inventory.push({ file: cand.name, role: "broll", use: "b-roll (sans parole)", durationSec: round2(meta.duration), width: meta.width, height: meta.height, hasAudio: false });
      } else {
        skippedRaw.push({ file: cand.name, reason: "sans piste audio" });
      }
      treatedSet.add(cand.name);
      continue;
    }
    scanned++;
    const transcriptEntry = { file: cand.name, transcript: "fast-batch", cut: null };
    transcriptSources.push(transcriptEntry);
    const pct = Math.min(34, 12 + scanned * 4);
    await progress(id, "transcribing", pct, `Talk ${scanned} • Transcription Whisper • ${String(cand.name).slice(0, 40)}`, 1800, meta.duration);
    let heard;
    try {
      heard = await transcribeMedia(project, rawPath, meta, dir, brief.language, { from: pct, to: Math.min(38, pct + 4) });
    } catch (e) {
      lastError = e;
      log(`transcription ${cand.name} en échec : ${e.message}`);
      skippedRaw.push({ file: cand.name, reason: "transcription en échec" });
      treatedSet.add(cand.name);
      continue;
    }
    const originalMeta = meta;
    const words = heard.words || [];
    const transcriptSource = heard.fallback ? "whisper-local" : "whisperx";
    if (words.length < 12) {
      skippedRaw.push({ file: cand.name, reason: "pas assez de parole" });
      inventory.push({ file: cand.name, role: "auto", use: "ignoré (pas assez de parole)", durationSec: round2(originalMeta.duration), width: originalMeta.width, height: originalMeta.height, hasAudio: true });
      treatedSet.add(cand.name);
      continue;
    }
    // Coupe des passages vides (méthode video-use) : silences + mots parasites. Les mots sont
    // remappés sur la timeline compactée : analyse, sous-titres, B-rolls et SFX restent synchrones.
    let talkPath = rawPath;
    let talkMeta = meta;
    let talkWords = words;
    let cutPath = null;
    let plan = { applied: false, segments: [{ start: 0, end: meta.duration }], removedSec: 0, fillerRemoved: 0, gapsCut: 0 };
    if (brief.cutSilences) {
      plan = buildCutPlan(words, meta.duration);
      if (plan.applied) {
        await progress(
          id,
          "analyzing",
          Math.min(40, 20 + scanned * 5),
          `Talk ${scanned} • Coupe des passages vides (silences)`,
          1200,
          meta.duration,
        );
        const candidateCut = path.join(dir, `cut-fast-${Date.now().toString(36)}-${scanned}.mp4`);
        try {
          await applyCutPlan({ source: rawPath, plan, out: candidateCut, log: (m) => log(m) });
          const cutMeta = await probe(candidateCut);
          const mapped = remapWords(words, plan);
          if (mapped.length < 12) throw new Error("trop peu de mots après la coupe");
          talkPath = candidateCut;
          cutPath = candidateCut;
          talkMeta = cutMeta;
          talkWords = mapped;
          anyCut = true;
        } catch (e) {
          await rm(candidateCut, { force: true }).catch(() => {});
          log(`coupe des passages vides ignorée pour ${cand.name} : ${e.message}`);
          plan = { applied: false, segments: [{ start: 0, end: meta.duration }], removedSec: 0, fillerRemoved: 0, gapsCut: 0 };
          talkPath = rawPath;
          cutPath = null;
          talkMeta = meta;
          talkWords = words;
        }
      } else if (plan.skipped) {
        log(`coupe des passages vides ignorée pour ${cand.name} : ${plan.skipped}`);
      }
    }
    transcriptEntry.cut = plan.applied ? { removedSec: plan.removedSec, segments: plan.segments.length } : null;
    const removeCut = async () => {
      if (cutPath) await rm(cutPath, { force: true }).catch(() => {});
    };
    const utterances = buildUtterances(talkWords);
    if (!utterances.length) {
      skippedRaw.push({ file: cand.name, reason: "transcription vide" });
      await removeCut();
      treatedSet.add(cand.name);
      continue;
    }
    await progress(id, "analyzing", Math.min(42, 20 + scanned * 5), `Analyse ${scanned} • ${targetClips} meilleurs clips visés`, 1200, talkMeta.duration);
    live(id, {
      transcript: utterances.map((u) => ({ s: round2(u.s), e: round2(u.e), text: u.text })),
      source: { durationSec: round2(talkMeta.duration), filename: String(cand.name || "").slice(0, 120) },
      event: {
        agent: "clipio",
        kind: "transcribe",
        label: `Transcription prête : ${utterances.length} phrases (${fmtDur(talkMeta.duration)})`,
        detail: `Whisper local sur ${String(cand.name || "la source").slice(0, 60)}`,
      },
    });
    let analysis;
    try {
      analysis = await api(`/api/runner/projects/${id}/analyze`, {
        method: "POST",
        body: {
          duration: talkMeta.duration,
          utterances,
          words: talkWords.map((w) => ({ w: w.w, s: w.s, e: w.e })),
          targetClips: perTalkTarget,
          dryRun: true,
          brief: {
            name: brief.name, notes: brief.notes, cpm: brief.cpm, geo: brief.geo, tags: brief.tags,
            forbidden: brief.forbidden, accounts: brief.accounts, strict: brief.strict,
          },
        },
      });
    } catch (e) {
      lastError = e;
      log(`analyse ${cand.name} en échec : ${e.message}`);
      skippedRaw.push({ file: cand.name, reason: "analyse en échec" });
      await removeCut();
      treatedSet.add(cand.name);
      continue;
    }
    const clips = Array.isArray(analysis?.clips) ? analysis.clips : [];
    liveEvent(
      id,
      "clipio",
      "analyze",
      clips.length
        ? `Analyse : ${clips.length} moment(s) fort(s) repéré(s)`
        : "Analyse terminée : aucun moment au-dessus du seuil",
      clips.length ? `Meilleur score : ${Math.max(...clips.map((c) => Number(c.score) || 0))}/100` : undefined,
    );
    if (!clips.length) {
      if (analysis?.minScore) {
        const min = Number(analysis.minScore) || 70;
        qualityEmpty = qualityEmpty || { minScore: min, raws: 0 };
        qualityEmpty.raws += 1;
      }
      log(`raw/${cand.name} : aucun clip retenu`);
      inventory.push({ file: cand.name, role: "auto", use: "ignoré (aucun clip au-dessus du seuil)", durationSec: round2(originalMeta.duration), width: originalMeta.width, height: originalMeta.height, hasAudio: true, transcript: transcriptSource });
      await removeCut();
      treatedSet.add(cand.name);
      continue;
    }
    const talk = {
      name: cand.name,
      path: talkPath,
      origPath: rawPath,
      meta: talkMeta,
      words: talkWords,
      plan,
      cutApplied: Boolean(plan.applied),
      linked: Boolean(cand.linked),
    };
    talksByName.set(cand.name, talk);
    scanMeta.push(talk);
    scannedNames.push(cand.name);
    inventory.push({ file: cand.name, role: "auto", use: "clips", durationSec: round2(originalMeta.duration), width: originalMeta.width, height: originalMeta.height, hasAudio: true, transcript: transcriptSource });
    for (const cl of clips) {
      pool.push({ ...cl, sourceName: cand.name });
    }
    log(`analyse ${cand.name} : ${clips.length} candidat(s) (source=${analysis.source}, scores ${clips.map((c) => c.score).join(", ")}) — pool ${pool.length}`);
  }

  // 4. Sélection globale des N meilleurs clips (avec un peu de diversité entre talks).
  const globalRank = (c) => {
    const dur = Math.max(0, Number(c.endSec) - Number(c.startSec));
    let b = 0;
    if (dur >= 24 && dur <= 55) b += 2;
    else if (dur < 15) b -= 3;
    if (/[?？]\s*$/.test(String(c.hook || ""))) b -= 2;
    return Number(c.score || 0) + b;
  };
  pool.sort((a, b) => globalRank(b) - globalRank(a) || Number(a.startSec) - Number(b.startSec));
  const selected = [];
  const perTalkCount = new Map();
  const maxPerTalk = Math.max(3, Math.ceil(targetClips / 2));
  for (const c of pool) {
    if (selected.length >= targetClips) break;
    if ((perTalkCount.get(c.sourceName) || 0) >= maxPerTalk && talksByName.size > 1) continue;
    selected.push(c);
    perTalkCount.set(c.sourceName, (perTalkCount.get(c.sourceName) || 0) + 1);
  }
  if (selected.length < targetClips) {
    for (const c of pool) {
      if (selected.length >= targetClips) break;
      if (!selected.includes(c)) selected.push(c);
    }
  }
  log(`sélection globale : ${selected.length}/${targetClips} clip(s) parmi ${pool.length} candidat(s) (${scanned} talk(s) analysé(s))`);
  live(id, {
    candidates: [...pool]
      .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
      .slice(0, 12)
      .map((c, i) => ({
        idx: idxOffset + i,
        title: c.title || "",
        hook: c.hook || "",
        score: Number(c.score) || 0,
        startSec: Number(c.startSec) || 0,
        endSec: Number(c.endSec) || 0,
        agent: "copyos",
        reason: c.reason || "",
      })),
    clips: selected.map((c, i) => ({
      idx: idxOffset + i,
      title: c.title || "",
      hook: c.hook || "",
      caption: c.caption || "",
      description: c.description || "",
      hashtags: Array.isArray(c.hashtags) ? c.hashtags : [],
      score: Number(c.score) || 0,
      startSec: Number(c.startSec) || 0,
      endSec: Number(c.endSec) || 0,
      stage: "copy",
      copyAgent: "copyos",
    })),
    event: {
      agent: "clipio",
      kind: "select",
      label: `${selected.length} meilleur(s) moment(s) retenu(s) pour le montage`,
      detail: `Parmi ${pool.length} candidat(s) analysés sur ${scanned} talk(s)`,
    },
    editing: selected[0]
      ? { clipIdx: idxOffset, title: selected[0].title || "", hook: selected[0].hook || "", phase: "Préparation du montage" }
      : undefined,
  });
  const selectedTalkNames = new Set(selected.map((c) => c.sourceName));
  // Talks analysés sans aucun clip retenu : définitivement traités (pas de nouvelle analyse).
  for (const n of scannedNames) if (!selectedTalkNames.has(n)) treatedSet.add(n);

  if (!selected.length) {
    const qMin = Number(qualityEmpty?.minScore || project.options?.qualityMin || 0);
    await saveCheckpoint({ published: 0 });
    const remainingTalks = skipClipped ? sets.mains.filter((f) => !treatedSet.has(f.name)) : [];
    const remainingNames = new Set(remainingTalks.map((f) => f.name));
    const blockedPending = blockedTalks.filter((b) => remainingNames.has(b.name));
    const onlyBlocked = remainingTalks.length > 0 && remainingTalks.every((f) => blockedPending.some((b) => b.name === f.name));
    if (onlyBlocked) {
      await api(`/api/runner/projects/${id}/yield`, {
        method: "POST",
        body: {
          stage: `${blockedPending.length} fichier(s) Drive bloqué(s) temporairement • nouvelle tentative automatique dans 10 min`,
          progress: 20,
        },
      });
      log(`tous les talks restants sont bloqués par Drive (${blockedPending.length}) — nouvelle tentative dans 10 min`);
      return "drive-retry";
    }
    if (remainingTalks.length > 0 && scanned > 0) {
      await api(`/api/runner/projects/${id}/yield`, {
        method: "POST",
        body: {
          stage: `Suite auto • ${sets.mains.length - remainingTalks.length}/${sets.mains.length} talk(s) traités • nouvelle analyse`,
          progress: Math.min(90, 20 + Math.round(((sets.mains.length - remainingTalks.length) / Math.max(1, sets.mains.length)) * 70)),
        },
      });
      log(`aucun clip retenu sur ce passage — suite automatique (${remainingTalks.length} talk(s) restant(s))`);
      return "batch-more";
    }
    if (remainingTalks.length > 0 && blockedTalks.length > 0) {
      await api(`/api/runner/projects/${id}/yield`, {
        method: "POST",
        body: {
          stage: `${blockedPending.length || blockedTalks.length} fichier(s) Drive bloqué(s) temporairement • nouvelle tentative automatique dans 10 min`,
          progress: 20,
        },
      });
      log(`tous les talks accessibles sont bloqués par Drive (${blockedTalks.length}) — nouvelle tentative dans 10 min`);
      return "drive-retry";
    }
    // Rien au-dessus du seuil et plus rien à analyser : on termine proprement si un seuil qualité explique le vide.
    if (qualityEmpty || qMin > 0) {
      const threshold = qMin || 70;
      await api(`/api/runner/projects/${id}/complete`, {
        method: "POST",
        body: {
          durationSec: firstDuration || null,
          clips: [],
          final: true,
          emptyOk: true,
          minScore: threshold,
          meta: {
            quality: { minScore: threshold, retained: 0, filteredRaws: qualityEmpty?.raws || scanned },
            fastBatch: true,
            treatedTalks: treatedSet.size,
            totalTalks: sets.mains.length,
            remainingTalks: remainingTalks.length,
          },
        },
      });
      return "done";
    }
    throw new Error(`Aucun clip n'a pu être produit. ${lastError ? String(lastError.message).slice(0, 300) : "Aucun passage viral détecté."}`);
  }

  // 5. Assets utiles uniquement : CTA (2 max), musiques (2 max), B-rolls pertinents (8 max).
  await progress(id, "analyzing", 44, "Préparation des médias utiles (CTA, musique, B-rolls pertinents)", 1800);
  const wordIndex = new Map(rawFiles.map((f) => [f.name, f]));
  const assetPlan = planFastAssetSelection({
    sets,
    selected,
    talksByName,
    brief,
    campDir,
    audioNames: sets.audios.map((f) => f.name),
    maxBroll: 12,
    maxCta: 2,
  });
  const ensureRawAsset = async (name) => {
    const f = wordIndex.get(name);
    if (!f) return null;
    return ensureCampaignRaw(campaign, campDir, f, (m) => log(m));
  };
  const { ctaAssets, musicItems, brollAssets } = await resolveFastAssets({
    plan: assetPlan,
    ensureRaw: ensureRawAsset,
    hasRaw: (name) => wordIndex.has(name),
    probe,
    maxCta: 2,
    maxMusic: 8,
    maxBroll: 12,
    onError: (label, name, e) => log(`${label} ${name} ignoré : ${e.message}`),
  });
  // Lecture réelle des médias avant usage : chaque B-roll, CTA et musique candidat est analysé
  // localement (images, mouvement, luminosité, audio). Un média noir, illisible ou muet est écarté.
  await progress(id, "analyzing", 46, "Analyse des B-rolls, CTA et musiques avant usage", 1500).catch(() => {});
  const assetAnalysis = {};
  const usableCta = [];
  const usableBroll = [];
  const usableMusic = [];
  for (const cta of ctaAssets) {
    const analysis = await analyzeVideoMedia({ file: cta.path, meta: cta.meta, workDir: dir, name: cta.name }).catch(() => null);
    if (analysis) assetAnalysis[`cta:${cta.name}`] = analysis;
    if (analysis?.playable && !analysis.blank) {
      usableCta.push({ ...cta, analysis });
      log(`analyse CTA ${cta.name} : ${analysis.note}`);
    } else {
      log(`CTA ${cta.name} écarté (${analysis?.reason || analysis?.note || "analyse impossible"})`);
    }
  }
  for (const b of brollAssets) {
    const analysis = await analyzeVideoMedia({ file: b.path, meta: b.meta, workDir: dir, name: b.name }).catch(() => null);
    if (analysis) assetAnalysis[`broll:${b.name}`] = analysis;
    if (analysis?.playable && !analysis.blank) {
      usableBroll.push({ ...b, analysis });
      log(`analyse B-roll ${b.name} : ${analysis.note}`);
    } else {
      log(`B-roll ${b.name} écarté (${analysis?.reason || analysis?.note || "analyse impossible"})`);
    }
  }
  for (const m of musicItems) {
    const analysis = await analyzeAudioMedia({ file: m.path, workDir: dir, name: m.name }).catch(() => null);
    if (analysis) assetAnalysis[`music:${m.name}`] = analysis;
    if (analysis?.playable) {
      usableMusic.push({ ...m, analysis });
      log(`analyse musique ${m.name} : ${analysis.note}`);
    } else {
      log(`musique ${m.name} écartée (${analysis?.reason || analysis?.note || "analyse impossible"})`);
    }
  }
  const ctaForRender = usableCta;
  const brollForRender = usableBroll;
  const musicForRender = usableMusic;
  log(
    `assets analysés et retenus : ${ctaForRender.length}/${ctaAssets.length} CTA, ${musicForRender.length}/${musicItems.length} musique(s), ${brollForRender.length}/${brollAssets.length} B-roll(s) pertinent(s) / ${sets.brolls.length}`,
  );
  const sfxBank = brief.sfx ? await buildSfxBank(dir, (m) => log(m)) : {};

  // 6. Rendu parallèle des clips (4K 2160×3840, CTA intégré avant l'habillage, B-roll pertinents, ducking).
  const rendered = [];
  let renderedCount = 0;
  const renderStart = Date.now();
  const daExtraBrolls = Number(opuscarInfo(brief.da)?.recipe?.extraBrolls) || 0;
  const usedMusicNames = new Set();
  await mapLimit(selected, clipConcurrency, async (clip, i) => {
    const clipIdx = idxOffset + i;
    const talk = talksByName.get(clip.sourceName);
    if (!talk) return;
    const speech = clipSpeechEnd({ ...clip, words: talk.words }, Number(talk.meta.duration) || 0);
    const speechStart = speech.start;
    const speechEnd = speech.end;
    const dur = Math.max(1, speechEnd - speechStart);
    const clipTextForMusic = clipTextWithWords(clip, talk);
    const musicForClip = musicForRender.length
      ? pickMusicForClip(clipTextForMusic, musicForRender, { idx: clipIdx, brand: brief.brandKit, used: usedMusicNames })
      : null;
    if (musicForClip) usedMusicNames.add(musicForClip.name);
    const ctaForClip = ctaForRender.length ? pickRotating(ctaForRender, clipIdx) : null;
    const keywordAt = keywordCueAt(talk.words, speechStart, speechEnd);
    // Mêmes fenêtres B-roll que renderClip : sert à caler les ticks SFX sur les coupes réelles.
    const relWords = (talk.words || [])
      .filter((w) => w && w.e > speechStart + 0.02 && w.s < speechEnd - 0.02)
      .map((w) => ({
        w: String(w.w || "").trim(),
        s: round2(Math.max(0, w.s - speechStart)),
        e: round2(Math.min(dur, w.e - speechStart)),
      }))
      .filter((w) => w.w && w.e > w.s);
    const brollWindows = buildBrollWindows(
      dur,
      clipIdx,
      brollForRender,
      buildBrollContext({
        clipText: clipTextForMusic,
        words: relWords,
        styleProfile,
        extraBrolls: daExtraBrolls,
      }),
    );
    await progress(
      id,
      "rendering",
      Math.min(92, 48 + Math.round((renderedCount / Math.max(1, selected.length)) * 42)),
      `Rendu parallèle ${renderedCount + 1}/${selected.length} • score ${clip.score}/100 • ${String(clip.title || "").slice(0, 36)}`,
      2400,
    ).catch(() => {});
    live(id, {
      editing: {
        clipIdx,
        title: clip.title || "",
        hook: clip.hook || "",
        music: musicForClip?.name || null,
        cta: ctaForClip?.name || null,
        brolls: brollWindows.length,
        brollWindows: brollWindows.map((w) => ({ at: round2(w.at), dur: round2(w.len) })),
        phase: brief.da ? `Montage 4K • DA ${brief.da}` : "Montage 4K • titre, sous-titres, habillage",
      },
      clip: { idx: clipIdx, stage: "rendering" },
      event: {
        agent: "clipio",
        kind: "render",
        label: `Montage du clip ${clipIdx + 1}/${selected.length} : ${String(clip.title || "").slice(0, 60)}`,
        detail: [
          musicForClip ? `musique ${musicForClip.name}` : null,
          ctaForClip ? `CTA ${ctaForClip.name}` : null,
          brollWindows.length ? `${brollWindows.length} B-roll(s)` : null,
          brief.da ? `DA ${brief.da}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      },
    });
    try {
      const audioMix = {
        music: musicForClip ? { path: musicForClip.path, gain: 0.3 } : null,
        sfx: brief.sfx
          ? sfxCuesForClip(sfxBank, dur, {
              keywordAt,
              brollAt: brollWindows.map((w) => w.at),
              ctaAt: ctaForClip ? Math.max(0.6, dur - 0.3) : undefined,
            })
          : [],
      };
      const res = await renderClip({
        source: talk.path,
        meta: talk.meta,
        clip: { ...clip, idx: clipIdx, words: talk.words },
        workDir: dir,
        styleId: brief.style,
        styleProfile,
        options: clipRenderOptions(project),
        engine: brief.engine,
        quality: QUALITY,
        audioMix,
        logoDataUrl: null,
        brand: brief.brandKit || null,
        typography: brief.typography || null,
        da: brief.da || null,
        mix: { broll: brollForRender, cta: ctaForClip },
        log: (m) => log(`clip ${clipIdx + 1}: ${m}`),
      });
      live(id, {
        clip: {
          idx: clipIdx,
          stage: "rendered",
          durationSec: round2(res.durationSec),
          engine: res.engine,
          brolls: res.broll,
          music: musicForClip?.name || null,
          cta: res.cta && ctaForClip ? ctaForClip.name : null,
        },
        event: {
          agent: "clipio",
          kind: "render-done",
          label: `Clip ${clipIdx + 1} monté en 4K (${fmtDur(res.durationSec)})`,
          detail: `${res.engine}${res.broll ? ` · ${res.broll} B-roll(s)` : ""}${res.cta ? " · CTA" : ""}`,
        },
      });
      rendered.push({
        ...res,
        musicName: musicForClip?.name || null,
        ctaName: res.cta && ctaForClip ? ctaForClip.name : null,
        sourceFile: clip.sourceName,
        rawStart: round2(unmapTime(Number(clip.startSec), talk.plan)),
        rawEnd: round2(unmapTime(Number(clip.endSec), talk.plan)),
        cutApplied: Boolean(talk.cutApplied),
        title: clip.title,
        hook: clip.hook,
        description: clip.description,
        caption: clip.caption,
        hashtags: clip.hashtags,
        quote: "",
        reason: clip.reason,
        startSec: clip.startSec,
        endSec: clip.endSec,
        score: clip.score,
      });
      log(
        `clip ${clipIdx + 1} rendu (${res.engine}, ${res.durationSec}s, ${(res.sizeBytes / 1048576).toFixed(1)} Mo` +
          `${musicForClip ? `, musique ${musicForClip.name}` : ""}${brief.sfx && audioMix.sfx.length ? `, ${audioMix.sfx.length} SFX` : ""}` +
          `${res.broll ? `, ${res.broll} B-roll pertinent(s) de ${Math.min(4, res.broll * 4)} s` : ""}${res.cta && ctaForClip ? `, CTA ${ctaForClip.name}` : ""})`,
      );
    } catch (e) {
      lastError = e;
      log(`clip ${clipIdx + 1} en échec`, e.message);
    } finally {
      renderedCount++;
      for (const tmp of [`base-${clipIdx}.mp4`, `base-mix-${clipIdx}.mp4`, `base-cta-${clipIdx}.mp4`, `cta-base-${clipIdx}.mp4`]) {
        await rm(path.join(dir, tmp), { force: true }).catch(() => {});
      }
      await rm(path.join(dir, `comp-${clipIdx}`), { recursive: true, force: true }).catch(() => {});
    }
  });
  log(`rendu du lot : ${rendered.length}/${selected.length} clip(s) en ${((Date.now() - renderStart) / 1000).toFixed(1)} s (×${clipConcurrency})`);

  // Libère les rushes téléchargés et les copies coupées après le rendu.
  for (const talk of scanMeta) {
    if (talk.path && talk.path !== talk.origPath) await rm(talk.path, { force: true }).catch(() => {});
    if (!talk.linked && talk.origPath) await rm(talk.origPath, { force: true }).catch(() => {});
  }

  if (!rendered.length) {
    throw new Error(`Aucun clip n'a pu être rendu. ${lastError ? String(lastError.message).slice(0, 300) : ""}`);
  }

  // 7. Publication groupée sur la release GitHub, puis checkpoint + fin de projet.
  await progress(id, "rendering", 94, `Publication de ${rendered.length} clip(s)`, 1800);
  const urls = await publishAndCleanup(project, rendered, (m) => log(m));
  const payload = buildPublishedClipPayload(rendered, urls, { defaultWidth: 1080, defaultHeight: 1920 });
  live(id, {
    clips: payload.map((c) => ({
      idx: c.idx,
      stage: c.videoUrl ? "published" : "error",
      videoUrl: c.videoUrl || undefined,
      coverUrl: c.coverUrl || undefined,
      durationSec: c.durationSec,
    })),
    editing: { clipIdx: null, phase: "Clips publiés dans la bibliothèque" },
    event: {
      agent: "clipio",
      kind: "publish",
      label: `${payload.filter((c) => c.videoUrl).length} clip(s) publié(s) dans la bibliothèque`,
    },
  });
  clipMetas.push(...buildClipMetaEntries(rendered, { defaultWidth: 1080, defaultHeight: 1920 }));
  idxOffset += rendered.length;
  // Seuls les talks dont au moins un clip est rendu sont marqués comme clippés : les talks scannés
  // dont aucun clip n'a été retenu ou dont le rendu a échoué restent disponibles pour une relance.
  const renderedTalks = [...new Set(rendered.map((r) => r.sourceFile).filter((n) => typeof n === "string" && n))];
  for (const n of renderedTalks) {
    doneSet.add(n);
    treatedSet.add(n);
  }
  if (Array.isArray(savedCp.doneVideos)) {
    for (const n of savedCp.doneVideos) doneSet.add(n);
  }
  await saveCheckpoint({ clips: payload, published: rendered.length, doneVideos: renderedTalks });

  const finalTotal = publishedBefore + rendered.length;
  const metaInfo = {
    readOnly: ["brief.json", "raw/"],
    strict: brief.strict,
    compliance: {
      strict: brief.strict,
      aiSummary: brief.strict ? "disabled — sélection et textes extractifs (règles de score + phrases de la transcription, aucun appel LLM)" : "llm",
      aiVoice: "disabled — voix-off IA retirée (audio original uniquement)",
      aiReframe: "disabled — cadrage FFmpeg déterministe",
      autoclip: "règles de score hook-first + données de performance 2026",
      videoUse: anyCut
        ? "coupe silences et mots parasites uniquement (audio original coupé avec la vidéo, fondu 30 ms)"
        : "coupe silences non appliquée (aucun passage vide retenu)",
    },
    voiceover: false,
    tts: "disabled",
    originalAudio: true,
    fastBatch: { enabled: true, targetClips, selected: rendered.length, scannedTalks: scanned, candidates: pool.length, clipConcurrency, totalSec: round2((Date.now() - startedAt) / 1000) },
    referenceStyle: styleProfile
      ? {
          sourceUrl: styleProfile.sourceUrl,
          cutsPerMin: styleProfile.cutsPerMin,
          firstCutSec: styleProfile.firstCutSec,
          shotLengthSec: styleProfile.shotLengthSec,
          accentHex: styleProfile.accentHex,
          textDensity: styleProfile.textDensity,
        }
      : null,
    music: musicForRender.length ? musicForRender.map((m) => `raw/${path.basename(m.path)}`).join(", ") : null,
    musics: musicForRender.map((m) => path.basename(m.path)),
    mediaAnalysis: Object.fromEntries(
      Object.entries(assetAnalysis).map(([k, a]) => [
        k,
        {
          playable: a.playable !== false,
          blank: a.blank === true,
          durationSec: a.durationSec,
          note: a.note || a.reason || "",
          brightness: a.brightness ?? null,
          motion: a.motion ?? null,
          energy: a.energy ?? null,
          loudnessDb: a.loudnessDb ?? null,
        },
      ]),
    ),
    sfx: Object.values(sfxBank).filter(Boolean).map((s) => `${s.source}:${s.kind}`),
    sfxCredits: [],
    cutSilences: { applied: anyCut, method: "video-use (silences >= 0,55 s + mots parasites)" },
    transcript: transcriptSources,
    skipped: skippedRaw,
    language: brief.language,
    sourceUrl: linkedUrl || null,
    drive: brief.driveUrl || null,
    sessions,
    quality: { minScore: qualityEmpty?.minScore || Number(project.options?.qualityMin) || 0, retained: finalTotal, filteredRaws: qualityEmpty?.raws || 0 },
    inventory,
    mixing: {
      broll: brollForRender.map((b) => b.name),
      ctas: ctaForRender.map((c) => c.name),
      cta: ctaForRender[0]?.name || null,
      musics: musicForRender.map((m) => m.name),
      byClip: clipMetas.map((c) => ({
        idx: c.idx,
        cta: c.ctaName || null,
        music: c.musicName || null,
        sourceFile: c.sourceFile || null,
        rawStart: c.rawStart ?? null,
        rawEnd: c.rawEnd ?? null,
        cut: c.cutApplied ?? null,
        burnedSubtitles: c.burnedSubtitles ?? null,
        captions: c.captions ?? null,
        energy: c.energy ?? null,
      })),
      clipsWithBroll: clipMetas.filter((c) => c.broll > 0).length,
      clipsWithCta: clipMetas.filter((c) => c.cta).length,
    },
    graphics: {
      da: brief.da || null,
      das: clipMetas.map((c) => c.da || null),
      engine: clipMetas[0]?.engine || null,
      engines: clipMetas.map((c) => c.engine),
      remotion4k: clipMetas.some((c) => c.engine === "remotion"),
      hyperframes4k: clipMetas.some((c) => c.engine === "hyperframes" && Number(c.width || 0) >= 2160),
      overlayScale: clipMetas.map((c) => c.overlayScale ?? null),
      clips: clipMetas.map((c) => ({
        idx: c.idx,
        engine: c.engine,
        layout: c.layout || null,
        width: c.width || 1080,
        height: c.height || 1920,
        durationSec: c.durationSec,
        sourceFile: c.sourceFile || null,
      })),
    },
  };
  const remainingTalks = skipClipped ? sets.mains.filter((f) => !treatedSet.has(f.name)) : [];
  metaInfo.fastBatch.treatedTalks = treatedSet.size;
  metaInfo.fastBatch.totalTalks = sets.mains.length;
  metaInfo.fastBatch.remainingTalks = remainingTalks.length;
  if (remainingTalks.length > 0) {
    const remainingNames = new Set(remainingTalks.map((f) => f.name));
    const blockedPending = blockedTalks.filter((b) => remainingNames.has(b.name));
    const onlyBlocked = remainingTalks.every((f) => blockedPending.some((b) => b.name === f.name));
    const doneCount = sets.mains.length - remainingTalks.length;
    if (!onlyBlocked && treatedSet.size === treatedBefore) {
      throw lastError || new Error("Aucun nouveau talk n'a pu être traité sur ce passage (rendu en échec).");
    }
    const stage = onlyBlocked
      ? `${blockedPending.length} fichier(s) Drive bloqué(s) temporairement • nouvelle tentative automatique dans 10 min`
      : `Suite auto • ${doneCount}/${sets.mains.length} talk(s) traités • ${rendered.length} nouveau(x) clip(s)`;
    await api(`/api/runner/projects/${id}/yield`, {
      method: "POST",
      body: {
        stage,
        progress: Math.min(95, 40 + Math.round((doneCount / Math.max(1, sets.mains.length)) * 55)),
      },
    });
    log(
      `lot rapide : ${rendered.length} clip(s) publié(s), ${doneCount}/${sets.mains.length} talk(s) traités` +
        `${onlyBlocked ? " — fichiers Drive bloqués, nouvelle tentative dans 10 min" : ` — ${remainingTalks.length} talk(s) restant(s), suite automatique`}`,
    );
    return onlyBlocked ? "drive-retry" : "batch-more";
  }
  await api(`/api/runner/projects/${id}/complete`, {
    method: "POST",
    body: {
      durationSec: firstDuration || null,
      clips: [],
      final: true,
      emptyOk: false,
      minScore: metaInfo.quality.minScore,
      meta: metaInfo,
    },
  });
  log(`lot rapide terminé : ${rendered.length} clip(s) publié(s) en ${fmtDur((Date.now() - startedAt) / 1000)} (${scanned} talk(s) analysé(s) sur ${sets.mains.length || 1}) — tous les talks traités`);
  return "done";
}

async function processCampaignJob(project) {
  const id = project.id;
  const campaign = project.campaign;
  const dir = await mkdtemp(path.join(os.tmpdir(), "cg-camp-"));
  const campDir = path.join(dir, "campaign");
  log(`campagne ${campaign?.slug || "?"} → projet ${id} « ${project.title} »`);
  try {
    if (!campaign?.slug) throw new Error("Campagne introuvable pour ce projet.");
    await progress(id, "downloading", 4, "Lecture du brief et préparation de la source", 1800);

    // 1. Seules sources lues : le brief et les fichiers raw/ de cette campagne, servis
    //    par l'API du Worker depuis le stockage privé (D1 + KV). Rien n'est lu dans git.
    const pack = await api(`/api/runner/campaigns/${campaign.id}/brief`);
    const baseBrief = normalizeBrief(pack?.brief, campaign.slug);
    // Le style, le moteur, la langue et les durées choisis au lancement (ou via « Changer de style »)
    // sont portés par le projet : ils priment sur le brief de campagne.
    const brief = applyProjectRunSettings(baseBrief, project);
    // Habillage Lemo-Opuscar : DA du brief, sinon choisie automatiquement pour la campagne.
    brief.da = brief.da || autoDaForBrief({ ...brief, campaignId: campaign.id, campaignName: campaign.name });
    // Montage depuis un lien (YouTube, TikTok, Instagram, .mp4) : le moteur télécharge la vidéo
    // et applique le brief, le logo et les options du projet. Sans lien : vidéos raw/ habituelles.
    const linkedUrl = /^https?:\/\//i.test(String(project.sourceUrl || "")) ? String(project.sourceUrl) : "";
    // Lot rapide par défaut : quelques talks analysés, les N meilleurs clips rendus en parallèle.
    if (project.options?.fastBatch !== false) {
      return await runFastCampaignBatch({ project, campaign, dir, campDir, pack, brief, linkedUrl });
    }
    // Reprise multi-sessions : point de reprise du projet + talks déjà clippés dans la campagne
    // (toutes générations confondues) pour ne jamais refaire un talk déjà traité.
    const cpRes = await api(`/api/runner/projects/${id}/checkpoint`, { allowFail: true }).catch(() => null);
    const savedCp = cpRes?.checkpoint && typeof cpRes.checkpoint === "object" ? cpRes.checkpoint : {};
    const skipClipped = project.options?.skipClipped !== false && !linkedUrl;
    const cp = initCampaignCheckpoint(savedCp, {
      campaignClipped: cpRes?.campaignClipped,
      skipClipped,
      fastBatch: false,
    });
    const { doneSet, inventory, skippedRaw, transcriptSources, clipMetas } = cp;
    const eagerNames = new Set();
    for (const n of campaignMusicNames(brief)) eagerNames.add(n);
    if (brief.logo) eagerNames.add(brief.logo);
    const remoteVideos = [];
    const campFiles = await materializeCampaignFiles(campaign, campDir, {
      skipVideo: Boolean(linkedUrl),
      skipNames: linkedUrl ? null : doneSet,
      remoteVideos,
      eagerNames,
    });
    const allAudioNames = (Array.isArray(campFiles) ? campFiles : [])
      .filter((f) => f && f.folder === "raw" && f.kind === "audio" && f.name)
      .map((f) => f.name);
    let rawVideos;
    if (linkedUrl) {
      await progress(id, "downloading", 6, "Téléchargement de la vidéo depuis le lien", 1800);
      const linkDir = path.join(dir, "link");
      await mkdir(linkDir, { recursive: true });
      const linkPath = await downloadUrl(linkedUrl, linkDir);
      const linkStat = await stat(linkPath);
      rawVideos = [{ name: path.basename(linkPath), path: linkPath, size: linkStat.size }];
      log(`lien ${linkedUrl} → ${rawVideos[0].name} (${(linkStat.size / 1048576).toFixed(1)} Mo)`);
    } else {
      rawVideos = await listRawVideos(campDir);
      const onDisk = new Set(rawVideos.map((r) => r.name));
      for (const rv of remoteVideos) {
        if (onDisk.has(rv.name)) continue;
        rawVideos.push({ name: rv.name, path: null, size: Number(rv.size || 0), remote: rv });
      }
      rawVideos.sort((a, b) => a.name.localeCompare(b.name, "fr"));
    }
    if (!rawVideos.length) {
      throw new UserError(
        `Le projet « ${campaign.name || campaign.slug} » ne contient aucune vidéo. Ajoutez au moins une vidéo (MP4, MOV, capture de stream…) ou collez un lien YouTube, TikTok ou Instagram, puis relancez la création des clips.`,
      );
    }
    log(
      `brief : ${brief.strict ? "PROJET STRICT (zéro IA ajoutée : aucun texte LLM, aucune voix-off IA, aucun recadrage IA)" : "projet standard"}, audio original uniquement, coupe silences=${brief.cutSilences}, sfx=${brief.sfx}, ${linkedUrl ? `source=${linkedUrl}` : `${rawVideos.length} vidéo(s)`}, tous les passages viraux, style=${brief.style}, moteur=${brief.engine}`,
    );
    await progress(id, "downloading", 8, `Brief lu • ${rawVideos.length} vidéo(s)`, 1800);

    // 2. Banque SFX (earshot puis Openverse) + musiques d'ambiance du brief (raw/ uniquement).
    //    Plusieurs musiques (import Drive) : une musique différente est prise à chaque clip.
    const sfxBank = brief.sfx ? await buildSfxBank(dir, (m) => log(m)) : {};
    // Seuls brief.music et brief.musics font foi : vider la musique dans l'interface l'enlève vraiment
    // (les rôles Drive mediaRoles ne réinjectent pas une musique non choisie).
    const styleProfile = brief.referenceStyle && typeof brief.referenceStyle === "object" ? brief.referenceStyle : null;
    // Toutes les musiques du projet (pas une seule imposée) : l'humeur de chaque clip choisit la sienne.
    const musicNames = [...new Set([...campaignMusicNames(brief), ...allAudioNames])];
    const rawMusicItems = loadMusicItems(musicNames, campDir, (name) =>
      log(`musique « ${name} » introuvable dans raw/ → ignorée`),
    );
    const musicItems = [];
    for (const m of rawMusicItems) {
      const analysis = await analyzeAudioMedia({ file: m.path, workDir: dir, name: m.name }).catch(() => null);
      if (!analysis) continue;
      if (analysis.playable) {
        musicItems.push({ ...m, analysis });
        log(`analyse musique ${m.name} : ${analysis.note}`);
      } else {
        log(`musique ${m.name} écartée (${analysis.reason || analysis.note || "illisible"})`);
      }
    }
    log(`musiques analysées : ${musicItems.length ? musicItems.map((m) => m.name).join(", ") : "aucune"}`);
    // Clip propre : aucun logo ni filigrane n'est incrusté (le logo du brief reste une image de marque du projet).
    const logoDataUrl = null;
    if (brief.logo) log(`logo « ${brief.logo} » conservé dans le projet, non incrusté (clips sans filigrane)`);

    let idxOffset = cp.idxOffset;
    let publishedClips = cp.publishedBefore;
    let anyCut = cp.anyCut;
    let lastError = null;
    let qualityEmpty = cp.qualityEmpty;
    let firstDuration = cp.firstDuration;
    const sessions = cp.sessions;
    // Classement des vidéos (import Drive ou noms CTA / B-roll) : chaque vidéo est ouverte
    // (probe puis transcription) ; CTA et B-roll sont mis de côté pour le mixage.
    const brollAssets = [];
    // Plusieurs CTA : un CTA différent est ajouté à la fin de chaque clip (rotation).
    const ctaAssets = [];
    let yielded = false;
    let lastTalkMs = 0;
    const driveBlockedMains = [];
    const sessionStartedAt = workerState.startedAt || Date.now();
    const likelyMain = (name) => {
      const fd = Boolean(brief.driveFiles && Object.prototype.hasOwnProperty.call(brief.driveFiles, name));
      return resolveVideoRole(name, brief.mediaRoles, fd) === "auto";
    };
    const remainingMains = rawVideos.filter((r) => !doneSet.has(r.name) && likelyMain(r.name)).length;
    const mainTotal = Math.max(1, doneSet.size + remainingMains);
    const saveCheckpoint = async (extra = {}) => {
      await api(`/api/runner/projects/${id}/checkpoint`, {
        method: "POST",
        body: {
          ...(extra.doneVideo ? { doneVideo: extra.doneVideo } : {}),
          ...(extra.clips ? { clips: extra.clips } : {}),
          checkpoint: checkpointSnapshot({
            doneSet,
            idxOffset,
            totalClips: publishedClips,
            inventory,
            skippedRaw,
            transcriptSources,
            clipMetas,
            firstDuration,
            anyCut,
            qualityEmpty,
            sessions,
          }),
        },
      });
    };
    const markVideoDone = async (name) => {
      if (doneSet.has(name)) return;
      doneSet.add(name);
      await saveCheckpoint({ doneVideo: name }).catch((e) => log("checkpoint non enregistré", e.message));
    };

    // Toutes les vidéos du projet sont traitées, sans plafond (ni 4 vidéos, ni 10 clips).
    // Si la session de rendu (sandbox 40 min) arrive à son terme, le talk suivant est reporté :
    // sortie propre (/yield) puis nouvelle session enchaînée sur le même projet.
    for (let vi = 0; vi < rawVideos.length; vi++) {
      const raw = rawVideos[vi];
      if (doneSet.has(raw.name)) {
        log(`raw/${raw.name} : déjà traité (reprise) — ignoré`);
        continue;
      }
      if (raw.remote) {
        // Vidéo du Drive (ou de la campagne) téléchargée seulement maintenant, juste avant usage.
        const dest = path.join(campDir, "raw", raw.name);
        if (likelyMain(raw.name)) {
          await progress(
            id,
            "downloading",
            Math.max(4, Math.round(Number(project.progress || 0))),
            `Téléchargement de raw/${raw.name}`,
            1800,
          ).catch(() => {});
        }
        try {
          await fetchCampaignChunks(campaign.id, raw.remote, dest);
        } catch (e) {
          // Google Drive limite parfois un fichier précis (quota temporaire) : on continue avec
          // les autres fichiers ; un talk non téléchargé est retenté à la prochaine session.
          log(`raw/${raw.name} indisponible pour l'instant : ${e.message}`);
          skippedRaw.push({ file: raw.name, reason: "Drive temporairement indisponible" });
          if (likelyMain(raw.name)) {
            driveBlockedMains.push(raw.name);
            inventory.push({ file: raw.name, role: "auto", use: "en attente (Drive indisponible)" });
          }
          continue;
        }
        raw.path = dest;
        raw.remote = null;
      }
      let meta;
      try {
        meta = await probe(raw.path);
      } catch (e) {
        lastError = new Error(`raw/${raw.name} illisible : ${e.message}`);
        log(lastError.message);
        skippedRaw.push({ file: raw.name, reason: "illisible" });
        if (likelyMain(raw.name)) await markVideoDone(raw.name);
        continue;
      }
      if (!firstDuration) firstDuration = meta.duration;
      log(`raw/${raw.name} : ${meta.width}x${meta.height}, ${fmtDur(meta.duration)}, audio=${meta.hasAudio}`);
      if (meta.duration > MAX_SOURCE_MIN * 60 + 8) {
        lastError = new UserError(`Vidéo raw/${raw.name} trop longue (${fmtDur(meta.duration)}). Limite : ${MAX_SOURCE_MIN} minutes.`);
        log(lastError.message);
        skippedRaw.push({ file: raw.name, reason: "trop longue" });
        if (likelyMain(raw.name)) await markVideoDone(raw.name);
        continue;
      }
      // Rôle déclaré pour les fichiers du Drive (brief.mediaRoles / brief.driveFiles) : CTA et B-roll
      // ne deviennent jamais des clips. Un fichier d'un projet classique (sans Drive) reste une
      // vidéo à clipper, même si son nom contient « cta » ou « b-roll ».
      const fromDrive = Boolean(brief.driveFiles && Object.prototype.hasOwnProperty.call(brief.driveFiles, raw.name));
      const role = resolveVideoRole(raw.name, brief.mediaRoles, fromDrive);
      const briefMeta = { durationSec: Math.round(meta.duration * 10) / 10, width: meta.width, height: meta.height, hasAudio: meta.hasAudio };
      if (role === "asset") {
        inventory.push({ file: raw.name, role: "asset", use: "ignoré", ...briefMeta });
        continue;
      }
      if (role === "broll") {
        if (meta.duration < 2.4) {
          skippedRaw.push({ file: raw.name, reason: "B-roll trop court (minimum 2,4 s)" });
          inventory.push({ file: raw.name, role: "broll", use: "ignoré (trop court, minimum 2,4 s)", ...briefMeta });
          continue;
        }
        const analysis = await analyzeVideoMedia({ file: raw.path, meta, workDir: dir, name: raw.name }).catch(() => null);
        if (!analysis?.playable || analysis.blank) {
          skippedRaw.push({ file: raw.name, reason: "B-roll noir ou illisible" });
          inventory.push({ file: raw.name, role: "broll", use: "ignoré (noir ou illisible)", ...briefMeta });
          log(`raw/${raw.name} : B-roll écarté (${analysis?.reason || analysis?.note || "analyse impossible"})`);
          continue;
        }
        brollAssets.push({ name: raw.name, path: raw.path, meta, analysis });
        inventory.push({ file: raw.name, role: "broll", use: `b-roll · ${analysis.note}`, ...briefMeta });
        log(`raw/${raw.name} : B-roll (${fmtDur(meta.duration)}) analysé — ${analysis.note}`);
        continue;
      }
      if (role === "cta") {
        if (meta.duration < 0.8) {
          skippedRaw.push({ file: raw.name, reason: "CTA trop court" });
          inventory.push({ file: raw.name, role: "cta", use: "ignoré (trop court)", ...briefMeta });
          continue;
        }
        if (ctaAssets.length >= 8) {
          inventory.push({ file: raw.name, role: "cta", use: "ignoré (8 CTA déjà retenus)", ...briefMeta });
          log(`raw/${raw.name} : CTA au-delà de 8 ignoré`);
          continue;
        }
        const ctaAnalysis = await analyzeVideoMedia({ file: raw.path, meta, workDir: dir, name: raw.name }).catch(() => null);
        if (ctaAnalysis?.playable && !ctaAnalysis.blank) {
          ctaAssets.push({ name: raw.name, path: raw.path, meta, analysis: ctaAnalysis });
          inventory.push({ file: raw.name, role: "cta", use: `cta (rotation entre clips) · ${ctaAnalysis.note}`, ...briefMeta });
        } else {
          inventory.push({ file: raw.name, role: "cta", use: "ignoré (noir ou illisible)", ...briefMeta });
        }
        log(`raw/${raw.name} : CTA (${fmtDur(meta.duration)}) — pool de CTA, un CTA différent par clip`);
        continue;
      }
      if (!meta.hasAudio) {
        // Vidéo du Drive sans piste audio : ouverte et utilisée comme B-roll si elle est courte.
        if (fromDrive && meta.duration >= 2.4 && meta.duration <= 300) {
          const analysis = await analyzeVideoMedia({ file: raw.path, meta, workDir: dir, name: raw.name }).catch(() => null);
          if (analysis?.playable && !analysis.blank) {
            brollAssets.push({ name: raw.name, path: raw.path, meta, analysis });
            inventory.push({ file: raw.name, role: "broll", use: `b-roll (sans parole) · ${analysis.note}`, ...briefMeta, hasAudio: false });
            log(`raw/${raw.name} : sans piste audio → B-roll (${fmtDur(meta.duration)}) analysé — ${analysis.note}`);
          } else {
            inventory.push({ file: raw.name, role: "broll", use: "ignoré (noir, illisible ou trop court)", ...briefMeta, hasAudio: false });
          }
        } else {
          lastError = new UserError(`raw/${raw.name} n'a pas de piste audio : impossible de transcrire et de synchroniser les sous-titres.`);
          log(lastError.message);
          skippedRaw.push({ file: raw.name, reason: "sans piste audio" });
          inventory.push({ file: raw.name, role: "auto", use: "ignoré (sans audio)", ...briefMeta });
          await markVideoDone(raw.name);
        }
        continue;
      }

      // Temps de rendu : ne jamais dépasser la session (sandbox 40 min, budget worker 35 min).
      // On arrête proprement avant un talk qui ne tiendrait pas dans le temps restant.
      const elapsedMs = Date.now() - sessionStartedAt;
      const remainingMs = MAX_RUN_SECONDS > 0 ? MAX_RUN_SECONDS * 1000 - elapsedMs : Infinity;
      // Avant le premier talk, réserve prudente (téléchargement des assets déjà fait) ;
      // ensuite, on se fie à la durée réelle du talk précédent (+ 8 %).
      const firstTalkReserveMs = Math.max(
        60 * 1000,
        Math.min(8 * 60 * 1000, MAX_RUN_SECONDS > 0 ? MAX_RUN_SECONDS * 1000 * 0.4 : 8 * 60 * 1000),
      );
      const estNextMs = lastTalkMs > 0 ? Math.round(lastTalkMs * 1.08) : firstTalkReserveMs;
      if (remainingMs < Math.max(estNextMs, 60 * 1000)) {
        yielded = true;
        log(`temps de session presque écoulé (${Math.round(elapsedMs / 1000)} s) — talk raw/${raw.name} reporté à la session suivante`);
        break;
      }
      const talkStartAt = Date.now();
      // Progression globale de la campagne (tient compte des talks déjà faits aux sessions précédentes).
      const talkNo = Math.min(mainTotal, doneSet.size + 1);
      const talkBase = (frac) =>
        Math.min(94, Math.max(9, Math.round(8 + (80 * Math.min(mainTotal, doneSet.size + frac)) / mainTotal)));
      await progress(id, "transcribing", talkBase(0.05), `Talk ${talkNo}/${mainTotal} • Transcription Whisper • raw/${raw.name}`, 1800, meta.duration);

      // 3. Sous-titres : WhisperX si disponible (hors sandbox locale), sinon Whisper local
      // faster-whisper (sandbox), sinon repli API (Workers AI / Whisper).
      let transcriptSource = "whisperx";
      const heard = await transcribeMedia(project, raw.path, meta, dir, brief.language, {
        from: talkBase(0.06),
        to: talkBase(0.25),
      });
      let words = heard.words;
      if (heard.fallback) transcriptSource = lastTranscriptEngine === "local" ? "whisper-local" : "workers-ai";
      if (!words || words.length < 12) {
        // Courte vidéo du Drive sans parole : B-roll (utilisée en coupe) ; sinon ignorée.
        if (fromDrive && meta.duration >= 2.4 && meta.duration <= 120) {
          const analysis = await analyzeVideoMedia({ file: raw.path, meta, workDir: dir, name: raw.name }).catch(() => null);
          if (analysis?.playable && !analysis.blank) {
            brollAssets.push({ name: raw.name, path: raw.path, meta, analysis });
            inventory.push({ file: raw.name, role: "broll", use: `b-roll (sans parole) · ${analysis.note}`, ...briefMeta, transcript: transcriptSource });
            log(`raw/${raw.name} : pas de parole → B-roll (${fmtDur(meta.duration)}) analysé — ${analysis.note}`);
          } else {
            inventory.push({ file: raw.name, role: "broll", use: "ignoré (noir, illisible ou trop court)", ...briefMeta, transcript: transcriptSource });
          }
        } else {
          lastError = new UserError(`Pas assez de parole détectée dans raw/${raw.name}.`);
          log(lastError.message);
          skippedRaw.push({ file: raw.name, reason: "pas assez de parole" });
          inventory.push({ file: raw.name, role: "auto", use: "ignoré (pas assez de parole)", ...briefMeta, transcript: transcriptSource });
          await markVideoDone(raw.name);
        }
        continue;
      }
      // Appel à l'action court (lien en bio, abonne-toi…) : CTA repéré en ouvrant une vidéo du Drive.
      if (fromDrive && looksLikeCtaText(words.map((w) => w.w).join(" "), meta.duration, words.length) && ctaAssets.length < 8) {
        const ctaAnalysis = await analyzeVideoMedia({ file: raw.path, meta, workDir: dir, name: raw.name }).catch(() => null);
        if (ctaAnalysis?.playable && !ctaAnalysis.blank) {
          ctaAssets.push({ name: raw.name, path: raw.path, meta, analysis: ctaAnalysis });
          inventory.push({ file: raw.name, role: "cta", use: `cta (repéré dans la transcription) · ${ctaAnalysis.note}`, ...briefMeta, transcript: transcriptSource });
          log(`raw/${raw.name} : appel à l'action détecté → CTA (${fmtDur(meta.duration)}) analysé — ${ctaAnalysis.note}`);
          continue;
        }
      }
      inventory.push({ file: raw.name, role: "auto", use: "clips", ...briefMeta, transcript: transcriptSource });

      // 4. Coupe des passages vides (méthode video-use) : silences + mots parasites, audio original intact.
      let sourceUsed = raw.path;
      let plan = { applied: false, segments: [{ start: 0, end: meta.duration }], removedSec: 0, fillerRemoved: 0, gapsCut: 0 };
      if (brief.cutSilences) {
        plan = buildCutPlan(words, meta.duration);
        if (plan.applied) {
          await progress(id, "analyzing", talkBase(0.28), `Talk ${talkNo}/${mainTotal} • Coupe des passages vides (silences)`, 1200, meta.duration);
          try {
            const cutOut = path.join(dir, `cut-${Date.now().toString(36)}.mp4`);
            await applyCutPlan({ source: raw.path, plan, out: cutOut, log: (m) => log(m) });
            const cutMeta = await probe(cutOut);
            const mapped = remapWords(words, plan);
            if (mapped.length < 12) throw new Error("trop peu de mots après la coupe");
            sourceUsed = cutOut;
            meta = cutMeta;
            words = mapped;
            anyCut = true;
          } catch (e) {
            log(`coupe des passages vides ignorée : ${e.message}`);
            plan = { applied: false, segments: [{ start: 0, end: meta.duration }], removedSec: 0, fillerRemoved: 0, gapsCut: 0 };
            sourceUsed = raw.path;
            meta = await probe(raw.path);
          }
        } else if (plan.skipped) {
          log(`coupe des passages vides ignorée : ${plan.skipped}`);
        } else {
          log("pas de passage vide à couper");
        }
      }
      transcriptSources.push({ file: raw.name, transcript: transcriptSource, cut: plan.applied ? { removedSec: plan.removedSec, segments: plan.segments.length } : null });

      const utterances = buildUtterances(words);
      if (!utterances.length) {
        lastError = new UserError(`Transcription vide pour raw/${raw.name}.`);
        await markVideoDone(raw.name);
        continue;
      }
      await progress(id, "analyzing", talkBase(0.32), `Talk ${talkNo}/${mainTotal} • Analyse de ${utterances.length} phrases`, 900, meta.duration);
      const analysis = await api(`/api/runner/projects/${id}/analyze`, {
        method: "POST",
        body: {
          duration: meta.duration,
          utterances,
          words: words.map((w) => ({ w: w.w, s: w.s, e: w.e })),
          append: idxOffset > 0,
          idxOffset,
          brief: { name: brief.name, notes: brief.notes, cpm: brief.cpm, geo: brief.geo, tags: brief.tags, forbidden: brief.forbidden, accounts: brief.accounts, strict: brief.strict },
        },
      });
      const clips = analysis.clips || [];
      if (!clips.length) {
        if (analysis.minScore) {
          const min = Number(analysis.minScore) || 70;
          qualityEmpty = qualityEmpty || { minScore: min, raws: 0 };
          qualityEmpty.raws += 1;
          log(`aucun clip au-dessus de ${min}/100 pour raw/${raw.name} — rien retenu`);
        } else {
          log(`aucun clip retenu pour raw/${raw.name}`);
        }
        if (sourceUsed !== raw.path) await rm(sourceUsed, { force: true }).catch(() => {});
        lastTalkMs = Date.now() - talkStartAt;
        if (analysis.minScore) {
          // Seuil qualité non atteint : talk terminé pour ce projet, mais pas marqué « clippé »
          // pour la campagne (une génération avec un seuil plus bas pourra le reprendre).
          doneSet.add(raw.name);
          await saveCheckpoint().catch((e) => log("checkpoint non enregistré", e.message));
        } else {
          await markVideoDone(raw.name);
        }
        continue;
      }
      idxOffset += clips.length;
      log(`analyse ${raw.name} : ${clips.length} clip(s) (source=${analysis.source}) — scores ${clips.map((c) => c.score).join(", ")}`);
      const talkRendered = [];

      for (let ci = 0; ci < clips.length; ci++) {
        const clip = clips[ci];
        const speech = clipSpeechEnd({ ...clip, words }, Number(meta.duration) || 0);
        const dur = Math.max(1, speech.end - speech.start);
        const clipText = clipTextWithWords(clip, { words });
        const pct = talkBase(0.36 + (0.56 * (ci + 1)) / Math.max(1, clips.length));
        await progress(id, "rendering", pct, `Talk ${talkNo}/${mainTotal} • Rendu du clip ${talkRendered.length + 1} • score ${clip.score}/100 • ${String(clip.title).slice(0, 40)}`, 1800);
        try {
          // Musique choisie selon l'humeur et le contenu du clip ; CTA en rotation.
          const musicForClip = musicItems.length ? pickMusicForClip(clipText, musicItems, { idx: clip.idx, brand: brief.brandKit }) : null;
          const ctaForClip = pickRotating(ctaAssets, clip.idx);
          const relWords = (words || [])
            .filter((w) => w && w.e > speech.start + 0.02 && w.s < speech.end - 0.02)
            .map((w) => ({
              w: String(w.w || "").trim(),
              s: round2(Math.max(0, w.s - speech.start)),
              e: round2(Math.min(dur, w.e - speech.start)),
            }))
            .filter((w) => w.w && w.e > w.s);
          const brollWindows = buildBrollWindows(
            dur,
            clip.idx,
            brollAssets,
            buildBrollContext({ clipText, words: relWords, styleProfile, extraBrolls: Number(opuscarInfo(brief.da)?.recipe?.extraBrolls) || 0 }),
          );
          // Voix-off IA retirée : audio original du rush uniquement (+ musique et SFX du brief).
          const audioMix = {
            music: musicForClip ? { path: musicForClip.path, gain: 0.26 } : null,
            sfx: brief.sfx
              ? sfxCuesForClip(sfxBank, dur, {
                  keywordAt: keywordCueAt(words, speech.start, speech.end),
                  brollAt: brollWindows.map((w) => w.at),
                  ctaAt: ctaForClip ? Math.max(0.6, dur - 0.3) : undefined,
                })
              : [],
          };
          const res = await renderClip({
            source: sourceUsed,
            meta,
            clip: { ...clip, words },
            workDir: dir,
            styleId: brief.style,
            styleProfile,
            // Clip propre : filigrane et barre de progression retirés (titre + sous-titres seuls).
            options: clipRenderOptions(project),
            engine: brief.engine,
            quality: QUALITY,
            audioMix,
            logoDataUrl,
            brand: brief.brandKit || null,
        typography: brief.typography || null,
        da: brief.da || null,
        // Mixage : B-roll en coupes pendant la voix + CTA du pool (rotation) à la fin du clip.
        mix: { broll: brollAssets, cta: ctaForClip },
            log: (m) => log(`clip ${clip.idx + 1}: ${m}`),
          });
          talkRendered.push({
            ...res,
            musicName: musicForClip?.name || null,
            ctaName: res.cta && ctaForClip ? ctaForClip.name : null,
            // Rush d'origine et plage brute (avant coupe des silences) pour rejouer ce clip plus tard.
            sourceFile: raw.name,
            rawStart: round2(unmapTime(Number(clip.startSec), plan)),
            rawEnd: round2(unmapTime(Number(clip.endSec), plan)),
            cutApplied: Boolean(plan.applied),
            title: clip.title,
            hook: clip.hook,
            description: clip.description,
            caption: clip.caption,
            hashtags: clip.hashtags,
            quote: clip.quote,
            reason: clip.reason,
            startSec: clip.startSec,
            endSec: clip.endSec,
            score: clip.score,
          });
          log(
            `clip ${clip.idx + 1} rendu (${res.engine}, ${res.durationSec}s, ${(res.sizeBytes / 1048576).toFixed(1)} Mo, audio original${musicForClip ? ` + musique ${musicForClip.name}` : ""}${brief.sfx && audioMix.sfx.length ? ` + ${audioMix.sfx.length} SFX` : ""}${res.broll ? ` + ${res.broll} B-roll long(s)` : ""}${res.cta ? ` + CTA ${ctaForClip?.name || ""}` : ""})`,
          );
          await rm(path.join(dir, `base-${clip.idx}.mp4`), { force: true }).catch(() => {});
          await rm(path.join(dir, `base-mix-${clip.idx}.mp4`), { force: true }).catch(() => {});
          await rm(path.join(dir, `comp-${clip.idx}`), { recursive: true, force: true }).catch(() => {});
        } catch (e) {
          lastError = e;
          log(`clip ${clip.idx + 1} en échec`, e.message);
        }
      }
      if (sourceUsed !== raw.path) await rm(sourceUsed, { force: true }).catch(() => {});
      if (talkRendered.length) {
        await progress(id, "rendering", talkBase(0.98), `Talk ${talkNo}/${mainTotal} • Publication de ${talkRendered.length} clip(s)`, 1200);
        const urls = await publishAndCleanup(project, talkRendered, (m) => log(m));
        const payload = buildPublishedClipPayload(talkRendered, urls, { defaultWidth: 1080, defaultHeight: 1920 });
        clipMetas.push(...buildClipMetaEntries(talkRendered, { defaultWidth: 1080, defaultHeight: 1920 }));
        publishedClips += talkRendered.length;
        doneSet.add(raw.name);
        // Les clips du talk sont publiés et le point de reprise enregistré dans le même appel :
        // si la sandbox s'arrête ensuite, aucun clip n'est perdu.
        await saveCheckpoint({ doneVideo: raw.name, clips: payload });
        log(`talk raw/${raw.name} : ${talkRendered.length} clip(s) publié(s) — total ${publishedClips} clip(s), ${doneSet.size}/${mainTotal} talk(s)`);
        lastTalkMs = Date.now() - talkStartAt;
        await rm(raw.path, { force: true }).catch(() => {});
      } else if (clips.length) {
        // Analyse avec clips mais aucun rendu réussi : talk non marqué, retenté plus tard.
        log(`talk raw/${raw.name} : aucun clip rendu — talk laissé pour une prochaine session`);
      }
    }

    if (!yielded && driveBlockedMains.length) {
      // Des talks du Drive sont momentanément refusés par Google (quota temporaire) : on garde
      // les clips déjà publiés et le projet repasse en file pour réessayer plus tard.
      const doneCount = doneSet.size;
      const pct = Math.min(96, Math.max(9, Math.round(8 + (80 * Math.min(mainTotal, doneCount)) / mainTotal)));
      const stage = `En attente de ${driveBlockedMains.length} talk(s) — Google Drive limite le téléchargement, nouvelle tentative dans 10 min (${Math.min(doneCount, mainTotal)}/${mainTotal} talk(s) traité(s))`;
      log(`${driveBlockedMains.length} talk(s) momentanément indisponible(s) côté Drive — nouvelle tentative dans 10 min`);
      await api(`/api/runner/projects/${id}/yield`, { method: "POST", body: { stage, progress: pct } });
      return "partial";
    }

    if (yielded) {
      // Session presque à son terme (sandbox 40 min) : sortie propre, le projet repasse en file
      // et une nouvelle session reprend au talk suivant (mêmes clips déjà publiés).
      const doneCount = doneSet.size;
      const pct = Math.min(96, Math.max(9, Math.round(8 + (80 * Math.min(mainTotal, doneCount)) / mainTotal)));
      const stage = `Suite au prochain passage — ${Math.min(doneCount, mainTotal)}/${mainTotal} talk(s) traité(s), ${publishedClips} clip(s) prêt(s)`;
      log(`session terminée avant la fin de la campagne (${doneCount}/${mainTotal} talk(s), ${publishedClips} clip(s) publié(s)) — reprise à la session suivante`);
      await api(`/api/runner/projects/${id}/yield`, { method: "POST", body: { stage, progress: pct } });
      return "partial";
    }

    const hasMain = inventory.some((x) => x.use === "clips");
    if (!publishedClips && !qualityEmpty) {
      throw new Error(
        hasMain
          ? `Aucun clip n'a pu être rendu. ${lastError ? String(lastError.message).slice(0, 300) : ""}`
          : "Aucune vidéo principale exploitable : le projet ne contient que des CTA / B-roll ou des vidéos sans parole. Ajoutez au moins une vidéo avec dialogue à clipper.",
      );
    }

    const qualityThreshold = qualityEmpty?.minScore || Number(project.options?.qualityMin) || 70;
    if (!publishedClips) {
      log(`aucun clip au-dessus de ${qualityThreshold}/100 sur ${qualityEmpty.raws} vidéo(s) — rien publié`);
    }
    const inventoryUnique = inventory.filter((x, i, all) => {
      const file = x && typeof x === "object" ? x.file : null;
      return !file || all.findIndex((y) => y && typeof y === "object" && y.file === file) === i;
    });
    const skippedUnique = skippedRaw.filter((x, i, all) => {
      const file = x && typeof x === "object" ? x.file : null;
      return !file || all.findIndex((y) => y && typeof y === "object" && y.file === file) === i;
    });
    await progress(
      id,
      "rendering",
      96,
      publishedClips ? `Finalisation • ${publishedClips} clip(s) publié(s)` : "Finalisation",
      1200,
    );
    const metaInfo = {
      readOnly: ["brief.json", "raw/"],
      // Campagne stricte : preuve de conformité anti-IA enregistrée dans le manifeste privé.
      strict: brief.strict,
      compliance: {
        strict: brief.strict,
        aiSummary: brief.strict
          ? "disabled — sélection et textes extractifs (règles de score + phrases de la transcription, aucun appel LLM)"
          : "llm",
        aiVoice: "disabled — voix-off IA retirée (audio original uniquement)",
        aiReframe: "disabled — cadrage FFmpeg déterministe (cover si source verticale, sinon fond flouté + vidéo centrée)",
        autoclip: "règles de score hook-first uniquement (aucun résumé, aucune voix, aucun recadrage)",
        videoUse: "coupe silences et mots parasites uniquement (audio original coupé avec la vidéo, fondu 30 ms)",
      },
      voiceover: false,
      // Voix-off IA retirée : aucun TTS n'est appelé, audio original du rush uniquement.
      tts: "disabled",
      originalAudio: true,
      music: musicItems.length ? musicItems.map((m) => `raw/${path.basename(m.path)}`).join(", ") : null,
      musics: musicItems.map((m) => `raw/${path.basename(m.path)}`),
      sfx: Object.values(sfxBank).filter(Boolean).map((s) => `${s.source}:${s.kind}`),
      sfxCredits: [sfxBank.whoosh?.credit, sfxBank.pop?.credit].filter(Boolean),
      cutSilences: { applied: anyCut, method: "video-use (silences >= 0,55 s + mots parasites)" },
      transcript: transcriptSources,
      skipped: skippedUnique,
      language: brief.language,
      sourceUrl: linkedUrl || null,
      // Dossier Drive + inventaire des vidéos ouvertes (rôle de chacune) + mixage appliqué.
      drive: brief.driveUrl || null,
      sessions,
      quality: { minScore: qualityThreshold, retained: publishedClips, filteredRaws: qualityEmpty?.raws || 0 },
      inventory: inventoryUnique,
      mixing: {
        broll: brollAssets.map((b) => b.name),
        ctas: ctaAssets.map((c) => c.name),
        cta: ctaAssets[0]?.name || null,
        musics: musicItems.map((m) => m.name),
        // Détail par clip : quel CTA et quelle musique ont été appliqués (rotation) + rush source.
        byClip: clipMetas.map((c) => ({
          idx: c.idx,
          cta: c.ctaName || null,
          music: c.musicName || null,
          sourceFile: c.sourceFile || null,
          rawStart: c.rawStart ?? null,
          rawEnd: c.rawEnd ?? null,
          cut: c.cutApplied ?? null,
          burnedSubtitles: c.burnedSubtitles ?? null,
          captions: c.captions ?? null,
          energy: c.energy ?? null,
        })),
        clipsWithBroll: clipMetas.filter((c) => c.broll > 0).length,
        clipsWithCta: clipMetas.filter((c) => c.cta).length,
      },
      graphics: {
        engine: clipMetas[0]?.engine || null,
        engines: clipMetas.map((c) => c.engine),
        remotion4k: clipMetas.some((c) => c.engine === "remotion"),
        hyperframes4k: clipMetas.some((c) => c.engine === "hyperframes" && Number(c.width || 0) >= 2160),
        overlayScale: clipMetas.map((c) => c.overlayScale ?? null),
        clips: clipMetas.map((c) => ({
          idx: c.idx,
          engine: c.engine,
          layout: c.layout || null,
          width: c.width || 1080,
          height: c.height || 1920,
          durationSec: c.durationSec,
          sourceFile: c.sourceFile || null,
        })),
      },
    };
    await api(`/api/runner/projects/${id}/complete`, {
      method: "POST",
      body: {
        durationSec: firstDuration || null,
        clips: [],
        final: true,
        emptyOk: !publishedClips && Boolean(qualityEmpty),
        minScore: qualityThreshold,
        meta: metaInfo,
      },
    });
    log(`campagne ${campaign.slug} terminée : ${publishedClips} clip(s) — audio original (${sessions} session(s))`);
  } catch (e) {
    const outcome = await handleJobFailure(id, e, "campagne");
    if (outcome) return outcome;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Retouche d'un clip (action Clipio) : rejoue le montage du clip avec les
// réglages demandés (musique, CTA, B-roll, coupe des silences) puis republie
// le MP4 et la couverture sur la release du projet (remplacement du fichier).
// ---------------------------------------------------------------------------

function quoteOverlap(text, words) {
  const normWord = (v) =>
    String(v || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9']/g, "");
  const wanted = new Set(
    (String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9']+/g) || [])
      .map(normWord)
      .filter((w) => w.length >= 3)
      .slice(0, 28),
  );
  if (!wanted.size) return 0;
  const heard = new Set((words || []).map((w) => normWord(w.w)).filter(Boolean));
  let hit = 0;
  for (const w of wanted) if (heard.has(w)) hit += 1;
  return hit / wanted.size;
}

/** Transcription d'une retouche : progression envoyée au job de retouche, pas au projet. */
function editTranscriber(project, job, dir, brief) {
  return async (filePath, fileMeta) => {
    const { words } = await transcribeMedia(project, filePath, fileMeta, dir, brief.language, { from: 12, to: 38 }, {
      transcribeUrl: true,
      onProgress: (pct, stage) => clipJobProgress(job.id, Math.max(12, Math.min(40, pct)), stage),
    });
    return words;
  };
}

/** Pools média d'une campagne pour la retouche : musiques, B-rolls, CTA et vidéos principales. */
function campaignEditPools(brief, rawFiles, sourceInfo, audioNames = []) {
  const driveFiles = brief.driveFiles && typeof brief.driveFiles === "object" ? brief.driveFiles : {};
  const roleOf = (name) => resolveVideoRole(name, brief.mediaRoles, Object.prototype.hasOwnProperty.call(driveFiles, name));
  // Tous les audios du projet : la musique du clip retouché est choisie selon l'humeur du moment.
  const musicNames = [...new Set([...campaignMusicNames(brief), ...audioNames])];
  const brollNames = new Set(
    (Array.isArray(sourceInfo.mixing?.broll) ? sourceInfo.mixing.broll : []).map(String).filter(Boolean),
  );
  const ctaNames = new Set(
    (Array.isArray(sourceInfo.mixing?.ctas)
      ? sourceInfo.mixing.ctas
      : sourceInfo.mixing?.cta
        ? [sourceInfo.mixing.cta]
        : []
    )
      .map(String)
      .filter(Boolean),
  );
  for (const f of rawFiles) {
    const role = roleOf(f.name);
    if (role === "broll") brollNames.add(f.name);
    else if (role === "cta") ctaNames.add(f.name);
  }
  const mainNames = rawFiles
    .map((f) => String(f.name))
    .filter((n) => roleOf(n) === "auto" && !brollNames.has(n) && !ctaNames.has(n) && !musicNames.includes(n));
  return { musicNames, brollNames, ctaNames, mainNames };
}

/** Retrouve le rush d'origine du clip (source mémorisée, ou talk dont la citation correspond) et le transcrit. */
async function findEditRush({ campaign, campDir, clipRow, jobId, knownSource, mainNames, transcribeFile }) {
  let rawName = knownSource;
  let rawPath = rawName ? resolveRawFile(campDir, rawName, "video") : null;
  let rawMeta = null;
  let rawWords = null;
  if (rawPath) {
    rawMeta = await probe(rawPath);
    rawWords = await transcribeFile(rawPath, rawMeta);
  } else if (mainNames.length > 1) {
    // Ancien clip (rush non mémorisé) : retrouve le bon talk via la citation du clip.
    await clipJobProgress(jobId, 9, "Recherche du rush d'origine du clip");
    let best = null;
    for (const name of mainNames.slice(0, 6)) {
      await materializeCampaignFiles(campaign, campDir, { onlyNames: new Set([name]) });
      const p = resolveRawFile(campDir, name, "video");
      if (!p) continue;
      let m;
      try {
        m = await probe(p);
      } catch {
        continue;
      }
      const words = await transcribeFile(p, m);
      const score = quoteOverlap(`${clipRow.quote || ""} ${clipRow.title || ""}`, words);
      if (!best || score > best.score) best = { name, path: p, meta: m, words, score };
      if (score >= 0.85) break;
    }
    if (best) {
      rawName = best.name;
      rawPath = best.path;
      rawMeta = best.meta;
      rawWords = best.words;
    } else if (mainNames.length) {
      rawName = mainNames[0];
      await materializeCampaignFiles(campaign, campDir, { onlyNames: new Set([rawName]) });
      rawPath = resolveRawFile(campDir, rawName, "video");
    }
  } else if (mainNames.length === 1) {
    rawName = mainNames[0];
    await materializeCampaignFiles(campaign, campDir, { onlyNames: new Set([rawName]) });
    rawPath = resolveRawFile(campDir, rawName, "video");
  }
  if (!rawPath) throw new UserError("Rush d'origine du clip introuvable dans les vidéos de la campagne.");
  if (!rawMeta) rawMeta = await probe(rawPath);
  if (!rawWords || !rawWords.length) rawWords = await transcribeFile(rawPath, rawMeta);
  return { rawName, rawPath, rawMeta, rawWords };
}

/** Retouche d'un clip de campagne : brief, médias utiles de la campagne et rush d'origine du clip. */
async function loadCampaignEditSource(project, job, { dir, campDir, clipRow, sourceInfo, idx }) {
  const campaign = project.campaign;
  const pack = await api(`/api/runner/campaigns/${campaign.id}/brief`);
  const brief = applyProjectRunSettings(normalizeBrief(pack?.brief, campaign.slug), project);
  brief.da = brief.da || autoDaForBrief({ ...brief, campaignId: campaign.id, campaignName: campaign.name });
  const transcribeFile = editTranscriber(project, job, dir, brief);
  const byClip = Array.isArray(sourceInfo.mixing?.byClip) ? sourceInfo.mixing.byClip : [];
  const metaEntry = byClip.find((e) => Number(e?.idx) === idx) || {};
  let knownSource = metaEntry.sourceFile ? String(metaEntry.sourceFile) : "";
  await clipJobProgress(job.id, 6, "Lecture des vidéos et médias de la campagne");
  const listRes = await api(`/api/runner/campaigns/${campaign.id}/files`, { allowFail: true });
  const allFiles = Array.isArray(listRes?.files) ? listRes.files : [];
  const rawFiles = allFiles.filter((f) => f && f.folder === "raw" && f.kind === "video" && f.name);
  const audioNames = allFiles
    .filter((f) => f && f.folder === "raw" && f.kind === "audio" && f.name)
    .map((f) => f.name);
  const { musicNames, brollNames, ctaNames, mainNames } = campaignEditPools(brief, rawFiles, sourceInfo, audioNames);
  // B-roll choisis à la main sur la fiche clip : toujours téléchargés, même hors pool d'origine.
  for (const n of Array.isArray(job.edits?.brollPick) ? job.edits.brollPick : []) {
    const name = String(n || "").trim();
    if (name && !brollNames.has(name)) brollNames.add(name);
  }
  if (!knownSource && mainNames.length === 1) knownSource = mainNames[0];
  const firstNames = new Set([...musicNames, ...brollNames, ...ctaNames]);
  if (knownSource) firstNames.add(knownSource);
  if (firstNames.size) {
    await clipJobProgress(job.id, 8, "Téléchargement des vidéos et médias du montage");
    await materializeCampaignFiles(campaign, campDir, { onlyNames: firstNames });
  }
  const rawMusicItems = loadMusicItems(musicNames, campDir, (name) =>
    log(`musique « ${name} » introuvable dans les fichiers de la campagne`),
  );
  const musicItems = [];
  for (const m of rawMusicItems) {
    const analysis = await analyzeAudioMedia({ file: m.path, workDir: dir, name: m.name }).catch(() => null);
    if (analysis?.playable) musicItems.push({ ...m, analysis });
  }
  const rawBrolls = await probeCampaignAssets(campDir, brollNames, probe);
  const brollAssets = [];
  for (const b of rawBrolls) {
    if (Number(b.meta?.duration || 0) < 2.4) continue;
    const analysis = await analyzeVideoMedia({ file: b.path, meta: b.meta, workDir: dir, name: b.name }).catch(() => null);
    if (analysis?.playable && !analysis.blank) brollAssets.push({ ...b, analysis });
  }
  const ctaAssets = await probeCampaignAssets(campDir, ctaNames, probe);
  const rush = await findEditRush({ campaign, campDir, clipRow, jobId: job.id, knownSource, mainNames, transcribeFile });
  return { brief, musicItems, brollAssets, ctaAssets, metaEntry, ...rush };
}

/** Retouche d'un clip d'un projet lien (YouTube, TikTok, Instagram, .mp4). */
async function loadLinkEditSource(project, job, { dir }) {
  const id = project.id;
  const linkedUrl = /^https?:\/\//i.test(String(project.sourceUrl || "")) ? String(project.sourceUrl) : "";
  if (!linkedUrl) throw new UserError("Rush d'origine du clip introuvable.");
  // Base de montage toujours appliquée : coupe des silences et SFX actifs par défaut.
  const brief = applyProjectRunSettings(normalizeBrief({}, id), project);
  brief.da = brief.da || autoDaForBrief({ ...brief, campaignId: id });
  await clipJobProgress(job.id, 8, "Téléchargement de la vidéo source");
  const linkDir = path.join(dir, "link");
  await mkdir(linkDir, { recursive: true });
  const rawPath = await downloadUrl(linkedUrl, linkDir);
  const rawName = path.basename(rawPath);
  const rawMeta = await probe(rawPath);
  const transcribeFile = editTranscriber(project, job, dir, brief);
  const rawWords = await transcribeFile(rawPath, rawMeta);
  return { brief, musicItems: [], brollAssets: [], ctaAssets: [], metaEntry: {}, rawName, rawPath, rawMeta, rawWords };
}

/** Fenêtre brute du rush pour le clip (avant coupe des silences) et coupe d'origine. */
function resolveEditWindow({ clipRow, sourceInfo, brief, rawName, rawPath, rawWords, rawMeta, metaEntry }) {
  const rawDur = Math.max(1, Number(rawMeta.duration) || 1);
  const tEntries = Array.isArray(sourceInfo.transcript) ? sourceInfo.transcript : [];
  const tEntry = tEntries.find(
    (e) => e && (String(e.file) === String(rawName) || String(e.file) === path.basename(String(rawPath))),
  );
  const origCut = tEntry ? Boolean(tEntry.cut) : Boolean(brief.cutSilences);
  let rawStart = Number(metaEntry.rawStart);
  let rawEnd = Number(metaEntry.rawEnd);
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawEnd <= rawStart) {
    const startT = Number(clipRow.startSec);
    const endT = Number(clipRow.endSec);
    if (origCut) {
      const origPlan = buildCutPlan(rawWords, rawDur);
      rawStart = unmapTime(startT, origPlan);
      rawEnd = unmapTime(endT, origPlan);
    } else {
      rawStart = startT;
      rawEnd = endT;
    }
  }
  rawStart = Math.max(0, Math.min(rawDur - 1, rawStart));
  rawEnd = Math.max(rawStart + 1, Math.min(rawDur, rawEnd));
  if (rawEnd - rawStart < 1) throw new UserError("Passage du clip introuvable dans le rush source.");
  return { rawDur, origCut, rawStart, rawEnd };
}

/** Coupe des silences du rush pour la retouche (si demandée) et fenêtre finale dans la source coupée. */
async function cutEditSource({ jobId, dir, rawPath, rawMeta, rawWords, rawDur, rawStart, rawEnd, newCut }) {
  const out = { source: rawPath, meta: rawMeta, words: rawWords, startSec: rawStart, endSec: rawEnd, cutApplied: false };
  if (!newCut) return out;
  await clipJobProgress(jobId, 42, "Coupe des silences");
  const plan = buildCutPlan(rawWords, rawDur);
  if (plan.applied) {
    try {
      const cutOut = path.join(dir, `cut-edit-${Date.now().toString(36)}.mp4`);
      await applyCutPlan({ source: rawPath, plan, out: cutOut, log: (m) => log(m) });
      const cutMeta = await probe(cutOut);
      const mapped = remapWords(rawWords, plan);
      if (mapped.length < 8) throw new Error("trop peu de mots après la coupe");
      const s = remapTime(rawStart, plan);
      const e = Math.min(Number(cutMeta.duration) || remapTime(rawEnd, plan), remapTime(rawEnd, plan));
      if (e - s >= 0.8) {
        out.source = cutOut;
        out.meta = cutMeta;
        out.words = mapped;
        out.startSec = s;
        out.endSec = e;
        out.cutApplied = true;
      }
    } catch (e) {
      log(`coupe des silences ignorée : ${e.message}`);
    }
  } else if (plan.skipped) {
    log(`coupe des silences ignorée : ${plan.skipped}`);
  } else {
    log("aucun silence à couper");
  }
  return out;
}

/** Musique, CTA et B-roll du clip retouché, selon les réglages demandés (mêmes pools que la campagne). */
function pickEditMedia({ edits, idx, musicItems, brollAssets, ctaAssets, clipText = "", brand = null }) {
  let musicForClip = musicItems.length
    ? pickMusicForClip(clipText, musicItems, { idx, brand })
    : null;
  if (edits.music === "off") {
    musicForClip = null;
  } else if (Number(edits.musicShift)) {
    if (musicItems.length < 2) {
      throw new UserError(
        musicItems.length
          ? "Une seule musique est disponible dans cette campagne : ajoutez une autre musique au brief pour en changer."
          : "Aucune musique n'est disponible dans cette campagne pour ce clip.",
      );
    }
    musicForClip = pickRotating(musicItems, idx + Math.trunc(Number(edits.musicShift)));
  }
  const ctaForClip = edits.cta === "off" ? null : ctaAssets.length ? pickRotating(ctaAssets, idx) : null;
  let brollShift = Math.trunc(Number(edits.brollShift) || 0);
  const lookShift = Math.max(0, Math.trunc(Number(edits.lookShift) || 0));
  const brollPick = Array.isArray(edits.brollPick)
    ? Array.from(new Set(edits.brollPick.map((n) => String(n || "").trim()).filter(Boolean))).slice(0, 3)
    : [];
  let brollForRender = brollAssets;
  let brollManual = false;
  const pickedNames = [];
  if (edits.brollOff) {
    brollForRender = [];
  } else if (brollPick.length) {
    // B-roll imposé sur la fiche clip : posé sans condition de mot-clé, dans l'ordre choisi.
    const picked = [];
    for (const name of brollPick) {
      const low = name.toLowerCase();
      const stem = low.replace(/\.[a-z0-9]+$/i, "");
      const hit =
        brollAssets.find((b) => String(b.name).toLowerCase() === low) ||
        brollAssets.find((b) => String(b.name).toLowerCase().replace(/\.[a-z0-9]+$/i, "") === stem) ||
        brollAssets.find((b) => String(b.name).toLowerCase().includes(stem));
      if (hit && !picked.includes(hit)) {
        picked.push(hit);
        pickedNames.push(String(hit.name));
      }
    }
    if (!picked.length) {
      throw new UserError("Le B-roll choisi est introuvable ou trop court (2,4 s minimum) dans les vidéos de cette campagne : vérifie le fichier puis réessaie.");
    }
    brollForRender = picked;
    brollManual = true;
    brollShift = 0;
  } else if (brollShift && brollAssets.length < 2) {
    throw new UserError(
      brollAssets.length
        ? "Un seul B-roll est disponible dans cette campagne : ajoutez une autre vidéo B-roll pour en changer."
        : "Aucun B-roll n'est disponible dans cette campagne : ajoutez une vidéo B-roll pour en changer.",
    );
  }
  // Moteur, sous-titres, typographie et énergie choisis sur la fiche clip (absents = valeurs du projet).
  const engine = ["hyperframes", "remotion"].includes(String(edits.engine)) ? String(edits.engine) : "";
  const captionsMode = ["auto", "on", "off"].includes(String(edits.captions)) ? String(edits.captions) : "auto";
  const typography = ["display", "sans", "condensed", "editorial", "serif", "script"].includes(String(edits.typography))
    ? String(edits.typography)
    : "";
  const energy = ["calm", "standard", "punchy"].includes(String(edits.energy)) ? String(edits.energy) : "standard";
  return { musicForClip, ctaForClip, brollForRender, brollShift, brollManual, brollPick: pickedNames, lookShift, engine, captionsMode, typography, energy };
}

/** Rend le clip retouché avec les réglages choisis (mêmes options que le rendu d'origine). */
function renderEditedClip({ project, brief, clipRow, idx, dir, source, meta, words, startSec, endSec, audioMix, media }) {
  return renderClip({
    source,
    meta,
    clip: {
      idx,
      startSec,
      endSec,
      title: clipRow.title || "Clip",
      hook: clipRow.hook || clipRow.title || "Clip",
      description: clipRow.description || "",
      caption: clipRow.caption || "",
      hashtags: clipRow.hashtags || [],
      quote: clipRow.quote || "",
      reason: clipRow.reason || "",
      score: Number(clipRow.score) || 0,
      words,
    },
    workDir: dir,
    styleId: brief.style,
    options: clipRenderOptions(project),
    engine: media.engine || brief.engine,
    quality: QUALITY,
    audioMix,
    logoDataUrl: null,
    brand: brief.brandKit || null,
    typography: media.typography || brief.typography || null,
    da: brief.da || null,
    mix: { broll: media.brollForRender, cta: media.ctaForClip },
    styleProfile: brief.referenceStyle || null,
    brollShift: media.brollShift,
    brollManual: media.brollManual === true,
    lookShift: media.lookShift || 0,
    captionsMode: media.captionsMode || "auto",
    energy: media.energy || "standard",
    log: (m) => log(`clip ${idx + 1}: ${m}`),
  });
}

async function processClipEditJob(project) {
  const job = project.clipEditJob;
  const id = project.id;
  const dir = await mkdtemp(path.join(os.tmpdir(), "cg-edit-"));
  const campDir = path.join(dir, "campaign");
  const clipRow = job.clip || {};
  const edits = job.edits && typeof job.edits === "object" ? job.edits : {};
  const sourceInfo = job.sourceInfo && typeof job.sourceInfo === "object" ? job.sourceInfo : {};
  const idx = Math.trunc(Number(clipRow.idx) || 0);
  log(`retouche du clip ${idx + 1} (projet ${id}) — ${JSON.stringify(edits)}`);
  try {
    await clipJobProgress(job.id, 4, "Préparation du nouveau montage");
    const source = project.campaign?.id
      ? await loadCampaignEditSource(project, job, { dir, campDir, clipRow, sourceInfo, idx })
      : await loadLinkEditSource(project, job, { dir });
    const { brief, musicItems, brollAssets, ctaAssets, metaEntry, rawName, rawPath, rawMeta, rawWords } = source;
    // Habitat : DA choisie sur la fiche (« none » = aucun habillage Opuscar), sinon celle du brief / auto.
    const daPick = String(edits.da ?? "").trim();
    if (daPick === "none") brief.da = "";
    else if (opuscarInfo(daPick)) brief.da = daPick;
    else if (!brief.da) brief.da = autoDaForBrief(brief);
    if (!rawWords || rawWords.length < 8) {
      throw new UserError("Impossible de retrouver les paroles du rush pour relancer le montage.");
    }
    const { rawDur, origCut, rawStart, rawEnd } = resolveEditWindow({
      clipRow,
      sourceInfo,
      brief,
      rawName,
      rawPath,
      rawWords,
      rawMeta,
      metaEntry,
    });
    const newCut = edits.cutSilences === true ? true : edits.cutSilences === false ? false : origCut;
    const cut = await cutEditSource({ jobId: job.id, dir, rawPath, rawMeta, rawWords, rawDur, rawStart, rawEnd, newCut });
    const duration = Math.max(1, cut.endSec - cut.startSec);
    const editClipText = clipTextWithWords({ ...clipRow, startSec: cut.startSec, endSec: cut.endSec }, { words: cut.words });
    const media = pickEditMedia({ edits, idx, musicItems, brollAssets, ctaAssets, clipText: editClipText, brand: brief.brandKit });

    await clipJobProgress(job.id, 46, "Préparation des effets sonores");
    const sfxBank = brief.sfx ? await buildSfxBank(dir, (m) => log(m)) : {};
    const audioMix = {
      music: media.musicForClip ? { path: media.musicForClip.path, gain: 0.3 } : null,
      sfx: brief.sfx
        ? sfxCuesForClip(sfxBank, duration, {
            keywordAt: keywordCueAt(cut.words, cut.startSec, cut.endSec),
            ctaAt: media.ctaForClip ? Math.max(0.6, duration - 0.3) : undefined,
          })
        : [],
    };
    const stageLabel = media.musicForClip ? `Rendu du clip • musique ${media.musicForClip.name}` : "Rendu du clip sans musique";
    await clipJobProgress(job.id, 52, stageLabel);
    const res = await renderEditedClip({
      project,
      brief,
      clipRow,
      idx,
      dir,
      source: cut.source,
      meta: cut.meta,
      words: cut.words,
      startSec: cut.startSec,
      endSec: cut.endSec,
      audioMix,
      media,
    });
    log(
      `clip ${idx + 1} retouché (${res.engine}, ${res.durationSec}s, ${(res.sizeBytes / 1048576).toFixed(1)} Mo, ` +
        `${cut.cutApplied ? "silences coupés, " : ""}${media.musicForClip ? `musique ${media.musicForClip.name}` : "sans musique"}, ` +
        `${res.cta && media.ctaForClip ? `CTA ${media.ctaForClip.name}` : "sans CTA"}, ${res.broll ? `${res.broll} B-roll` : "sans B-roll"})`,
    );
    await clipJobProgress(job.id, 88, "Publication du nouveau montage");
    const urls = await publishAssets(project, [res], (m) => log(m));
    const u = urls[0] || {};
    if (!u.videoUrl) throw new Error("URL du clip publié introuvable.");
    await api(`/api/runner/clip-jobs/${job.id}/complete`, {
      method: "POST",
      body: {
        videoUrl: u.videoUrl,
        coverUrl: u.coverUrl || null,
        renderEngine: res.engine,
        width: res.width,
        height: res.height,
        durationSec: res.durationSec,
        sizeBytes: res.sizeBytes,
        meta: {
          sourceFile: rawName || null,
          rawStart: round2(rawStart),
          rawEnd: round2(rawEnd),
          cutSilences: cut.cutApplied,
          music: media.musicForClip?.name || null,
          cta: res.cta && media.ctaForClip ? media.ctaForClip.name : null,
          brollShift: media.brollShift,
          brollDisabled: Boolean(edits.brollOff),
          brollPick: media.brollPick,
          brollWindows: (res.brollWindows || []).map((w) => w.name),
          lookShift: media.lookShift || 0,
          look: res.look ?? null,
          da: res.da || null,
          engine: res.engine || null,
          captions: res.captions ?? null,
          burnedSubtitles: res.burnedSubtitles ?? null,
          typography: media.typography || null,
          energy: res.energy || media.energy || null,
        },
      },
    });
    log(`clip ${idx + 1} : nouveau montage en ligne`);
  } catch (e) {
    const message = friendlyError(e);
    log(`retouche du clip ${idx + 1} en échec : ${message}`);
    await api(`/api/runner/clip-jobs/${job.id}/fail`, {
      method: "POST",
      body: { error: message },
      allowFail: true,
    }).catch((e2) => log("fail report failed", e2.message));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function startWorker() {
  if (workerState.running) return;
  if (!RUNNER_SECRET) {
    throw new Error("RUNNER_SECRET manquant : impossible de joindre le Worker.");
  }
  workerState = {
    running: true,
    activeProject: null,
    processed: 0,
    startedAt: Date.now(),
    lastPingOk: null,
    lastPingAt: 0,
    lastError: "",
    handingOff: false,
  };
  const pingPath = `/api/runner/ping`;
  log(`moteur prêt (cloud) — app=${APP_URL} repo=${GITHUB_REPO}`);
  const ping = async () => {
    const res = await api(pingPath, { allowFail: true });
    workerState.lastPingAt = Date.now();
    const ok = Boolean(res && res.ok === true);
    workerState.lastPingOk = ok;
    workerState.lastError = ok ? "" : String(res?.error || "Worker injoignable").slice(0, 200);
    return res;
  };
  await ping();
  // Heartbeat : le Worker sait que le runner est vivant pendant un long rendu.
  // Le watchdog ne reprend un projet actif que si le runner a vraiment disparu.
  const heartbeat = setInterval(() => {
    if (!workerState.handingOff) ping().catch(() => {});
  }, 45000);
  heartbeat.unref?.();
  const startedAt = Date.now();
  let lastJobAt = Date.now();
  try {
    while (true) {
      // Session presque à son terme (sandbox 40 min) : sortie propre AVANT de prendre un nouveau projet
      // → /sleep → le Worker enchaîne une nouvelle session si la file contient encore des campagnes.
      if (MAX_RUN_SECONDS > 0 && Date.now() - startedAt > MAX_RUN_SECONDS * 1000) {
        log(`session de ${MAX_RUN_SECONDS} s atteinte — fin de session`);
        break;
      }
      let claim = null;
      try {
        claim = await api("/api/runner/claim", { method: "POST", body: {} });
      } catch (e) {
        log("claim erreur", e.message);
        workerState.lastError = `Worker injoignable : ${e.message}`.slice(0, 200);
        if (MAX_RUN_SECONDS > 0 && Date.now() - startedAt > MAX_RUN_SECONDS * 1000) {
          log("fin de session (API injoignable)");
          break;
        }
        await pause(10000);
        continue;
      }
      if (claim?.project) {
        workerState.activeProject = claim.project.id;
        let outcome;
        try {
          outcome = await processJob(claim.project);
        } finally {
          workerState.activeProject = null;
          workerState.processed++;
          lastJobAt = Date.now();
        }
        if (outcome === "fresh-sandbox") {
          log("projet relancé sur une sandbox fraîche — arrêt de l'ancienne sandbox");
          break;
        }
        if (outcome === "batch-more") {
          log("lot suivant enchaîné automatiquement sur le même projet");
          continue;
        }
        if (outcome === "drive-retry") {
          const elapsed = Math.round((Date.now() - startedAt) / 1000);
          if (MAX_RUN_SECONDS > 0 && MAX_RUN_SECONDS - elapsed <= 700) {
            log("fichiers Drive en attente — reprise dans une nouvelle session");
            break;
          }
          log("fichiers Drive temporairement bloqués — nouvelle tentative automatique dans 10 min");
          await pause(10 * 60 * 1000);
          continue;
        }
        if (outcome === "partial") {
          if (MAX_RUN_SECONDS === 0) {
            // Moteur local permanent : on laisse passer 10 min avant de retenter (quota Drive).
            log("campagne mise en pause — nouvelle tentative dans 10 min");
            await pause(10 * 60 * 1000);
            continue;
          }
          log("campagne mise en pause — reprise dans une nouvelle session");
          break;
        }
        continue;
      }
      // File vide ou session trop longue : le run cloud s'arrête (le watchdog en relance un si besoin).
      const idleTooLong = IDLE_EXIT_SECONDS > 0 && Date.now() - lastJobAt > IDLE_EXIT_SECONDS * 1000;
      const sessionTooLong = MAX_RUN_SECONDS > 0 && Date.now() - startedAt > MAX_RUN_SECONDS * 1000;
      if (idleTooLong || sessionTooLong) {
        log(
          workerState.processed > 0
            ? `file vide depuis ${IDLE_EXIT_SECONDS} s — fin de session (${workerState.processed} projet(s) traité(s))`
            : "aucun projet en file — fin de session",
        );
        break;
      }
      await pause(7000);
    }
  } finally {
    clearInterval(heartbeat);
    workerState.running = false;
    workerState.activeProject = null;
    if (STOP_ON_EXIT && !workerState.handingOff) {
      // Sortie propre de la sandbox : signale la fin de session au Worker (mise en veille).
      // L'arrêt (snapshot) prend ~5 à 10 s côté Vercel : on attend jusqu'à 75 s.
      try {
        await Promise.race([
          api("/api/runner/sleep", {
            method: "POST",
            body: RUNNER_SANDBOX_NAME ? { name: RUNNER_SANDBOX_NAME } : {},
            allowFail: true,
          }),
          sleep(75000),
        ]);
        log("signal de mise en veille du moteur envoyé");
      } catch (e) {
        log("signal de mise en veille ignoré :", e.message);
      }
    }
  }
}

export { downloadUrl, processJob };

const IS_MAIN = process.argv[1] ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false;
if (IS_MAIN) {
  startWorker().catch((e) => {
    console.error("fatal runner", e);
    process.exit(1);
  });
}
