// Utilitaires fichiers côté navigateur : nom normalisé (identique au Worker), préparation
// d'un logo (redimensionné et compressé sous 600 Ko) et lecture des briefs en fichiers
// (.txt/.md, PDF et DOCX) pour enrichir les consignes du brief.

export const LOGO_EXT_RE = /\.(png|jpe?g|webp)$/i;
export const BRIEF_EXT_RE = /\.(txt|md|markdown|pdf|doc|docx|rtf|odt)$/i;
export const LOGO_MAX_BYTES = 600 * 1024;

/** Extensions dont le texte est extrait automatiquement et ajouté aux consignes du brief. */
const BRIEF_TEXT_EXT_RE = /\.(txt|md|markdown|pdf|docx)$/i;

/** Limites des consignes : 3 500 caractères par brief, 6 000 au total (brief libre). */
export const BRIEF_FILE_MAX_CHARS = 3500;
export const BRIEF_NOTES_MAX = 6000;

export function isBriefTextExtractable(name: string): boolean {
  return BRIEF_TEXT_EXT_RE.test(name || "");
}

/** Nettoie un texte extrait (PDF/DOCX) : espaces propres, lignes vides limitées, contrôle retiré. */
function cleanupExtractedText(raw: string): string {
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

/** Extrait le texte d'un DOCX (word/document.xml du zip), sans dépendance lourde. */
export async function extractDocxText(file: File): Promise<string> {
  const { unzipSync, strFromU8 } = await import("fflate");
  let entries: Record<string, Uint8Array>;
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    entries = unzipSync(buf, {
      filter: (f) => f.name === "word/document.xml" && f.originalSize <= 8 * 1024 * 1024,
    });
  } catch {
    throw new Error("DOCX illisible ou corrompu");
  }
  const xmlBytes = entries["word/document.xml"];
  if (!xmlBytes) throw new Error("DOCX sans texte lisible");
  const xml = strFromU8(xmlBytes);
  const parts: string[] = [];
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) parts.push(decodeXmlEntities(m[1]));
    else if (/^<w:tab/i.test(m[0])) parts.push("\t");
    else parts.push("\n");
  }
  return cleanupExtractedText(parts.join(""));
}

/** Extrait le texte d'un PDF (pages dans l'ordre, 40 pages max, première ligne = repère de ligne). */
export async function extractPdfText(file: File): Promise<string> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data, useSystemFonts: true });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy().catch(() => undefined);
    if ((e as { name?: string })?.name === "PasswordException") throw new Error("PDF protégé par mot de passe");
    throw new Error("PDF illisible ou corrompu");
  }
  try {
    const pages: string[] = [];
    const maxPages = Math.min(doc.numPages, 40);
    let totalChars = 0;
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let line = "";
      let lastY: number | null = null;
      const flush = () => {
        const t = line.replace(/\s+/g, " ").trim();
        if (t) lines.push(t);
        line = "";
      };
      for (const raw of content.items) {
        const item = raw as { str?: unknown; transform?: number[]; hasEOL?: boolean; height?: number };
        if (typeof item.str !== "string") continue;
        const y = Array.isArray(item.transform) ? Number(item.transform[5]) : null;
        const h = Number(item.height);
        const tol = Number.isFinite(h) && h > 0 ? Math.max(2.5, h * 0.6) : 2.5;
        if (lastY !== null && y !== null && Number.isFinite(y) && Math.abs(y - lastY) > tol) flush();
        const s = item.str;
        if (s) {
          if (line && !/\s$/.test(line) && !/^\s/.test(s)) line += " ";
          line += s;
        }
        if (item.hasEOL) flush();
        if (y !== null && Number.isFinite(y)) lastY = y;
      }
      flush();
      const pageText = cleanupExtractedText(lines.join("\n"));
      if (pageText) {
        pages.push(pageText);
        totalChars += pageText.length;
        if (totalChars >= 12000) break;
      }
    }
    return pages.join("\n\n").trim();
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

/** Extrait le texte d'un brief en fichier (.txt, .md, .pdf, .docx). Renvoie "" si non concerné. */
export async function extractBriefText(file: File): Promise<string> {
  const name = file.name || "";
  if (/\.(txt|md|markdown)$/i.test(name)) {
    return (await file.text()).replace(/\r\n?/g, "\n").trim();
  }
  if (/\.pdf$/i.test(name)) {
    const text = await extractPdfText(file);
    if (!text) throw new Error("aucun texte détecté (PDF scanné ?)");
    return text;
  }
  if (/\.docx$/i.test(name)) {
    const text = await extractDocxText(file);
    if (!text) throw new Error("aucun texte détecté dans le document");
    return text;
  }
  return "";
}

