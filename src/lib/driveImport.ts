// Import d'un dossier Google Drive dans un projet, côté navigateur :
// 1. le serveur analyse le dossier (fichiers, rôles CTA / B-roll / vidéos / briefs) ;
// 2. chaque fichier est importé l'un après l'autre ; si un gros fichier dépasse le temps
//    serveur, l'import reprend automatiquement au morceau suivant (`nextChunk`).

import { api } from "./api";
import type { DriveImportResult, DriveScan } from "../shared/types";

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

export interface DriveImportProgress {
  message: string;
  /** Avancement de l'import Drive, de 0 à 100. */
  pct: number;
  index?: number;
  total?: number;
}

export interface DriveImportOutcome {
  scan: DriveScan;
  imported: number;
  videos: number;
  warnings: string[];
}

/**
 * Analyse le dossier puis importe tous les fichiers utilisables dans la campagne.
 * Un fichier en échec n'arrête pas les autres : son message est ajouté aux avertissements.
 */
export async function importDriveIntoCampaign(
  campaignId: string,
  url: string,
  onProgress?: (p: DriveImportProgress) => void,
): Promise<DriveImportOutcome> {
  onProgress?.({ message: "Analyse du dossier Drive…", pct: 0 });
  // Scan frais au lancement : un fichier ajouté au Drive depuis le dernier message est bien vu.
  const { drive } = await api.drive.scan(url, { fresh: true });
  const list = drive.entries.filter((e) => e.importable && e.folder);
  if (!list.length) {
    throw new Error("Le dossier Drive ne contient aucun fichier utilisable (vidéos, briefs, logo, musique).");
  }
  let imported = 0;
  let videos = 0;
  const warnings: string[] = [];

  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    let startChunk = 0;
    let ok = false;
    try {
      for (let attempt = 0; attempt < 80; attempt++) {
        onProgress?.({
          message: `Import du Drive : ${entry.exportName} (${i + 1}/${list.length})…`,
          pct: Math.round(((i + 0.35) / list.length) * 100),
          index: i,
          total: list.length,
        });
        const res: DriveImportResult = await api.campaigns.importDrive(campaignId, {
          url: drive.url,
          fileId: entry.id,
          ...(startChunk > 0 ? { startChunk } : {}),
        });
        if (res.warnings?.length) {
          for (const w of res.warnings) if (!warnings.includes(w)) warnings.push(w);
        }
        if (res.done) {
          ok = true;
          break;
        }
        if (res.nextChunk == null || res.nextChunk <= startChunk) throw new Error("Import Drive interrompu.");
        startChunk = res.nextChunk;
        const chunks = Math.max(1, Number(res.chunks || 1));
        const uploaded = Number(res.nextChunk || 0);
        onProgress?.({
          message: `Import du Drive : ${entry.exportName} (${i + 1}/${list.length})…`,
          pct: Math.round(((i + Math.min(0.95, uploaded / chunks)) / list.length) * 100),
          index: i,
          total: list.length,
        });
      }
      if (!ok) throw new Error("fichier trop long à importer, réessayez");
      imported++;
      if (entry.kind === "video") videos++;
      onProgress?.({
        message: `Import du Drive : ${entry.exportName} (${i + 1}/${list.length})…`,
        pct: Math.round(((i + 1) / list.length) * 100),
        index: i,
        total: list.length,
      });
    } catch (e) {
      warnings.push(`${entry.exportName} : ${(e as Error)?.message || "import impossible"}`);
    }
  }

  if (!imported) {
    throw new Error(warnings[0] || "Aucun fichier du Drive n'a pu être importé.");
  }
  return { scan: drive, imported, videos, warnings };
}
