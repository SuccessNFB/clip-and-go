// Campagnes « brief-first » : stockage PRIVÉ (Neon PostgreSQL pour le brief et les fichiers
// raw/, refs/, proofs/ et les manifestes). Rien n'est écrit dans le dépôt GitHub public.
// La génération ne lit que le brief et les fichiers raw/ de la campagne.

import type { Hono } from "hono";
import { MEDIA_CATEGORY_IDS, type MediaCategoryId } from "../shared/mediaLibrary";
import type { Bindings, D1Prepared, Row } from "./env";
import type {
  BrandKit,
  Campaign,
  CampaignAccount,
  CampaignBrief,
  CampaignFile,
  CampaignFileKind,
  CampaignFolder,
  CampaignGenerateOptions,
  CampaignStatus,
  DriveImportResult,
  DriveMediaRole,
  DriveScan,
  EngineId,
  PlatformId,
  ReferenceStyleProfile,
  StyleId,
} from "../shared/types";
import { briefTextBlock, isStrictBrief, removeBriefTextBlock } from "../shared/types";
import { error, int, json, newId, nowMs, safeJsonParse, str } from "./util";
import { ghHeaders, githubRepo } from "./github";
import { MAX_ACTIVE_PROJECTS } from "./constants";
import { automationQualityMin, getSettings } from "./settings";
import { addCampaignClipped, getCampaignClipped, isCampaignMainVideo, unclippedCampaignMainVideos } from "./checkpoint";
import { parseByteRange } from "./range";
import {
  GDOC_MIME,
  extractBriefBytes,
  isDriveFolderUrl,
  openDriveDownload,
  parseDriveFolderId,
  resolveDriveSize,
  scanDriveFolderCached,
} from "./drive";

const PLATFORMS: PlatformId[] = ["tiktok", "reels", "shorts"];
const STYLES: StyleId[] = ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"];
const ENGINES: EngineId[] = ["remotion", "hyperframes", "ffmpeg"];
const UPLOAD_FOLDERS: CampaignFolder[] = ["raw", "refs", "proofs"];
const VIDEO_EXT = ["mp4", "mov", "m4v", "mkv", "webm", "avi"];
const IMAGE_EXT = ["jpg", "jpeg", "png", "webp", "gif"];
const AUDIO_EXT = ["mp3", "wav", "m4a", "aac", "ogg", "flac"];
const DOC_EXT = ["txt", "md", "markdown", "pdf", "doc", "docx", "rtf", "odt"];
const ALLOWED_KINDS: Record<string, CampaignFileKind[]> = {
  raw: ["video", "image", "audio"],
  refs: ["image", "video", "file"],
  proofs: ["image"],
};
/** Nombre maximal de morceaux par fichier (4 Mo par défaut, soit ~16 Go par vidéo). */
const MAX_CHUNKS = 4096;
/** Limite des images et de l'audio (les vidéos n'ont plus de limite de taille en Mo). Tout va dans KV. */
const SMALL_MAX_BYTES = 10 * 1024 * 1024;
/** Limite des briefs en fichier (PDF, DOCX, TXT…). */
const DOC_MAX_BYTES = 25 * 1024 * 1024;
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/mp4",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  flac: "audio/flac",
};

type Env = Bindings;
type Deps = {
  triggerRunner: (env: Bindings) => Promise<{ ok: boolean; detail?: string }>;
  activeStatuses: string[];
};
export type CampaignDeps = Deps;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function slugifyCampaign(name: string): string {
  const s = String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "projet";
}

async function uniqueSlug(env: Env, base: string): Promise<string> {
  for (let i = 1; i < 100; i++) {
    const slug = i === 1 ? base : `${base.slice(0, 37)}-${i}`;
    const row = await env.DB.prepare("SELECT id FROM campaigns WHERE slug = ?").bind(slug).first<Row>();
    if (!row) return slug;
  }
  return `${base.slice(0, 30)}-${Date.now().toString(36)}`;
}

function chunkBytes(env: Env): number {
  return int(env.CHUNK_MB, 4, 1, 20) * 1024 * 1024;
}

function mapCampaign(r: Row): Campaign {
  const status = ["draft", "generating", "done", "error"].includes(String(r.status)) ? (String(r.status) as CampaignStatus) : "draft";
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name ?? ""),
    status,
    error: r.error ? String(r.error) : null,
    generationId: r.generation_id ? String(r.generation_id) : null,
    folder: `campaigns/${String(r.slug)}`,
    filesCount: r.files_count != null ? Number(r.files_count) : undefined,
    rawVideos: r.raw_videos != null ? Number(r.raw_videos) : undefined,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

function mapFile(r: Row): CampaignFile {
  const folder = (["raw", "refs", "proofs", "renders"].includes(String(r.folder)) ? r.folder : "raw") as CampaignFolder;
  const kind = (["video", "image", "audio", "file"].includes(String(r.kind)) ? r.kind : "file") as CampaignFileKind;
  return {
    id: String(r.id),
    campaignId: String(r.campaign_id),
    folder,
    name: String(r.name),
    path: String(r.path),
    kind,
    size: Number(r.size ?? 0),
    storage: r.storage === "kv" ? "kv" : r.storage === "drive" ? "drive" : "repo",
    chunkCount: Number(r.chunk_count ?? 0),
    status: r.status === "ready" ? "ready" : "uploading",
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

function toList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
  if (typeof v === "string") return v.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
  return [];
}

function sanitizeRelPath(v: unknown): string {
  return String(v ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter((p) => p && p !== "." && p !== "..")
    .join("/")
    .replace(/[^A-Za-z0-9._/-]/g, "-")
    .slice(0, 120);
}

/** Valide le kit de marque avant de l'enregistrer dans le brief (null si incomplet). */
function sanitizeBrandKit(raw: unknown): BrandKit | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = str(o.name).trim().slice(0, 70);
  if (!name) return null;
  const rawColors = (o.colors && typeof o.colors === "object" ? o.colors : {}) as Record<string, unknown>;
  const hex = (v: unknown) => {
    const m = String(v ?? "").trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(m) ? m : "";
  };
  const accent = hex(rawColors.accent ?? o.accent);
  const bg = hex(rawColors.bg ?? o.bg);
  const ink = hex(rawColors.ink ?? o.ink);
  if (!accent || !bg || !ink) return null;
  const list = (v: unknown, n: number) =>
    Array.isArray(v) ? v.map((x) => str(x).trim().slice(0, 90)).filter(Boolean).slice(0, n) : [];
  const sources = Array.isArray(o.sources)
    ? o.sources
        .filter((s) => s && typeof s === "object" && str((s as Record<string, unknown>).url).startsWith("http"))
        .map((s) => {
          const so = s as Record<string, unknown>;
          return { title: str(so.title, str(so.url)).slice(0, 120), url: str(so.url).slice(0, 400) };
        })
        .slice(0, 8)
    : [];
  return {
    name,
    category: str(o.category, "autre").slice(0, 40) || "autre",
    categoryLabel: str(o.categoryLabel).slice(0, 60) || undefined,
    tagline: str(o.tagline).slice(0, 140) || undefined,
    description: str(o.description).slice(0, 600) || undefined,
    tone: list(o.tone, 6),
    audience: str(o.audience).slice(0, 140) || undefined,
    values: list(o.values, 6),
    keywords: list(o.keywords, 10),
    colors: { accent, bg, ink },
    font: o.font === "sans" ? "sans" : o.font === "display" ? "display" : undefined,
    visualStyle: str(o.visualStyle).slice(0, 260) || undefined,
    baseStyle: STYLES.includes(o.baseStyle as StyleId) ? (o.baseStyle as StyleId) : "clean",
    styleRationale: str(o.styleRationale).slice(0, 240) || undefined,
    doList: list(o.doList, 6),
    avoid: list(o.avoid, 6),
    musicVibe: list(o.musicVibe, 6),
    sources,
    confidence: Number.isFinite(Number(o.confidence))
      ? Math.max(0.1, Math.min(1, Number(o.confidence)))
      : undefined,
  };
}

const DRIVE_ROLES: DriveMediaRole[] = ["auto", "cta", "broll", "logo", "music"];

/** Rôles des fichiers importés du Drive (nom dans raw/ → rôle), validés. */
function sanitizeMediaRoles(raw: unknown, existing?: Record<string, DriveMediaRole>): Record<string, DriveMediaRole> {
  const out: Record<string, DriveMediaRole> = { ...(existing || {}) };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const name = String(k || "").trim().slice(0, 120);
      if (!name || !DRIVE_ROLES.includes(v as DriveMediaRole)) continue;
      out[name] = v as DriveMediaRole;
    }
  }
  return out;
}

/** Catégories choisies à la main dans la médiathèque (nom du fichier → catégorie), validées. */
function sanitizeFileCategories(raw: unknown, existing?: Record<string, MediaCategoryId>): Record<string, MediaCategoryId> {
  const out: Record<string, MediaCategoryId> = { ...(existing || {}) };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const name = String(k || "").trim().slice(0, 180);
      if (!name) continue;
      if (v === null || v === "") {
        delete out[name];
        continue;
      }
      if (!MEDIA_CATEGORY_IDS.includes(v as (typeof MEDIA_CATEGORY_IDS)[number])) continue;
      out[name] = v as MediaCategoryId;
    }
  }
  return out;
}

/** Origine Drive de chaque fichier importé (nom dans le projet → identifiant du fichier Drive). */
function sanitizeDriveFiles(raw: unknown, existing?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...(existing || {}) };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const name = String(k || "").trim().slice(0, 120);
      const id = String(v || "").trim().slice(0, 120);
      if (name && /^[A-Za-z0-9_-]{8,}$/.test(id)) out[name] = id;
    }
  }
  return out;
}

