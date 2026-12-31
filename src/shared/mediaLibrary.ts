// Classement de la médiathèque d'un projet : chaque fichier arrive dans une seule catégorie.
// Règles : rôle Drive déclaré, type de fichier, nom et indices de contenu (captures, consignes).

import type { CampaignBrief, CampaignFile } from "./types";

export type MediaCategoryId = "talks" | "broll" | "cta" | "music" | "consignes" | "photos" | "logo" | "other";

export interface MediaCategoryDef {
  id: MediaCategoryId;
  label: string;
  hint: string;
  icon: string;
  empty: string;
}

export const MEDIA_CATEGORIES: MediaCategoryDef[] = [
  {
    id: "talks",
    label: "Talks à clipper",
    hint: "Vidéos principales analysées par Clipio : chaque talk donne un ou plusieurs clips.",
    icon: "scissors",
    empty: "Aucun talk pour l'instant. Ajoutez une vidéo ou reliez un dossier Drive.",
  },
  {
    id: "broll",
    label: "B-rolls",
    hint: "Plans d'illustration coupés dans les clips.",
    icon: "film",
    empty: "Aucun B-roll.",
  },
  {
    id: "cta",
    label: "CTA",
    hint: "Plans de fin (appel à l'action) ajoutés aux clips.",
    icon: "megaphone",
    empty: "Aucun CTA.",
  },
  {
    id: "music",
    label: "Musiques",
    hint: "Pistes d'ambiance mixées en fond, une par clip.",
    icon: "music",
    empty: "Aucune musique.",
  },
  {
    id: "consignes",
    label: "Consignes & captures",
    hint: "Briefs déposés, consignes écrites, captures d'écran. Le texte des briefs est lu pour l'analyse.",
    icon: "note",
    empty: "Aucune consigne ni capture.",
  },
  {
    id: "photos",
    label: "Photos & références",
    hint: "Images de référence et photos du dossier Drive.",
    icon: "image",
    empty: "Aucune photo.",
  },
  {
    id: "logo",
    label: "Logos",
    hint: "Images du dossier médias : choisissez celle qui sert de logo.",
    icon: "badge",
    empty: "Aucun logo.",
  },
  {
    id: "other",
    label: "Autres",
    hint: "Fichiers non reconnus, à ouvrir pour vérifier.",
    icon: "file",
    empty: "Aucun fichier à vérifier.",
  },
];

/** Identifiants valides des catégories, dérivés de la liste affichée (partagé avec le serveur). */
export const MEDIA_CATEGORY_IDS: MediaCategoryId[] = MEDIA_CATEGORIES.map((c) => c.id);

const DOC_EXT_RE = /\.(txt|md|markdown|pdf|docx?|rtf|odt|csv|xlsx?|pptx?)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|tiff?|svg)$/i;
const CONSIGNE_HINT_RE = /(consigne|brief|instruction|objectif|notes?|script|plan|cahier|descriptif|directive|r[eè]gle|doctrine|guideline|storyboard)/i;
const CAPTURE_HINT_RE = /(capture[\s_-]*(d[\s_-]*)?[eé]cran|screenshot|screen[\s_-]*shot|capture)/i;
const LOGO_HINT_RE = /(logo|marque|watermark|filigrane|brand)/i;
const BROLL_HINT_RE = /(b[\s_-]?rolls?|cutaways?|inserts?|illustration)/i;
const CTA_HINT_RE = /(cta|call[\s_-]*to[\s_-]*action|outro|end[\s_-]*screen|endcard)/i;
const MUSIC_HINT_RE = /(musique|music|instrumental|acapella|beat|son[\s_-])/i;

export function mediaCategoryLabel(id: MediaCategoryId): string {
  return MEDIA_CATEGORIES.find((c) => c.id === id)?.label || "Autres";
}

/** Vrai si le fichier est un document texte lisible (brief, consignes, tableau). */
export function isDocLike(name: string): boolean {
  return DOC_EXT_RE.test(String(name || ""));
}

