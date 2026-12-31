// Détection des images aux noms génériques (identifiants uuid de Drive, séries hexadécimales)
// et classement de leur contenu lu par OCR : une capture ou une note écrite va dans « Consignes »,
// une simple photo reste dans « Photos ». Fonctions pures, testables hors navigateur.

const GENERIC_STEM_RES = [
  /^[0-9a-f]{8}[-_]?[0-9a-f]{4}[-_]?[0-9a-f]{4}[-_]?[0-9a-f]{4}[-_]?[0-9a-f]{12}$/i,
  /^[0-9a-f]{16,64}$/i,
];

/** Nom de fichier sans extension, en minuscules. */
function fileStem(name: string): string {
  const base = String(name || "").replace(/\\/g, "/").split("/").pop() || "";
  return base.replace(/\.[a-z0-9]{1,6}$/i, "").trim();
}

/** Vrai si l'image porte un nom générique (uuid Drive, longue suite hexadécimale). */
export function isGenericImageName(name: string): boolean {
  const stem = fileStem(name);
  if (!stem) return false;
  return GENERIC_STEM_RES.some((re) => re.test(stem));
}

/** Vrai si le fichier est une image dont le nom ne dit rien de son contenu. */
export function shouldInspectImageName(file: { name?: string; kind?: string }): boolean {
  if (file?.kind && file.kind !== "image") return false;
  return isGenericImageName(String(file?.name || ""));
}

function normalizeOcrText(text: string): string {
  return String(text || "")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const CONSIGNE_WORDS_RE =
  /(consigne|brief|instruction|objectif|à faire|a faire|ne pas|éviter|eviter|toujours|jamais|titre|accroche|sous[- ]?titre|caption|légende|legende|clip|montage|publier|publication|marque|police|couleur|ton|style|message|note|idée|idee|rappel|important|campagne|vidéo|video|drive|storyboard|hook|cta)/i;

/**
 * Classe le texte reconnu sur une image : « consignes » si c'est une capture ou une note écrite
 * (assez de texte et vocabulaire de consigne, ou page réellement remplie), sinon null (photo).
 */
export function classifyImageText(text: string): "consignes" | null {
  const clean = normalizeOcrText(text);
  if (!clean) return null;
  const letters = (clean.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  const words = clean.split(/\s+/).filter((w) => /[A-Za-zÀ-ÿ0-9]{2,}/.test(w));
  // Bruit d'OCR ou logo : trop peu de matière pour être une consigne.
  if (letters < 24 || words.length < 5) return null;
  if (CONSIGNE_WORDS_RE.test(clean)) return "consignes";
  // Une capture dense (plusieurs lignes ou au moins 12 mots lisibles) est une note.
  const lines = clean.split("\n").filter((l) => l.trim().length >= 8).length;
  if (words.length >= 12 || (lines >= 3 && words.length >= 7)) return "consignes";
  return null;
}

/** Extrait lisible et borné d'un texte OCR (aperçu dans la médiathèque). */
export function ocrExcerpt(text: string, max = 600): string {
  const clean = normalizeOcrText(text);
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trimEnd() + "…";
}
