// Copyos : agent copywriting anti-slop de CLIP & GO.
// Source des règles : https://github.com/miqdadbadjuber/anti-slop (MIT).
// - Avec un modèle configuré (env.AI ou cerveau Baseten), Copyos rédige et se fait contrôler
//   par les règles anti-slop.
// - Sans modèle (production actuelle), Copyos reste 100 % extractif : il nettoie la
//   transcription, choisit les phrases complètes les plus concrètes et n'invente aucun fait.
// Aucun gabarit, aucun CTA cliché, aucun hashtag générique, aucun tiret cadratin.

import type { Clip, PlatformId, Utterance } from "../shared/types";
import type { Bindings } from "./env";
import { brainConfig, completeBrainChat, type BrainMessage } from "./brain";
import { extractJson } from "./util";
import { classifyOpening, formatSentence, normalizeFrSpacing } from "./sentences";
import {
  ANTI_SLOP_COPY_RULES,
  COPYOS_AGENT,
  antiSlopIssues,
  cleanTopicHashtags,
  isGenericHashtag,
  polishHook,
  polishProse,
  polishTitle,
  repairTranscriptText,
  stripAiTells,
  stripSpokenFillers,
} from "./copyRules";

export { COPYOS_AGENT };

const LLM_PRIMARY = "@cf/openai/gpt-oss-120b";
const LLM_FALLBACK = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export interface CopyosClipInput {
  clip: Pick<Clip, "idx" | "title" | "hook" | "caption" | "description" | "quote" | "hashtags" | "score"> & {
    startSec?: number;
    endSec?: number;
  };
  project: { platform: PlatformId; language: string; title?: string };
  round: number;
  /** Transcription du projet (ou passage ciblé) pour retrouver les mots et chiffres réels. */
  transcript?: Utterance[] | string | null;
  /** Accroche déjà choisie par l'analyse extractive : Copyos la garde et écrit le reste autour. */
  preferHook?: string;
}

export interface CopyosOutput {
  title: string;
  hook: string;
  description: string;
  caption: string;
  hashtags: string[];
  reason: string;
  agent: "copyos";
  mode: "llm" | "local";
}

const STOPWORDS = new Set(
  (
    "le la les un une des du de d au aux a et ou mais donc or ni car que qui quoi dont ou je tu il elle on nous vous ils elles " +
    "me te se ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs y en est sont etait etaient ai as a avons avez ont " +
    "suis es sommes etes pas plus moins tres bien fait faire fais font dit dire dis avec sans pour par sur sous dans entre vers chez comme si " +
    "tout tous toute toutes autre autres meme aussi alors quand comment pourquoi parce ceci cela ca lui eux je j t n l s c qu c'est " +
    "the to and of in is it that this for you on with as be are was were mais alors voila vraiment juste genre truc chose choses " +
    "oui non ok voila voilà la les des un une du au aux en y a est c'est j'ai t'as n'est qu'on peut doit faut va vas ont sont avec sans pour " +
    "nouvelles nouveau nouvelle cherche chercher cherchent etudie etudier etudies tourne tourner autour passe passer passez mettre mets prend prendre " +
    "voir vois voyez savoir sais savez pense penser croire crois croire falloir faut devoir doit pouvoir peut vouloir veut aller va venir vient " +
    "donne donner parle parler revenir revient comprendre comprend change changer marche marcher trouve trouver besoin toujours jamais encore deja " +
    "comme quand parce donc alors voila vraiment juste tres bien tout tous toute toutes autre autres meme chose choses trucs gens personne monde " +
    "parle revient passage fois faon maniere peu beaucoup trop assez ici la bas aujourd hui demain hier"
  ).split(/\s+/),
);

