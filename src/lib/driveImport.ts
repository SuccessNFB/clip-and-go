// Import d'un dossier Google Drive dans un projet, côté navigateur :
// 1. le serveur analyse le dossier (fichiers, rôles CTA / B-roll / vidéos / briefs) ;
// 2. TOUS les fichiers importables du dossier sont reliés à la campagne sans copie :
//    les octets restent dans le Drive et sont lus à la demande pendant le rendu.

import { api } from "./api";
import type { DriveEntry, DriveScan } from "../shared/types";

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/** Vrai si le lien est un dossier Google Drive (drive.google.com/drive/folders/… ou ?id=…). */
export function isDriveFolderLink(raw: string): boolean {
  const s = String(raw || "").trim();
  if (!/^https?:\/\//i.test(s)) return false;
  try {
    const u = new URL(s);
    if (!/(^|\.)(drive|docs)\.google\.com$/i.test(u.hostname)) return false;
    if (/\/folders\/[A-Za-z0-9_-]{10,}/.test(u.pathname)) return true;
    const id = u.searchParams.get("id") || "";
    return /folderview|folders/i.test(u.pathname) && /^[A-Za-z0-9_-]{10,}$/.test(id);
  } catch {
    return false;
  }
}

/** Premier lien de dossier Drive trouvé dans un texte (message, brief…). */
export function findDriveUrl(text: string): string | null {
  for (const m of String(text || "").matchAll(URL_RE)) {
    const link = m[0].replace(/[),.;!?]+$/, "");
    if (isDriveFolderLink(link)) return link;
  }
  return null;
}

/** Premier lien http(s) qui n'est PAS un dossier Drive (YouTube, TikTok, .mp4…). */
export function nonDriveUrl(text: string): string | null {
  for (const m of String(text || "").matchAll(URL_RE)) {
    const link = m[0].replace(/[),.;!?]+$/, "");
    if (!isDriveFolderLink(link)) return link;
  }
  return null;
}

/** Résumé court des rôles détectés dans le Drive (affiché sur la proposition). */
export function driveCountsLabel(counts: DriveScan["counts"]): string {
  const parts: string[] = [];
  if (counts.mains) parts.push(`${counts.mains} vidéo${counts.mains > 1 ? "s" : ""}`);
  if (counts.cta) parts.push(`${counts.cta} CTA`);
  if (counts.broll) parts.push(`${counts.broll} B-roll`);
  if (counts.briefs) parts.push(`${counts.briefs} brief${counts.briefs > 1 ? "s" : ""}`);
  if (counts.logos) parts.push(`${counts.logos} logo${counts.logos > 1 ? "s" : ""}`);
  if (counts.music) parts.push(`${counts.music} musique${counts.music > 1 ? "s" : ""}`);
  return parts.join(" · ") || `${counts.files} fichier${counts.files > 1 ? "s" : ""}`;
}

export interface DriveImportSelection {
  entries: DriveEntry[];
  warnings: string[];
}

export interface DriveImportProgress {
  message: string;
  /** Avancement de l'import Drive, de 0 à 100. */
  pct: number;
  index?: number;
  total?: number;
}

/**
 * Choisit les fichiers à relier à la campagne : TOUS les fichiers importables du dossier
 * (vidéos à clipper, CTA, B-rolls, musiques, logo, briefs, références), dans l'ordre du Drive.
 * Aucun plafond, aucune copie écartée : le Drive entier est récupéré.
 */
export function selectDriveImportEntries(drive: DriveScan): DriveImportSelection {
  const entries = drive.entries.filter((e) => e.importable && e.folder);
  return { entries, warnings: [] };
}

export interface DriveImportOutcome {
  scan: DriveScan;
  imported: number;
  videos: number;
  warnings: string[];
}

/**
 * Analyse le dossier puis relie TOUS ses fichiers à la campagne, sans copie : chaque fichier
 * (vidéo, CTA, B-roll, musique, logo, brief, référence) est ajouté comme référence Drive et lu
 * à la demande pendant le rendu. Aucun plafond : le dossier entier est récupéré.
 */
export async function importDriveIntoCampaign(
  campaignId: string,
  url: string,
  onProgress?: (p: DriveImportProgress) => void,
): Promise<DriveImportOutcome> {
  onProgress?.({ message: "Analyse du dossier Drive…", pct: 0 });
  // Scan frais au lancement : un fichier ajouté au Drive depuis le dernier message est bien vu.
  const { drive } = await api.drive.scan(url, { fresh: true });
  const list = selectDriveImportEntries(drive).entries;
  if (!list.length) {
    throw new Error("Le dossier Drive ne contient aucun fichier exploitable.");
  }
  onProgress?.({ message: `Récupération de tous les fichiers du Drive (${list.length})…`, pct: 40 });
  const res = await api.campaigns.importAllDrive(campaignId, { url: drive.url });
  onProgress?.({
    message: `Drive complet récupéré : ${res.linked} fichier(s) ajouté(s)${res.skipped ? `, ${res.skipped} déjà présent(s)` : ""}.`,
    pct: 100,
  });
  return { scan: drive, imported: res.linked, videos: res.videos, warnings: [] };
}
