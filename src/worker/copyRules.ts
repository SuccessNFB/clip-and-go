// Règles de copy anti-slop (inspirées du repo miqdadbadjuber/anti-slop) et nettoyage déterministe.
// Objectif : des textes humains, précis, sans clichés IA, sans faits inventés, sans tirets cadratins.

export const ANTI_SLOP_COPY_RULES = `COPY RULES (anti-slop, apply to every visible word):
- Write like one person talking to another: short sentences, simple verbs, concrete words. No marketing voice.
- BANNED: em dashes (—), en dashes used as punctuation, quotes around the hook, AI clichés ("in a world where", "it's not just X, it's Y", "game-changer", "unlock your potential", "dive in", "la vérité que personne ne te dit", "ce que personne ne te dit", "dans un monde où", "voici pourquoi", "il faut absolument", "il est important de noter", "libère tout ton potentiel", "révolutionnaire", "change la donne"), empty superlatives, fake intimacy, stacked rhetorical questions, ALL CAPS shouting, emoji spam, generic hashtag walls (#viral #fyp #pourtoi piled up).
- Never invent facts, numbers, names, promises or quotes: everything comes from the transcript.
- The on-screen hook is one complete, specific sentence (max 55 characters). Prefer a bold direct statement, a concrete curiosity gap, a relatable callout or a first-person/job opener. Avoid generic questions ("Tu savais que…?", "Et si je te disais…?") and hollow teasers ("Tu ne vas pas croire…").
- The title says the strongest concrete idea in 60 characters max, no final period, no quotes, no hashtags.
- The description adds useful context in 1 or 2 sentences (120 to 220 characters). Do not repeat the hook word for word.
- The caption is ready to post: 1 or 2 short lines, no cliché CTA. End on the lesson, the result or the payoff.
- Hashtags: 3 to 5 lowercase tags specific to the topic of the clip; keep mandatory campaign hashtags. No generic filler tags.
- Never wrap a sentence in quotation marks and never add a separate "quote" field.`;

const AI_TELLS: RegExp[] = [
  /\s*[—–]\s*/g,
  /["“”«»]/g,
  /\b(?:dans un monde o[uù]|il est important de noter|il convient de noter|il faut absolument|voici pourquoi|lib[eè]re tout ton potentiel|change la donne|r[eé]volutionnaire|game[- ]?changer|en fait,? la v[eé]rit[eé] c'est que|et ce n'est pas tout)\b[,.:!?]?/gi,
  /\b(?:in a world where|it'?s not just [^,.]+, it'?s|game[- ]?changer|unlock your potential|dive right in)\b[,.:!?]?/gi,
];

/** Retire les tics d'écriture IA et la ponctuation interdite, sans toucher au sens. */
export function stripAiTells(input: string): string {
  let s = String(input ?? "").replace(/\r/g, "").replace(/\u00a0/g, " ");
  for (const re of AI_TELLS) s = s.replace(re, (m) => (m.includes(" ") && /[a-zà-ÿ]/i.test(m) ? " " : " "));
  s = s
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([.!?])\1+/g, "$1")
    .replace(/^[\s,;:.\-–—]+/, "")
    .trim();
  return s;
}

/** Retire les tics de langage parlés (strictement des mots parasites, aucun ajout de contenu). */
export function stripSpokenFillers(input: string): string {
  let s = String(input ?? "");
  s = s.replace(/(^|[\s,;.!?])(?:euh+|heu+|hum+|hmm+|bah|ben)(?=[\s,;.!?]|$)/gi, "$1");
  s = s.replace(/\bgenre\s+(?=[\wàâäéèêëîïôöùûüç])/gi, "");
  s = s.replace(/\b(?:tu vois|vous voyez|en fait)\b[,\s]*/gi, "");
  s = s.replace(/\s+/g, " ").replace(/\s+([,.!?;:])/g, "$1").replace(/([,.!?;:])(?=[^\s\d])/g, "$1 ").trim();
  return s;
}

/** Titre LLM : 60 caractères max, sans point final, sans guillemets, sans tics IA. */
export function polishTitle(input: string, max = 60): string {
  let s = stripAiTells(input).replace(/[.!?…]+$/g, "").trim();
  if (!s) return "";
  if (s.length > max) {
    const cut = s.slice(0, max);
    const sp = cut.lastIndexOf(" ");
    s = (sp > max * 0.55 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-]+$/g, "");
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Accroche LLM : phrase complète, sans guillemets, sans tics IA, 90 caractères max. */
export function polishHook(input: string, max = 90): string {
  let s = stripAiTells(input).replace(/^[«»"']+|[«»"']+$/g, "").trim();
  if (!s) return "";
  if (s.length > max) {
    const cut = s.slice(0, max);
    const end = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf("?"), cut.lastIndexOf(","));
    s = end > max * 0.5 ? cut.slice(0, end + 1).trim() : `${cut.slice(0, cut.lastIndexOf(" ")).trim()}`;
  }
  s = s.replace(/[,\s]+$/g, "").trim();
  if (!/[.!?]$/.test(s)) s += ".";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Légende / description : nettoie les tics IA, les guillemets et les tirets cadratins. */
export function polishProse(input: string, max = 240): string {
  let s = stripAiTells(input)
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ *\n */g, "\n")
    .trim();
  if (s.length > max) {
    const cut = s.slice(0, max);
    const sp = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"));
    s = (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-]+$/g, "");
    if (!/[.!?]$/.test(s)) s += ".";
  }
  return s;
}

const GENERIC_TAG = /^#(viral|fyp|foryou|pourtoi|tiktok|reels|shorts|explore|trending|vues|follow|like|instagram|youtube)$/i;

/** Hashtags LLM : 3 à 5 tags ciblés (les tags imposés par le brief sont conservés à part). */
export function cleanTopicHashtags(list: unknown, max = 5): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const t = raw.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (!t || t.length > 28) return;
    const tag = `#${t}`;
    if (!out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  };
  const items = Array.isArray(list) ? list : typeof list === "string" ? list.split(/[\s,]+/) : [];
  for (const item of items) if (typeof item === "string" && !GENERIC_TAG.test(`#${item.replace(/^#+/, "")}`)) add(item);
  return out.slice(0, max);
}
