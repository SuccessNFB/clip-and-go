// Agent Clipio — réécriture du copy (titre, accroche, description, légende, hashtags).
// 100 % déterministe et extractif : aucune IA externe, aucun texte inventé sur le fond.
// Chaque passage (round) propose une variante différente de la précédente à partir de la
// citation du clip, de ses mots-clés et de la plateforme cible.

import type { Clip, PlatformId } from "../shared/types";
import { classifyOpening, formatSentence, normalizeFrSpacing } from "./sentences";

const STOPWORDS = new Set(
  (
    "le la les un une des du de d au aux a et ou mais donc or ni car que qui quoi dont ou que je tu il elle on nous vous ils elles " +
    "me te se ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs y en est sont etait etaient ai as a avons avez ont " +
    "suis es sommes etes pas plus moins tres bien fait faire fais font dit dire dis avec sans pour par sur sous dans entre vers chez comme si " +
    "tout tous toute toutes autre autres meme aussi alors quand comment pourquoi parce ceci cela ca lui eux je j t n l s c qu c est c'est " +
    "the to and of in is it that this for you on with as be are was were mais alors voila vraiment juste genre truc chose choses"
  ).split(/\s+/),
);

function norm(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cleanText(s: string): string {
  return normalizeFrSpacing(String(s || "").replace(/^[\s\-–—•»"“']+/g, ""));
}

function splitSentences(text: string): string[] {
  return cleanText(text)
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
}

function capitalize(s: string): string {
  const t = cleanText(s);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

function truncateSmart(text: string, max: number): string {
  const s = cleanText(text);
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:!?-]+$/g, "")}…`;
}

export function extractKeywords(text: string, max = 6): string[] {
  const counts = new Map<string, number>();
  for (const raw of norm(text).split(/[^a-z0-9']+/)) {
    const w = raw.replace(/^'+|'+$/g, "");
    if (w.length < 4 || STOPWORDS.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([w]) => w);
}

function hashtag(word: string): string {
  const w = norm(word).replace(/[^a-z0-9]/g, "");
  return w.length >= 3 ? `#${w}` : "";
}

const PLATFORM_TAGS: Record<PlatformId, string[]> = {
  tiktok: ["#fyp", "#pourtoi", "#tiktokfrance"],
  reels: ["#reels", "#reelsfrance", "#instagram"],
  shorts: ["#shorts", "#youtubeshorts", "#youtube"],
};

const PLATFORM_CTA: Record<PlatformId, string[]> = {
  tiktok: [
    "Regarde jusqu'au bout 👀 Dis-moi en commentaire si tu es d'accord.",
    "La fin vaut le détour. Enregistre pour ne pas le perdre.",
    "Partage à quelqu'un qui a besoin d'entendre ça.",
  ],
  reels: [
    "Enregistre ce Reel pour le revoir plus tard 📌",
    "Partage-le à quelqu'un que ça va aider.",
    "Dis-moi en commentaire ce que tu en penses.",
  ],
  shorts: [
    "Abonne-toi pour ne pas manquer la suite.",
    "Dis-moi ton avis en commentaire.",
    "Regarde la vidéo complète sur la chaîne.",
  ],
};

const HOOK_TEMPLATES: ((s: string) => string)[] = [
  (s) => s,
  (s) => `« ${s} »`,
  (s) => `À retenir : ${s}`,
  (s) => `Le point clé : ${s}`,
  (s) => `La phrase qui résume tout : ${s}`,
  (s) => `Vous n'avez pas entendu ça assez souvent : ${s}`,
];

const TITLE_TEMPLATES: ((s: string, kw: string) => string)[] = [
  (s) => s,
  (s, kw) => (kw ? `Le conseil ${kw} qui change tout : ${s}` : `Le conseil qui change tout : ${s}`),
  (s, kw) => (kw ? `${kw} : ce qu'il faut vraiment retenir — ${s}` : `Ce qu'il faut vraiment retenir — ${s}`),
  (s) => `À retenir : ${s}`,
  (s, kw) => (kw ? `La vérité sur ${kw} : ${s}` : `La vérité en une phrase : ${s}`),
  (s) => `Ce passage dit tout : ${s}`,
];

function pickDifferent<T>(candidates: T[], current: string, str: (x: T) => string, seed: number): T {
  const n = candidates.length;
  if (!n) throw new Error("aucun candidat");
  const start = Math.abs(Math.trunc(seed)) % n;
  for (let i = 0; i < n; i++) {
    const c = candidates[(start + i) % n];
    if (norm(str(c)) !== norm(current)) return c;
  }
  return candidates[start];
}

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
  const all = splitSentences(clip.quote || clip.description || clip.hook || clip.title);
  // Les fragments (« la technique surtout quand… ») ne servent jamais de base à une accroche.
  const complete = all.filter((s) => classifyOpening(s) !== "fragment");
  const sentences = complete.length ? complete : all;
  const base = formatSentence(sentences[0] || cleanText(clip.quote || clip.title) || "Le moment fort de la vidéo.");
  const second = sentences[1] ? formatSentence(sentences[1]) : "";
  const keywords = extractKeywords(`${clip.quote || ""} ${clip.title || ""} ${clip.description || ""}`);
  const topKw = keywords[0] || "";

  // Le texte source vient de la transcription (souvent sans majuscule en début de phrase) :
  // on met une majuscule finale à l'accroche et au titre, même dans les gabarits « À retenir : … ».
  const rawHooks = HOOK_TEMPLATES.map((fn) => capitalize(fn(truncateSmart(base, 110))));
  const hook = pickDifferent(rawHooks, clip.hook, (x) => x, round + clip.idx);

  const rawTitles = TITLE_TEMPLATES.map((fn) => capitalize(truncateSmart(fn(truncateSmart(base, 64), topKw), 90)));
  const title = pickDifferent(rawTitles, clip.title, (x) => x, round + clip.idx * 3 + 1);

  const ctas = PLATFORM_CTA[project.platform] || PLATFORM_CTA.tiktok;
  const cta = ctas[Math.abs(round + clip.idx) % ctas.length];
  const descriptionCore = capitalize(second ? truncateSmart(second, 160) : truncateSmart(base, 160));
  const description = cleanText(`${descriptionCore}${/[.!?…]$/.test(descriptionCore) ? "" : "."} ${cta}`);

  const tags: string[] = [];
  const push = (t: string) => {
    const clean = t.trim().toLowerCase();
    if (clean.length > 2 && !tags.includes(clean) && tags.length < 10) tags.push(clean);
  };
  const rotatedExisting = clip.hashtags.length
    ? [...clip.hashtags.slice(Math.abs(round) % clip.hashtags.length), ...clip.hashtags.slice(0, Math.abs(round) % clip.hashtags.length)]
    : [];
  rotatedExisting.forEach(push);
  for (const kw of keywords.slice(0, 4)) push(hashtag(kw));
  push("#viral");
  for (const t of PLATFORM_TAGS[project.platform] || PLATFORM_TAGS.tiktok) push(t);
  push("#conseil");

  const caption = truncateSmart(`${hook}\n\n${description}\n\n${tags.join(" ")}`, 2000);

  return { title, hook, description, caption: cleanText(caption).replace(/ /g, " "), hashtags: tags };
}
