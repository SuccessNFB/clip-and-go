// Agent Clipio / Copyos : réécriture du copy (titre, accroche, description, légende, hashtags).
// Copyos applique les règles anti-slop (github.com/miqdadbadjuber/anti-slop, MIT).
// Sans modèle configuré, le moteur reste 100 % extractif : aucun texte inventé sur le fond,
// aucun gabarit, aucun CTA cliché, aucun hashtag générique.

import type { Clip, PlatformId } from "../shared/types";
import { copyosExtractCopy, extractKeywords } from "./copyos";

export { extractKeywords };

export interface RecopyInput {
  clip: Pick<Clip, "idx" | "title" | "hook" | "caption" | "description" | "quote" | "hashtags" | "score">;
  project: { platform: PlatformId; language: string };
  /** Graine : un nombre différent à chaque passage (horodatage, compteur…). */
  round: number;
}

export interface RecopyOutput {
  title: string;
  hook: string;
  description: string;
  caption: string;
  hashtags: string[];
}

export function recopyClip({ clip, project, round }: RecopyInput): RecopyOutput {
  const out = copyosExtractCopy({ clip, project, round });
  return {
    title: out.title,
    hook: out.hook,
    description: out.description,
    caption: out.caption,
    hashtags: out.hashtags,
  };
}
