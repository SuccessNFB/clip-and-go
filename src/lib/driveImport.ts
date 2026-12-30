// Import d'un dossier Google Drive dans un projet, côté navigateur :
// 1. le serveur analyse le dossier (fichiers, rôles CTA / B-roll / vidéos / briefs) ;
// 2. chaque fichier retenu est importé l'un après l'autre — sur un très grand dossier, la
//    sélection est plafonnée par rôle (les fichiers les plus légers d'abord) ; si un gros
//    fichier dépasse le temps serveur, l'import reprend au morceau suivant (`nextChunk`).

import { api } from "./api";
import type { DriveEntry, DriveImportResult, DriveScan } from "../shared/types";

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

/**
 * Plafond de fichiers importés par rôle en un lancement : un dossier Drive de clipping peut
 * contenir des centaines de vidéos. On importe les fichiers les plus légers de chaque rôle
 * (import rapide, rendu raisonnable) ; le reste demeure dans le Drive.
 * Plusieurs CTA, B-rolls et musiques sont importés pour varier le montage d'un clip à l'autre
 * (rotation automatique décidée par le moteur).
 */
export const DRIVE_IMPORT_CAPS: Record<"auto" | "cta" | "broll" | "brief" | "logo" | "music", number> = {
  auto: 4,
  cta: 2,
  broll: 12,
  brief: 3,
  logo: 1,
  music: 5,
};

/** B-rolls et musiques : même nom d'origine OU mêmes octets (même type, même taille) = une seule copie. */
const DEDUPE_MEDIA_ROLES = new Set(["broll", "music"]);

/** Clé de comparaison d'un nom de fichier Drive : minuscules, sans accents, extension ni ponctuation. */
function driveDedupeKey(name: string): string {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,6}$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const IMPORT_ROLES = ["auto", "cta", "broll", "brief", "logo", "music"] as const;
/** Libellés [singulier, pluriel] de chaque rôle pour l'avertissement de plafond. */
const ROLE_LABELS: Record<(typeof IMPORT_ROLES)[number], [string, string]> = {
  auto: ["vidéo à clipper", "vidéos à clipper"],
  cta: ["CTA", "CTA"],
  broll: ["B-roll", "B-roll"],
  brief: ["brief", "briefs"],
  logo: ["logo", "logos"],
  music: ["musique", "musiques"],
};

export interface DriveImportSelection {
  entries: DriveEntry[];
  warnings: string[];
}

/**
 * Choisit les fichiers à importer : plafonné par rôle, les plus légers d'abord (ordre du dossier
 * à taille égale), photos de référence exclues et copies du même fichier écartées. Les fichiers
 * écartés restent comptés dans le scan.
 */
export function selectDriveImportEntries(drive: DriveScan): DriveImportSelection {
  const order = new Map(drive.entries.map((e, i) => [e.id, i]));
  const importable = drive.entries.filter((e) => e.importable && e.folder);
  const picked: DriveEntry[] = [];
  const capped: string[] = [];
  for (const role of IMPORT_ROLES) {
    const group = importable.filter((e) => e.role === role);
    if (!group.length) continue;
    const cap = DRIVE_IMPORT_CAPS[role];
    const sorted = [...group].sort((a, b) => {
      const sa = a.size == null ? Number.POSITIVE_INFINITY : a.size;
      const sb = b.size == null ? Number.POSITIVE_INFINITY : b.size;
      return sa - sb || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    });
    // Un dossier Drive contient souvent plusieurs copies du même rush (même nom dans deux dossiers,
    // ou mêmes octets renommés) : on n'en garde qu'une pour que la sélection et la rotation varient.
    // - B-rolls et musiques : même nom d'origine ou mêmes octets = copie.
    // - Vidéos à clipper : même nom d'origine ET même taille uniquement (deux talks distincts
    //   peuvent porter le même nom dans deux dossiers ou avoir exactement la même taille).
    // - Les CTA gardent toutes leurs entrées (fichiers différents).
    let candidates = sorted;
    if (role === "auto") {
      const seen = new Set<string>();
      candidates = sorted.filter((e) => {
        const key = `${driveDedupeKey(e.name)}:${e.size == null ? "x" : e.size}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } else if (DEDUPE_MEDIA_ROLES.has(role)) {
      const seenNames = new Set<string>();
      const seenSizes = new Set<string>();
      candidates = sorted.filter((e) => {
        const nameKey = driveDedupeKey(e.name);
        if (nameKey && seenNames.has(nameKey)) return false;
        if (e.size != null) {
          const sizeKey = `${e.kind}:${e.size}`;
          if (seenSizes.has(sizeKey)) return false;
          seenSizes.add(sizeKey);
        }
        if (nameKey) seenNames.add(nameKey);
        return true;
      });
    }
    const keep = candidates.slice(0, cap);
    picked.push(...keep);
    if (candidates.length > keep.length) {
      const label = ROLE_LABELS[role];
      capped.push(`${keep.length} ${keep.length > 1 ? label[1] : label[0]} sur ${candidates.length}`);
    }
  }
  picked.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const warnings = capped.length
    ? [`Grand dossier Drive : ${capped.join(", ")} importés pour ce lancement ; le reste demeure dans le Drive.`]
    : [];
  return { entries: picked, warnings };
}

export interface DriveImportOutcome {
  scan: DriveScan;
  imported: number;
  videos: number;
  warnings: string[];
}

/**
 * Analyse le dossier puis importe les fichiers utiles dans la campagne (plafonnés par rôle,
 * les plus légers d'abord, pour qu'un très grand dossier reste lançable). Un fichier en échec
 * n'arrête pas les autres : son message est ajouté aux avertissements.
 */
export async function importDriveIntoCampaign(
  campaignId: string,
  url: string,
  onProgress?: (p: DriveImportProgress) => void,
): Promise<DriveImportOutcome> {
  onProgress?.({ message: "Analyse du dossier Drive…", pct: 0 });
  // Scan frais au lancement : un fichier ajouté au Drive depuis le dernier message est bien vu.
  const { drive } = await api.drive.scan(url, { fresh: true });
  const selection = selectDriveImportEntries(drive);
  const list = selection.entries;
  if (!list.length) {
    throw new Error(
      "Le dossier Drive ne contient aucun fichier exploitable (vidéos, briefs, logo, musique). Les photos de référence ne sont pas importées.",
    );
  }
  let imported = 0;
  let videos = 0;
  let firstError = "";
  const warnings: string[] = [...selection.warnings];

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
      const msg = `${entry.exportName} : ${(e as Error)?.message || "import impossible"}`;
      if (!firstError) firstError = msg;
      warnings.push(msg);
    }
  }

  if (!imported) {
    throw new Error(firstError || "Aucun fichier du Drive n'a pu être importé.");
  }
  return { scan: drive, imported, videos, warnings };
}
