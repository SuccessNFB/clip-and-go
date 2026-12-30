/** Règle partagée : campagne terminée sans aucun clip retenu (seuil qualité non atteint). */
export function campaignEmptyThreshold(opts: {
  status: string;
  totalClips?: number | null;
  generations?: { clips: number }[] | null;
  latest?: { status?: string; stage?: string } | null;
}): boolean {
  if (opts.status !== "done") return false;
  const gens = opts.generations || [];
  if (gens.length) return gens.reduce((n, g) => n + (Number(g.clips) || 0), 0) === 0;
  if (typeof opts.totalClips === "number") return opts.totalClips === 0;
  if (opts.latest) {
    return opts.latest.status === "done" && /^Aucun clip au-dessus/i.test(opts.latest.stage || "");
  }
  return false;
}

/** Choisit la session à ouvrir : la dernière génération si elle a des clips, sinon la plus récente qui en a. */
export function pickCampaignSessionId<T extends { id: string; createdAt: number }>(
  generationId: string | null | undefined,
  projects: T[],
  countClips: (projectId: string) => number,
  totalClips = 0,
): string | null {
  if (!generationId) return null;
  if (countClips(generationId) > 0) return generationId;
  if (totalClips <= 0) return generationId;
  const withClips = projects.filter((p) => countClips(p.id) > 0).sort((a, b) => b.createdAt - a.createdAt);
  return withClips[0]?.id || generationId;
}