function suffixedFileName(name: string, n: number): string {
  const m = name.match(/^(.*?)(\.[a-z0-9]{1,6})?$/i);
  const stem = m?.[1] || name;
  const ext = m?.[2] || "";
  const room = Math.max(8, 70 - ext.length - String(n).length - 1);
  return `${stem.slice(0, room)}-${n}${ext}`;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** Assemble les morceaux d'un fichier déjà stockés dans Neon (documents à lire pour extraire le texte). */
async function readKvChunks(env: Env, campaignId: string, fileId: string, chunks: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < chunks; i++) {
    const buf = (await env.UPLOADS.get(`cup/${campaignId}/${fileId}/${i}`, "arrayBuffer")) as ArrayBuffer | null;
    if (!buf) throw new Error(`morceau ${i + 1}/${chunks} introuvable`);
    parts.push(new Uint8Array(buf));
    total += buf.byteLength;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function sanitizeFileName(raw: string): string {
  const base = String(raw || "").replace(/\\/g, "/").split("/").pop() || "";
  const m = base.match(/^(.*?)(\.[A-Za-z0-9]{1,6})?$/);
  const stemRaw = m?.[1] || base || "fichier";
  const ext = (m?.[2] || "").toLowerCase();
  const stem =
    stemRaw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || "fichier";
  return `${stem}${ext}`;
}

function extOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]{1,6})$/);
  return m ? m[1] : "";
}

function kindFromExt(ext: string): CampaignFileKind {
  if (VIDEO_EXT.includes(ext)) return "video";
  if (IMAGE_EXT.includes(ext)) return "image";
  if (AUDIO_EXT.includes(ext)) return "audio";
  return "file";
}

function mimeOf(name: string): string {
  return MIME[extOf(name)] || "application/octet-stream";
}

function isoDatePlusDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const REFERENCE_HOSTS = [
  "youtube.com", "youtu.be", "tiktok.com", "instagram.com", "facebook.com", "fb.watch",
  "vimeo.com", "snapchat.com", "x.com", "twitter.com", "twitch.tv", "dailymotion.com",
];

/** Valide une URL de vidéo de référence (https public, plateformes vidéo connues). */
export function sanitizeReferenceUrls(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,]+/) : [];
  const out: string[] = [];
  for (const item of list) {
    const v = str(item).trim();
    if (!v) continue;
    if (v.length > 600) throw new Error("Lien de référence trop long.");
    let u: URL;
    try {
      u = new URL(v);
    } catch {
      throw new Error("Lien de référence invalide : collez une adresse YouTube, TikTok, Shorts ou Reels en https.");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      throw new Error("Lien de référence invalide : seules les adresses https sont acceptées.");
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    if (!REFERENCE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      throw new Error("Lien de référence non pris en charge : YouTube, TikTok, Shorts, Reels, Facebook ou Vimeo.");
    }
    u.protocol = "https:";
    const url = u.toString();
    if (!out.includes(url)) out.push(url);
    if (out.length >= 3) break;
  }
  return out;
}

const HEX6 = /^#[0-9a-f]{6}$/i;
const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.max(min, Math.min(max, n)) * 1000) / 1000 : fallback;
};

/** Nettoie un profil de style appris envoyé par le runner (bornes strictes, aucune donnée arbitraire). */
export function sanitizeReferenceStyle(raw: unknown): ReferenceStyleProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  let sourceUrl = "";
  let sourceUrls: string[] = [];
  try {
    const rawList = Array.isArray(p.sourceUrls) && p.sourceUrls.length ? p.sourceUrls : [p.sourceUrl];
    sourceUrls = sanitizeReferenceUrls(rawList);
    sourceUrl = sanitizeReferenceUrls([p.sourceUrl])[0] || sourceUrls[0] || "";
    if (sourceUrl && !sourceUrls.includes(sourceUrl)) sourceUrls = [sourceUrl, ...sourceUrls].slice(0, 3);
  } catch {
    return null;
  }
  if (!sourceUrl) return null;
  const hex = (v: unknown, fb: string) => (typeof v === "string" && HEX6.test(v.trim()) ? v.trim().toLowerCase() : fb);
  const cutTimes = (Array.isArray(p.cutTimes) ? p.cutTimes : [])
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 300)
    .slice(0, 40)
    .map((n) => Math.round(n * 100) / 100);
  const density = p.textDensity === "high" || p.textDensity === "medium" || p.textDensity === "low" ? p.textDensity : "medium";
  const notes = (Array.isArray(p.notes) ? p.notes : [])
    .map((n) => str(n).replace(/[\r\n]+/g, " ").trim().slice(0, 180))
    .filter(Boolean)
    .slice(0, 6);
  return {
    version: 1,
    sourceUrl,
    sourceUrls: sourceUrls.length ? sourceUrls : [sourceUrl],
    platform: str(p.platform || "").slice(0, 24) || undefined,
    durationSec: clampNum(p.durationSec, 0, 36000, 0),
    analyzedSec: clampNum(p.analyzedSec, 1, 60, 30),
    cutCount: Math.round(clampNum(p.cutCount, 0, 500, cutTimes.length)),
    cutTimes,
    cutsPerMin: clampNum(p.cutsPerMin, 0, 200, 0),
    firstCutSec: clampNum(p.firstCutSec, 0, 120, 0),
    shotLengthSec: clampNum(p.shotLengthSec, 0.3, 120, 2.2),
    motion: clampNum(p.motion, 0, 1, 0),
    textDensity: density,
    accentHex: hex(p.accentHex, "#ff5a36"),
    bgHex: hex(p.bgHex, "#141210"),
    inkHex: hex(p.inkHex, "#f7f5ef"),
    avgBrightness: clampNum(p.avgBrightness, 0, 1, 0.4),
    avgSaturation: clampNum(p.avgSaturation, 0, 1, 0.4),
    notes,
    analyzedAt: /^\d{4}-\d{2}-\d{2}T/.test(str(p.analyzedAt)) ? str(p.analyzedAt).slice(0, 32) : new Date().toISOString(),
  };
}

function normalizeBriefInput(
  input: Record<string, unknown>,
  meta: { slug: string; name: string; createdAt: string; updatedAt: string; existing: CampaignBrief | null },
): CampaignBrief {
  const prev = meta.existing;
  const has = (k: string) => input[k] !== undefined;
  const pick = <T>(k: string, fallback: T): T => (has(k) ? (input[k] as T) : fallback);

  // Campagne stricte : zéro IA ajoutée. Défaut vrai pour une nouvelle campagne ; un ancien brief
  // « Sans voix-off » (sans champ strict) est considéré comme strict.
  const prevStrict = prev ? isStrictBrief(prev) : true;
  const strict = typeof input.strict === "boolean" ? input.strict : prevStrict;
  // En campagne stricte, la voix-off IA est toujours forcée à false.
  const voiceover = strict
    ? false
    : typeof input.voiceover === "boolean"
      ? input.voiceover
      : prev
        ? prev.voiceover !== false
        : true;

  let cpm: number | null = prev ? prev.cpm : null;
  if (has("cpm")) {
    if (input.cpm === null || input.cpm === "") cpm = null;
    else {
      const n = Number(input.cpm);
      if (!Number.isFinite(n) || n < 0 || n > 100000) throw new Error("CPM invalide : indiquez un nombre positif (ex. 2,5).");
      cpm = Math.round(n * 100) / 100;
    }
  }

  const geo = has("geo")
    ? Array.from(new Set(toList(input.geo).map((g) => g.toUpperCase().slice(0, 24))))
        .filter((g) => /^[A-Z0-9 -]{2,24}$/.test(g))
        .slice(0, 12)
    : prev
      ? prev.geo
      : ["FR"];

  const tags = has("tags")
    ? Array.from(
        new Set(
          toList(input.tags)
            .map((t) => `#${t.replace(/^#+/, "").replace(/[^\p{L}\p{N}_-]+/gu, "").slice(0, 30)}`)
            .filter((t) => t.length > 1),
        ),
      ).slice(0, 15)
    : prev
      ? prev.tags
      : [];

  const forbidden = has("forbidden") ? toList(input.forbidden).map((f) => f.slice(0, 140)).slice(0, 20) : prev ? prev.forbidden : [];

  let accounts: CampaignAccount[] = prev ? prev.accounts : [];
  if (has("accounts")) {
    const raw = Array.isArray(input.accounts) ? input.accounts : toList(input.accounts);
    accounts = raw
      .map((a) => {
        if (a && typeof a === "object") {
          const o = a as Record<string, unknown>;
          return { network: str(o.network).trim().toLowerCase().slice(0, 24), handle: str(o.handle).trim().slice(0, 60) };
        }
        const s = String(a ?? "").trim();
        const m = s.match(/^([^:]+):\s*(.+)$/);
        return m ? { network: m[1].trim().toLowerCase().slice(0, 24), handle: m[2].trim().slice(0, 60) } : { network: "compte", handle: s.slice(0, 60) };
      })
      .filter((a) => a.handle);
    accounts = accounts.slice(0, 12);
  }

  const logo = has("logo") ? sanitizeRelPath(input.logo) : prev ? prev.logo : "";
  const music = has("music") ? sanitizeRelPath(input.music) : prev ? prev.music : "";
  // Musiques : liste importée du Drive (rotation entre clips). Choisir une seule musique dans
  // l'interface remplace la liste par ce seul fichier ; sinon la liste existante est conservée.
  let musics: string[];
  if (Array.isArray(input.musics)) {
    musics = Array.from(new Set((input.musics as unknown[]).map((m) => sanitizeRelPath(m)).filter(Boolean))).slice(0, 12);
  } else if (has("music") && music !== (prev?.music || "")) {
    musics = music ? [music] : [];
  } else {
    musics = Array.from(new Set([...(Array.isArray(prev?.musics) ? prev.musics : []), ...(music ? [music] : [])].filter(Boolean))).slice(0, 12);
  }
  if (music && !musics.includes(music)) musics = [music, ...musics].slice(0, 12);
  const notes = has("notes") ? str(input.notes).trim().slice(0, 6000) : prev?.notes ?? "";

  let driveUrl = prev ? prev.driveUrl : "";
  if (has("driveUrl")) {
    const v = str(input.driveUrl).trim();
    if (!v) driveUrl = "";
    else if (!/^https?:\/\/[^\s]+$/i.test(v) || v.length > 600) throw new Error("Lien Drive invalide : collez une adresse https://…");
    else driveUrl = v;
  }
  // Dossier Drive analysé + rôles (CTA, B-roll, vidéo à analyser) des fichiers importés.
  // Ces champs sont gérés par l'import Drive : un enregistrement du brief depuis l'interface les conserve.
  const driveFolderId = has("driveUrl") ? parseDriveFolderId(driveUrl) || "" : prev?.driveFolderId || "";
  const mediaRoles = sanitizeMediaRoles(input.mediaRoles, prev?.mediaRoles);
  const fileCategories = sanitizeFileCategories(input.fileCategories, prev?.fileCategories);
  const driveFiles = sanitizeDriveFiles(input.driveFiles, prev?.driveFiles);

  const inProof = (input.proofJ3 && typeof input.proofJ3 === "object" ? input.proofJ3 : {}) as Record<string, unknown>;
  const prevProof = prev?.proofJ3;
  const dueDate =
    typeof inProof.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(inProof.dueDate)
      ? inProof.dueDate
      : prevProof?.dueDate || isoDatePlusDays(3);
  const proofJ3 = {
    dueDate,
    done: typeof inProof.done === "boolean" ? inProof.done : prevProof?.done ?? false,
    note: inProof.note !== undefined ? str(inProof.note).trim().slice(0, 500) : prevProof?.note ?? "",
  };

  const platform = (PLATFORMS.includes(pick("platform", prev?.platform ?? "tiktok") as PlatformId)
    ? pick("platform", prev?.platform ?? "tiktok")
    : "tiktok") as PlatformId;
  const style = (STYLES.includes(pick("style", prev?.style ?? "neon") as StyleId) ? pick("style", prev?.style ?? "neon") : "neon") as StyleId;
  const engine = (ENGINES.includes(pick("engine", prev?.engine ?? "remotion") as EngineId)
    ? pick("engine", prev?.engine ?? "remotion")
    : "remotion") as EngineId;
  const rawLang = str(pick("language", prev?.language ?? "auto"), "auto").toLowerCase();
  const language = /^[a-z]{2}(-[a-z]{2})?$|^auto$/.test(rawLang) ? rawLang : "auto";
  const clipCount = int(pick("clipCount", prev?.clipCount ?? 0), 0, 0, 10000);
  const minDur = int(pick("minDur", prev?.minDur ?? 15), 15, 10, 90);
  let maxDur = int(pick("maxDur", prev?.maxDur ?? 60), 60, 12, 120);
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  const sfx = typeof input.sfx === "boolean" ? input.sfx : prev ? prev.sfx : true;
  const cutSilences = typeof input.cutSilences === "boolean" ? input.cutSilences : prev ? prev.cutSilences : true;
  // Options d'habillage : chaque case absente garde la valeur précédente, sinon true par défaut.
  const inOpts = (has("options") && input.options && typeof input.options === "object" ? input.options : {}) as Record<string, unknown>;
  const prevOpts = prev?.options;
  const optBool = (k: "captions" | "hook" | "progress" | "watermark"): boolean =>
    typeof inOpts[k] === "boolean" ? (inOpts[k] as boolean) : typeof prevOpts?.[k] === "boolean" ? (prevOpts[k] as boolean) : true;
  const options = {
    captions: optBool("captions"),
    hook: optBool("hook"),
    progress: optBool("progress"),
    watermark: optBool("watermark"),
  };
  const brandKit = sanitizeBrandKit(pick("brandKit", prev?.brandKit ?? null));
  // Vidéos de référence : 3 max. Tout changement de lien efface le style appris précédent.
  const prevRefs = Array.isArray(prev?.referenceUrls) ? prev.referenceUrls : [];
  const referenceUrls = has("referenceUrls") ? sanitizeReferenceUrls(input.referenceUrls) : prevRefs;
  const refsChanged = JSON.stringify(referenceUrls) !== JSON.stringify(prevRefs);
  const referenceStyle = refsChanged ? null : prev?.referenceStyle ?? null;

  return {
    version: 1,
    slug: meta.slug,
    name: meta.name,
    notes,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    strict,
    voiceover,
    cpm,
    geo,
    tags,
    logo,
    forbidden,
    accounts,
    driveUrl,
    driveFolderId,
    mediaRoles,
    fileCategories,
    driveFiles,
    proofJ3,
    platform,
    style,
    engine,
    language,
    clipCount,
    minDur,
    maxDur,
    sfx,
    cutSilences,
    music,
    musics,
    referenceUrls,
    referenceStyle,
    options,
    brandKit,
  };
}

