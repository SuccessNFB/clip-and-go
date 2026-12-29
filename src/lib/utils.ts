// Utilitaire de composition de classes CSS (équivalent léger de `cn`).
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