const PHRASE_TAGS: [RegExp, string][] = [
  [/\bchiffre d['’]?affaires\b/i, "#chiffredaffaires"],
  [/\bajout(?:s)? au panier\b/i, "#ajoutaupanier"],
  [/\btaux de conversion\b|\bconversion\b/i, "#conversion"],
  [/\bpoches? d['’]?audience\b|\baudience\b/i, "#audience"],
  [/\bpublicit[eé]\b|\bpub\b|\bads?\b/i, "#publicite"],
  [/\bcpm\b/i, "#cpm"],
  [/\bpanier\b/i, "#panier"],
  [/\bcommandes?\b/i, "#commandes"],
  [/\bvisites?\b/i, "#visites"],
  [/\bavatar client\b/i, "#avatarclient"],
  [/\bangle marketing\b/i, "#anglemarketing"],
  [/\be-?commerce\b/i, "#ecommerce"],
  [/\bsalariat\b/i, "#salariat"],
  [/\bplaystation\b/i, "#playstation"],
  [/\bhabitudes?\b/i, "#habitudes"],
  [/\bdiscipline\b/i, "#discipline"],
  [/\bfocus\b/i, "#focus"],
  [/\bobjectif\b/i, "#objectif"],
  [/\bentrepreneuriat\b|\bbusiness\b/i, "#business"],
  [/\bcouple\b/i, "#couple"],
  [/\bincubateur\b/i, "#incubateur"],
  [/\bartisan\b/i, "#artisan"],
];

const PHRASE_TITLES: [RegExp, string][] = [
  [/\bchiffre d['’]?affaires\b/i, "Chiffre d'affaires"],
  [/\bajout(?:s)? au panier\b/i, "Ajout au panier"],
  [/\btaux de conversion\b|\bconversion\b/i, "Taux de conversion"],
  [/\bpoches? d['’]?audience\b/i, "Poches d'audience"],
  [/\bavatar client\b/i, "Avatar client"],
  [/\bangle marketing\b/i, "Angle marketing"],
  [/\bplaystation\b/i, "PlayStation"],
];

function norm(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function keyOf(s: string): string {
  return norm(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function cap(s: string): string {
  const t = String(s || "").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

function wordTokens(text: string): string[] {
  return norm(repairTranscriptText(text))
    .replace(/['’]/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

export function extractKeywords(text: string, max = 8): string[] {
  const counts = new Map<string, number>();
  for (const w of wordTokens(text)) counts.set(w, (counts.get(w) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([w]) => w);
}

function orderedKeywords(text: string, max = 6): string[] {
  const out: string[] = [];
  for (const w of wordTokens(text)) {
    if (!out.includes(w)) out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

function trimDangling(s: string): string {
  let out = s.trim();
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out
      .replace(/\s+(?:le|la|les|un|une|des|du|de|d|l|et|ou|à|a|au|aux|en|dans|sur|pour|par|avec|sans|ce|cet|cette|ces|son|sa|ses|leur|leurs|qui|que|qu|ne|se|me|te|nous|vous|ils|elles|il|elle|on|est|sont|ont|pas|plus|moins|très|d'|l'|qu')$/i, "")
      .replace(/[,;:\s.]+$/g, "");
  }
  return out;
}

function truncateClause(text: string, max: number): string {
  const s = normalizeFrSpacing(text).trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const clauseEnd = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf("?"), cut.lastIndexOf(","), cut.lastIndexOf(";"));
  if (clauseEnd >= max * 0.45) return trimDangling(cut.slice(0, clauseEnd));
  const connector = cut.search(/\s(?:qui|que|qu'|dont|où|parce que|car|mais|donc|alors|et|puis|si|quand|lorsque|entre|sur|dans|pour|avec|sans|par)\s/i);
  if (connector >= max * 0.35) return trimDangling(cut.slice(0, connector));
  const sp = cut.lastIndexOf(" ");
  return trimDangling(sp > max * 0.55 ? cut.slice(0, sp) : cut);
}

function cleanChunk(raw: string): string {
  let s = normalizeFrSpacing(stripSpokenFillers(stripAiTells(repairTranscriptText(raw))));
  s = s.replace(/^[,;:\s\-]+/, "").replace(/[,;:\s\-]+$/, "").trim();
  if (!s || s.split(/\s+/).length < 3) return "";
  return formatSentence(s);
}

function transcriptText(transcript?: Utterance[] | string | null): string {
  if (!transcript) return "";
  if (typeof transcript === "string") return transcript;
  if (!Array.isArray(transcript)) return "";
  return transcript
    .map((u) => (u && typeof u.text === "string" ? u.text : ""))
    .filter(Boolean)
    .join(" ");
}

function splitSentences(text: string): string[] {
  const rough = repairTranscriptText(text)
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of rough) {
    if (part.length <= 150) {
      out.push(part);
      continue;
    }
    const pieces = part
      .split(/\s+(?=(?:mais|donc|du coup|sauf que|parce que|après|ensuite|quand|si|alors|pourtant|en fait)\s+)/i)
      .map((x) => x.trim())
      .filter(Boolean);
    if (pieces.length > 1) out.push(...pieces);
    else out.push(part);
  }
  return out.map(cleanChunk).filter(Boolean);
}

function scoreSentence(s: string, index: number): number {
  const t = s.toLowerCase();
  let score = 0;
  if (/\d/.test(t)) score += 6;
  if (/%|euros?|dollars?|€|\$/.test(t)) score += 4;
  if (/(?:cpm|roas|panier|conversion|commandes?|visites?|clients?|ventes?|budget|publicit|pub|ads?|produit|marge|chiffre d'affaires|bénéfice)/.test(t)) score += 4;
  if (/(?:mais|sauf que|pourtant|alors que|parce que|donc)/.test(t)) score += 1;
  if (/(?:erreur|probl[eè]me|solution|objectif|jamais|toujours|premi[eè]re|derni[eè]re|secret|pi[eè]ge|palier|test)/.test(t)) score += 2;
  const n = s.length;
  if (n >= 22 && n <= 70) score += 4;
  else if (n < 14) score -= 4;
  else if (n > 120) score -= 4;
  else if (n > 70) score -= 1;
  if (/^(?:oui|non|ok|voil[àa]|exactement|donc|mais|et|apr[eè]s|ensuite|du coup|l[àa])\b/i.test(s)) score -= 5;
  if (/\b(?:voil[àa]|tu vois|vous voyez|en fait|genre|truc|machin|quoi|bon|c'est-à-dire)\b/i.test(s)) score -= 2;
  if (/\?\s*$/.test(s)) score += 1;
  if (/^(?:est-ce que|qu'est-ce|pourquoi|comment)\b/i.test(s) && !/\d/.test(s)) score -= 2;
  const opening = classifyOpening(s);
  if (opening === "fragment") score -= 12;
  else if (opening === "weak") score -= 2;
  score += Math.max(0, 1.5 - index * 0.1);
  return score;
}

/**
 * Extrait la transcription qui correspond au clip.
 * - Si le clip a une citation, elle est prioritaire.
 * - Sinon on découpe la transcription sur startSec/endSec.
 * - Si le passage découpé ne partage aucun mot-clé ni chiffre avec le copy existant du clip
 *   (transcription de projet écrasée par un autre talk), on l'ignore pour ne pas réécrire
 *   le clip avec un contenu étranger.
 */
function sliceTranscript(input: CopyosClipInput): string {
  const tr = input.transcript;
  if (!Array.isArray(tr) || !tr.length) return transcriptText(tr);
  const start = Number(input.clip.startSec);
  const end = Number(input.clip.endSec);
  const hasRange = Number.isFinite(start) && Number.isFinite(end) && end > start;
  const slice = hasRange
    ? tr.filter((u) => {
        const s = Number(u?.s);
        const e = Number(u?.e);
        return Number.isFinite(s) && Number.isFinite(e) && e > start - 0.4 && s < end + 0.4;
      })
    : tr;
  const text = slice
    .map((u) => (u && typeof u.text === "string" ? u.text : ""))
    .filter(Boolean)
    .join(" ");
  if (!text.trim()) return "";
  const own = `${input.clip.title || ""} ${input.clip.hook || ""} ${input.clip.description || ""}`;
  if (own.trim()) {
    const ownKw = extractKeywords(own, 10);
    const trKw = new Set(extractKeywords(text, 30));
    const overlap = ownKw.filter((k) => trKw.has(k)).length;
    const nums = (s: string) => new Set(s.replace(/,/g, ".").match(/\d+(?:\.\d+)?/g) || []);
    const ownNums = nums(own);
    const numOverlap = [...ownNums].some((n) => nums(text).has(n));
    if (ownKw.length >= 2 && overlap === 0 && !numOverlap) return "";
  }
  return text;
}

function reliableText(input: CopyosClipInput): string {
  const fields = [input.clip.description, input.clip.hook, input.clip.title].filter(Boolean).join(" ").trim();
  const quote = input.clip.quote ? input.clip.quote.trim() : "";
  // Un copy existant déjà propre et complet reste la source du recopy : le bouton Copyos
  // reformule sans repartir d'une transcription brute qui pourrait dégrader le clip.
  const descLen = String(input.clip.description || "").trim().length;
  const cleanOwn = !input.preferHook && descLen >= 60 && antiSlopIssues(fields).length === 0;
  if (cleanOwn) return fields;
  if (quote.length >= 80) return quote;
  const slice = sliceTranscript(input);
  if (slice.trim()) return slice;
  if (quote) return [quote, fields].filter(Boolean).join(" ");
  return fields;
}

function buildHashtags(keywords: string[], extraText: string, fallbackTags: string[] = []): string[] {
  const raw: string[] = [];
  const add = (t: string) => {
    if (t && !isGenericHashtag(t)) raw.push(t);
  };
  for (const t of fallbackTags) add(t);
  for (const [re, tag] of PHRASE_TAGS) if (re.test(extraText)) add(tag);
  for (const kw of keywords) add(`#${norm(kw).replace(/[^a-z0-9]/g, "")}`);
  for (const w of wordTokens(extraText)) add(`#${w}`);
  return cleanTopicHashtags(raw, 5);
}

/** Hashtags précis dérivés d'un texte (fallback partagé avec ai.ts et l'assistant). */
export function hashtagsFromText(text: string, max = 5): string[] {
  return buildHashtags(extractKeywords(text, 8), text).slice(0, max);
}

function titleVariants(sentences: string[], hook: string, keywords: string[], source: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>([keyOf(hook)]);
  const push = (raw: string) => {
    const t = polishTitle(truncateClause(raw, 60), 60);
    const k = keyOf(t);
    if (!t || !k || seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  for (const s of sentences) push(s);
  if (out.length < 2) {
    const body = hook.replace(/[.!?…]+$/g, "").trim();
    const clause = body.split(/[,;:]/)[0].trim();
    if (clause && clause.split(/\s+/).length >= 3 && keyOf(clause) !== keyOf(hook)) push(clause);
    for (const [re, title] of PHRASE_TITLES) if (re.test(source)) push(title);
    const ordered = orderedKeywords(source, 2);
    if (ordered.length) push(cap(ordered.join(" ")));
  }
  if (!out.length && keywords.length) push(cap(keywords.slice(0, 2).join(" ")));
  return out;
}

function buildDescription(sentences: string[], source: string, hook: string, title: string, preferHook: boolean): string {
  const used = new Set([keyOf(hook), keyOf(title)]);
  const picked: string[] = [];
  for (const s of sentences) {
    if (used.has(keyOf(s))) continue;
    if (picked.some((p) => keyOf(p) === keyOf(s))) continue;
    picked.push(s);
    if (picked.join(" ").length >= 110) break;
    if (picked.length >= 2) break;
  }
  if (!picked.length) {
    const alt = sentences.find((s) => keyOf(s) !== keyOf(hook));
    if (alt) picked.push(alt);
  }
  let desc = picked.join(" ").trim();
  if (!desc) {
    desc = stripAiTells(source).trim();
    if (!desc || keyOf(desc) === keyOf(hook)) desc = preferHook ? stripAiTells(hook) : stripAiTells(source).trim();
  }
  return polishProse(desc || hook, 230);
}

/** Moteur déterministe de Copyos : extractif, sans gabarit ni fait inventé. */
export function copyosExtractCopy(input: CopyosClipInput): CopyosOutput {
  const source = reliableText(input);
  const sentences = splitSentences(source);
  if (!sentences.length) {
    const baseTitle = polishTitle(input.clip.title || input.project.title || "Moment fort", 60) || "Moment fort";
    const rawHook = polishHook(input.clip.hook || input.clip.description || input.project.title || baseTitle, 60);
    const hook = rawHook || `${baseTitle}.`;
    let title = baseTitle;
    if (keyOf(title) === keyOf(hook)) {
      const altTitle = polishTitle(input.project.title || "Moment fort", 60);
      title = keyOf(altTitle) === keyOf(hook) ? "Moment fort" : altTitle;
    }
    const context = `${title} ${hook} ${input.clip.description || ""} ${input.project.title || ""}`;
    const hashtags = buildHashtags(extractKeywords(context, 8), context, input.clip.hashtags || []);
    const description = polishProse(stripAiTells(input.clip.description || input.clip.caption || hook), 230) || hook;
    const captionTextEmpty = keyOf(description) === keyOf(hook) ? hook : `${hook} ${description}`;
    return {
      title,
      hook,
      description,
      caption: `${captionTextEmpty}\n\n${hashtags.join(" ")}`.trim(),
      hashtags,
      reason: "Le texte de depart est deja clair.",
      agent: "copyos",
      mode: "local",
    };
  }

  let hookSentence = "";
  let hook = "";
  if (input.preferHook) {
    const cleaned = formatSentence(stripSpokenFillers(stripAiTells(repairTranscriptText(input.preferHook))));
    if (cleaned && cleaned.length >= 8 && classifyOpening(cleaned) !== "fragment") {
      hookSentence = sentences.find((s) => keyOf(s) === keyOf(cleaned)) || cleaned;
      hook = polishHook(cleaned, 60);
      if (hook.length > 61) hook = polishHook(truncateClause(cleaned, 60), 60);
    }
  }
  if (!hook || !hookSentence) {
    const ranked = sentences
      .map((s, i) => ({ s, i, score: scoreSentence(s, i) }))
      .sort((a, b) => b.score - a.score || a.i - b.i);
    hookSentence = ranked[0].s;
    hook = polishHook(hookSentence, 60);
    if (hook.length > 61) hook = polishHook(truncateClause(hookSentence, 60), 60);
  }
  if (!hook) hook = `${polishTitle(hookSentence, 58)}.`;

  const ordered = sentences;
  const keywordSource = `${source} ${input.clip.title || ""}`;
  const keywords = extractKeywords(keywordSource, 8);
  const titles = titleVariants(
    ordered.filter((s) => keyOf(s) !== keyOf(hookSentence)),
    hookSentence,
    keywords,
    source,
  );
  const fallbackTitle = polishTitle(hookSentence.replace(/[.!?…]+$/g, ""), 60);
  let title = fallbackTitle;
  if (titles.length) {
    const idx = ((Math.abs(Math.trunc(input.round)) + Math.max(0, input.clip.idx || 0)) % Math.min(2, titles.length));
    title = titles[idx];
  }
  if (!title || keyOf(title) === keyOf(hook)) {
    title = titles.find((t) => keyOf(t) !== keyOf(hook)) || (keyOf(fallbackTitle) === keyOf(hook) ? "Moment fort" : fallbackTitle);
  }
  if (!title) title = polishTitle(input.clip.title || "Moment fort", 60) || "Moment fort";

  const description = buildDescription(sentences, source, hook, title, Boolean(input.preferHook));
  const hashtags = buildHashtags(keywords, `${source} ${title}`, input.clip.hashtags || []);
  const reason =
    /\d/.test(hookSentence) || /%|euros?|dollars?/i.test(hookSentence)
      ? "Le chiffre ouvre le clip et pose le sujet sans detour."
      : "La phrase de depart est complete, concrete et donne envie de connaitre la suite.";
  const captionText = (keyOf(description) === keyOf(hook) ? hook : stripAiTells(`${hook} ${description}`)).replace(/\s+/g, " ").trim();
  return {
    title,
    hook,
    description,
    caption: `${captionText}\n\n${hashtags.join(" ")}`.trim(),
    hashtags,
    reason: reason.length > 140 ? `${reason.slice(0, 137).trimEnd()}.` : reason,
    agent: "copyos",
    mode: "local",
  };
}

/** Prompt système de Copyos pour les modèles configurés. */
export function copyosSystemPrompt(project: CopyosClipInput["project"]): string {
  return `You are Copyos, the anti-slop + Humanizer copywriting agent of CLIP & GO (Humanizer: blader/humanizer, MIT, 26 patterns).
${ANTI_SLOP_COPY_RULES}

Output language: ${project.language && project.language !== "auto" ? project.language : "the language of the transcript"}.
You write the hook, title, description, caption and hashtags for one vertical short clip that must work on any platform.
Return ONLY one valid JSON object with exactly these keys: title, hook, description, caption, hashtags, reason.
hashtags is an array of 3 to 5 lowercase hashtags starting with #, specific to the clip topic, never generic.
Use only facts present in the transcript excerpt. If a number is not in the excerpt, do not write it.
Do not quote the transcript with quotation marks. Do not add a CTA. No em dash.`;
}

export function copyosUserPrompt(input: CopyosClipInput): string {
  const promptText = input.clip.quote || sliceTranscript(input) || `${input.clip.title || ""} ${input.clip.hook || ""} ${input.clip.description || ""}`;
  return `Clip index: ${input.clip.idx}
Passage (transcription brute, a nettoyer sans inventer):
${promptText.slice(0, 4000) || "(vide)"}

Ancien copy (a ne pas recopier):
title: ${input.clip.title || ""}
hook: ${input.clip.hook || ""}
description: ${input.clip.description || ""}

Ecris un nouveau copy anti-slop en JSON.`;
}

function sanitizeLlmOutput(raw: unknown, input: CopyosClipInput, fallback: CopyosOutput): CopyosOutput | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const title = polishTitle(String(obj.title || ""), 60);
  const hook = polishHook(String(obj.hook || ""), 60);
  let description = polishProse(String(obj.description || ""), 230);
  const reason = polishProse(String(obj.reason || ""), 140);
  if (!title || !hook || !description) return null;
  if (keyOf(title) === keyOf(hook)) return null;
  const context = `${title} ${hook} ${description}`;
  const llmTags = Array.isArray(obj.hashtags) ? obj.hashtags.map(String) : [];
  const hashtags = buildHashtags(extractKeywords(context, 6), context, llmTags);
  if (!hashtags.length) return null;
  const all = `${title} ${hook} ${description} ${reason}`;
  if (antiSlopIssues(all, { hashtags }).length) return null;
  if (description.length < 60) description = polishProse(`${description} ${fallback.description}`, 230);
  const caption = (keyOf(description) === keyOf(hook) ? hook : stripAiTells(`${hook} ${description}`)).replace(/\s+/g, " ").trim();
  if (!caption) return null;
  return {
    title,
    hook,
    description,
    caption: `${caption}\n\n${hashtags.join(" ")}`.trim(),
    hashtags,
    reason: reason || fallback.reason,
    agent: "copyos",
    mode: "llm",
  };
}

async function copyosLlm(env: Partial<Bindings>, input: CopyosClipInput, fallback: CopyosOutput): Promise<CopyosOutput | null> {
  const messages: BrainMessage[] = [
    { role: "system", content: copyosSystemPrompt(input.project) },
    { role: "user", content: copyosUserPrompt(input) },
  ];
  const tryParse = (text: string): CopyosOutput | null => {
    try {
      return sanitizeLlmOutput(extractJson(text), input, fallback);
    } catch {
      return null;
    }
  };
  if (env.AI) {
    for (const model of [LLM_PRIMARY, LLM_FALLBACK]) {
      try {
        const res = (await env.AI.run(model, {
          messages,
          max_tokens: 700,
          temperature: 0.55,
        })) as { response?: string; choices?: { message?: { content?: string } }[] } | string;
        const text =
          typeof res === "string"
            ? res
            : typeof res?.response === "string"
              ? res.response
              : res?.choices?.[0]?.message?.content || "";
        if (text) {
          const parsed = tryParse(text);
          if (parsed) return parsed;
        }
      } catch {
        // essai suivant ou fallback local
      }
    }
  }
  const cfg = brainConfig(env);
  if (cfg) {
    try {
      const text = await completeBrainChat(cfg, messages, { maxTokens: 700, temperature: 0.55, timeoutMs: 15000 });
      const parsed = tryParse(text);
      if (parsed) return parsed;
    } catch {
      // fallback local
    }
  }
  return null;
}

/** Point d'entrée de l'agent Copyos : LLM si configuré, sinon extraction locale propre. */
export async function copyosRewrite(env: Partial<Bindings>, input: CopyosClipInput): Promise<CopyosOutput> {
  const fallback = copyosExtractCopy(input);
  if (env.AI || brainConfig(env)) {
    const llm = await copyosLlm(env, input, fallback);
    if (llm) return llm;
  }
  return fallback;
}