/** Supprime la release GitHub (et son tag) qui héberge les clips d'un projet de campagne supprimé. */
async function deleteProjectRelease(env: Env, projectId: string): Promise<void> {
  if (!env.GITHUB_DISPATCH_TOKEN) return;
  const repo = githubRepo(env);
  const tag = `media-${projectId}`;
  const headers = ghHeaders(env);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (res.ok) {
      const rel = (await res.json()) as { id?: number };
      if (rel.id) await fetch(`https://api.github.com/repos/${repo}/releases/${rel.id}`, { method: "DELETE", headers });
    }
    await fetch(`https://api.github.com/repos/${repo}/git/refs/tags/${encodeURIComponent(tag)}`, { method: "DELETE", headers });
  } catch {
    // Nettoyage au mieux : la suppression en base reste prioritaire.
  }
}

async function cleanupFileChunks(env: Env, campaignId: string, fileId: string, chunkCount: number): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < Math.min(chunkCount, MAX_CHUNKS); i++) {
    jobs.push(env.UPLOADS.delete(`cup/${campaignId}/${fileId}/${i}`).catch(() => undefined));
  }
  await Promise.all(jobs);
}

/** Fichiers restés « uploading » plus de 2 h : abandonnés (onglet fermé, réseau coupé…). */
async function failStaleCampaignFiles(env: Env): Promise<void> {
  const cutoff = nowMs() - 2 * 60 * 60 * 1000;
  const { results } = await env.DB.prepare("SELECT * FROM campaign_files WHERE status='uploading' AND updated_at < ? LIMIT 30")
    .bind(cutoff)
    .all<Row>();
  for (const row of results || []) {
    await cleanupFileChunks(env, String(row.campaign_id), String(row.id), Number(row.chunk_count ?? 0));
    await env.DB.prepare("DELETE FROM campaign_files WHERE id = ?").bind(String(row.id)).run();
  }
}

async function getCampaignRow(env: Env, id: string): Promise<Row | null> {
  return env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<Row>();
}

export type CampaignGenerationResult =
  | { ok: false; status: number; error: string }
  | { ok: true; pid: string; title: string; dispatch: { ok: boolean; detail?: string } };

/** Valide les réglages choisis au lancement (« Créer les clips ») ou lors d'un changement de style. */
export function parseGenerateOverrides(raw: unknown): { ok: true; value: CampaignGenerateOptions } | { ok: false; error: string } {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: CampaignGenerateOptions = {};
  if (body.style !== undefined) {
    if (!STYLES.includes(body.style as StyleId)) return { ok: false, error: "Style visuel invalide." };
    out.style = body.style as StyleId;
  }
  if (body.platform !== undefined) {
    if (!PLATFORMS.includes(body.platform as PlatformId)) return { ok: false, error: "Plateforme cible invalide." };
    out.platform = body.platform as PlatformId;
  }
  if (body.engine !== undefined) {
    if (!ENGINES.includes(body.engine as EngineId)) return { ok: false, error: "Moteur de rendu invalide." };
    out.engine = body.engine as EngineId;
  }
  if (body.language !== undefined) {
    const lang = str(body.language, "auto").toLowerCase();
    if (!/^[a-z]{2}(-[a-z]{2})?$|^auto$/.test(lang)) return { ok: false, error: "Langue invalide." };
    out.language = lang;
  }
  if (body.minDur !== undefined) {
    const n = Number(body.minDur);
    if (!Number.isFinite(n)) return { ok: false, error: "Durée invalide." };
    out.minDur = int(n, 15, 10, 90);
  }
  if (body.maxDur !== undefined) {
    const n = Number(body.maxDur);
    if (!Number.isFinite(n)) return { ok: false, error: "Durée invalide." };
    out.maxDur = int(n, 60, 12, 120);
  }
  if (body.qualityMin !== undefined) {
    const n = Number(body.qualityMin);
    if (!Number.isFinite(n)) return { ok: false, error: "Seuil qualité invalide." };
    out.qualityMin = int(n, 0, 0, 100);
  }
  if (body.regenerateAll === true) out.regenerateAll = true;
  if (body.targetClips !== undefined) {
    const n = Number(body.targetClips);
    if (!Number.isFinite(n)) return { ok: false, error: "Nombre de clips invalide." };
    out.targetClips = int(n, 10, 1, 50);
  }
  if (typeof body.fastBatch === "boolean") out.fastBatch = body.fastBatch;
  if (body.sourceUrl !== undefined) {
    const link = str(body.sourceUrl).trim();
    if (link) {
      if (link.length > 1200 || !/^https?:\/\/[^\s]+$/i.test(link)) {
        return { ok: false, error: "Collez un lien vidéo valide (YouTube, TikTok, Instagram ou lien .mp4)." };
      }
      out.sourceUrl = link;
    }
  }
  return { ok: true, value: out };
}