/** Bloc ajouté aux consignes du brief (même format que les briefs .txt/.md). */
export function briefTextBlock(fileName: string, text: string, maxChars = BRIEF_FILE_MAX_CHARS): string {
  const clean = String(text || "").trim();
  if (!clean) return "";
  return `Brief joint (${fileName}) :\n${clean.slice(0, maxChars)}`;
}

export interface BriefSource {
  file: File;
  /** Nom affiché dans les consignes (par défaut le nom du fichier). */
  label?: string;
}

/**
 * Extrait le texte des briefs pris en charge et l'ajoute aux consignes (sans doublon).
 * Règle commune aux trois parcours (Accueil, Nouveau projet, page Projet) :
 * 3 500 caractères par fichier, 6 000 caractères au total.
 */
export async function addBriefFilesToNotes(
  baseNotes: string,
  sources: BriefSource[],
  onError?: (label: string, error: Error) => void,
): Promise<{ notes: string; added: number }> {
  let notes = String(baseNotes || "").trim();
  let added = 0;
  for (const src of sources) {
    const file = src?.file;
    if (!file || !isBriefTextExtractable(file.name)) continue;
    const label = src.label || file.name;
    try {
      const block = briefTextBlock(label, await extractBriefText(file));
      if (!block || notes.includes(block)) continue;
      if (notes.length >= BRIEF_NOTES_MAX) continue;
      notes = `${notes ? `${notes}\n\n` : ""}${block}`.trim().slice(0, BRIEF_NOTES_MAX);
      added++;
    } catch (e) {
      onError?.(label, e instanceof Error ? e : new Error("fichier illisible"));
    }
  }
  return { notes, added };
}

/** Même normalisation que `sanitizeFileName` dans src/worker/campaigns.ts. */
export function sanitizeFileName(raw: string): string {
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

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Prépare une image de logo : format PNG/JPG/WEBP, taille ≤ 600 Ko.
 * Les images déjà assez légères sont simplement renommées proprement.
 */
export async function prepareLogoFile(file: File): Promise<File> {
  if (!LOGO_EXT_RE.test(file.name) && !/^image\/(png|jpe?g|webp)$/i.test(file.type || "")) {
    throw new Error("Logo : déposez une image PNG, JPG ou WEBP.");
  }
  const safeName = sanitizeFileName(file.name);
  if (file.size <= LOGO_MAX_BYTES) {
    return new File([file], safeName, { type: file.type || "image/png", lastModified: file.lastModified });
  }
  const url = URL.createObjectURL(file);
  let img: HTMLImageElement;
  try {
    img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("Logo illisible : choisissez une autre image."));
      im.src = url;
    });
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!img.naturalWidth || !img.naturalHeight) throw new Error("Logo illisible : choisissez une autre image.");

  const isPng = /\.png$/i.test(file.name) || /image\/png/i.test(file.type || "");
  const stem = safeName.replace(/\.[a-z0-9]{1,6}$/i, "") || "logo";
  const formats: { mime: string; ext: string }[] = isPng
    ? [
        { mime: "image/png", ext: ".png" },
        { mime: "image/webp", ext: ".webp" },
      ]
    : [
        { mime: "image/webp", ext: ".webp" },
        { mime: "image/jpeg", ext: ".jpg" },
      ];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Compression du logo impossible dans ce navigateur.");

  let smallest: Blob | null = null;
  for (const maxSide of [1024, 640, 384, 256]) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    // Fond blanc pour le JPEG (pas de transparence)
    if (!isPng) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    for (const fmt of formats) {
      for (const q of [0.92, 0.82, 0.7, 0.6, 0.5, 0.4]) {
        const blob = await canvasToBlob(canvas, fmt.mime, q);
        if (!blob || !blob.size) continue;
        if (!smallest || blob.size < smallest.size) smallest = blob;
        if (blob.size <= LOGO_MAX_BYTES) {
          return new File([blob], `${stem}${fmt.ext}`, { type: fmt.mime, lastModified: Date.now() });
        }
        if (fmt.mime === "image/png") break; // PNG : une seule qualité (sans perte)
      }
    }
  }
  if (smallest && smallest.size <= LOGO_MAX_BYTES) {
    return new File([smallest], `${stem}.webp`, { type: smallest.type || "image/webp", lastModified: Date.now() });
  }
  throw new Error("Logo trop lourd : utilisez une image plus simple ou plus petite (600 Ko max).");
}
