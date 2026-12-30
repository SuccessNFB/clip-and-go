// Google Drive : lecture d'un dossier partagé « tous les utilisateurs disposant du lien »,
// sans clé API. Le dossier est parcouru en entier (sous-dossiers compris) et chaque fichier
// reçoit un rôle d'après son dossier et son nom : vidéo à analyser (auto), CTA, B-roll,
// brief, logo, musique. Le texte des briefs (txt, md, pdf, docx, Google Docs) est extrait
// pour que Clipio les comprenne avant le lancement. Rien n'est deviné : les fichiers sont
// réellement ouverts (liste puis téléchargement).

import type { Bindings } from "./env";
import type {
  DriveBriefText,
  DriveEntry,
  DriveMediaRole,
  DriveScan,
  DriveSummary,
} from "../shared/types";

const DRIVE_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
const FOLDER_MIME = "application/vnd.google-apps.folder";
export const GDOC_MIME = "application/vnd.google-apps.document";
const MAX_SCAN_DEPTH = 8;
const MAX_SCAN_FILES = 2500;

const VIDEO_EXT = ["mp4", "mov", "m4v", "mkv", "webm", "avi"];
const IMAGE_EXT = ["jpg", "jpeg", "png", "webp", "gif"];
const AUDIO_EXT = ["mp3", "wav", "m4a", "aac", "ogg", "flac"];
const DOC_EXT = ["txt", "md", "markdown", "pdf", "doc", "docx", "rtf", "odt"];

const SMALL_MAX_BYTES = 10 * 1024 * 1024;
const DOC_MAX_BYTES = 25 * 1024 * 1024;
const MAX_CHUNKS = 4096;

const CTA_RE = /(?:^|[^a-z])(cta|call[\s_-]*to[\s_-]*action|appel[\s_-]*a[\s_-]*l[\s_-]*action|outro|end[\s_-]*screen|end[\s_-]*card|endcard)(?:[^a-z]|$)/;
const BROLL_RE = /(?:^|[^a-z])(b[\s_-]?rolls?|brolls?|cutaways?|inserts?|illustrations?|plans?[\s_-]*de[\s_-]*coupe)(?:[^a-z]|$)/;
const LOGO_RE = /(?:^|[^a-z])(logos?|watermarks?|filigranes?|brand|marque)(?:[^a-z]|$)/;
// Dossier de musiques : les vidéos qu'il contient (clips musicaux, montages sonores) sont des
// musiques, jamais des vidéos à clipper.
const MUSIC_DIR_RE = /(?:^|[^a-z])(?:musiques?|musics?)(?:[^a-z]|$)/;
// Dossiers de ressources (B-rolls, musiques, photos) : visités après les autres pour que les
// vidéos à clipper soient trouvées même si le dossier dépasse la limite de fichiers.
const RESOURCE_DIR_RE = /(?:^|[^a-z])(?:ressources?|resources?|b[\s_-]?rolls?|musiques?|musics?|photos?)(?:[^a-z]|$)/;

export class DriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveError";
  }
}

// ---------------------------------------------------------------------------
// Liens Drive
// ---------------------------------------------------------------------------

/** Identifiant du dossier d'un lien Google Drive (dossier, partage, mobile…). */
export function parseDriveFolderId(raw: string): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/^https?:$/i.test(url.protocol)) return null;
  if (!/(^|\.)(drive|docs)\.google\.com$/i.test(url.hostname)) return null;
  const m = url.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  const id = url.searchParams.get("id");
  if (id && /^[A-Za-z0-9_-]{10,}$/.test(id) && /folderview|folders/i.test(url.pathname)) return id;
  return null;
}

export function isDriveFolderUrl(raw: string): boolean {
  return Boolean(parseDriveFolderId(raw));
}

