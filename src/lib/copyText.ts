/** Met une majuscule au début du texte et après chaque fin de phrase ou retour à la ligne. */
export function capitalizeCopy(text: string | null | undefined): string {
  if (!text) return "";
  return String(text).replace(
    /(^|[.!?…]\s+|\n+)(\s*["«“]?\s*)([a-zà-öø-ÿ])/g,
    (_match, sep: string, pre: string, letter: string) => `${sep}${pre}${letter.toUpperCase()}`,
  );
}