export function isImageLike(name: string): boolean {
  return IMAGE_EXT_RE.test(String(name || ""));
}

/**
 * Catégorie d'un fichier du projet. Un choix manuel (`brief.fileCategories`) passe avant tout.
 * Sinon : rôle Drive, type MIME, puis indices dans le nom (capture, consigne, logo, B-roll, CTA).
 */
export function categorizeFile(file: Pick<CampaignFile, "name" | "kind" | "folder">, brief?: CampaignBrief | null): MediaCategoryId {
  const name = String(file.name || "");
  const manual = brief?.fileCategories?.[name];
  if (manual && MEDIA_CATEGORIES.some((c) => c.id === manual)) return manual;
  const role = brief?.mediaRoles?.[name];
  const image = isImageLike(name) || file.kind === "image";
  const doc = isDocLike(name);

  if (file.folder === "raw") {
    if (file.kind === "audio") return "music";
    if (image) return "logo";
    if (file.kind === "video") {
      // Le rôle déclaré par l'import Drive fait foi ; les indices du nom servent aux fichiers sans rôle.
      if (role === "broll") return "broll";
      if (role === "cta") return "cta";
      if (role === "music") return "music";
      if (role === "logo") return "logo";
      if (role === "auto") return "talks";
      if (BROLL_HINT_RE.test(name)) return "broll";
      if (CTA_HINT_RE.test(name)) return "cta";
      if (MUSIC_HINT_RE.test(name)) return "music";
      return "talks";
    }
    if (doc) return "consignes";
    return "other";
  }

  if (doc) return "consignes";
  if (image) {
    if (LOGO_HINT_RE.test(name)) return "logo";
    // Les captures d'écran sont souvent des consignes ou des notes : elles vont avec les briefs.
    if (CAPTURE_HINT_RE.test(name) || CONSIGNE_HINT_RE.test(name)) return "consignes";
    return "photos";
  }
  return "other";
}

export interface CategorizedMedia {
  categories: Record<MediaCategoryId, CampaignFile[]>;
  counts: Record<MediaCategoryId, number>;
  total: number;
}

/** Range tous les fichiers du projet dans leur catégorie, dans l'ordre d'arrivée. */
export function categorizeCampaignFiles(files: CampaignFile[], brief?: CampaignBrief | null): CategorizedMedia {
  const categories = Object.fromEntries(MEDIA_CATEGORIES.map((c) => [c.id, [] as CampaignFile[]])) as Record<
    MediaCategoryId,
    CampaignFile[]
  >;
  for (const file of files || []) {
    categories[categorizeFile(file, brief)].push(file);
  }
  const counts = Object.fromEntries(MEDIA_CATEGORIES.map((c) => [c.id, categories[c.id].length])) as Record<
    MediaCategoryId,
    number
  >;
  return { categories, counts, total: (files || []).length };
}

/** Identifiant Drive d'un fichier (chemin `drive:<id>`), ou chaîne vide. */
export function driveFileId(file: Pick<CampaignFile, "path">): string {
  const id = String(file.path || "").replace(/^drive:/, "");
  return /^[A-Za-z0-9_-]{10,}$/.test(id) ? id : "";
}

/** URL de la vignette publique d'un fichier Drive (fonctionne pour les photos HEIC). */
export function driveThumbnailUrl(file: Pick<CampaignFile, "path">, size = 480): string {
  const id = driveFileId(file);
  if (!id) return "";
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${size}`;
}

/** Page Drive du fichier d'origine (lecture et téléchargement). */
export function driveViewUrl(file: Pick<CampaignFile, "path">): string {
  const id = driveFileId(file);
  return id ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/view` : "";
}

/** Téléchargement direct d'un fichier Drive. */
export function driveDownloadUrl(file: Pick<CampaignFile, "path">): string {
  const id = driveFileId(file);
  return id
    ? `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`
    : "";
}