export function canonicalDriveUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`;
}

/** Tous les liens de dossiers Drive présents dans un texte (message, brief…). */
export function extractDriveUrls(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text || "").matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const link = m[0].replace(/[),.;!?]+$/, "");
    if (isDriveFolderUrl(link) && !out.includes(link)) out.push(link);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lecture du dossier (page publique Google Drive, données _DRIVE_ivd)
// ---------------------------------------------------------------------------

export interface DriveRow {
  id: string;
  name: string;
  mime: string;
  size: number | null;
  parents: string[];
}

function decodeEntities(s: string): string {
  return String(s || "")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function folderTitle(html: string): string {
  const m = html.match(/<title>([^<]*)<\/title>/i);
  const raw = m ? decodeEntities(m[1]).trim() : "";
  return raw.replace(/\s*[–—-]\s*Google\s*Drive\s*$/i, "").trim();
}

/** Décode la chaîne JS `window['_DRIVE_ivd']` (échappements \xNN, \' puis JSON standard). */
export function parseDriveIvd(html: string): DriveRow[] | null {
  const m = String(html || "").match(/window\['_DRIVE_ivd'\]\s*=\s*'((?:[^'\\]|\\.)*)'/);
  if (!m) return null;
  const decoded = m[1]
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\'/g, "'");
  let data: unknown;
  try {
    data = JSON.parse(decoded);
  } catch {
    return null;
  }
  const rows = Array.isArray(data) && Array.isArray((data as unknown[])[0]) ? ((data as unknown[])[0] as unknown[]) : null;
  if (!rows) return null;
  const out: DriveRow[] = [];
  for (const raw of rows) {
    if (!Array.isArray(raw)) continue;
    const id = String(raw[0] ?? "");
    const name = String(raw[2] ?? "");
    if (!id || !name) continue;
    const parents = Array.isArray(raw[1]) ? (raw[1] as unknown[]).map((p) => String(p)) : [];
    const mime = String(raw[3] ?? "application/octet-stream");
    const sizeNum = raw[13] != null && Number.isFinite(Number(raw[13])) ? Number(raw[13]) : null;
    out.push({ id, name, mime, size: sizeNum, parents });
  }
  return out;
}

/** Repli : vue intégrée `embeddedfolderview` (HTML simple : une entrée par fichier/dossier). */
export function parseEmbeddedFolderHtml(html: string): DriveRow[] {
  const parts = String(html || "").split(/<div class="flip-entry"/).slice(1);
  const out: DriveRow[] = [];
  for (const part of parts) {
    const id = part.match(/id="entry-([^"]+)"/)?.[1];
    const title = part.match(/flip-entry-title">([^<]*)</)?.[1];
    if (!id || !title) continue;
    const href = part.match(/<a\s+href="([^"]+)"/i)?.[1] || "";
    const isFolder = /\/drive\/folders\/|\/folderview\?/i.test(href);
    out.push({
      id,
      name: decodeEntities(title).trim(),
      mime: isFolder ? FOLDER_MIME : "application/octet-stream",
      size: null,
      parents: [],
    });
  }
  return out;
}

async function fetchFolderChildren(
  folderId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ title: string; rows: DriveRow[] }> {
  let res: Response;
  try {
    res = await fetchImpl(`https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`, {
      headers: { "user-agent": DRIVE_UA, accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new DriveError(`Google Drive injoignable (${(e as Error)?.message || "réseau"}). Réessayez dans un instant.`);
  }
  if (!res.ok) {
    throw new DriveError(
      "Dossier Drive inaccessible. Vérifiez le lien et partagez le dossier en « Tous les utilisateurs disposant du lien » (lecture), puis réessayez.",
    );
  }
  const html = await res.text();
  const title = folderTitle(html);
  const rows = parseDriveIvd(html);
  if (rows) return { title, rows };
  // Repli : vue intégrée (liste HTML publique).
  let embRows: DriveRow[] = [];
  try {
    const emb = await fetchImpl(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`, {
      headers: { "user-agent": DRIVE_UA, accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    if (emb.ok) embRows = parseEmbeddedFolderHtml(await emb.text());
  } catch {
    embRows = [];
  }
  if (!embRows.length && /<title>\s*Error\s+404/i.test(html)) {
    throw new DriveError(
      "Dossier Drive introuvable ou non partagé. Ouvrez le dossier, cliquez sur « Partager » et choisissez « Tous les utilisateurs disposant du lien ».",
    );
  }
  return { title, rows: embRows };
}

