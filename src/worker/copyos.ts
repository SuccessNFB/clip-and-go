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
  polishHook,
  polishProse,
  polishTitle,
  repairTranscriptText,
  stripAiTells,
  stripSpokenFillers,
} from "./copyRules";

export { COPYOS_AGENT };

const LLM_PRIMARY = "@cf/openai/gpt-oss-120b";
const LLM_FALLBACK = "@cf/meta/llama-3.1-8b-instruct";

export interface CopyosClipInput {
  clip: Pick<Clip, "idx" | "title" | "hook" | "caption" | "description" | "quote" | "hashtags" | "score"> & {
    startSec?: number;
    endSec?: number;
  };
  project: { platform: PlatformId; language: string; title?: string };
  round: number;
  /** Transcription du projet (ou passage ciblé) pour retrouver les mots et chiffres réels. */
  transcript?: Utterance[] | string | null;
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
    "oui non ok voila voilà la les des un une du au aux en y a est c'est j'ai t'as n'est qu'on peut doit faut va vas ont sont avec sans pour"
  ).split(/\s+/),
);

const GENERIC_TAGS = /^#(viral|virales|fyp|foryou|pourtoi|tiktok|tiktokfrance|reels|reelsfrance|instagram|shorts|youtubeshorts|youtube|explore|trending|vues|follow|like)$/i;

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

