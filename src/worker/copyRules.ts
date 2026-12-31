// Règles de copy anti-slop de Copyos, adaptées du dépôt miqdadbadjuber/anti-slop (MIT) :
// https://github.com/miqdadbadjuber/anti-slop (antislop.md + skills/antislop-copywriting/SKILL.md),
// complétées par les 26 patterns d'écriture IA de blader/humanizer (MIT, v5.0.2) :
// https://github.com/blader/humanizer (voir src/worker/humanizer.ts).
// Filtre : texte humain, précis, sans tics IA, sans fait inventé, sans tiret cadratin,
// sans hashtags génériques, sans formules de template ni CTA clichés.

import { HUMANIZER_AGENT, HUMANIZE_PROMPT_RULES, humanizeText, humanizerIssues } from "./humanizer";

export const COPYOS_AGENT = {
  id: "copyos",
  name: "Copyos",
  role: "Agent copywriting anti-slop + Humanizer",
  rulesSource: "https://github.com/miqdadbadjuber/anti-slop",
  rulesLicense: "MIT",
  humanizer: {
    repo: HUMANIZER_AGENT.repo,
    license: HUMANIZER_AGENT.license,
    version: HUMANIZER_AGENT.version,
    patterns: HUMANIZER_AGENT.patterns,
  },
  version: "1.1",
} as const;

export const ANTI_SLOP_COPY_RULES = `COPYOS COPY RULES (anti-slop, source: github.com/miqdadbadjuber/anti-slop, MIT):
- Write like one person talking to another. Short sentences, simple verbs, concrete words from the transcript. No marketing voice, no template phrasing, no keynotes.
- Truth first (R-17, R-18, R-36, R-38): every number, name, price, result, quote and claim comes from the transcript excerpt or the brief. Never invent a fact, a promise, a testimonial or a statistic. If the source has no number, write no number.
- No em dash (R-02), no en dash as punctuation, no double hyphen. No quotes around hooks or titles. No ALL CAPS emphasis. No emoji. No exclamation stacking.
- Banned AI copy patterns: "in a world where", "it is not just X, it is Y", "game changer", "unlock your potential", "dive in", "the result?", "here is the thing", "let us dive in", "in summary", "in conclusion", "that changes everything", "dans un monde où", "ce n'est pas juste X, c'est Y", "la vérité que personne ne te dit", "ce que personne ne te dit", "voici pourquoi", "il faut absolument", "il est important de noter", "en vrai", "honnêtement", "le résultat ?", "voici ce qu'il faut retenir", "libère tout ton potentiel", "révolutionnaire", "change la donne", "game changer", "en résumé", "en conclusion", "et ce n'est pas tout", "mais ce n'est pas tout".
- Banned wrapper phrases and CTAs: "À retenir", "Le point clé", "Ce qui compte", "Ce passage dit tout", "C'est la phrase à garder", "Enregistre ce clip", "Partage-le à quelqu'un", "Abonne-toi pour ne pas manquer la suite", "Regarde la vidéo complète", "La conclusion résume tout", "Lien en bio", "Commente", "Dis-moi en commentaire". End on the clip's lesson, result or payoff.
- No fake-candid opener ("Honnêtement ?", "En vrai", "Écoute"), no signposting ("Dans cette vidéo", "Aujourd'hui on va voir"), no chatbot closer ("J'espère que ça aide"), no teaser reveal ("Le résultat ?", "Le pire ?"), no audience sweep ("que tu sois débutant ou expert"), no straw-man ("tout le monde pense que"), no rule-of-three padding, no staccato drama, no aphorism formula, no summary echo, no mic-drop closer.
- hook: the on-screen opening line, one complete specific sentence, 55 characters max (60 hard max). Put the concrete subject or number in the first words. Strong options: a real figure, a real mistake, a direct callout, a contrast taken from the transcript. Never open with "Oui", "Là", "Voilà", "Donc", "Du coup", "Tu savais que", "Et si je te disais", "Est-ce que", or a hollow teaser. No ellipsis, no quote marks.
- title: the strongest concrete idea or question answered by the clip, 60 characters max, no final period, no quotes, no hashtags, and not a copy of the hook. Use a precise word or number from the clip.
- description: 1 or 2 complete sentences that add the real context, number or lesson (100 to 220 characters). Never repeat the hook word for word. No CTA.
- caption: one ready-to-post paragraph: the hook plus the useful context, ending on the clip's payoff. No hashtags inside the paragraph; hashtags are listed separately. Max 220 characters before hashtags.
- hashtags: 3 to 5 lowercase tags specific to the clip topic, taken from its real words. Never #fyp, #pourtoi, #viral, #tiktok, #reels, #shorts, #explore, #trending, #follow, #like or platform filler.
- reason: one short concrete sentence explaining why the clip can perform, tied to what happens in the clip.

${HUMANIZE_PROMPT_RULES}`;

