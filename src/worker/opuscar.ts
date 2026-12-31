// Choix et libellés de la direction artistique Lemo-Opuscar (côté serveur / agent).
// Le catalogue complet (99 styles, 15 catégories) vit dans src/shared/opuscar.ts.
// Couche complémentaire : elle s'ajoute à la DA existante (tokens, décor, B-rolls, CTA, musique).

import { opuscarBySlug, type OpuscarStyle } from "../shared/opuscar";

const RULES: [RegExp, string[]][] = [
  [/\b(finance|business|argent|bourse|crypto|trading|e-?commerce|vente|marketing|pub|investis)/, ["swiss-motion", "caption-news", "dark-keynote", "blueprint"]],
  [/\b(tech|startup|ia|ai|code|saas|app|logiciel|produit|gadget|smartphone)/, ["dark-keynote", "hologram-hud", "swiss-motion", "circuit-board"]],
  [/\b(histoire|documentaire|reportage|enqu[eê]te|vrai|archive|news|actualit)/, ["caption-news", "news-package", "halftone-dossier", "newsreel"]],
  [/\b(sport|muscu|fitness|run|course|foot|basket|combat|performance)/, ["telestrator", "news-package", "silhouette-rhythm", "dark-keynote"]],
  [/\b(cuisine|recette|voyage|nature|artisan|maison|d[eé]co|plante|jardin)/, ["watercolor", "marker-paper", "woodcut", "risograph"]],
  [/\b(jeu|gaming|game|gamer|stream|esport|rpg|retro|pixel)/, ["pixel-rpg", "arcade", "hologram-hud", "microgame"]],
  [/\b(enfant|école|education|expliquer|apprendre|tuto|conseil|astuce)/, ["chalkboard", "stick-explainer", "whiteboard", "sketchnote"]],
  [/\b(mode|beaut[eé]|luxe|parfum|bijou|marque|premium|lancement)/, ["art-deco", "glass-product", "dark-keynote", "silkscreen-poster"]],
  [/\b(musique|clip|rap|son|concert|danse|artiste)/, ["spy-titles", "neon-tubes", "music-video", "scratch-film"]],
  [/\b(histoire|pass[eé]|vintage|r[eé]tro|ancien|1940|1950|1980)/, ["newsreel", "silent-film", "backrooms", "risograph"]],
];

/** Choisit une DA Lemo-Opuscar pertinente à partir de mots-clés (marque, style, demande). */
export function pickOpuscarDa(text: string): string | null {
  const t = String(text || "").toLowerCase();
  if (!t.trim()) return null;
  for (const [re, slugs] of RULES) {
    if (!re.test(t)) continue;
    for (const slug of slugs) if (opuscarBySlug(slug)) return slug;
  }
  return null;
}

/** Valide un slug Lemo-Opuscar (null si inconnu). */
export function resolveOpuscarDa(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  return s && opuscarBySlug(s) ? s : null;
}

/** Libellé lisible : « Swiss Motion · Graphic & Type ». */
export function opuscarLabel(slug: string | null | undefined): string | null {
  const s = opuscarBySlug(slug);
  return s ? `${s.name} · ${s.category}` : null;
}

export function opuscarInfo(slug: string | null | undefined): OpuscarStyle | null {
  return opuscarBySlug(slug);
}