export function extractKeywords(text: string, max = 8): string[] {
  const counts = new Map<string, number>();
  for (const raw of norm(repairTranscriptText(text)).split(/[^a-z0-9']+/)) {
    const w = raw.replace(/^'+|'+$/g, "");
    if (w.length < 4 || STOPWORDS.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([w]) => w);
}

function truncateClause(text: string, max: number): string {
  const s = normalizeFrSpacing(text).trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const clauseEnd = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf("?"), cut.lastIndexOf(","), cut.lastIndexOf(";"));
  if (clauseEnd >= max * 0.45) return cut.slice(0, clauseEnd).replace(/[,;:\s.]+$/g, "").trim();
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.55 ? cut.slice(0, sp) : cut).replace(/[,;:\s.]+$/g, "").trim();
}

function cleanChunk(raw: string): string {
  let s = normalizeFrSpacing(stripSpokenFillers(stripAiTells(repairTranscriptText(raw))));
  s = s.replace(/^[,;:\s\-]+/, "").replace(/[,;:\s\-]+$/, "").trim();
  if (!s) return "";
  // Ne conserve pas les bribes trop courtes ou les débuts de phrase coupés.
  if (s.split(/\s+/).length < 3) return "";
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
  const repaired = repairTranscriptText(text);
  const rough = repaired
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
  // Whisper livre parfois de longs blocs sans ponctuation : on coupe aux connecteurs de phrase.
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

function reliableText(input: CopyosClipInput): string {
  const parts: string[] = [];
  if (input.clip.quote) parts.push(input.clip.quote);
  const tr = transcriptText(input.transcript);
  if (tr) parts.push(tr);
  if (!parts.length) {
    parts.push(input.clip.description || "", input.clip.hook || "", input.clip.title || "");
  }
  return parts.filter(Boolean).join(" ");
}

function buildHashtags(keywords: string[], extraText: string, fallbackTags: string[] = []): string[] {
  const raw = [...fallbackTags, ...keywords.map((k) => `#${norm(k).replace(/[^a-z0-9]/g, "")}`)];
  const tags = cleanTopicHashtags(raw, 5).filter((t) => !GENERIC_TAGS.test(t));
  if (tags.length < 3) {
    for (const w of norm(extraText).split(/[^a-z0-9]+/)) {
      if (w.length < 4 || STOPWORDS.has(w)) continue;
      const t = `#${w}`;
      if (GENERIC_TAGS.test(t)) continue;
      if (!tags.some((x) => x.toLowerCase() === t)) tags.push(t);
      if (tags.length >= 4) break;
    }
  }
  return tags.slice(0, 5);
}

function titleVariants(sentences: string[], hook: string, keywords: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>([keyOf(hook)]);
  const push = (raw: string) => {
    const t = polishTitle(raw, 60);
    const k = keyOf(t);
    if (!t || !k || seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  for (const s of sentences) push(s);
  if (out.length < 2 && keywords.length >= 2) {
    push(`${cap(keywords[0])} et ${keywords[1]}`);
  }
  if (!out.length && keywords.length) push(cap(keywords.slice(0, 3).join(" ")));
  return out;
}

function buildDescription(hook: string, title: string, sentences: string[], source: string, keywords: string[]): string {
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
    const alt = sentences.find((s) => keyOf(s) !== keyOf(hook)) || "";
    if (alt) picked.push(alt);
  }
  if (!picked.length) {
    const kw = keywords.slice(0, 3).join(", ");
    if (kw) picked.push(`Le passage revient sur ${kw}.`);
  }
  let desc = picked.join(" ").trim();
  if (desc.length < 70) {
    const extra = sentences.find((s) => !used.has(keyOf(s)) && !picked.some((p) => keyOf(p) === keyOf(s)));
    if (extra) desc = `${desc} ${extra}`.trim();
  }
  desc = stripAiTells(desc);
  if (!desc) desc = stripAiTells(source).slice(0, 180);
  return polishProse(desc, 230);
}

/** Moteur déterministe de Copyos : extractif, sans gabarit ni fait inventé. */
export function copyosExtractCopy(input: CopyosClipInput): CopyosOutput {
  const source = reliableText(input);
  const sentences = splitSentences(source);
  if (!sentences.length) {
    const fallbackTitle = polishTitle(input.clip.title || "Moment fort", 60) || "Moment fort";
    const rawHook = polishHook(input.clip.hook || fallbackTitle);
    const hook = rawHook || `${fallbackTitle}.`;
    const keywords = extractKeywords(`${fallbackTitle} ${input.clip.description || ""}`);
    const hashtags = buildHashtags(keywords, `${fallbackTitle} ${input.clip.description || ""}`, input.clip.hashtags || []);
    const description = polishProse(stripAiTells(input.clip.description || input.clip.caption || hook), 230) || hook;
    return {
      title: fallbackTitle === hook ? polishTitle(description, 60) || fallbackTitle : fallbackTitle,
      hook,
      description,
      caption: `${hook} ${description}\n\n${hashtags.join(" ")}`.trim(),
      hashtags,
      reason: "Phrase concrete et lisible des le debut.",
      agent: "copyos",
      mode: "local",
    };
  }

  const ranked = sentences
    .map((s, i) => ({ s, i, score: scoreSentence(s, i) }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  // L'accroche reste stable d'un passage a l'autre : c'est la phrase la plus solide du clip.
  const hookSentence = ranked[0].s;
  let hook = polishHook(hookSentence, 60);
  if (hook.length > 61) hook = polishHook(truncateClause(hookSentence, 60), 60);
  if (!hook) hook = `${polishTitle(hookSentence, 58)}.`;

  const ordered = sentences;
  const titles = titleVariants(
    ordered.filter((s) => keyOf(s) !== keyOf(hookSentence)),
    hookSentence,
    extractKeywords(`${source} ${input.clip.title || ""}`),
  );
  const fallbackTitle = polishTitle(hookSentence.replace(/[.!?…]+$/g, ""), 60);
  let title = fallbackTitle;
  if (titles.length) {
    const idx = ((Math.abs(Math.trunc(input.round)) + Math.max(0, input.clip.idx || 0)) % Math.min(2, titles.length));
    title = titles[idx];
  }
  if (!title || keyOf(title) === keyOf(hook)) {
    title = titles.find((t) => keyOf(t) !== keyOf(hook)) || fallbackTitle;
  }
  if (!title) title = polishTitle(input.clip.title || "Moment fort", 60) || "Moment fort";

  const keywords = extractKeywords(`${source} ${title} ${input.clip.title || ""}`);
  const description = buildDescription(hook, title, sentences, source, keywords);
  const hashtags = buildHashtags(keywords, `${source} ${title}`, input.clip.hashtags || []);
  const reason =
    /\d/.test(hookSentence) || /%|euros?|dollars?/i.test(hookSentence)
      ? "Le chiffre ouvre le clip et pose le sujet sans detour."
      : "La phrase de depart est complete, concrete et donne envie de connaitre la suite.";
  const captionText = stripAiTells(`${hook} ${description}`).replace(/\s+/g, " ").trim();
  const caption = `${captionText}\n\n${hashtags.join(" ")}`.trim();
  return {
    title,
    hook,
    description,
    caption,
    hashtags,
    reason: reason.length > 140 ? reason.slice(0, 137).trimEnd() + "." : reason,
    agent: "copyos",
    mode: "local",
  };
}

/** Prompt système de Copyos pour les modèles configurés. */
export function copyosSystemPrompt(project: CopyosClipInput["project"]): string {
  return `You are Copyos, the anti-slop copywriting agent of CLIP & GO.
${ANTI_SLOP_COPY_RULES}

Output language: ${project.language && project.language !== "auto" ? project.language : "the language of the transcript"}.
Target platform: ${project.platform}. You write the hook, title, description, caption and hashtags for one short clip.
Return ONLY one valid JSON object with exactly these keys: title, hook, description, caption, hashtags, reason.
hashtags is an array of 3 to 5 lowercase hashtags starting with #, specific to the clip topic, never generic.
Use only facts present in the transcript excerpt. If a number is not in the excerpt, do not write it.
Do not quote the transcript with quotation marks. Do not add a CTA. No em dash.`;
}

export function copyosUserPrompt(input: CopyosClipInput): string {
  const tr = transcriptText(input.transcript).slice(0, 6000);
  const source = reliableText(input).slice(0, 3000);
  return `Clip index: ${input.clip.idx}
Passage (transcription brute, a nettoyer sans inventer):
${source || "(vide)"}

Contexte élargi du projet (extrait):
${tr || "(pas de transcription disponible)"}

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
  const hashtags = buildHashtags([], "", Array.isArray(obj.hashtags) ? obj.hashtags.map(String) : []);
  const reason = polishProse(String(obj.reason || ""), 140);
  if (!title || !hook || !description || hashtags.length < 3) return null;
  if (keyOf(title) === keyOf(hook)) return null;
  const all = `${title} ${hook} ${description} ${reason}`;
  if (antiSlopIssues(all, { hashtags }).length) return null;
  if (description.length < 60) description = polishProse(`${description} ${fallback.description}`, 230);
  const caption = stripAiTells(`${hook} ${description}`).replace(/\s+/g, " ").trim();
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

/** Variante synchrone pour les appels existants (tests, anciens imports). */
export function copyosRewriteLocal(input: CopyosClipInput): CopyosOutput {
  return copyosExtractCopy(input);
}