const AI_TELL_PATTERNS: RegExp[] = [
  /(?:^|\s)[—–](?:\s|$)/g,
  /—/g,
  /“|”|«|»/g,
  /\b(?:dans un monde o[uù]|il est important de noter|il convient de noter|il faut absolument|voici pourquoi|lib[eè]re tout ton potentiel|change la donne|r[eé]volutionnaire|game[- ]?changer|et ce n'est pas tout|mais ce n'est pas tout|en r[eé]sum[eé]|en conclusion|voici ce qu'il faut retenir|la v[eé]rit[eé] que personne ne te dit|ce que personne ne te dit)\b[,.:!?]?/gi,
  /\b(?:in a world where|it'?s not just [^,.]+, it'?s|game[- ]?changer|unlock your potential|dive right in|in summary|in conclusion|that changes everything|and that'?s not all)\b[,.:!?]?/gi,
  /\b(?:à retenir|le point cl[eé]|ce qui compte|ce passage dit tout|c'est la phrase [àa] garder|enregistre ce (?:clip|reel)|partage-le [àa] quelqu'un|abonne-toi pour ne pas manquer la suite|regarde la vid[eé]o compl[eè]te|la conclusion r[eé]sume tout|voici ce qu'il faut retenir)\b[,.:!?]?\s*/gi,
  /\b(?:le r[eé]sultat|le pire|honn[eê]tement)\s*\?\s*/gi,
  /(?:^|[.!?]\s+)en vrai\s*,?\s*/gi,
];

/** Retire les tics d'écriture IA et la ponctuation interdite, sans toucher au sens. */
export function stripAiTells(input: string): string {
  let s = String(input ?? "").replace(/\r/g, "").replace(/\u00a0/g, " ");
  s = s.replace(/\s*[—–]\s*/g, ", ");
  s = s.replace(/\s*--\s*/g, ", ");
  for (const re of AI_TELL_PATTERNS) s = s.replace(re, " ");
  s = s
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,.!?;:])\1+/g, "$1")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/^[\s,;:.\-–—]+/, "")
    .trim();
  // Couche Humanizer (blader/humanizer) : qualificatifs empilés, annonces, transitions creuses…
  return humanizeText(s, { chat: false });
}

