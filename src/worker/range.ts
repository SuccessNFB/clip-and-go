// Analyse commune des en-têtes Range (plages d'octets uniques) pour les vidéos servies par l'API.

/** Vrai si l'en-tête est une plage unique valide (bytes=start-end, bytes=start- ou bytes=-suffixe). */
export function isSingleByteRange(header: string | undefined): boolean {
  if (!header) return false;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return false;
  const [, a, b] = m;
  if (!a && !b) return false;
  if (a && b && Number(b) < Number(a)) return false;
  if (!a && Number(b) <= 0) return false;
  return true;
}

/** Analyse une plage unique pour un fichier de taille `size` : null = fichier complet, "invalid" = 416. */
export function parseByteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null | "invalid" {
  if (!header || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // plages multiples ou en-tête inconnu : réponse complète
  const [, a, b] = m;
  if (!a && !b) return "invalid";
  if (!a) {
    // Plage suffixe « bytes=-N » : les N derniers octets.
    const suffix = Number(b);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(a);
  let end = b ? Number(b) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return "invalid";
  if (end >= size) end = size - 1;
  return { start, end };
}