// ---------------------------------------------------------------------------
// Classement des fichiers (rôles)
// ---------------------------------------------------------------------------

function normalizeForMatch(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function extOf(name: string): string {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]{1,6})$/);
  return m ? m[1] : "";
}

function folderRank(name: string): number {
  return RESOURCE_DIR_RE.test(normalizeForMatch(name)) ? 1 : 0;
}

function kindOf(name: string, mime: string): DriveEntry["kind"] {
  if (mime === GDOC_MIME) return "doc";
  const ext = extOf(name);
  if (VIDEO_EXT.includes(ext) || /^video\//i.test(mime)) return "video";
  if (IMAGE_EXT.includes(ext) || /^image\//i.test(mime)) return "image";
  if (AUDIO_EXT.includes(ext) || /^audio\//i.test(mime)) return "audio";
  if (DOC_EXT.includes(ext) || /pdf|msword|wordprocessingml|opendocument|text\/plain|text\/markdown/i.test(mime)) return "doc";
  return "other";
}

/** Rôle d'un fichier d'après son dossier (chemin) et son nom. */
export function classifyDriveRole(
  parentPath: string,
  name: string,
  kind: DriveEntry["kind"],
): DriveEntry["role"] {
  const pathText = normalizeForMatch(parentPath);
  const nameText = normalizeForMatch(name);
  if (kind === "video") {
    if (CTA_RE.test(nameText) || CTA_RE.test(pathText)) return "cta";
    if (BROLL_RE.test(nameText) || BROLL_RE.test(pathText)) return "broll";
    if (MUSIC_DIR_RE.test(pathText)) return "music";
    return "auto";
  }
  if (kind === "audio") return "music";
  if (kind === "image") return LOGO_RE.test(nameText) || LOGO_RE.test(pathText) ? "logo" : "ref";
  if (kind === "doc") return "brief";
  return "ignore";
}

/** Même normalisation que `sanitizeFileName` dans campaigns.ts et dans l'interface. */
export function sanitizeDriveName(raw: string): string {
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

function suffixedName(name: string, n: number): string {
  const m = name.match(/^(.*?)(\.[a-z0-9]{1,6})?$/i);
  const stem = m?.[1] || name;
  const ext = m?.[2] || "";
  const room = Math.max(8, 70 - ext.length - String(n).length - 1);
  return `${stem.slice(0, room)}-${n}${ext}`;
}

export interface DriveLimits {
  chunkBytes: number;
  smallMaxBytes: number;
  docMaxBytes: number;
  maxChunks: number;
}

const DEFAULT_LIMITS: DriveLimits = {
  chunkBytes: 4 * 1024 * 1024,
  smallMaxBytes: SMALL_MAX_BYTES,
  docMaxBytes: DOC_MAX_BYTES,
  maxChunks: MAX_CHUNKS,
};

export function driveLimits(env: Partial<Bindings>): DriveLimits {
  const mb = Number.parseInt(String(env.CHUNK_MB ?? "4"), 10);
  const chunkMb = Number.isFinite(mb) ? Math.min(20, Math.max(1, mb)) : 4;
  return { ...DEFAULT_LIMITS, chunkBytes: chunkMb * 1024 * 1024 };
}

function buildEntry(row: DriveRow, parentPath: string, limits: DriveLimits): DriveEntry {
  const kind = kindOf(row.name, row.mime);
  const path = parentPath ? `${parentPath}/${row.name}` : row.name;
  const role = classifyDriveRole(parentPath, row.name, kind);
  const folder: DriveEntry["folder"] = kind === "video" || kind === "audio" || role === "logo" ? "raw" : kind === "image" || kind === "doc" ? "refs" : null;
  const isGdoc = row.mime === GDOC_MIME;
  const exportName = isGdoc
    ? `${sanitizeDriveName(row.name.replace(/\.[a-z0-9]{1,6}$/i, ""))}.txt`
    : sanitizeDriveName(row.name);
  let importable = true;
  let reason = "";
  if (!folder) {
    importable = false;
    reason = /^application\/vnd\.google-apps\./i.test(row.mime)
      ? "Format Google non pris en charge (exportez-le en fichier, par exemple .docx ou .pdf)."
      : `Format non pris en charge (${row.mime || extOf(row.name) || "inconnu"}).`;
  } else if (kind === "video" && row.size != null && Math.ceil(row.size / limits.chunkBytes) > limits.maxChunks) {
    importable = false;
    const maxGo = Math.floor((limits.maxChunks * limits.chunkBytes) / (1024 * 1024 * 1024));
    reason = `Vidéo trop lourde (max ${maxGo} Go).`;
  } else if (kind === "image" && row.mime !== GDOC_MIME && row.size != null && row.size > limits.smallMaxBytes) {
    importable = false;
    reason = "Image trop lourde (10 Mo maximum).";
  } else if (kind === "audio" && row.size != null && row.size > limits.smallMaxBytes) {
    importable = false;
    reason = "Audio trop lourd (10 Mo maximum).";
  } else if (kind === "doc" && row.size != null && row.size > limits.docMaxBytes) {
    importable = false;
    reason = "Brief trop lourd (25 Mo maximum).";
  }
  return {
    id: row.id,
    name: row.name,
    path,
    mime: row.mime,
    size: row.size,
    kind,
    role,
    folder,
    exportName,
    importable,
    ...(reason ? { reason } : {}),
  };
}

// ---------------------------------------------------------------------------
// Analyse complète du dossier
// ---------------------------------------------------------------------------

export interface ScanOptions {
  fetchImpl?: typeof fetch;
  limits?: DriveLimits;
  maxFiles?: number;
  maxDepth?: number;
}

export async function scanDriveFolder(url: string, opts: ScanOptions = {}): Promise<DriveScan> {
  const folderId = parseDriveFolderId(url);
  if (!folderId) {
    throw new DriveError(
      "Lien Drive invalide : collez le lien d'un dossier Google Drive (drive.google.com/drive/folders/…).",
    );
  }
  const fetchImpl = opts.fetchImpl || fetch;
  const limits = opts.limits || DEFAULT_LIMITS;
  const maxFiles = opts.maxFiles ?? MAX_SCAN_FILES;
  const maxDepth = opts.maxDepth ?? MAX_SCAN_DEPTH;

  let root: { title: string; rows: DriveRow[] };
  try {
    root = await fetchFolderChildren(folderId, fetchImpl);
  } catch (e) {
    if (e instanceof DriveError) throw e;
    throw new DriveError(`Dossier Drive illisible : ${(e as Error)?.message || "erreur inconnue"}`);
  }

  const entries: DriveEntry[] = [];
  const warnings: string[] = [];
  const visited = new Set<string>();
  let truncated = false;

  async function walk(fid: string, relPath: string, depth: number): Promise<void> {
    if (visited.has(fid)) return;
    visited.add(fid);
    let rows: DriveRow[];
    if (fid === folderId) {
      rows = root.rows;
    } else {
      try {
        rows = (await fetchFolderChildren(fid, fetchImpl)).rows;
      } catch (e) {
        warnings.push(`Sous-dossier « ${relPath || fid} » ignoré : ${(e as Error)?.message || "illisible"}`);
        return;
      }
    }
    // Fichiers du dossier d'abord, puis sous-dossiers (dossiers de ressources en dernier).
    const folders: DriveRow[] = [];
    for (const row of rows) {
      if (row.mime === FOLDER_MIME) {
        folders.push(row);
        continue;
      }
      if (entries.length >= maxFiles) {
        truncated = true;
        continue;
      }
      entries.push(buildEntry(row, relPath, limits));
    }
    folders.sort((a, b) => folderRank(a.name) - folderRank(b.name));
    for (const row of folders) {
      const childPath = relPath ? `${relPath}/${row.name}` : row.name;
      if (depth < maxDepth) await walk(row.id, childPath, depth + 1);
      else warnings.push(`Sous-dossier « ${childPath} » ignoré (trop profond).`);
    }
  }

  await walk(folderId, "", 0);
  if (truncated) warnings.push(`Dossier très grand : seuls les ${maxFiles} premiers fichiers sont listés.`);

  // Noms de destination uniques par dossier (raw/ et refs/).
  const used = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.importable || !entry.folder) continue;
    const set = used.get(entry.folder) || new Set<string>();
    used.set(entry.folder, set);
    let name = entry.exportName || "fichier";
    let n = 2;
    while (set.has(name)) name = suffixedName(entry.exportName || "fichier", n++);
    entry.exportName = name;
    set.add(name);
  }

  const counts: DriveScan["counts"] = {
    files: 0,
    videos: 0,
    mains: 0,
    cta: 0,
    broll: 0,
    briefs: 0,
    logos: 0,
    music: 0,
    ignored: 0,
  };
  for (const e of entries) {
    counts.files++;
    if (!e.importable) {
      counts.ignored++;
      continue;
    }
    if (e.kind === "video") {
      counts.videos++;
      if (e.role === "cta") counts.cta++;
      else if (e.role === "broll") counts.broll++;
      else if (e.role === "music") counts.music++;
      else counts.mains++;
    } else if (e.role === "brief") counts.briefs++;
    else if (e.role === "logo") counts.logos++;
    else if (e.role === "music") counts.music++;
    else counts.ignored++;
  }
  if (counts.ignored > 0 && !warnings.some((w) => /ignor/i.test(w))) {
    const sample = entries
      .filter((e) => !e.importable || e.role === "ref")
      .slice(0, 4)
      .map((e) => e.path);
    if (sample.length) warnings.push(`Fichiers ignorés : ${sample.join(", ")}${counts.ignored > sample.length ? "…" : ""}`);
  }

  return {
    url: canonicalDriveUrl(folderId),
    folderId,
    name: root.title || "Drive",
    scannedAt: Date.now(),
    entries,
    counts,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Téléchargement d'un fichier (avec plage d'octets pour les gros fichiers)
// ---------------------------------------------------------------------------

function confirmFormUrl(html: string, id: string): string | null {
  if (!/download-form|confirm/i.test(html)) return null;
  const action = html.match(/<form[^>]+action="([^"]+)"/i)?.[1];
  if (!action) return null;
  const url = new URL(decodeEntities(action).replace(/&amp;/g, "&"));
  for (const m of html.matchAll(/<input[^>]+name="([^"]+)"[^>]*value="([^"]*)"/gi)) {
    url.searchParams.set(m[1], decodeEntities(m[2]));
  }
  for (const m of html.matchAll(/<input[^>]+value="([^"]*)"[^>]*name="([^"]+)"/gi)) {
    if (!url.searchParams.has(m[2])) url.searchParams.set(m[2], decodeEntities(m[1]));
  }
  if (!url.searchParams.has("id")) url.searchParams.set("id", id);
  url.searchParams.set("confirm", "t");
  return url.toString();
}

export interface DriveDownloadOptions {
  range?: { start: number; end: number };
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Ouvre le téléchargement public d'un fichier Drive. Les documents Google Docs sont
 * exportés en texte brut. `range` demande une plage d'octets (le serveur peut l'ignorer :
 * l'appelant vérifie le code HTTP 200/206).
 */
export async function openDriveDownload(
  entry: Pick<DriveEntry, "id" | "mime" | "name">,
  opts: DriveDownloadOptions = {},
): Promise<Response> {
  const fetchImpl = opts.fetchImpl || fetch;
  const timeout = opts.timeoutMs ?? 60000;
  const gdoc = entry.mime === GDOC_MIME;
  const url = gdoc
    ? `https://docs.google.com/document/d/${encodeURIComponent(entry.id)}/export?format=txt`
    : `https://drive.usercontent.google.com/download?id=${encodeURIComponent(entry.id)}&export=download&confirm=t`;
  const headers: Record<string, string> = { "user-agent": DRIVE_UA };
  if (opts.range) headers.range = `bytes=${opts.range.start}-${opts.range.end}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { headers, redirect: "follow", signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw new DriveError(`Téléchargement Drive impossible (${(e as Error)?.message || "réseau"}).`);
  }
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (res.ok && ctype.includes("text/html") && !gdoc) {
    // Page de confirmation Google (gros fichier) : on renvoie le formulaire.
    const html = await res.text();
    const next = confirmFormUrl(html, entry.id);
    if (!next && /quota|too many|access denied|demande d'accès/i.test(html)) {
      throw new DriveError("Google Drive a refusé le téléchargement (quota ou autorisation). Réessayez plus tard.");
    }
    if (next) {
      try {
        res = await fetchImpl(next, {
          headers: { "user-agent": DRIVE_UA, ...(opts.range ? { range: `bytes=${opts.range.start}-${opts.range.end}` } : {}) },
          redirect: "follow",
          signal: AbortSignal.timeout(timeout),
        });
      } catch (e) {
        throw new DriveError(`Téléchargement Drive impossible (${(e as Error)?.message || "réseau"}).`);
      }
    }
  }
  return res;
}

/** Taille d'un fichier quand le listing ne la donne pas (plage 0-0 ou export Google Docs). */
export async function resolveDriveSize(entry: DriveEntry, fetchImpl: typeof fetch = fetch): Promise<number> {
  if (entry.size != null) return entry.size;
  if (entry.mime === GDOC_MIME) {
    const res = await openDriveDownload(entry, { fetchImpl });
    if (!res.ok) throw new DriveError(`Export du document Google refusé (${res.status}).`);
    return (await res.arrayBuffer()).byteLength;
  }
  const res = await openDriveDownload(entry, { fetchImpl, range: { start: 0, end: 0 } });
  if (!res.ok) throw new DriveError(`Téléchargement Drive refusé (${res.status}).`);
  const cr = res.headers.get("content-range") || "";
  const total = cr.match(/\/(\d+)\s*$/);
  if (total) {
    await res.body?.cancel().catch(() => undefined);
    return Number(total[1]);
  }
  // Le serveur a ignoré la plage : on lit la réponse complète (rare).
  const buf = await res.arrayBuffer();
  return buf.byteLength;
}

// ---------------------------------------------------------------------------
// Extraction du texte des briefs (côté serveur)
// ---------------------------------------------------------------------------

/** Erreur d'extraction d'un brief : le message est lisible tel quel par l'utilisateur (400 côté API). */
export class BriefTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BriefTextError";
  }
}

function cleanupText(raw: string): string {
  const control = new RegExp("[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f]", "g");
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(control, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeXmlEntities(s: string): string {
  const safe = (n: number) => (Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safe(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safe(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

async function extractDocxBytes(bytes: Uint8Array): Promise<string> {
  const { unzipSync, strFromU8 } = await import("fflate");
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => f.name === "word/document.xml" && f.originalSize <= 8 * 1024 * 1024,
    });
  } catch {
    throw new BriefTextError("DOCX illisible ou corrompu");
  }
  const xmlBytes = entries["word/document.xml"];
  if (!xmlBytes) throw new BriefTextError("DOCX sans texte lisible");
  const xml = strFromU8(xmlBytes);
  const parts: string[] = [];
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) parts.push(decodeXmlEntities(m[1]));
    else if (/^<w:tab/i.test(m[0])) parts.push("\t");
    else parts.push("\n");
  }
  return cleanupText(parts.join(""));
}

async function extractPdfBytes(bytes: Uint8Array): Promise<string> {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as {
    getDocument: (p: Record<string, unknown>) => { promise: Promise<any>; destroy?: () => Promise<void> };
  };
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false });
  let doc: any;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy?.().catch(() => undefined);
    if ((e as { name?: string })?.name === "PasswordException") throw new BriefTextError("PDF protégé par mot de passe");
    throw new BriefTextError("PDF illisible ou corrompu");
  }
  try {
    const pages: string[] = [];
    const maxPages = Math.min(Number(doc.numPages) || 0, 40);
    let totalChars = 0;
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      let text = "";
      for (const raw of content.items as { str?: unknown; hasEOL?: boolean }[]) {
        if (typeof raw?.str !== "string") continue;
        text += raw.str;
        text += raw.hasEOL ? "\n" : " ";
      }
      const cleaned = cleanupText(text);
      if (cleaned) {
        pages.push(cleaned);
        totalChars += cleaned.length;
        if (totalChars >= 12000) break;
      }
    }
    return pages.join("\n\n").trim();
  } finally {
    await task.destroy?.().catch(() => undefined);
    await Promise.resolve(doc?.destroy?.()).catch(() => undefined);
  }
}

/** Texte d'un brief (.txt, .md, .pdf, .docx) ; chaîne vide si le format n'est pas extractible. */
export async function extractBriefBytes(name: string, bytes: Uint8Array): Promise<string> {
  const lower = String(name || "").toLowerCase();
  if (/\.(txt|md|markdown)$/.test(lower)) {
    return cleanupText(new TextDecoder().decode(bytes)).slice(0, 12000);
  }
  if (/\.docx$/.test(lower)) {
    return (await extractDocxBytes(bytes)).slice(0, 12000);
  }
  if (/\.pdf$/.test(lower)) {
    const text = await extractPdfBytes(bytes);
    if (!text) throw new BriefTextError("aucun texte détecté (PDF scanné ?)");
    return text.slice(0, 12000);
  }
  return "";
}

/** Lit le texte des premiers briefs du dossier (pour que Clipio les comprenne avant le lancement). */
export async function readDriveBriefTexts(
  scan: DriveScan,
  maxBriefs = 3,
  fetchImpl: typeof fetch = fetch,
): Promise<DriveBriefText[]> {
  const out: DriveBriefText[] = [];
  const candidates = scan.entries
    .filter((e) => e.importable && e.role === "brief" && (e.mime === GDOC_MIME || isExtractableBrief(e.exportName)))
    .slice(0, maxBriefs);
  for (const entry of candidates) {
    try {
      const res = await openDriveDownload(entry, { fetchImpl, timeoutMs: 20000 });
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > DOC_MAX_BYTES) continue;
      const name = entry.exportName || entry.name;
      const text = await extractBriefBytes(name, bytes);
      if (text) out.push({ name, text: text.slice(0, 1800) });
    } catch {
      // Brief illisible : les autres restent lisibles, l'import le signalera.
    }
  }
  return out;
}

function isExtractableBrief(name: string): boolean {
  return /\.(txt|md|markdown|pdf|docx)$/i.test(String(name || ""));
}

// ---------------------------------------------------------------------------
// Cache (Neon kv_store) pour ne pas relire le Drive à chaque appel : 10 min pour un petit
// dossier, 1 h pour un très grand dossier (sinon chaque fichier importé relancerait un scan)
// ---------------------------------------------------------------------------

export async function scanDriveFolderCached(
  env: Bindings,
  url: string,
  opts: { readBriefs?: boolean; fresh?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<DriveScan> {
  const folderId = parseDriveFolderId(url);
  if (!folderId) {
    throw new DriveError(
      "Lien Drive invalide : collez le lien d'un dossier Google Drive (drive.google.com/drive/folders/…).",
    );
  }
  const key = `dscan/${folderId}${opts.readBriefs ? "/briefs" : ""}`;
  if (!opts.fresh) {
    try {
      const cached = await env.UPLOADS?.get(key, "text");
      if (cached && typeof cached === "string") {
        const parsed = JSON.parse(cached) as DriveScan;
        if (parsed && Array.isArray(parsed.entries)) return parsed;
      }
    } catch {
      // Cache illisible : on relit le Drive.
    }
  }
  let scan = await scanDriveFolder(url, { limits: driveLimits(env), fetchImpl: opts.fetchImpl });
  if (opts.readBriefs) {
    const briefTexts = await readDriveBriefTexts(scan, 3, opts.fetchImpl || fetch).catch(() => []);
    if (briefTexts.length) scan = { ...scan, briefTexts };
  }
  try {
    const ttl = scan.entries.length > 200 ? 3600 : 600;
    await env.UPLOADS?.put(key, JSON.stringify(scan), { expirationTtl: ttl });
  } catch {
    // Cache facultatif : le dossier reste lisible sans lui.
  }
  return scan;
}

// ---------------------------------------------------------------------------
// Résumés lisibles (agent, interface, modèle de langage)
// ---------------------------------------------------------------------------

export function driveCountsLine(counts: DriveScan["counts"]): string {
  const parts: string[] = [];
  if (counts.mains) parts.push(`${counts.mains} vidéo${counts.mains > 1 ? "s" : ""} à clipper`);
  if (counts.cta) parts.push(`${counts.cta} CTA`);
  if (counts.broll) parts.push(`${counts.broll} B-roll`);
  if (counts.briefs) parts.push(`${counts.briefs} brief${counts.briefs > 1 ? "s" : ""}`);
  if (counts.logos) parts.push(`${counts.logos} logo${counts.logos > 1 ? "s" : ""}`);
  if (counts.music) parts.push(`${counts.music} musique${counts.music > 1 ? "s" : ""}`);
  if (!parts.length) parts.push(`${counts.files} fichier${counts.files > 1 ? "s" : ""}`);
  return parts.join(" · ");
}

export function summarizeDriveScan(scan: DriveScan, briefTexts?: DriveBriefText[]): DriveSummary {
  const briefs = briefTexts || scan.briefTexts || [];
  return {
    url: scan.url,
    folderId: scan.folderId,
    name: scan.name,
    counts: scan.counts,
    warnings: scan.warnings.slice(0, 5),
    // Échantillon par rôle (10 max par rôle) : un gros dossier garde des exemples de CTA,
    // B-roll, briefs et musiques même s'il contient des centaines de vidéos à clipper.
    entries: (["auto", "cta", "broll", "brief", "logo", "music"] as const).flatMap((role) =>
      scan.entries
        .filter((e) => e.importable && e.role === role)
        .slice(0, 10)
        .map((e) => ({ id: e.id, name: e.exportName, path: e.path, kind: e.kind, role: e.role })),
    ),
    ...(briefs.length ? { briefTexts: briefs.slice(0, 3).map((b) => ({ name: b.name, text: b.text.slice(0, 900) })) } : {}),
  };
}

/** Dossier Drive décrit pour le cerveau de Clipio (faits réels, jamais inventés). */
export function driveTextForBrain(summary: DriveSummary | null | undefined, error?: string | null): string {
  if (error) return `Dossier Drive fourni mais illisible : ${error}`;
  if (!summary) return "Aucun dossier Drive fourni pour ce tour.";
  const lines: string[] = [];
  lines.push(
    `Dossier Drive « ${summary.name} » déjà ouvert par le moteur (contenu réel) : ${driveCountsLine(summary.counts)}.`,
  );
  const groups: [string, string][] = [
    ["auto", "Vidéos à clipper (ouvertes et analysées par le moteur : la parole devient des clips)"],
    ["cta", "CTA (ajouté à la fin de chaque clip)"],
    ["broll", "B-roll (insérés en coupes pendant la voix, l'audio principal continue)"],
    ["brief", "Briefs"],
    ["logo", "Logo"],
    ["music", "Musique"],
  ];
  for (const [role, label] of groups) {
    const items = summary.entries.filter((e) => e.role === role);
    if (!items.length) continue;
    const shown = items.slice(0, 12).map((e) => e.path);
    lines.push(`- ${label} : ${shown.join(", ")}${items.length > shown.length ? ` (+${items.length - shown.length})` : ""}`);
  }
  if (summary.briefTexts?.length) {
    lines.push("Extraits des briefs lus :");
    for (const b of summary.briefTexts) lines.push(`[${b.name}] ${b.text.replace(/\s+/g, " ").slice(0, 700)}`);
  }
  if (summary.counts.ignored) lines.push(`- ${summary.counts.ignored} fichier(s) ignoré(s) (format non pris en charge).`);
  if (summary.warnings.length) lines.push(`Avertissements : ${summary.warnings.join(" ; ")}`);
  return lines.join("\n");
}
