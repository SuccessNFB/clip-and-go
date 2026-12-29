// Utilitaires fichiers côté navigateur : nom normalisé (identique au Worker) et
// préparation d'un logo (redimensionné et compressé sous 600 Ko pour le filigrane).

export const LOGO_EXT_RE = /\.(png|jpe?g|webp)$/i;
export const BRIEF_EXT_RE = /\.(txt|md|markdown|pdf|doc|docx|rtf|odt)$/i;
export const LOGO_MAX_BYTES = 600 * 1024;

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
