// Utilitaire de composition de classes CSS (équivalent léger de `cn`).
export type ClassValue = string | number | false | null | undefined | ClassValue[];

export function cn(...inputs: ClassValue[]): string {
  const out: string[] = [];
  for (const item of inputs) {
    if (!item) continue;
    if (Array.isArray(item)) {
      const nested = cn(...item);
      if (nested) out.push(nested);
    } else {
      out.push(String(item));
    }
  }
  return out.join(" ");
}