/** Crée un nouveau projet de génération pour une campagne, avec les réglages choisis (style…). */
export async function createCampaignGeneration(
  env: Env,
  deps: Deps,
  row: Row,
  brief: CampaignBrief,
  overrides: CampaignGenerateOptions = {},
): Promise<CampaignGenerationResult> {
  const id = String(row.id);
  const activeGen = await env.DB.prepare(
    `SELECT id FROM projects WHERE campaign_id = ? AND status IN (${deps.activeStatuses.map(() => "?").join(",")}) LIMIT 1`,
  )
    .bind(id, ...deps.activeStatuses)
    .first<Row>();
  if (activeGen) return { ok: false, status: 409, error: "Une génération est déjà en cours pour cette campagne." };

  const sourceUrl = overrides.sourceUrl || "";
  if (!sourceUrl) {
    const rawMedia = await env.DB.prepare(
      "SELECT id FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND kind = 'video' AND status = 'ready' LIMIT 1",
    )
      .bind(id)
      .first<Row>();
    if (!rawMedia) {
      return { ok: false, status: 400, error: "Ce projet ne contient aucune vidéo. Ajoutez au moins une vidéo avant de créer les clips." };
    }
  }

  const active = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${deps.activeStatuses.map(() => "?").join(",")})`,
  )
    .bind(...deps.activeStatuses)
    .first<{ n: number }>();
  if (Number(active?.n ?? 0) >= MAX_ACTIVE_PROJECTS) {
    return {
      ok: false,
      status: 429,
      error: `${MAX_ACTIVE_PROJECTS} projets sont déjà en file. Attendez qu'ils se terminent avant de lancer une génération.`,
    };
  }

  // Campagnes déjà clippées avant l'arrivée du point de reprise : les talks déjà présents dans
  // la campagne avant la dernière génération terminée sont marqués « déjà clippés », pour
  // qu'une nouvelle génération (talks suivants importés du Drive) ne les refasse pas.
  if (!overrides.regenerateAll && !sourceUrl) {
    try {
      const already = await getCampaignClipped(env, id);
      if (!already.length) {
        const legacy = await env.DB.prepare(
          `SELECT p.updated_at AS updated_at FROM projects p
           WHERE p.campaign_id = ? AND p.status = 'done'
             AND EXISTS (SELECT 1 FROM clips c WHERE c.project_id = p.id AND c.video_url IS NOT NULL)
           ORDER BY p.updated_at DESC LIMIT 1`,
        )
          .bind(id)
          .first<Row>();
        const legacyAt = Number(legacy?.updated_at ?? 0);
        if (legacyAt > 0) {
          const { results: oldFiles } = await env.DB.prepare(
            "SELECT name FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND kind = 'video' AND status = 'ready' AND created_at <= ?",
          )
            .bind(id, legacyAt)
            .all<{ name?: string }>();
          const briefObj = brief as unknown as Record<string, unknown>;
          for (const f of oldFiles || []) {
            const name = str(f?.name).trim();
            if (name && isCampaignMainVideo(name, briefObj)) await addCampaignClipped(env, id, name);
          }
        }
      }
    } catch {
      // Marquage au mieux : sans lui, la génération traite simplement tous les talks.
    }
  }

  // Seuil qualité : réglage de l'agent automatique (90 par défaut), surchargeable au lancement.
  const settings = await getSettings(env);
  const qualityMin = int(overrides.qualityMin, automationQualityMin(settings), 0, 100);

  const style = overrides.style && STYLES.includes(overrides.style) ? overrides.style : brief.style;
  const platform = overrides.platform && PLATFORMS.includes(overrides.platform) ? overrides.platform : brief.platform;
  const engine = overrides.engine && ENGINES.includes(overrides.engine) ? overrides.engine : brief.engine;
  const language = overrides.language && /^[a-z]{2}(-[a-z]{2})?$|^auto$/.test(overrides.language) ? overrides.language : brief.language;
  const minDur = int(overrides.minDur, brief.minDur, 10, 90);
  let maxDur = int(overrides.maxDur, brief.maxDur, 12, 120);
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  // Mode rapide par défaut : les 10 meilleurs clips (analyse globale puis rendu parallèle).
  const targetClips = int(overrides.targetClips, 10, 1, 50);
  const fastBatch = overrides.fastBatch !== false;

  const pid = newId("prj");
  const now = nowMs();
  const title = `${String(row.name).slice(0, 90)} — clips${sourceUrl ? " (lien)" : ""}`;
  const strictBrief = isStrictBrief(brief);
  const briefOpts = brief.options;
  const options: Record<string, unknown> = {
    captions: briefOpts?.captions !== false,
    hook: briefOpts?.hook !== false,
    // Clip propre : filigrane et barre de progression retirés du rendu.
    progress: false,
    watermark: false,
    strict: strictBrief,
    // Voix-off IA retirée : l'audio reste celui du rush.
    voiceover: false,
  };
  // Seuil qualité : seuls les clips au-dessus sont retenus (0 = seuil historique).
  if (qualityMin > 0) options.qualityMin = qualityMin;
  if (overrides.auto) options.auto = true;
  options.targetClips = targetClips;
  options.fastBatch = fastBatch;
  // Par défaut, une nouvelle génération ne refait pas les talks déjà clippés (talks suivants
  // ajoutés depuis le Drive, reprise après erreur…). « Changer de style » refait tout.
  // « Changer de style » (regenerateAll) refait explicitement tous les talks, même déjà traités.
  options.skipClipped = !overrides.regenerateAll;
  await env.DB.prepare(
    `INSERT INTO projects (id, title, source_type, source_url, file_name, file_size, chunk_count, platform, style, language,
      clip_count, min_dur, max_dur, engine, options, status, progress, stage, campaign_id, created_at, updated_at)
     VALUES (?, ?, 'campaign', ?, NULL, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, 'En file d’attente', ?, ?, ?)`,
  )
    .bind(
      pid,
      title,
      sourceUrl || `campaigns/${String(row.slug)}`,
      platform,
      style,
      language,
      0,
      minDur,
      maxDur,
      engine,
      JSON.stringify(options),
      id,
      now,
      now,
    )
    .run();
  await env.DB.prepare("UPDATE campaigns SET status = 'generating', generation_id = ?, error = NULL, updated_at = ? WHERE id = ?")
    .bind(pid, now, id)
    .run();
  const dispatch = await deps.triggerRunner(env);
  return { ok: true, pid, title, dispatch };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerCampaignRoutes(app: Hono<{ Bindings: Bindings }>, deps: Deps): void {
  // --- Liste ---
  app.get("/api/campaigns", async (c) => {
    await failStaleCampaignFiles(c.env);
    const { results } = await c.env.DB.prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM campaign_files f WHERE f.campaign_id = c.id AND f.status = 'ready') AS files_count,
        (SELECT COUNT(*) FROM campaign_files f WHERE f.campaign_id = c.id AND f.status = 'ready' AND f.folder = 'raw' AND f.kind = 'video') AS raw_videos
       FROM campaigns c ORDER BY c.created_at DESC LIMIT 60`,
    ).all<Row>();
    return json({
      campaigns: (results || []).map((r) => ({ ...mapCampaign(r), brief: safeJsonParse<CampaignBrief | undefined>(r.brief, undefined) })),
    });
  });

  // --- Création : espace privé (brief et fichiers dans Neon) — aucun commit GitHub ---
  app.post("/api/campaigns", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return error("Requête invalide.");
    const name = str(body.name).trim().replace(/\s+/g, " ").slice(0, 90);
    if (name.length < 2) return error("Donnez un nom à la campagne (2 caractères minimum).");
    const env = c.env;
    const now = nowMs();
    const slug = await uniqueSlug(env, slugifyCampaign(name));
    const iso = new Date(now).toISOString();
    let brief: CampaignBrief;
    try {
      brief = normalizeBriefInput(body, { slug, name, createdAt: iso, updatedAt: iso, existing: null });
    } catch (e) {
      return error((e as Error).message);
    }
    const id = newId("cmp");
    await env.DB.prepare(
      "INSERT INTO campaigns (id, slug, name, brief, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)",
    )
      .bind(id, slug, name, JSON.stringify(brief), now, now)
      .run();
    const row = await getCampaignRow(env, id);
    const campaign: Campaign = { ...mapCampaign(row || {}), brief, filesCount: 0, rawVideos: 0 };
    return json({ campaign }, 201);
  });

  // --- Détail ---
  app.get("/api/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    await failStaleCampaignFiles(c.env);
    const row = await getCampaignRow(c.env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    const { results } = await c.env.DB.prepare(
      "SELECT * FROM campaign_files WHERE campaign_id = ? AND status = 'ready' ORDER BY folder, name",
    )
      .bind(id)
      .all<Row>();
    let generation = null;
    if (row.generation_id) {
      const p = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(String(row.generation_id)).first<Row>();
      if (p) {
        generation = {
          id: String(p.id),
          title: String(p.title ?? ""),
          status: String(p.status ?? "queued"),
          progress: Number(p.progress ?? 0),
          stage: String(p.stage ?? ""),
          error: p.error ? String(p.error) : null,
          style: String(p.style ?? brief.style),
          platform: String(p.platform ?? brief.platform),
          engine: String(p.engine ?? brief.engine),
          language: String(p.language ?? brief.language),
          minDur: Number(p.min_dur ?? brief.minDur),
          maxDur: Number(p.max_dur ?? brief.maxDur),
        };
      }
    }
    // Toutes les générations de la campagne : les clips des talks précédents restent
    // accessibles depuis la campagne après l'ajout et le rendu des talks suivants.
    let generations: { id: string; title: string; status: string; clips: number; createdAt: number }[] = [];
    try {
      const { results: genRows } = await c.env.DB.prepare(
        `SELECT p.id, p.title, p.status, p.created_at,
           (SELECT COUNT(*) FROM clips cl WHERE cl.project_id = p.id AND cl.video_url IS NOT NULL) AS clips
         FROM projects p WHERE p.campaign_id = ? ORDER BY p.created_at DESC LIMIT 20`,
      )
        .bind(id)
        .all<Row>();
      generations = (genRows || []).map((r) => ({
        id: String(r.id),
        title: String(r.title ?? ""),
        status: String(r.status ?? ""),
        clips: Number(r.clips ?? 0),
        createdAt: Number(r.created_at ?? 0),
      }));
    } catch {
      generations = [];
    }
    return json({
      campaign: { ...mapCampaign(row), brief },
      files: (results || []).map(mapFile),
      generation,
      generations,
    });
  });

  // --- Mise à jour du brief ---
  app.put("/api/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return error("Requête invalide.");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const existing = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (!existing) return error("Brief de campagne illisible.", 500);
    const keys = Object.keys(body);
    const categoriesOnly = keys.length > 0 && keys.every((k) => k === "fileCategories");
    if (row.status === "generating" && categoriesOnly) {
      // Le reclassement manuel ne change pas le brief ni le rendu : il reste permis pendant la génération.
      const fileCategories = sanitizeFileCategories(body.fileCategories, existing.fileCategories);
      const now = nowMs();
      const brief: CampaignBrief = { ...existing, fileCategories, updatedAt: new Date(now).toISOString() };
      await env.DB.prepare("UPDATE campaigns SET brief = ?, updated_at = ? WHERE id = ?")
        .bind(JSON.stringify(brief), now, id)
        .run();
      const updated = await getCampaignRow(env, id);
      return json({ campaign: { ...mapCampaign(updated || row), brief } });
    }
    if (row.status === "generating") return error("Génération en cours : modifiez le brief une fois le rendu terminé.", 409);
    const name = body.name !== undefined ? str(body.name).trim().replace(/\s+/g, " ").slice(0, 90) : String(row.name);
    if (name.length < 2) return error("Nom de campagne trop court.");
    const now = nowMs();
    let brief: CampaignBrief;
    try {
      brief = normalizeBriefInput(body, {
        slug: String(row.slug),
        name,
        createdAt: existing.createdAt,
        updatedAt: new Date(now).toISOString(),
        existing,
      });
    } catch (e) {
      return error((e as Error).message);
    }
    await env.DB.prepare("UPDATE campaigns SET name = ?, brief = ?, updated_at = ? WHERE id = ?")
      .bind(name, JSON.stringify(brief), now, id)
      .run();
    const updated = await getCampaignRow(env, id);
    return json({ campaign: { ...mapCampaign(updated || row), brief } });
  });

  // --- Suppression (brief, fichiers KV, manifestes, clips et release GitHub) ---
  app.delete("/api/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    if (row.status === "generating") return error("Génération en cours : attendez la fin avant de supprimer la campagne.", 409);
    const { results } = await env.DB.prepare("SELECT * FROM campaign_files WHERE campaign_id = ?").bind(id).all<Row>();
    const files = results || [];
    for (const f of files) {
      await cleanupFileChunks(env, id, String(f.id), Number(f.chunk_count ?? 0));
    }
    // Les générations de la campagne partent avec elle : projets, clips, publications, release et manifeste.
    const { results: genRows } = await env.DB.prepare("SELECT id FROM projects WHERE campaign_id = ?").bind(id).all<Row>();
    const projectIds = (genRows || []).map((r) => String(r.id));
    const stmts = [
      env.DB.prepare("DELETE FROM campaign_files WHERE campaign_id = ?").bind(id),
      env.DB.prepare("DELETE FROM campaigns WHERE id = ?").bind(id),
    ];
    for (const pid of projectIds) {
      stmts.push(env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(pid));
      stmts.push(env.DB.prepare("DELETE FROM posts WHERE project_id = ?").bind(pid));
      stmts.push(env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(pid));
      await env.UPLOADS.delete(`manifest/${pid}`).catch(() => undefined);
    }
    await env.DB.batch(stmts);
    for (const pid of projectIds) await deleteProjectRelease(env, pid);
    return json({ ok: true, deletedProjects: projectIds.length });
  });

  // --- Déposer un fichier (image, vidéo, audio) dans raw/, refs/ ou proofs/ (stockage privé Neon) ---
  app.post("/api/campaigns/:id/files", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return error("Requête invalide.");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    if (row.status === "generating") return error("Génération en cours : attendez la fin avant d'ajouter des fichiers.", 409);
    const folder = str(body.folder) as CampaignFolder;
    if (!UPLOAD_FOLDERS.includes(folder)) return error("Dossier invalide (raw, refs ou proofs).");
    const name = sanitizeFileName(str(body.name));
    const ext = extOf(name);
    const kind = kindFromExt(ext);
    if (!ALLOWED_KINDS[folder].includes(kind)) {
      const allowed =
        folder === "proofs"
          ? "images (JPG, PNG, WEBP)"
          : folder === "refs"
            ? "images, vidéos et briefs (.txt, .md, .pdf, .doc, .docx, .rtf, .odt)"
            : "vidéos (MP4, MOV, MKV, WEBM), musique (MP3, WAV, M4A, AAC, OGG, FLAC) ou image du logo (JPG, PNG, WEBP, GIF)";
      return error(`Type de fichier non accepté dans ${folder}/ : ${allowed}.`);
    }
    if (kind === "file" && !DOC_EXT.includes(ext)) {
      return error("Brief non accepté : utilisez .txt, .md, .pdf, .doc, .docx, .rtf ou .odt.");
    }
    const rawSize = Number(body.size);
    if (!Number.isFinite(rawSize) || rawSize < 64) return error("Fichier vide ou invalide.");
    const size = Math.round(rawSize);
    if (kind === "file" && size > DOC_MAX_BYTES) return error("Brief trop lourd : 25 Mo maximum.");
    if (kind !== "video" && kind !== "file" && size > SMALL_MAX_BYTES) return error("Fichier trop lourd : 10 Mo maximum pour les images et l'audio.");
    // Tout fichier de campagne reste dans le stockage privé KV (jamais dans le dépôt public).
    const storage = "kv";
    const chunkSize = chunkBytes(env);
    const chunks = Math.max(1, Math.ceil(size / chunkSize));
    if (chunks > MAX_CHUNKS) {
      const maxGo = Math.floor((MAX_CHUNKS * chunkSize) / (1024 * 1024 * 1024));
      return error(`Vidéo trop lourde (max ${maxGo} Go).`);
    }

    // Remplace un fichier existant du même nom.
    const existing = await env.DB.prepare("SELECT * FROM campaign_files WHERE campaign_id = ? AND folder = ? AND name = ?")
      .bind(id, folder, name)
      .first<Row>();
    if (existing) {
      if (existing.storage === "kv") await cleanupFileChunks(env, id, String(existing.id), Number(existing.chunk_count ?? 0));
      await env.DB.prepare("DELETE FROM campaign_files WHERE id = ?").bind(String(existing.id)).run();
    }

    const fileId = newId("cf");
    const now = nowMs();
    await env.DB.prepare(
      `INSERT INTO campaign_files (id, campaign_id, folder, name, path, kind, size, storage, chunk_count, uploaded_chunks, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'uploading', ?, ?)`,
    )
      .bind(fileId, id, folder, name, `campaigns/${String(row.slug)}/${folder}/${name}`, kind, size, storage, chunks, now, now)
      .run();
    const fileRow = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ?").bind(fileId).first<Row>();
    return json(
      {
        file: mapFile(fileRow || {}),
        upload: { chunkSize, chunks, chunkUrl: `/api/campaigns/${id}/files/${fileId}/chunks` },
      },
      201,
    );
  });

  app.put("/api/campaigns/:id/files/:fileId/chunks/:index", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const index = int(c.req.param("index"), -1, -1, MAX_CHUNKS);
    const env = c.env;
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first<Row>();
    if (!file) return error("Fichier introuvable.", 404);
    if (file.status !== "uploading") return error("Cet envoi est déjà terminé.", 409);
    const chunks = Number(file.chunk_count ?? 0);
    if (index < 0 || index >= chunks) return error("Morceau invalide.", 400);
    const chunkSize = chunkBytes(env);
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength <= 0) return error("Morceau vide.", 400);
    if (buf.byteLength > chunkSize) return error("Morceau trop volumineux.", 413);
    // Pas de date d'expiration : le morceau reste dans le stockage privé jusqu'à suppression.
    await env.UPLOADS.put(`cup/${id}/${fileId}/${index}`, buf);
    const uploaded = safeJsonParse<number[]>(file.uploaded_chunks, []);
    if (!uploaded.includes(index)) {
      uploaded.push(index);
      uploaded.sort((a, b) => a - b);
      await env.DB.prepare("UPDATE campaign_files SET uploaded_chunks = ?, updated_at = ? WHERE id = ?")
        .bind(JSON.stringify(uploaded), nowMs(), fileId)
        .run();
    }
    return json({ ok: true, index, received: uploaded.length, chunks });
  });

  app.post("/api/campaigns/:id/files/:fileId/complete", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first<Row>();
    if (!row || !file) return error("Fichier introuvable.", 404);
    if (file.status === "ready") return json({ file: mapFile(file) });
    const chunks = Number(file.chunk_count ?? 0);
    const uploaded = new Set(safeJsonParse<number[]>(file.uploaded_chunks, []));
    const missing: number[] = [];
    for (let i = 0; i < chunks; i++) if (!uploaded.has(i)) missing.push(i);
    if (missing.length) return error("Il manque des morceaux du fichier.", 400, { missing });

    // Les morceaux stockés dans Neon constituent le stockage définitif du fichier : rien n'est commité dans git.
    await env.DB.prepare("UPDATE campaign_files SET status = 'ready', storage = 'kv', updated_at = ? WHERE id = ?").bind(nowMs(), fileId).run();
    const updated = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ?").bind(fileId).first<Row>();
    return json({ ok: true, file: mapFile(updated || file) });
  });

  app.delete("/api/campaigns/:id/files/:fileId", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first<Row>();
    if (!row || !file) return error("Fichier introuvable.", 404);
    if (row.status === "generating") return error("Génération en cours : attendez la fin avant de supprimer un fichier.", 409);
    await cleanupFileChunks(env, id, fileId, Number(file.chunk_count ?? 0));
    await env.DB.prepare("DELETE FROM campaign_files WHERE id = ?").bind(fileId).run();
    // Le brief ne doit pas garder de référence morte : texte de brief supprimé, musique retirée
    // de la liste de rotation, logo effacé, rôle et origine Drive du fichier supprimés.
    const brief = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (brief) {
      const fileName = String(file.name);
      const next: CampaignBrief = { ...brief };
      let changed = false;
      if (String(file.folder) === "refs") {
        const cleaned = removeBriefTextBlock(String(brief.notes || ""), fileName);
        if (cleaned.removed) {
          next.notes = cleaned.notes;
          changed = true;
        }
      }
      if (String(file.folder) === "raw") {
        const allMusics = Array.from(
          new Set([...(Array.isArray(brief.musics) ? brief.musics : []), ...(brief.music ? [brief.music] : [])].filter(Boolean)),
        );
        if (allMusics.includes(fileName)) {
          const remaining = allMusics.filter((m) => m !== fileName);
          next.musics = remaining;
          next.music = remaining[0] || "";
          changed = true;
        }
        if (brief.logo === fileName) {
          next.logo = "";
          changed = true;
        }
        if (brief.mediaRoles && Object.prototype.hasOwnProperty.call(brief.mediaRoles, fileName)) {
          const roles = { ...brief.mediaRoles };
          delete roles[fileName];
          next.mediaRoles = roles;
          changed = true;
        }
        if (brief.driveFiles && Object.prototype.hasOwnProperty.call(brief.driveFiles, fileName)) {
          const driveFiles = { ...brief.driveFiles };
          delete driveFiles[fileName];
          next.driveFiles = driveFiles;
          changed = true;
        }
      }
      if (brief.fileCategories && Object.prototype.hasOwnProperty.call(brief.fileCategories, fileName)) {
        const categories = { ...brief.fileCategories };
        delete categories[fileName];
        next.fileCategories = categories;
        changed = true;
      }
      if (changed) {
        const now = nowMs();
        await env.DB.prepare("UPDATE campaigns SET brief = ?, updated_at = ? WHERE id = ?")
          .bind(JSON.stringify({ ...next, updatedAt: new Date(now).toISOString() }), now, id)
          .run();
      }
    }
    return json({ ok: true });
  });

  // --- Lire un fichier de campagne (session studio) : servi depuis le stockage privé KV ---
  app.get("/api/campaigns/:id/files/:fileId/content", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const env = c.env;
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first<Row>();
    if (!file || file.status !== "ready") return error("Fichier introuvable.", 404);
    if (file.storage === "drive") {
      // Fichier relié au Drive : le navigateur lit directement le fichier d'origine.
      const driveId = String(file.path || "").replace(/^drive:/, "");
      if (!driveId) return error("Référence Drive invalide.", 500);
      return c.redirect(`https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`, 302);
    }
    const chunks = Math.max(1, Number(file.chunk_count ?? 0));
    const name = String(file.name);
    const size = Math.max(0, Number(file.size ?? 0));
    if (!size) return error("Fichier introuvable dans le stockage privé.", 404);
    // Lecture native des vidéos : le navigateur demande des plages d'octets (Range). On ne lit
    // que les morceaux utiles, avec une réponse 206 et les bons en-têtes pour Safari et mobile.
    const parsedRange = parseByteRange(c.req.header("range"), size);
    if (parsedRange === "invalid") {
      return new Response(null, {
        status: 416,
        headers: { "content-range": `bytes */${size}`, "accept-ranges": "bytes" },
      });
    }
    const start = parsedRange ? parsedRange.start : 0;
    const end = parsedRange ? parsedRange.end : size - 1;
    // Taille des morceaux utilisée à l'envoi (CHUNK_MB actuel ; mesurée sur le morceau 0 si elle a changé).
    let chunkSize = chunkBytes(env);
    if (chunks > 1 && Math.max(1, Math.ceil(size / chunkSize)) !== chunks) {
      const probe = (await env.UPLOADS.get(`cup/${id}/${fileId}/0`, "arrayBuffer")) as ArrayBuffer | null;
      if (probe && probe.byteLength > 0) chunkSize = probe.byteLength;
    }
    const firstIndex = Math.floor(start / chunkSize);
    const lastIndex = Math.floor(end / chunkSize);
    // Vérifie le premier morceau utile avant d'envoyer les en-têtes : erreur propre (404) au lieu d'un flux coupé.
    const first = (await env.UPLOADS.get(`cup/${id}/${fileId}/${firstIndex}`, "arrayBuffer")) as ArrayBuffer | null;
    if (!first) return error("Fichier introuvable dans le stockage privé.", 404);
    const sliceOf = (buf: ArrayBuffer, index: number): Uint8Array => {
      const bytes = new Uint8Array(buf);
      const base = index * chunkSize;
      const lo = Math.max(0, start - base);
      const hi = Math.min(bytes.length, end - base + 1);
      return hi > lo ? bytes.subarray(lo, hi) : new Uint8Array(0);
    };
    let index = firstIndex;
    let firstChunk = true;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        while (index <= lastIndex) {
          let buf: ArrayBuffer | null = null;
          if (firstChunk) {
            buf = first;
            firstChunk = false;
          } else {
            buf = (await env.UPLOADS.get(`cup/${id}/${fileId}/${index}`, "arrayBuffer")) as ArrayBuffer | null;
          }
          if (!buf) {
            controller.error(new Error("Morceau de fichier introuvable."));
            return;
          }
          const part = sliceOf(buf, index);
          index++;
          if (part.length) {
            controller.enqueue(part);
            return;
          }
        }
        controller.close();
      },
    });
    const headers: Record<string, string> = {
      "content-type": mimeOf(name),
      "content-length": String(end - start + 1),
      "accept-ranges": "bytes",
      "content-disposition": `inline; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"`,
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
    };
    if (parsedRange) headers["content-range"] = `bytes ${start}-${end}/${size}`;
    return new Response(stream, { status: parsedRange ? 206 : 200, headers });
  });

  // --- Analyser un dossier Google Drive (partagé en lecture) : fichiers, rôles, briefs ---
  app.post("/api/drive/scan", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const url = str(body?.url).trim();
    if (!isDriveFolderUrl(url)) {
      return error(
        "Lien Drive invalide : collez le lien d'un dossier Google Drive partagé (drive.google.com/drive/folders/…).",
        400,
      );
    }
    try {
      const scan = await scanDriveFolderCached(c.env, url, {
        readBriefs: body.readBriefs === true,
        fresh: body.fresh === true,
      });
      return json({ drive: scan });
    } catch (e) {
      return error((e as Error).message || "Dossier Drive illisible.", 400);
    }
  });

  // --- Relier TOUS les fichiers du Drive à la campagne (sans copie) ---
  // Chaque fichier importable du dossier (vidéos à clipper, CTA, B-rolls, musiques, logo, briefs,
  // références) est ajouté à la campagne sous forme de référence Drive : les octets restent
  // dans le Drive et sont lus à la demande pendant le rendu. Aucun plafond, aucun fichier oublié.
  app.post("/api/campaigns/:id/drive/import-all", async (c) => {
    const id = c.req.param("id");
    const env = c.env;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const brief0 = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (!brief0) return error("Brief de campagne illisible.", 500);
    const url = str(body.url).trim() || str(brief0.driveUrl).trim();
    if (!url) return error("Lien du dossier Drive manquant.", 400);
    let scan: DriveScan;
    try {
      scan = await scanDriveFolderCached(env, url, { fresh: body.fresh === true });
    } catch (e) {
      return error((e as Error).message || "Dossier Drive illisible.", 400);
    }
    const brief: CampaignBrief = { ...brief0 };
    const driveFiles: Record<string, string> = { ...(brief.driveFiles || {}) };
    const mediaRoles = sanitizeMediaRoles(undefined, brief.mediaRoles);
    const existing = await env.DB.prepare("SELECT id, folder, name FROM campaign_files WHERE campaign_id = ?")
      .bind(id)
      .all<Row>();
    // Nom déjà pris dans un dossier → propriétaire (identifiant Drive, ou vide pour un fichier local).
    const owners = new Map<string, string>();
    for (const r of existing.results || []) {
      owners.set(`${String(r.folder)}/${String(r.name)}`, driveFiles[String(r.name)] || "");
    }
    const usedIds = new Set(Object.values(driveFiles));
    let music = brief.music || "";
    let logo = brief.logo || "";
    let musics = Array.isArray(brief.musics) ? [...brief.musics] : music ? [music] : [];
    const now = nowMs();
    const stmts: D1Prepared[] = [];
    let linked = 0;
    let videos = 0;
    let skipped = 0;
    for (const entry of scan.entries) {
      if (!entry.importable || !entry.folder || usedIds.has(entry.id)) {
        skipped++;
        continue;
      }
      const folder = entry.folder;
      let name = entry.exportName;
      let owner = owners.get(`${folder}/${name}`);
      let bump = 2;
      while (owner !== undefined && owner !== entry.id) {
        name = suffixedFileName(entry.exportName, bump++);
        owner = owners.get(`${folder}/${name}`);
      }
      const cfId = newId("cf");
      const kind: CampaignFileKind = kindFromExt(extOf(name));
      const size = entry.size != null && Number(entry.size) > 0 ? Number(entry.size) : 0;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO campaign_files (id, campaign_id, folder, name, path, kind, size, storage, chunk_count, uploaded_chunks, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'drive', 0, '[]', 'ready', ?, ?)`,
        ).bind(cfId, id, folder, name, `drive:${entry.id}`, kind, size, now, now),
      );
      owners.set(`${folder}/${name}`, entry.id);
      usedIds.add(entry.id);
      driveFiles[name] = entry.id;
      if (folder === "raw" && DRIVE_ROLES.includes(entry.role as DriveMediaRole)) {
        mediaRoles[name] = entry.role as DriveMediaRole;
      }
      if (entry.role === "logo" && !logo) logo = name;
      if (entry.role === "music") {
        if (!music) music = name;
        if (!musics.includes(name)) musics.push(name);
      }
      linked++;
      if (entry.kind === "video" && folder === "raw") videos++;
      if (stmts.length >= 100) await env.DB.batch(stmts.splice(0));
    }
    if (stmts.length) await env.DB.batch(stmts);
    if (linked > 0) {
      const finalBrief: CampaignBrief = {
        ...brief,
        driveUrl: scan.url,
        driveFolderId: scan.folderId,
        driveFiles,
        mediaRoles,
        logo,
        music,
        musics: musics.slice(0, 12),
        updatedAt: new Date(now).toISOString(),
      };
      await env.DB.prepare("UPDATE campaigns SET brief = ?, updated_at = ? WHERE id = ?")
        .bind(JSON.stringify(finalBrief), now, id)
        .run();
    }
    return json({ ok: true, linked, skipped, total: scan.entries.length, videos });
  });

  // --- Importer un fichier du Drive dans la campagne ---
  // Un appel télécharge le fichier et l'écrit par morceaux dans le stockage privé. Si le temps
  // serveur est dépassé, la réponse indique `done:false` + `nextChunk` : le client rappelle avec
  // `startChunk` pour reprendre exactement où l'envoi s'est arrêté (gros fichiers).
  app.post("/api/campaigns/:id/drive/import", async (c) => {
    const id = c.req.param("id");
    const env = c.env;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const url = str(body.url).trim();
    const fileId = str(body.fileId).trim();
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    if (row.status === "generating") {
      return error("Génération en cours : attendez la fin avant d'importer depuis le Drive.", 409);
    }
    let scan: DriveScan;
    try {
      scan = await scanDriveFolderCached(env, url);
    } catch (e) {
      return error((e as Error).message || "Dossier Drive illisible.", 400);
    }
    const entry = scan.entries.find((e) => e.id === fileId);
    if (!entry) return error("Fichier introuvable dans le dossier Drive : relancez l'analyse du dossier.", 404);
    if (!entry.importable || !entry.folder) return error(entry.reason || "Ce fichier ne peut pas être importé.", 400);
    const folder = entry.folder;
    const brief = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    const driveFiles = sanitizeDriveFiles(undefined, brief.driveFiles);
    const mediaRoles = sanitizeMediaRoles(undefined, brief.mediaRoles);

    // Nom de destination : nom normalisé du Drive. Si un AUTRE fichier porte déjà ce nom dans le
    // projet, on ajoute -2, -3… (aucun écrasement). Un fichier déjà importé est reconnu par son
    // identifiant Drive et repris (ou renvoyé tel quel s'il est prêt).
    let assignedName = entry.exportName;
    let existing = await env.DB.prepare("SELECT * FROM campaign_files WHERE campaign_id = ? AND folder = ? AND name = ?")
      .bind(id, folder, assignedName)
      .first<Row>();
    let bump = 2;
    while (existing && driveFiles[assignedName] !== entry.id) {
      assignedName = suffixedFileName(entry.exportName, bump++);
      existing = await env.DB.prepare("SELECT * FROM campaign_files WHERE campaign_id = ? AND folder = ? AND name = ?")
        .bind(id, folder, assignedName)
        .first<Row>();
    }
    const saveBrief = async (b: CampaignBrief, at: number) => {
      await env.DB.prepare("UPDATE campaigns SET brief = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(b), at, id).run();
    };
    if (existing && existing.status === "ready" && driveFiles[assignedName] === entry.id) {
      return json({ done: true, file: mapFile(existing), name: assignedName, role: entry.role } satisfies DriveImportResult);
    }

    // Taille du fichier (listing Drive, export Google Docs ou plage 0-0).
    const gdoc = entry.mime === GDOC_MIME;
    let prefetched: Uint8Array | null = null;
    let size: number;
    try {
      if (gdoc) {
        const res0 = await openDriveDownload(entry);
        if (!res0.ok) return error(`Export du document Google refusé (${res0.status}).`, 502);
        prefetched = new Uint8Array(await res0.arrayBuffer());
        size = prefetched.byteLength;
      } else {
        size = existing?.size != null && Number(existing.size) > 0 ? Number(existing.size) : await resolveDriveSize(entry);
      }
    } catch (e) {
      return error((e as Error).message || "Téléchargement Drive impossible.", 502);
    }
    // Un petit brief texte peut faire moins de 64 octets : seuls les fichiers vides sont refusés
    // (et les vidéos minuscules, illisibles).
    if (size < 1 || (entry.kind === "video" && size < 64)) return error("Fichier vide ou invalide.", 400);
    if (entry.kind === "doc" && size > DOC_MAX_BYTES) return error("Brief trop lourd : 25 Mo maximum.", 413);
    if ((entry.kind === "image" || entry.kind === "audio") && size > SMALL_MAX_BYTES) {
      return error("Fichier trop lourd : 10 Mo maximum pour les images et l'audio.", 413);
    }
    const chunkSize = chunkBytes(env);
    const chunks = Math.max(1, Math.ceil(size / chunkSize));
    if (chunks > MAX_CHUNKS) return error("Vidéo trop lourde (limite de morceaux dépassée).", 413);

    const now = nowMs();
    let cfId: string;
    let uploaded: Set<number>;
    if (existing) {
      cfId = String(existing.id);
      uploaded = new Set(
        safeJsonParse<number[]>(existing.uploaded_chunks, []).filter((n) => Number.isInteger(n) && n >= 0 && n < chunks),
      );
    } else {
      cfId = newId("cf");
      uploaded = new Set();
      const kind: CampaignFileKind = kindFromExt(extOf(assignedName));
      await env.DB.prepare(
        `INSERT INTO campaign_files (id, campaign_id, folder, name, path, kind, size, storage, chunk_count, uploaded_chunks, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'kv', ?, '[]', 'uploading', ?, ?)`,
      )
        .bind(cfId, id, folder, assignedName, `campaigns/${String(row.slug)}/${folder}/${assignedName}`, kind, size, chunks, now, now)
        .run();
    }
    // Mémorise le lien Drive et l'origine du fichier dès le premier passage (reprise fiable).
    const baseBrief: CampaignBrief = {
      ...brief,
      driveUrl: scan.url,
      driveFolderId: scan.folderId,
      driveFiles: { ...driveFiles, [assignedName]: entry.id },
      mediaRoles,
    };
    await saveBrief(baseBrief, now);

    const persistProgress = async () => {
      await env.DB.prepare("UPDATE campaign_files SET uploaded_chunks = ?, size = ?, chunk_count = ?, updated_at = ? WHERE id = ?")
        .bind(JSON.stringify([...uploaded].sort((a, b) => a - b)), size, chunks, nowMs(), cfId)
        .run();
    };
    const putChunk = async (index: number, bytes: Uint8Array) => {
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      await env.UPLOADS.put(`cup/${id}/${cfId}/${index}`, copy);
      uploaded.add(index);
    };

    let startChunk = 0;
    while (uploaded.has(startChunk) && startChunk < chunks) startChunk++;
    if (startChunk < chunks) {
      const started = Date.now();
      const timeBudgetMs = 200000;
      const rangeStart = startChunk * chunkSize;
      const rangeEnd = Math.min(size - 1, chunks * chunkSize - 1);
      const expected = rangeEnd - rangeStart + 1;
      let index = startChunk;
      let pending: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
      let collected = 0;
      let skip = 0;
      let timedOut = false;
      let ended = false;
      let streamError = "";
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let prefetchedOffset = rangeStart;

      if (!prefetched) {
        let res: Response;
        try {
          // Le délai réseau couvre le flux entier : on le cale au-dessus du budget serveur, sinon un
          // gros fichier (CTA de 150 Mo+) est coupé en plein téléchargement au bout de 60 s.
          res = await openDriveDownload(entry, { range: { start: rangeStart, end: rangeEnd }, timeoutMs: timeBudgetMs + 30000 });
        } catch (e) {
          return error((e as Error).message || "Téléchargement Drive impossible.", 502);
        }
        if (!res.ok) return error(`Google Drive a refusé le téléchargement (${res.status}).`, 502);
        const ctype = (res.headers.get("content-type") || "").toLowerCase();
        if (ctype.includes("text/html")) {
          return error("Google Drive n'a pas renvoyé le fichier (dossier non public ou quota atteint).", 502);
        }
        if (res.status === 200 && rangeStart > 0) skip = rangeStart; // plage ignorée : on saute le début
        if (!res.body) return error("Flux de téléchargement Drive vide.", 502);
        reader = res.body.getReader();
      }

      while (!ended) {
        if (Date.now() - started > timeBudgetMs) {
          timedOut = true;
          break;
        }
        let value: Uint8Array | undefined;
        if (prefetched) {
          if (prefetchedOffset > rangeEnd || prefetchedOffset >= prefetched.length) {
            ended = true;
            break;
          }
          value = prefetched.subarray(prefetchedOffset, Math.min(prefetched.length, prefetchedOffset + 256 * 1024));
          prefetchedOffset += value.length;
        } else {
          let r: ReadableStreamReadResult<Uint8Array>;
          try {
            r = await reader!.read();
          } catch (e) {
            // Coupure réseau ou délai du flux : les morceaux déjà reçus sont conservés et
            // le client reprend au morceau suivant (done:false + nextChunk).
            streamError = (e as Error)?.message || "flux interrompu";
            break;
          }
          if (r.done) {
            ended = true;
            break;
          }
          value = r.value;
        }
        if (!value || !value.length) continue;
        let chunk = value;
        if (skip > 0) {
          const drop = Math.min(skip, chunk.length);
          chunk = chunk.subarray(drop);
          skip -= drop;
          if (!chunk.length) continue;
        }
        if (collected + chunk.length > expected) chunk = chunk.subarray(0, Math.max(0, expected - collected));
        if (!chunk.length) {
          ended = true;
          break;
        }
        collected += chunk.length;
        pending = pending.length ? concatBytes(pending, chunk) : chunk.slice();
        while (index < chunks && pending.length >= chunkSize) {
          await putChunk(index, pending.subarray(0, chunkSize));
          pending = pending.subarray(chunkSize);
          index++;
          // Progression enregistrée régulièrement : une coupure ne fait pas perdre l'import.
          if (index % 2 === 0) await persistProgress();
        }
        if (collected >= expected) {
          ended = true;
          break;
        }
      }
      if (reader) {
        try {
          await reader.cancel();
        } catch {
          // Flux déjà terminé.
        }
      }
      if (timedOut || streamError) {
        await persistProgress();
        if (index > startChunk) {
          return json({ done: false, nextChunk: index, chunks, uploaded: index } satisfies DriveImportResult);
        }
        return error(
          streamError ? `Téléchargement Drive interrompu : ${streamError.slice(0, 160)}. Réessayez.` : "Import Drive interrompu, réessayez.",
          502,
        );
      }
      if (collected < expected) {
        await persistProgress();
        return error(`Téléchargement Drive incomplet (${collected}/${expected} octets). Réessayez.`, 502);
      }
      // Dernier morceau, plus court que chunkSize.
      while (index < chunks && pending.length > 0) {
        const part = pending.subarray(0, Math.min(chunkSize, pending.length));
        await putChunk(index, part);
        pending = pending.subarray(part.length);
        index++;
      }
      if (uploaded.size < chunks) {
        await persistProgress();
        return error("Import Drive incomplet : morceaux manquants. Relancez l'import.", 502);
      }
    }

    // Finalisation : fichier prêt, rôle mémorisé, texte du brief extrait et ajouté aux consignes.
    const at = nowMs();
    await env.DB.prepare(
      "UPDATE campaign_files SET status='ready', storage='kv', uploaded_chunks=?, size=?, chunk_count=?, updated_at=? WHERE id=?",
    )
      .bind(JSON.stringify([...uploaded].sort((a, b) => a - b)), size, chunks, at, cfId)
      .run();
    const finalRoles = sanitizeMediaRoles(undefined, baseBrief.mediaRoles);
    if (folder === "raw" && DRIVE_ROLES.includes(entry.role as DriveMediaRole)) {
      finalRoles[assignedName] = entry.role as DriveMediaRole;
    }
    let notes = baseBrief.notes || "";
    let logo = baseBrief.logo || "";
    let music = baseBrief.music || "";
    let musics = Array.isArray(baseBrief.musics) ? [...baseBrief.musics] : music ? [music] : [];
    const warnings: string[] = [];
    if (entry.role === "logo" && !logo) logo = assignedName;
    // Plusieurs musiques importées du Drive : toutes sont conservées et tournent d'un clip à l'autre.
    if (entry.role === "music") {
      if (!music) music = assignedName;
      if (!musics.includes(assignedName)) musics.push(assignedName);
      musics = musics.slice(0, 12);
    }
    if (folder === "refs" && kindFromExt(extOf(assignedName)) === "file") {
      try {
        const bytes = await readKvChunks(env, id, cfId, chunks);
        const text = await extractBriefBytes(assignedName, bytes);
        const header = `Brief joint (${assignedName}) :`;
        if (text && !notes.includes(header)) {
          const block = briefTextBlock(assignedName, text, 3500);
          if (block && notes.length < 6000) notes = `${notes ? `${notes}\n\n` : ""}${block}`.trim().slice(0, 6000);
        }
      } catch (e) {
        warnings.push(
          `Texte de ${assignedName} non extrait : ${(e as Error)?.message || "document illisible"}. Le fichier reste joint.`,
        );
      }
    }
    const finalBrief: CampaignBrief = {
      ...baseBrief,
      notes,
      logo,
      music,
      musics,
      mediaRoles: finalRoles,
      driveFiles: { ...driveFiles, [assignedName]: entry.id },
      driveUrl: scan.url,
      driveFolderId: scan.folderId,
      updatedAt: new Date(at).toISOString(),
    };
    await saveBrief(finalBrief, at);
    const finalRow = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ?").bind(cfId).first<Row>();
    return json(
      { done: true, file: mapFile(finalRow || {}), name: assignedName, role: entry.role, warnings } satisfies DriveImportResult,
    );
  });

  // --- Lancer une génération : seul le brief.json + raw/ de la campagne seront lus ---
  // Le corps peut porter les réglages choisis au moment de créer les clips (style, plateforme, durée…).
  app.post("/api/campaigns/:id/generate", async (c) => {
    const id = c.req.param("id");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse<CampaignBrief | null>(row.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    const body = await c.req.json().catch(() => ({}));
    const parsed = parseGenerateOverrides(body);
    if (!parsed.ok) return error(parsed.error);
    // Tous les talks ont déjà leurs clips : invite à importer les talks suivants du Drive.
    if (!parsed.value.sourceUrl && !parsed.value.regenerateAll) {
      const clipped = await getCampaignClipped(env, id);
      if (clipped.length) {
        const unclipped = await unclippedCampaignMainVideos(env, id, brief as unknown as Record<string, unknown>);
        if (!unclipped.length) {
          const published = await env.DB.prepare(
            "SELECT COUNT(*) AS n FROM clips WHERE video_url IS NOT NULL AND project_id IN (SELECT id FROM projects WHERE campaign_id = ?)",
          )
            .bind(id)
            .first<{ n?: number }>();
          if (Number(published?.n ?? 0) > 0) {
            return error(
              "Tous les talks de ce projet ont déjà leurs clips. Importez les talks suivants du Drive (ou ajoutez une vidéo) pour en produire de nouveaux.",
              400,
            );
          }
          // Aucun clip publié (seuil qualité trop haut, rendus en échec…) : on relance tous les talks.
          parsed.value.regenerateAll = true;
        }
      }
    }
    const out = await createCampaignGeneration(env, deps, row, brief, parsed.value);
    if (!out.ok) return error(out.error, out.status);
    const updated = await getCampaignRow(env, id);
    return json({
      ok: true,
      generation: { id: out.pid, title: out.title, status: "queued", progress: 0, stage: "En file d’attente", error: null },
      campaign: mapCampaign(updated || row),
      dispatch: out.dispatch,
    });
  });

  // ---------------------------------------------------------------------------
  // Runner interne : brief + fichiers de la campagne (stockage privé KV)
  // ---------------------------------------------------------------------------

  app.get("/api/runner/campaigns/:campaignId/brief", async (c) => {
    const campaignId = c.req.param("campaignId");
    const camp = await c.env.DB.prepare("SELECT id, slug, name, brief FROM campaigns WHERE id = ?")
      .bind(campaignId)
      .first<Row>();
    if (!camp) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse<CampaignBrief | null>(camp.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    return json({
      campaign: { id: String(camp.id), slug: String(camp.slug), name: String(camp.name) },
      brief,
    });
  });

  // Enregistre le style appris sur une vidéo de référence (appelé par le worker après analyse).
  app.post("/api/runner/campaigns/:campaignId/reference-style", async (c) => {
    const campaignId = c.req.param("campaignId");
    const env = c.env;
    const camp = await env.DB.prepare("SELECT id, brief FROM campaigns WHERE id = ?").bind(campaignId).first<Row>();
    if (!camp) return error("Campagne introuvable.", 404);
    const existing = safeJsonParse<CampaignBrief | null>(camp.brief, null);
    if (!existing) return error("Brief de campagne illisible.", 500);
    const body = (await c.req.json().catch(() => ({}))) as { profile?: unknown; sourceUrl?: unknown; referenceUrls?: unknown };
    const profile = sanitizeReferenceStyle(body.profile);
    if (!profile) return error("Profil de style de référence invalide.", 400);
    let urls: string[] = Array.isArray(existing.referenceUrls) ? existing.referenceUrls : [];
    try {
      const incoming = sanitizeReferenceUrls(body.referenceUrls ?? [profile.sourceUrl]);
      urls = Array.from(new Set([...urls, ...incoming])).slice(0, 3);
    } catch {
      // garde les URLs existantes
    }
    const now = nowMs();
    const brief: CampaignBrief = {
      ...existing,
      referenceUrls: urls,
      referenceStyle: profile,
      updatedAt: new Date(now).toISOString(),
    };
    await env.DB.prepare("UPDATE campaigns SET brief = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(brief), now, campaignId)
      .run();
    return json({ ok: true, referenceStyle: profile });
  });

  app.get("/api/runner/campaigns/:campaignId/files", async (c) => {
    const campaignId = c.req.param("campaignId");
    const { results } = await c.env.DB.prepare(
      "SELECT id, folder, name, kind, storage, size, path, chunk_count FROM campaign_files WHERE campaign_id = ? AND status = 'ready' ORDER BY folder, name",
    )
      .bind(campaignId)
      .all<Row>();
    const cs = chunkBytes(c.env);
    return json({
      files: (results || []).map((r) => {
        const storage = r.storage === "kv" ? "kv" : r.storage === "drive" ? "drive" : "repo";
        // Fichier relié au Drive (sans copie) : le nombre de morceaux est calculé depuis sa taille.
        const chunkCount =
          storage === "drive"
            ? Math.max(1, Math.min(MAX_CHUNKS, Math.ceil(Math.max(0, Number(r.size ?? 0)) / cs)))
            : Number(r.chunk_count ?? 0);
        return {
          id: String(r.id),
          folder: String(r.folder),
          name: String(r.name),
          kind: String(r.kind),
          storage,
          size: Math.max(0, Number(r.size ?? 0)),
          chunkCount,
          // Fichier relié au Drive : identifiant Drive pour un téléchargement direct en un appel.
          driveId: storage === "drive" ? String(r.path || "").replace(/^drive:/, "") : "",
        };
      }),
    });
  });

  app.get("/api/runner/campaigns/:campaignId/files/:fileId/chunk", async (c) => {
    const campaignId = c.req.param("campaignId");
    const fileId = c.req.param("fileId");
    const index = int(c.req.query("index"), 0, 0, MAX_CHUNKS);
    const file = await c.env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?")
      .bind(fileId, campaignId)
      .first<Row>();
    if (!file) return error("Morceau de fichier introuvable.", 404);
    if (file.storage === "drive") {
      // Fichier relié au Drive : on lit la plage d'octets demandée directement dans le Drive.
      const driveId = String(file.path || "").replace(/^drive:/, "");
      if (!driveId) return error("Référence Drive invalide.", 500);
      const size = Math.max(0, Number(file.size ?? 0));
      const cs = chunkBytes(c.env);
      const start = index * cs;
      const end = size > 0 ? Math.min(size - 1, start + cs - 1) : undefined;
      if (size > 0 && start >= size) return error("Morceau de fichier introuvable.", 404);
      let res: Response;
      try {
        res = await openDriveDownload(
          { id: driveId, mime: "", name: String(file.name) },
          end != null ? { range: { start, end }, timeoutMs: 90000 } : { timeoutMs: 90000 },
        );
      } catch (e) {
        return error((e as Error).message || "Téléchargement Drive impossible.", 502);
      }
      if (!res.ok && res.status !== 206) return error(`Drive a refusé le fichier (${res.status}).`, 502);
      const buf = new Uint8Array(await res.arrayBuffer());
      let out: Uint8Array;
      if (res.status === 206) {
        out = buf;
      } else if (end != null && buf.byteLength > end) {
        // Le serveur a ignoré la plage : on garde seulement le morceau demandé.
        out = buf.subarray(start, end + 1);
      } else {
        out = start === 0 ? buf : new Uint8Array(0);
      }
      if (!out.byteLength) return error("Morceau Drive vide.", 502);
      return new Response(out as unknown as BodyInit, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": String(out.byteLength) },
      });
    }
    const data = (await c.env.UPLOADS.get(`cup/${campaignId}/${fileId}/${index}`, "arrayBuffer")) as ArrayBuffer | null;
    if (!data) return error("Morceau de fichier introuvable.", 404);
    return new Response(data, {
      status: 200,
      headers: { "content-type": "application/octet-stream", "content-length": String(data.byteLength) },
    });
  });
}