/** Répare le texte brut Whisper (apostrophes espacées, élisions courantes, espaces parasites). */
export function repairTranscriptText(input: string): string {
  let s = String(input ?? "")
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[’‘`´]/g, "'");
  // Whisper découpe parfois les apostrophes : « c 'est », « aujourd 'hui », « j 'ai ».
  s = s.replace(/(^|[\s(])([A-Za-zÀ-ÿ]+)\s+'\s*([A-Za-zÀ-ÿ]+)/g, (_m, pre, left, right) => {
    const joiners = new Set(["aujourd", "quelqu", "presqu", "jusqu", "lorsqu", "puisqu"]);
    if (joiners.has(String(left).toLowerCase())) return `${pre}${left}'${right}`;
    if (/^(?:c|j|m|t|s|n|l|d|qu)$/i.test(left)) return `${pre}${left}'${right}`;
    return `${pre}${left}'${right}`;
  });
  s = s.replace(/\bil'y a\b/gi, "il y a").replace(/\bt'y a\b/gi, "il y a");
  // Élisions manquantes fréquentes dans la transcription automatique.
  s = s
    .replace(/\b(ça|ca),'était\b/gi, "$1, c'était")
    .replace(/\bça,'est\b/gi, "ça, c'est")
    .replace(/\bc'est pas\b/gi, "c'est pas")
    .replace(/(^|[\s,;.!?])([cC])\s+(un|une|le|la|les|des|du|pas|que|qui|quand|comme|cool|chaud|clair|dingue|fou|vrai|normal|possible|pour|sur|dans|avec|pour|plus|moins|mieux)\b/g, "$1$2'est $3")
    .replace(/(^|[\s,;.!?])j\s+(ai|avais|ai|étais|etais|suis|es|en|y|aurais|veux|peux|dois|sais|pense|crois|me|te|la|le|les)\b/g, "$1j'$2")
    .replace(/(^|[\s,;.!?])n\s+(est|a|avait|ont|y|as|ai|étais|etais|est|sera)\b/g, "$1n'$2")
    .replace(/(^|[\s,;.!?])qu\s+(il|elle|on|ils|elles|un|une|on|est|a|avait|il)\b/g, "$1qu'$2")
    .replace(/(^|[\s,;.!?])d\s+(un|une|accord|ailleurs|autre|autres|avoir|être|etre|ici|y)\b/g, "$1d'$2")
    .replace(/\bil y (un|une)\b/gi, "il y a $1")
    .replace(/\bce pas\b/gi, "ce n'est pas")
    .replace(/\btu n pas (le|la|les|un|une|du|de|des|besoin|envie)\b/gi, "tu n'as pas $1")
    .replace(/\btu n pas (oblig[eé]e?|pr[eê]t[e]?|seul[e]?|focus|bien|s[uû]r[e]?)\b/gi, "tu n'es pas $1")
    .replace(/\b(tu|il|elle|on)\s+(m|t|s)\s+(couch[eé]e?|lanc[eé]e?|lev[eé]e?|mis[e]?|arr[eê]t[eé]e?|tromp[eé]e?|rendu[e]?)\b/gi, (_m, su, pr, pa) => (String(pr).toLowerCase() === "t" ? `${su} t'es ${pa}` : `${su} s'est ${pa}`))
  // Tirets et espaces de transcription.
  s = s
    .replace(/\s+-\s*(?=[A-Za-zÀ-ÿ])/g, "-")
    .replace(/peut-être/g, "peut-être")
    .replace(/\baujourd'hui\b/gi, "aujourd'hui")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

/** Liste les violations anti-slop détectables automatiquement (validation Copyos). */
export function antiSlopIssues(input: string, opts: { hashtags?: string[]; allowExclamation?: boolean } = {}): string[] {
  const s = String(input ?? "");
  const issues: string[] = [];
  if (/[—–]/.test(s)) issues.push("tiret cadratin ou demi-cadratin (R-02)");
  if (/--/.test(s)) issues.push("double trait d'union");
  if (/["“”«»]/.test(s)) issues.push("guillemets dans le texte");
  const banned = [
    /\b(?:à retenir|le point cl[eé]|ce qui compte|ce passage dit tout|c'est la phrase [àa] garder)\b/i,
    /\b(?:enregistre ce (?:clip|reel)|partage-le [àa] quelqu'un|abonne-toi|regarde la vid[eé]o compl[eè]te|la conclusion r[eé]sume tout)\b/i,
    /\b(?:lien en bio|commente|dis-moi en commentaire|dites-moi en commentaire)\b/i,
    /\b(?:dans un monde o[uù]|voici pourquoi|il faut absolument|il est important de noter|en r[eé]sum[eé]|en conclusion|game[- ]?changer|r[eé]volutionnaire|change la donne|lib[eè]re tout ton potentiel)\b/i,
    /\bce n'est pas (?:juste|seulement|qu'un)\b/i,
    /\b(?:in a world where|it'?s not just|game[- ]?changer|unlock your potential|in summary|in conclusion|dive right in)\b/i,
    /\b(?:honn[eê]tement|en vrai|écoute)\s*[?!,]/i,
    /\b(?:le r[eé]sultat|le pire|le meilleur)\s*\?/i,
    /\b(?:tu savais que|et si je te disais|savez-vous que)\b/i,
    /\b(?:j'esp[eè]re que|n'h[eé]site pas|fais-moi savoir)\b/i,
  ];
  for (const re of banned) if (re.test(s)) issues.push(`formule IA ou CTA cliché : ${String(re).slice(0, 60)}`);
  for (const issue of humanizerIssues(s)) issues.push(issue);
  if ((s.match(/!/g) || []).length > (opts.allowExclamation ? 2 : 1)) issues.push("trop de points d'exclamation");
  const CAPS_OK = new Set([
    "ROAS", "CPM", "CPC", "CTR", "CPA", "AOV", "LTV", "SEO", "SEA", "SMM", "UGC", "KPI", "ROI", "TVA", "HT", "TTC", "EUR", "USD", "GBP", "USD", "HTML", "JSON", "IA", "API", "SaaS", "B2B", "B2C", "PME", "SAAS",
  ]);
  const caps = (s.match(/\b[A-ZÀ-Ý]{4,}\b/g) || []).filter((w) => !CAPS_OK.has(w));
  if (caps.length > 0) issues.push(`mot en majuscules : ${caps[0]}`);
  const tags = Array.isArray(opts.hashtags) ? opts.hashtags : [];
  if (tags.some((h) => isGenericHashtag(String(h)))) issues.push("hashtag générique interdit");
  return issues;
}

export function isAntiSlopClean(input: string, opts: { hashtags?: string[]; allowExclamation?: boolean } = {}): boolean {
  return antiSlopIssues(input, opts).length === 0;
}

/** Retire les tics de langage parlés (strictement des mots parasites, aucun ajout de contenu). */
export function stripSpokenFillers(input: string): string {
  let s = repairTranscriptText(input);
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
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s.replace(/\s+(?:le|la|les|un|une|des|du|de|d|l|et|ou|à|a|au|aux|en|dans|sur|pour|par|avec|sans|ce|cet|cette|ces|son|sa|ses|leur|leurs|qui|que|qu|ne|se|me|te|nous|vous|ils|elles|il|elle|on|est|sont|ont|pas|plus|moins|très|d'|l'|qu')$/i, "").replace(/[\s,;:.\-]+$/g, "");
  }
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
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

const GENERIC_TAG_RE = /^#?(viral|virales|fyp|foryou|pourtoi|tiktok|tiktokfrance|reels|reelsfrance|instagram|shorts|youtubeshorts|youtube|explore|trending|vues|follow|like)$/i;

/** Un hashtag de plateforme générique est interdit par l'anti-slop ; un tag précis est accepté. */
export function isGenericHashtag(tag: string): boolean {
  return GENERIC_TAG_RE.test(String(tag || "").trim());
}

/** Hashtags LLM : 3 à 5 tags ciblés (les tags imposés par le brief sont conservés à part). */
export function cleanTopicHashtags(list: unknown, max = 5): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const t = raw.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (!t || t.length > 28) return;
    const tag = `#${t}`;
    if (isGenericHashtag(tag)) return;
    if (!out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  };
  const items = Array.isArray(list) ? list : typeof list === "string" ? list.split(/[\s,]+/) : [];
  for (const item of items) if (typeof item === "string") add(item);
  return out.slice(0, max);
}
