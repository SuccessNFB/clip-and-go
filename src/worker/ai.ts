// Moteur d'analyse CLIP & GO.
// - Transcription : Whisper local (faster-whisper dans la sandbox Vercel) ; Workers AI seulement si env.AI existe.
// - Détection des moments forts : règles extractives par défaut, LLM optionnel (env.AI) + méthode "hook-first" inspirée
//   d'AutoClip (MIT, https://github.com/zhouxiaoka/autoclip) : bonus accroche
//   forte / ancrage chiffré, pénalité des ouvertures faibles (voir hook_scorer.py).
//   AutoClip n'est jamais exécuté : seules ses règles de score (regex) sont adaptées ici.
// - Campagne stricte (ctx.strict) : AUCUN appel LLM. Sélection par règles extractives et
//   textes (titre, accroche, légende) tirés mot pour mot de la transcription.

import type { ClipScores, PlatformId, Utterance, Word } from "../shared/types";
import { clamp, extractJson, round, toBase64 } from "./util";
import { buildSentencesFromUtterances, buildSentencesFromWords, clipSentence, formatSentence, normalizeFrSpacing, type Sentence } from "./sentences";
import { ANTI_SLOP_COPY_RULES, cleanTopicHashtags, polishHook, polishProse, polishTitle, repairTranscriptText, stripAiTells, stripSpokenFillers } from "./copyRules";
import { copyosExtractCopy, hashtagsFromText } from "./copyos";
import { viralPromptBlock } from "../shared/viralEvidence";

export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";
export const LLM_PRIMARY = "@cf/openai/gpt-oss-120b";
export const LLM_FALLBACK = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export interface TranscribeResult {
  text: string;
  words: Word[];
  segments: { s: number; e: number; text: string }[];
}

export async function transcribeAudio(
  env: { AI?: AiBinding },
  bytes: ArrayBuffer,
  language: string,
): Promise<TranscribeResult> {
  const ai = env.AI;
  if (!ai) {
    throw new Error("Transcription cloud indisponible : le runner utilise Whisper local dans la sandbox Vercel.");
  }
  const inputs: Record<string, unknown> = {
    audio: toBase64(bytes),
    task: "transcribe",
    vad_filter: true,
  };
  const lang = (language || "auto").toLowerCase();
  if (lang && lang !== "auto" && /^[a-z]{2}(-[a-z]{2})?$/i.test(lang)) {
    inputs.language = lang.slice(0, 2);
  }

  let raw: unknown;
  let lastErr: unknown;
  for (const model of [WHISPER_MODEL, "@cf/openai/whisper"]) {
    try {
      raw = await ai.run(model, inputs);
      if (raw && typeof raw === "object") break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!raw || typeof raw !== "object") {
    throw new Error(`Transcription impossible : ${(lastErr as Error)?.message || "réponse vide"}`);
  }
  const res = raw as Record<string, unknown>;
  const payload = (res.result && typeof res.result === "object" ? res.result : res) as Record<string, unknown>;
  const segmentsRaw = Array.isArray(payload.segments) ? (payload.segments as Record<string, unknown>[]) : [];
  const words: Word[] = [];
  const segments: { s: number; e: number; text: string }[] = [];

  for (const seg of segmentsRaw) {
    const s = Number(seg.start ?? 0);
    const e = Number(seg.end ?? s);
    const text = String(seg.text ?? "").trim();
    if (text) segments.push({ s, e, text });
    const segWords = Array.isArray(seg.words) ? (seg.words as Record<string, unknown>[]) : [];
    if (segWords.length) {
      for (const w of segWords) {
        const word = String(w.word ?? w.text ?? "").trim();
        if (!word) continue;
        words.push({ w: word, s: Number(w.start ?? s), e: Number(w.end ?? e) });
      }
    } else if (text) {
      // Pas de timestamps mot-à-mot : on répartit les mots uniformément.
      const parts = text.split(/\s+/).filter(Boolean);
      const step = parts.length ? (e - s) / parts.length : 0;
      parts.forEach((p, i) => words.push({ w: p, s: round(s + i * step, 3), e: round(s + (i + 1) * step, 3) }));
    }
  }

  if (!words.length && typeof payload.text === "string" && payload.text.trim()) {
    const s = segments.length ? segments[0].s : 0;
    const e = segments.length ? segments[segments.length - 1].e : 1;
    const parts = payload.text.trim().split(/\s+/);
    const step = parts.length ? (e - s) / parts.length : 0;
    parts.forEach((p, i) => words.push({ w: p, s: round(s + i * step, 3), e: round(s + (i + 1) * step, 3) }));
  }

  words.sort((a, b) => a.s - b.s);
  const text = String(payload.text ?? segments.map((x) => x.text).join(" ")).trim();
  return { text, words, segments };
}

// ---------------------------------------------------------------------------
// Analyse éditoriale
// ---------------------------------------------------------------------------

/** Contexte issu de campaigns/<slug>/brief.json (campagnes uniquement). */
export interface CampaignContext {
  name?: string;
  /** Brief libre du projet (consignes, ton, sujets à mettre en avant). */
  notes?: string;
  cpm?: number | null;
  geo?: string[];
  tags?: string[];
  forbidden?: string[];
  accounts?: { network: string; handle: string }[];
  /** Nom du créateur / de la marque : sert aux accroches travaillées (« X montre comment… »). */
  brandName?: string;
  /** Catégorie de la marque (finance, jeu vidéo…) : règle le verbe de l'accroche. */
  brandCategory?: string;
  /** Campagne stricte : analyse 100 % extractive, aucun appel LLM. */
  strict?: boolean;
}

export interface AnalyzeContext {
  utterances: Utterance[];
  /** Mots horodatés de Whisper (fournis par le runner) : frontières de phrases fiables. */
  words?: Word[];
  duration: number;
  minDur: number;
  maxDur: number;
  platform: PlatformId;
  language: string;
  videoTitle: string;
  campaign?: CampaignContext | null;
  /** Force le mode strict (aucun appel LLM) même sans campagne. */
  strict?: boolean;
  /** Seuil qualité (0–100) : seuls les clips au-dessus sont retenus, sans filet de secours. */
  minScore?: number;
  /** Nombre cible de meilleurs clips (option rapide) : classe par preuves de performance puis plafonne. */
  targetClips?: number;
  /** Retours de performance réels du studio (notes des lancements passés, table agent_feedback). */
  performance?: string;
}

export interface AnalyzedClip {
  idx: number;
  title: string;
  hook: string;
  caption: string;
  description: string;
  hashtags: string[];
  quote: string;
  reason: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  score: number;
  scores: Required<ClipScores>;
}

interface RawCandidate {
  start?: unknown;
  end?: unknown;
  title?: unknown;
  hook?: unknown;
  caption?: unknown;
  description?: unknown;
  hashtags?: unknown;
  quote?: unknown;
  reason?: unknown;
  scores?: Record<string, unknown>;
}

const LANG_NAMES: Record<string, string> = {
  fr: "French",
  en: "English",
  es: "Spanish",
  pt: "Portuguese",
  de: "German",
  it: "Italian",
  ar: "Arabic",
  nl: "Dutch",
  tr: "Turkish",
  id: "Indonesian",
  hi: "Hindi",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
};


// Heuristiques d'accroche — adaptées du hook_scorer.py d'AutoClip (MIT).
const STRONG_HOOK_RE =
  /\b(actually|the truth is|most people think|biggest mistake|here'?s why|the real reason|nobody tells you|secret|never|always|what if|stop\s+\w+ing|the reason|en vrai|la v[eé]rit[eé]|tout le monde pense|la plus grande erreur|voici pourquoi|le secret|personne ne|arr[eê]te|incroyable|gratuit|concr[eè]tement)\b|[?？]/i;
const NUMERIC_RE =
  /(?:\d+(?:[.,]\d+)?\s*(?:%|x\b|k\b|m\b|million|milliard|billion|ans?\b|years?\b|jours?\b|days?\b|euros?\b|dollars?\b|€|\$))|(?:[$€]\s?\d)/i;
const WEAK_START_RE =
  /^(?:um+|uh+|ah+|euh+|hum+|hmm+|so|well|okay|ok|yeah|right|bon|ben|bah|alors|du coup|donc|voil[aà]|hello everyone|hey guys|welcome back|salut à tous|bienvenue|aujourd'hui on va|dans cette vidéo|on se retrouve)\b[\s,.:!–-]*/i;

function langName(language: string): string {
  const key = (language || "auto").toLowerCase().slice(0, 2);
  if (language && language !== "auto" && LANG_NAMES[key]) return `in ${LANG_NAMES[key]}`;
  return "in the main language of the transcript";
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function campaignPrompt(campaign?: CampaignContext | null): string {
  if (!campaign) return "";
  const lines: string[] = [];
  if (campaign.name) lines.push(`- Project: "${campaign.name}".`);
  if (campaign.notes) lines.push(`- Project brief (follow these instructions for selection, hooks and captions): "${campaign.notes}"`);
  if (campaign.cpm != null && Number.isFinite(Number(campaign.cpm))) {
    lines.push(
      `- Target CPM: ${campaign.cpm} € per 1000 views. Favor clips with the strongest first-3-second hook and high completion/retention, broad enough for the target geography.`,
    );
  }
  if (campaign.geo?.length) lines.push(`- Target geography: ${campaign.geo.join(", ")}.`);
  if (campaign.accounts?.length) {
    lines.push(`- Distribution accounts: ${campaign.accounts.map((a) => `${a.network} ${a.handle}`).join(", ")}.`);
  }
  if (campaign.tags?.length) {
    lines.push(`- Mandatory campaign hashtags (use them in hashtags and caption): ${campaign.tags.join(" ")}.`);
  }
  if (campaign.forbidden?.length) {
    lines.push(
      `- STRICT PROHIBITIONS (never select, mention, promise or imply any of these, and do not write hooks/captions that violate them): ${campaign.forbidden.join(" ; ")}.`,
    );
  }
  if (!lines.length) return "";
  return `\n\nCAMPAIGN BRIEF (written by the client in brief.json — apply it strictly):\n${lines.join("\n")}`;
}

function systemPrompt(ctx: AnalyzeContext): string {
  const limit = Math.trunc(Number(ctx.targetClips) || 0);
  const limitRule = limit > 0
    ? `Select at most the ${limit} STRONGEST distinct moments, ranked best first. Quality over quantity: fewer excellent clips is better than weak extras.`
    : "Select ALL DISTINCT moments with strong viral potential (there is no fixed number). No overlap between clips.";
  const performance = ctx.performance
    ? `\n\nPERFORMANCE FEEDBACK FROM THIS STUDIO (real past launches and user ratings, use it to adjust selection and tone):\n${ctx.performance}`
    : "";
  return `You are the editorial director of an elite vertical short-form clipping studio. Your job: find the moments in a long video with the HIGHEST viral potential, then write the packaging around them. A good clip must work on any platform: no platform-specific format or wording.

You receive a timestamped transcript. Each line looks like: [start-end] spoken text (times in seconds).

SELECTION RULES (non-negotiable):
1. Each clip must be SELF-CONTAINED. A viewer with zero context must understand it.
2. Start exactly on the first word of a strong hook. Never open on filler or throat-clearing (so, um, well, okay, hello everyone, welcome back, bon, alors, du coup, voilà, aujourd'hui on va...).
3. END on the payoff, punchline, conclusion or concrete lesson. Never stop mid-idea and never end on a soft "let me know in the comments" style line.
4. Use the line boundaries from the transcript. start/end are in seconds. Keep duration between ${ctx.minDur} and ${ctx.maxDur} seconds, strictly.
5. ${limitRule}
6. Ranking priority: (a) hook strength in the first 2-3 seconds, (b) a specific, surprising or emotional idea, (c) clarity and completeness, (d) shareability / relatability, (e) concrete payoff (number, tip, result, story, lesson).
7. Never invent facts, numbers, quotes, names or promises. Everything must come from the transcript.
8. The best moments come from a clear spoken idea or story. A generic greeting, small talk or a list of vague tips is weak.

${viralPromptBlock()}${performance}

PACKAGING RULES (writing quality is graded strictly):
- Write title, hook, caption, description, hashtags and reason ${langName(ctx.language)}.
- hook: the on-screen opening line, one complete specific sentence, max 55 characters, with the concrete subject in the FIRST 3 WORDS. Choose a bold statement, a surprising number, a concrete mistake, a direct callout or a vivid image taken from the transcript. Never open with a generic question ("Tu savais que...?", "Et si je te disais...?", "Est-ce que...?"), a greeting, "Dans cette vidéo" or a hollow teaser ("Voici ce que personne ne te dit"). The hook must make sense on its own and create a curiosity gap that the clip actually pays off.
- title: strongest concrete idea or promise, max 60 characters, no final period, no hashtags, no quotes, no clickbait lie. It must be different from the hook (reformulate, do not copy it) and contain a precise word or number from the clip.
- caption: ready-to-post caption, 1 to 2 short lines, spoken and direct tone, concrete promise. Max 220 characters. Start with the strongest idea, end on the clip's payoff or punchline (never on a generic CTA like "lien en bio", "abonne-toi", "commente"). Do not include hashtags in caption (they are listed separately).
- description: 1 to 2 sentences adding useful context or the concrete lesson (120 to 220 characters).
- hashtags: 3 to 5 relevant lowercase hashtags specific to the clip topic, each starting with #. Never use #viral, #virales, #fyp, #pourtoi or other generic filler tags.
- Do NOT write a quote field.
- scores: integers. hook, clarity, emotion, share from 0 to 10; overall from 0 to 100. Calibrate: 85+ only for truly outstanding moments, 70-84 good, below 70 weak. Favor funny, human, conversational moments over dry useful ones when both are complete.
- reason: one short concrete sentence ${langName(ctx.language)} explaining why this clip can perform, tied to what happens in the clip (no generic "moment fort").
- Never use em dashes (—). Never put quotation marks around the hook or title.

${ANTI_SLOP_COPY_RULES}${campaignPrompt(ctx.campaign)}

Return ONLY valid JSON, no Markdown, with this exact shape:
{"clips":[{"start":12.3,"end":42.9,"title":"...","hook":"...","caption":"...","description":"...","hashtags":["#..."],"reason":"...","scores":{"hook":9,"clarity":8,"emotion":8,"share":9,"overall":88}}]}`;
}

function windowUtterances(utts: Utterance[], maxWindows = 5): { utts: Utterance[]; share: number }[] {
  const totalChars = utts.reduce((n, u) => n + u.text.length, 0);
  if (totalChars <= 9500) return [{ utts, share: 1 }];
  const targetWindows = Math.min(maxWindows, Math.ceil(totalChars / 8500));
  const perWindow = Math.ceil(totalChars / targetWindows);
  const windows: Utterance[][] = [];
  let current: Utterance[] = [];
  let size = 0;
  for (const u of utts) {
    current.push(u);
    size += u.text.length;
    if (size >= perWindow * 0.82 && windows.length < targetWindows - 1) {
      windows.push(current);
      // chevauchement d'une phrase pour ne pas couper une idée
      current = [u];
      size = u.text.length;
    }
  }
  if (current.length) windows.push(current);
  return windows.map((w) => ({
    utts: w,
    share: w.reduce((n, u) => n + u.text.length, 0) / Math.max(1, totalChars),
  }));
}

async function callChat(
  env: { AI?: AiBinding },
  model: string,
  messages: { role: string; content: string }[],
  maxTokens: number,
): Promise<string> {
  if (!env.AI) throw new Error("Analyse IA cloud indisponible (aucun modèle configuré).");
  const res = (await env.AI.run(model, {
    messages,
    temperature: 0.45,
    max_tokens: maxTokens,
  })) as Record<string, unknown>;
  const choices = res?.choices as { message?: { content?: unknown } }[] | undefined;
  const content = choices?.[0]?.message?.content ?? res?.response;
  if (typeof content === "string" && content.trim()) return content;
  throw new Error("Réponse vide du modèle d'analyse");
}

async function llmCandidates(
  env: { AI?: AiBinding },
  ctx: AnalyzeContext,
  window: Utterance[],
  want: number,
): Promise<RawCandidate[]> {
  const lines = window
    .map((u) => `[${clock(u.s)}-${clock(u.e)}] (${round(u.s, 1)}-${round(u.e, 1)}s) ${u.text}`)
    .join("\n");
  const userMsg = `Video title: ${ctx.videoTitle || "Untitled"}
Video duration: ${clock(ctx.duration)}
Select up to ${ctx.targetClips ? Math.min(want, Math.max(1, Math.trunc(Number(ctx.targetClips) || want))) : want} strongest viral moments from this excerpt
Duration range: ${ctx.minDur}-${ctx.maxDur} seconds (hard limit)

TRANSCRIPT EXCERPT:
${lines}`;
  const messages = [
    { role: "system", content: systemPrompt(ctx) },
    { role: "user", content: userMsg },
  ];
  const maxTokens = Math.min(4200, 1400 + want * 520);
  let raw: string;
  try {
    raw = await callChat(env, LLM_PRIMARY, messages, maxTokens);
  } catch (e) {
    console.warn("LLM primaire en échec, bascule sur le modèle de secours", (e as Error).message);
    raw = await callChat(env, LLM_FALLBACK, messages, maxTokens);
  }
  let parsed: unknown;
  try {
    parsed = extractJson(raw);
  } catch {
    // Dernière tentative : modèle de secours si le primaire a répondu hors format.
    try {
      raw = await callChat(env, LLM_FALLBACK, messages, maxTokens);
      parsed = extractJson(raw);
    } catch (e2) {
      console.warn("Sortie LLM illisible", String(e2));
      return [];
    }
  }
  const obj = parsed as Record<string, unknown>;
  const arr = Array.isArray(obj?.clips) ? obj.clips : Array.isArray(parsed) ? parsed : [];
  return (arr as RawCandidate[]).filter((c) => c && typeof c === "object");
}

function hashFromText(title: string, _platform: PlatformId): string[] {
  // Anti-slop : hashtags précis gérés par Copyos, jamais de tags de plateforme génériques.
  return hashtagsFromText(title, 5);
}

function cleanHashtags(input: unknown, fallbackSeed: string, platform: PlatformId): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const t = raw
      .trim()
      .replace(/^#+/, "")
      .replace(/[^\p{L}\p{N}_]/gu, "");
    if (!t || t.length > 28) return;
    const tag = `#${t}`;
    if (!out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  };
  if (Array.isArray(input)) {
    for (const item of input) if (typeof item === "string") add(item);
  } else if (typeof input === "string") {
    for (const item of input.split(/[\s,]+/)) add(item);
  }
  if (out.length < 4) {
    for (const tag of hashFromText(fallbackSeed, platform)) add(tag);
  }
  return out.slice(0, 6);
}

function cleanLlmHashtags(input: unknown, fallbackSeed: string, platform: PlatformId): string[] {
  const topic = cleanTopicHashtags(input, 5);
  if (topic.length >= 3) return topic;
  for (const tag of cleanTopicHashtags(hashFromText(fallbackSeed, platform), 5)) {
    if (topic.length >= 5) break;
    if (!topic.some((t) => t.toLowerCase() === tag.toLowerCase())) topic.push(tag);
  }
  return topic.slice(0, 5);
}

function cleanLine(v: unknown, maxLen: number): string {
  let s = typeof v === "string" ? stripAiTells(normalizeFrSpacing(v)) : "";
  s = s.replace(/^["'«»“”]+|["'«»“”]+$/g, "").trim();
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen - 1);
    const sp = cut.lastIndexOf(" ");
    s = (sp > maxLen * 0.6 ? cut.slice(0, sp) : cut).trim() + "…";
  }
  return s;
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : fallback;
}

function utteranceText(utts: Utterance[], s: number, e: number): string {
  return utts
    .filter((u) => u.e > s + 0.05 && u.s < e - 0.05)
    .map((u) => u.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function firstSentence(text: string, maxLen: number): string {
  const clean = normalizeFrSpacing(text).replace(/^[\s\-–—]+/, "").trim();
  const m = clean.match(/^.+?[.!?…](\s|$)/);
  let s = m ? m[0].trim() : clean;
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen - 1);
    const sp = cut.lastIndexOf(" ");
    s = (sp > maxLen * 0.55 ? cut.slice(0, sp) : cut).trim() + "…";
  }
  return s;
}

function openingText(utts: Utterance[], s: number, windowSec = 3.2): string {
  const rows = utts.filter((u) => u.e > s && u.s < s + windowSec);
  return rows.map((u) => u.text).join(" ").trim() || utteranceText(utts, s, s + 4);
}

/** Ajustement de score "hook-first" (adapté d'AutoClip, MIT). */
function hookAdjustment(opening: string): number {
  if (!opening) return 0;
  let delta = 0;
  const strong = STRONG_HOOK_RE.test(opening) ? 1 : 0;
  if (strong) delta += 4;
  if (NUMERIC_RE.test(opening)) delta += 2;
  const weak = WEAK_START_RE.test(opening);
  if (weak && !strong) delta -= 6;
  else if (weak) delta -= 2;
  return clamp(delta, -6, 6);
}

/** Mots porteurs (argent, mindset, erreurs…) : richesse sémantique d'un passage. */
const VIRAL_WORDS_RE =
  /\b(?:argent|money|millions?|milliard|billion|r[eé]ussir|r[eé]ussite|focus|confiance|peur|[eé]chec|erreur|mistake|secret|m[eé]thode|habitude|discipline|libert[eé]|business|clients?|vente|vendre|mental|mindset|objectif|r[eê]ve|travail|changer|attention|libert[eé] financi[eè]re|gagner|perdre|r[eé]sultat|destin|potentiel|temps|vie)\b/gi;
const PATTERN_HOOK_RE =
  /\b(?:si tu|si vous|quand tu|quand vous|il faut|tu dois|vous devez|arr[eê]te|arrete|supprime|[eé]vite|evite|la v[eé]rit[eé]|la verite|le secret|personne ne|tout le monde|voici pourquoi|la plus grande erreur|le probl[eè]me c'est|la raison pour laquelle)\b/i;
const FILLER_RE = /\b(?:euh+|hum+|hmm+|bah|ben|genre|en fait|tu vois|voil[aà])\b/gi;
/** Contre-pied / interpellation : « C pas le milliardaire qui… », « les gens qui te critiquent… ». */
const CALLOUT_RE =
  /\b(?:c(?:'|’)?est pas|ce n(?:'|’)?est pas|c pas|c n(?:'|’)?est pas|les gens qui|personne ne|la v[eé]rit[eé]|le secret|la plus grande erreur)\b/i;

/**
 * Score 0–100 d'un clip extractif : accroche forte (question, interpellation directe, chiffre,
 * promesse), phrase complète propre, durée idéale et mots porteurs. Les hésitations et les
 * ouvertures faibles font baisser la note : sous le seuil qualité (70 par défaut), le clip n'est pas retenu en campagne.
 */
function scoreExtractive(
  text: string,
  opening: string,
  labels: { title: string; hook: string },
  durSec: number,
): { score: number; scores: Required<ClipScores> } {
  let score = 56;
  const firstWin = opening || labels.hook;
  const hay = `${firstWin} ${labels.hook} ${labels.title}`;
  // Accroche forte (règles AutoClip + motifs français).
  const strong = STRONG_HOOK_RE.test(firstWin) || STRONG_HOOK_RE.test(labels.hook);
  if (strong) score += 9;
  if (/[?？]/.test(labels.hook) || /[?？]/.test(opening)) score += 6;
  if (NUMERIC_RE.test(text) || NUMERIC_RE.test(firstWin)) score += 6;
  if (/\b(?:tu|vous|toi|ton|ta|tes|votre|vos)\b/i.test(firstWin)) score += 5;
  if (PATTERN_HOOK_RE.test(hay)) score += 6;
  if (CALLOUT_RE.test(firstWin) || CALLOUT_RE.test(labels.hook)) score += 4;
  // Accroche travaillée par la recherche (« {créateur} montre/explique comment… »).
  if (/\b(?:montre|explique|r[ée]v[èe]le)\s+comment\b/i.test(labels.hook)) score += 4;
  if (/\b(?:pas|jamais|rien|personne|aucun)\b/i.test(firstWin)) score += 3;
  // Accroche complète, capitalisée et ponctuée (jamais un fragment ni une coupe « … »).
  const cleanHook = /^[A-ZÀ-Ý]/.test(labels.hook) && /[.!?]$/.test(labels.hook) && !labels.hook.includes("…");
  if (cleanHook) score += 5;
  if (labels.hook.length >= 20 && labels.hook.length <= 62) score += 3;
  // Durée : zone idéale 18–48 s.
  if (durSec >= 18 && durSec <= 48) score += 3;
  else if (durSec < 12 || durSec > 58) score -= 5;
  // Richesse : plusieurs phrases complètes, mots porteurs distincts.
  const sentences = text.split(/[.!?…]+/).filter((x) => x.trim().split(/\s+/).length >= 3).length;
  if (sentences >= 3) score += 2;
  else if (sentences <= 1) score -= 3;
  const viral = new Set((text.match(VIRAL_WORDS_RE) || []).map((w) => w.toLowerCase()));
  if (viral.size >= 3) score += 6;
  else if (viral.size === 2) score += 4;
  else if (viral.size === 1) score += 2;
  // Ouverture faible (bon, ben, salut à tous…) et hésitations : pénalité.
  if (WEAK_START_RE.test(opening)) score -= 6;
  const fillers = (text.match(FILLER_RE) || []).length;
  if (fillers >= 3) score -= 4;
  else if (fillers >= 1) score -= 1;
  const sc = clamp(Math.round(score), 0, 99);
  const hook = clamp(Math.round(sc / 10), 1, 10);
  const clarity = clamp(Math.round(6 + (cleanHook ? 2 : 0) + (sentences >= 2 ? 1 : 0) - (fillers >= 3 ? 2 : 0)), 1, 10);
  const emotion = clamp(hook - 1, 1, 10);
  return { score: sc, scores: { hook, clarity, emotion, share: hook, overall: sc } };
}

function snapStart(t: number, utts: Utterance[]): number {
  let best = utts[0]?.s ?? 0;
  let bestD = Infinity;
  for (const u of utts) {
    const d = Math.abs(u.s - t);
    if (d < bestD) {
      bestD = d;
      best = u.s;
    }
  }
  return bestD <= 8 ? best : Math.max(0, t);
}

function snapEnd(t: number, utts: Utterance[]): number {
  let best = utts[utts.length - 1]?.e ?? t;
  let bestD = Infinity;
  for (const u of utts) {
    const d = Math.abs(u.e - t);
    if (d < bestD) {
      bestD = d;
      best = u.e;
    }
  }
  return bestD <= 8 ? best : Math.max(0, t);
}

function fitClipTiming(
  rawStart: number,
  rawEnd: number,
  utts: Utterance[],
  total: number,
  minDur: number,
  maxDur: number,
): { s: number; e: number } | null {
  if (!utts.length) return null;
  let s = clamp(snapStart(rawStart, utts), 0, Math.max(0, total - 6));
  let e = clamp(snapEnd(rawEnd, utts), 0, total);
  if (!(e > s)) e = clamp(s + Math.min(maxDur, Math.max(minDur, 20)), 0, total);

  // Ouverture faible : on saute la première phrase si c'est un filler court.
  const first = utts.find((u) => Math.abs(u.s - s) < 0.05);
  const next = utts.find((u) => first && u.s >= first.e - 0.05);
  if (first && next && WEAK_START_RE.test(first.text) && first.e - first.s < 3.2 && e - next.s >= Math.min(minDur, 12)) {
    s = next.s;
  }

  // Étend si trop court (bornes de phrases).
  const uttEnds = utts.map((u) => u.e).filter((x) => x > s + 2).sort((a, b) => a - b);
  const uttStarts = utts.map((u) => u.s).filter((x) => x < e - 2).sort((a, b) => b - a);
  if (e - s < minDur) {
    const okEnd = uttEnds.find((x) => x - s >= minDur && x - s <= maxDur);
    if (okEnd) e = okEnd;
    else {
      const nextEnd = uttEnds.find((x) => x - s >= minDur);
      if (nextEnd && nextEnd - s <= maxDur + 6) e = Math.min(total, nextEnd);
      else e = Math.min(total, s + minDur);
    }
    if (e - s < minDur) {
      const okStart = uttStarts.find((x) => e - x >= minDur && e - x <= maxDur);
      if (okStart !== undefined) s = okStart;
      else s = Math.max(0, e - minDur);
    }
  }

  // Coupe si trop long (on préfère finir sur une fin de phrase).
  if (e - s > maxDur) {
    const okEnd = uttEnds.filter((x) => x - s <= maxDur && x - s >= minDur).pop();
    e = okEnd ?? Math.min(total, s + maxDur);
  }
  s = round(clamp(s, 0, total), 2);
  e = round(clamp(e, 0, total), 2);
  if (e - s < 8) return null;
  return { s, e };
}

interface WorkingClip extends AnalyzedClip {
  _rawScore: number;
}

function materialize(
  raw: RawCandidate,
  timing: { s: number; e: number },
  utts: Utterance[],
  ctx: AnalyzeContext,
): WorkingClip | null {
  const opening = openingText(utts, timing.s);
  const bodyText = utteranceText(utts, timing.s, timing.e);
  if (!bodyText) return null;

  const rawScores = (raw.scores && typeof raw.scores === "object" ? raw.scores : {}) as Record<string, unknown>;
  const hook = clamp(Math.round(num(rawScores.hook, 7)), 0, 10);
  const clarity = clamp(Math.round(num(rawScores.clarity, 7)), 0,10);
  const emotion = clamp(Math.round(num(rawScores.emotion, 6)), 0, 10);
  const share = clamp(Math.round(num(rawScores.share, 7)), 0, 10);
  const llmOverall = num(rawScores.overall, (hook + clarity + emotion + share) * 2.5);
  const adj = hookAdjustment(opening);
  const overall = clamp(Math.round(llmOverall + adj), 35, 99);

  // La « quotation » est retirée : plus de champ citation généré ni affiché.
  const quote = "";
  let title = polishTitle(cleanLine(raw.title, 76), 60);
  if (!title) title = polishTitle(firstSentence(opening || bodyText, 58), 60);
  let hookLine = polishHook(cleanLine(raw.hook, 110), 90);
  if (!hookLine) hookLine = polishHook(firstSentence(opening || bodyText, 55), 90);
  let description = polishProse(cleanLine(raw.description, 240), 220);
  if (!description) description = polishProse(firstSentence(bodyText.slice(opening.length).trim() || bodyText, 180), 220);
  const hashtags = cleanLlmHashtags(raw.hashtags, `${title} ${description} ${bodyText}`, ctx.platform);
  let caption = typeof raw.caption === "string" ? stripAiTells(raw.caption.replace(/\r/g, "")) : "";
  caption = caption
    .split(/\n+/)
    .map((line) => line.replace(/(?:#\S+\s*)+$/g, "").trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 300);
  if (!caption) {
    caption = `${hookLine}\n\n${description}`.trim();
  }
  caption = `${caption}\n\n${hashtags.join(" ")}`.trim();
  let reason = cleanLine(raw.reason, 180);
  if (!reason) reason = "Moment complet avec une idée claire et une chute utile.";

  return {
    idx: 0,
    title,
    hook: hookLine,
    caption,
    description,
    hashtags,
    quote,
    reason,
    startSec: timing.s,
    endSec: timing.e,
    durationSec: round(timing.e - timing.s, 2),
    score: overall,
    scores: { hook, clarity, emotion, share, overall },
    _rawScore: overall,
  };
}

/** Score minimal d'un « passage viral » retenu (pas de nombre imposé : tant qu'il y en a, ça continue). */
const VIRAL_MIN_SCORE = 66;

/**
 * Accroche, titre, description et citation d'un clip extractif : uniquement des phrases complètes
 * (jamais de fragment ni de texte coupé en milieu de phrase).
 */
const HOOK_POWER_RE =
  /\b(secret|erreur|jamais|toujours|argent|peur|r[eê]ve|libert[eé]|million|milliard|gratuit|rapide|facile|meilleur|pire|vrai|v[eé]rit[eé]|probl[eè]me|stop|maintenant|aujourd'hui|personne|tout le monde|why|how|never|always|money|free|best|worst|mistake)\b/i;
const GENERIC_QUESTION_RE = /^(?:tu savais|le savais-tu|savez-vous|et si je te disais|et si on|est-ce que|pourquoi est-ce que|did you know|what if)\b/i;

/** Note d'accroche d'une phrase complète : concrétude, chiffre, mot fort, longueur, proximité du début. */
function hookScore(sentence: string, order: number): number {
  const t = sentence.trim();
  if (t.length < 12) return -10;
  let score = 0;
  const words = t.split(/\s+/).filter(Boolean).length;
  if (t.length >= 20 && t.length <= 60 && words >= 4) score += 4;
  else if (t.length <= 72 && words >= 3) score += 1;
  if (NUMERIC_RE.test(t)) score += 4;
  else if (/\d/.test(t)) score += 2;
  if (HOOK_POWER_RE.test(t)) score += 3;
  if (STRONG_HOOK_RE.test(t) && !GENERIC_QUESTION_RE.test(t)) score += 2;
  if (CALLOUT_RE.test(t)) score += 3;
  if (GENERIC_QUESTION_RE.test(t)) score -= 5;
  else if (/[?？]$/.test(t)) score -= 1;
  if (WEAK_START_RE.test(t)) score -= 6;
  if (order === 0) score += 4;
  else if (order === 1) score += 2;
  else if (order === 2) score += 1;
  return score;
}

/** Note d'idée pour le titre : concrète, courte, distincte de l'accroche. */
function titleScore(sentence: string, hookSrc: string): number {
  const t = sentence.trim();
  if (t.length < 10 || t === hookSrc) return -10;
  let score = 0;
  if (t.length <= 60 && t.length >= 16) score += 4;
  else if (t.length <= 88) score += 1;
  if (NUMERIC_RE.test(t) || /\d/.test(t)) score += 3;
  if (HOOK_POWER_RE.test(t)) score += 2;
  if (STRONG_HOOK_RE.test(t)) score += 2;
  if (WEAK_START_RE.test(t)) score -= 4;
  return score;
}

const LOW_VALUE_OPENING_RE = /^(?:oui|non|ok|voil[àa]|exactement|d'accord|bah|ben|l[àa],?\s+voil[àa]|c'est [çc]a)\b/i;

function extractLabels(slice: Sentence[], startSec: number): { title: string; hook: string; description: string; quote: string } | null {
  const complete = slice.filter((x) => x.kind !== "fragment");
  const near = complete.filter((x) => x.s >= startSec - 0.05 && x.s < startSec + 16);
  const cleaned = (near.length ? near : complete)
    .map((x) => formatSentence(stripSpokenFillers(repairTranscriptText(x.text))))
    .filter((t) => t.length >= 8);
  const valuable = cleaned.filter((t) => !LOW_VALUE_OPENING_RE.test(t));
  const pool = valuable.length ? valuable : cleaned;
  if (!pool.length) return null;
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
  const usable = pool.filter((t) => t.length >= 12 && words(t) >= 3);
  const candidates = usable.length ? usable : pool;
  // Accroche = meilleure phrase complète (concrète, chiffrée, forte) proche du début du clip.
  let hookSrc = candidates[0];
  let bestHook = -Infinity;
  candidates.slice(0, 6).forEach((t, i) => {
    const sc = hookScore(t, i);
    if (sc > bestHook) {
      bestHook = sc;
      hookSrc = t;
    }
  });
  // Titre = meilleure idée concrète distincte de l'accroche.
  let titleSrc = "";
  let bestTitle = -Infinity;
  for (const t of candidates) {
    if (t === hookSrc) continue;
    const sc = titleScore(t, hookSrc);
    if (sc > bestTitle) {
      bestTitle = sc;
      titleSrc = t;
    }
  }
  if (!titleSrc) {
    const medium = candidates.find((t) => t.length <= 88 && t !== hookSrc);
    titleSrc = medium || shortClause(hookSrc, 88);
  }
  // Accroche entière (jamais coupée par « … ») : Copyos la resserre ensuite proprement si besoin.
  const hook = hookSrc.length <= 88 ? hookSrc : shortClause(hookSrc, 88);
  const title = titleSrc.length <= 88 ? titleSrc : shortClause(titleSrc, 88);
  const others = candidates.filter((t) => t !== titleSrc && t !== hookSrc);
  const description = clipSentence(others.length ? others.slice(0, 2).join(" ") : pool[0], 180);
  // La citation (quotation) n'est plus générée ni stockée sur les nouveaux clips.
  return { title, hook, description, quote: "" };
}

/**
 * Phrase trop longue pour l'écran : on garde la première proposition complète
 * (coupe sur une virgule ou un mot de liaison : « C pas le milliardaire | qui va… »).
 */
function shortClause(sentence: string, max: number): string {
  const body = sentence.replace(/[.!?…]+$/, "").trim();
  if (body.length <= max) return formatSentence(body);
  const re = /,\s+|\s+(?:qui|que|qu'|dont|où|parce que|car|mais|donc|alors|et|puis|si|quand|lorsque)\s+/gi;
  const cuts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) cuts.push(m.index);
  for (const cut of cuts) {
    const head = body.slice(0, cut).replace(/[\s,;:]+$/, "").trim();
    if (head.length >= 18 && head.length <= max && head.split(/\s+/).length >= 3) return formatSentence(head);
  }
  return clipSentence(sentence, max);
}

// ---------------------------------------------------------------------------
// Accroche travaillée (recherche dans le clip) : au lieu des premiers mots, on cherche
// le bénéfice / l'action expliquée (« comment augmenter son ROAS », « pour réussir… »)
// et on la formule avec le créateur : « {créateur} montre comment augmenter son ROAS. ».
// ---------------------------------------------------------------------------
const HOOK_PURPOSE_VERB_SRC =
  "(?:augmenter|am[ée]liorer|doubler|tripler|gagner|[ée]conomiser|economiser|r[ée]duire|reduire|[ée]viter|eviter|cr[ée]er|creer|lancer|vendre|convaincre|obtenir|attirer|garder|fid[ée]liser|fideliser|comprendre|ma[îi]triser|maitriser|d[ée]velopper|developper|faire|r[ée]ussir|reussir|passer|sortir|vivre|trouver|choisir|utiliser|construire|b[âa]tir|batir|n[ée]gocier|negocier|g[ée]rer|gerer|soigner|perdre|payer|investir|[ée]pargner|epargner|devenir|changer|prot[ée]ger|proteger|calculer|appliquer|mettre|limiter|[ée]liminer|eliminer|d[ée]marrer|demarrer|monter|reprendre|d[ée]crocher|decrocher)";
const HOOK_PURPOSE_RES = [
  new RegExp(`\\b(?:comment|montre(?:r)?\\s+comment|apprend(?:re)?\\s+[àa]|apprends?\\s+[àa]|aide(?:r)?\\s+[àa])\\s+(${HOOK_PURPOSE_VERB_SRC}\\b[^.!?;\\n]{2,58})`, "i"),
  new RegExp(`\\b(?:pour|afin\\s+d(?:e\\s+|['’])|fa[çc]on\\s+de|mani[èe]re\\s+de|moyen\\s+de|permet(?:tre)?\\s+d(?:e\\s+|['’])|objectif\\s+de)\\s*(${HOOK_PURPOSE_VERB_SRC}\\b[^.!?;\\n]{2,58})`, "i"),
];
// Coupe propre du complément : on s'arrête au premier mot de liaison (jamais « de, son, ton… »
// qui font partie du groupe verbal : « augmenter son ROAS », « gagner de l'argent »).
const PURPOSE_CUT_WORDS = new Set([
  "quand", "lorsque", "si", "parce", "car", "mais", "donc", "afin", "pour", "avec", "sans", "dans", "sur",
  "qui", "que", "qu", "où", "ou", "et", "comme", "surtout", "vraiment", "meme", "même", "depuis", "avant", "après",
  "apres", "pendant", "tandis", "alors", "chez", "vers", "par", "entre", "contre", "selon", "malgré", "malgre",
  // Sujet ou verbe d'une nouvelle proposition : « augmenter son ROAS, il faut… » → on coupe avant.
  "il", "elle", "on", "ils", "elles", "je", "j", "tu", "nous", "vous", "faut", "fallait", "faudra", "qu'il", "qu'elle",
  "qu'on", "c'est", "ca", "ça", "cela",
]);
const PURPOSE_TAIL_WORDS = new Set([
  "et", "mais", "donc", "alors", "parce", "car", "qui", "que", "qu", "pour", "afin", "avec", "sans", "dans", "sur",
  "au", "aux", "à", "a", "de", "d", "du", "des", "le", "la", "les", "un", "une", "en", "si", "quand", "lorsque",
  "comme", "plus", "très", "tres", "bien", "tout", "tous", "toute", "toutes", "ce", "cette", "ces", "son", "sa", "ses",
  "leur", "leurs", "vos", "ton", "ta", "tes", "mon", "ma", "mes", "nos", "notre", "votre",
]);

function cleanPurpose(raw: string, maxLen: number): string {
  const body = String(raw || "")
    .replace(/[’]/g, "'")
    .replace(/[«»"“”]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:de|d')\s+/i, "")
    .replace(/[.,;:!?…]+$/g, "");
  const all = body.split(/\s+/).filter(Boolean);
  const words: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const rawTok = all[i];
    const plain = rawTok.toLowerCase().replace(/[’']/g, "").replace(/^[«"']+|[»"']+$/g, "");
    if (i >= 2 && PURPOSE_CUT_WORDS.has(plain)) break;
    // Virgule, point-virgule ou deux-points : la proposition suivante n'appartient pas au bénéfice.
    const boundary = /[,;:]$/.test(rawTok);
    const cleanTok = rawTok.replace(/[,;:]+$/g, "");
    if (cleanTok) words.push(cleanTok);
    if (boundary || words.length >= 7) break;
  }
  // « le », « la », « les », « de »… en fin de groupe : on retire le mot outil même s'il ne reste
  // que deux mots (« faire le » → « faire »), puis le contrôle final rejette le groupe trop court.
  while (words.length >= 2 && PURPOSE_TAIL_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
  let out = "";
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > maxLen) break;
    out = next;
  }
  return out.replace(/[,;:.\s]+$/g, "").trim();
}

function researchedHook(
  labels: { title: string; hook: string; description: string; quote: string },
  text: string,
  opening: string,
  ctx: AnalyzeContext,
): { hook: string; title?: string } | null {
  const creator = String(ctx.campaign?.brandName || "").replace(/\s+/g, " ").trim().slice(0, 28);
  if (creator.length < 2) return null;
  const hay = formatSentence(normalizeFrSpacing(`${opening} ${text}`));
  if (!hay) return null;
  let purpose = "";
  for (const re of HOOK_PURPOSE_RES) {
    const m = hay.match(re);
    if (!m || !m[1]) continue;
    const candidate = cleanPurpose(m[1], 46);
    if (candidate.split(/\s+/).length >= 2 && candidate.length >= 8) {
      purpose = candidate;
      break;
    }
  }
  if (!purpose) return null;
  // Verbe adapté à la thématique de la marque : pédagogie (« explique comment ») ou démonstration.
  const cat = String(ctx.campaign?.brandCategory || "").toLowerCase();
  const teacher = /(finance|business|[ée]ducation|formation|conseil|podcast|sant[ée]|cuisine|beaut[ée]|voyage)/.test(cat);
  const lead = `${creator} ${teacher ? "explique comment" : "montre comment"} `;
  const maxPurpose = 58 - lead.length - 1;
  if (maxPurpose < 14) return null;
  purpose = cleanPurpose(purpose, maxPurpose);
  if (purpose.length < 8 || purpose.split(/\s+/).length < 2) return null;
  const hook = formatSentence(`${lead}${purpose}`);
  if (hook.length > 60 || hook.includes("…")) return null;
  // Titre distinct de l'accroche (sans point final) : « Comment {bénéfice} ».
  const titleRaw = `Comment ${purpose}`;
  const title = titleRaw.length <= 60 ? `${titleRaw.charAt(0).toUpperCase()}${titleRaw.slice(1)}` : undefined;
  return { hook, title };
}

function makeWorkingClip(
  labels: { title: string; hook: string; description: string; quote: string },
  s: number,
  e: number,
  text: string,
  opening: string,
  ctx: AnalyzeContext,
): WorkingClip {
  // Accroche et titre retravaillés à partir du contenu du clip et de l'identité du créateur.
  const researched = researchedHook(labels, text, opening, ctx);
  const finalLabels = researched
    ? { ...labels, hook: researched.hook, title: researched.title || labels.title }
    : labels;
  const { score: sc, scores } = scoreExtractive(text, opening, finalLabels, e - s);
  // Copyos produit le copy initial en mode strict/extractif : même moteur que le bouton de réécriture.
  const copy = copyosExtractCopy({
    clip: {
      idx: 0,
      title: finalLabels.title,
      hook: finalLabels.hook,
      caption: "",
      description: labels.description,
      quote: text,
      hashtags: [],
      score: sc,
      startSec: s,
      endSec: e,
    },
    project: { platform: ctx.platform, language: ctx.language, title: ctx.videoTitle },
    round: 0,
    transcript: text,
    preferHook: finalLabels.hook,
  });
  const hashtags = copy.hashtags.length ? copy.hashtags : hashFromText(`${finalLabels.title} ${text}`, ctx.platform);
  const description = copy.description || finalLabels.description;
  const finalTitle = researched?.title || copy.title || finalLabels.title;
  const finalHook = (researched ? finalLabels.hook : copy.hook) || finalLabels.hook;
  return {
    idx: 0,
    title: finalTitle,
    hook: finalHook,
    caption: copy.caption || `${finalHook}\n\n${description}\n\n${hashtags.join(" ")}`,
    description,
    hashtags,
    quote: labels.quote,
    reason: copy.reason || `Clip de ${Math.round((e - s) * 10) / 10} s avec une idée complète et une chute claire.`,
    startSec: round(s, 2),
    endSec: round(e, 2),
    durationSec: round(e - s, 2),
    score: sc,
    scores,
    _rawScore: sc,
  };
}

/** Dernier filet extractif : un clip sur la première phrase complète, accroche sur phrase entière. */
function fallbackClip(ctx: AnalyzeContext, sentences: Sentence[], total: number): WorkingClip | null {
  if (!sentences.length || total < 5) return null;
  const start = sentences.find((x) => x.kind !== "fragment") || sentences[0];
  const s = round(clamp(start.s, 0, Math.max(0, total - 5)), 2);
  const dur = Math.min(ctx.maxDur, Math.max(ctx.minDur, total * 0.3));
  let e = Math.min(total, s + dur);
  const endAt = sentences.filter((x) => x.e - s >= 5 && x.e - s <= Math.min(ctx.maxDur, total - s)).pop();
  if (endAt) e = endAt.e;
  e = round(e, 2);
  if (e - s < 5) return null;
  const slice = sentences.filter((x) => x.e > s + 0.05 && x.s < e - 0.05);
  const text = slice.map((x) => x.text).join(" ").trim();
  if (!text) return null;
  const formatted = formatSentence(text);
  const labels = extractLabels(slice, s) || {
    title: shortClause(formatted, 88),
    hook: shortClause(formatted, 60),
    description: clipSentence(formatted, 180),
    quote: "",
  };
  const opening = openingText(ctx.utterances, s);
  return makeWorkingClip(labels, s, e, text, opening, ctx);
}

function heuristicCandidates(ctx: AnalyzeContext, sentences: Sentence[]): WorkingClip[] {
  const utts = ctx.utterances;
  const out: WorkingClip[] = [];
  if (!utts.length) return out;
  const target = (ctx.minDur + ctx.maxDur) / 2;
  const minOk = ctx.minDur * 0.8;
  // Débuts de clip uniquement sur des débuts de phrase autonomes : jamais « la permettait… ».
  const starts = sentences.filter((x) => x.kind !== "fragment");
  if (!starts.length) return out;
  for (let i = 0; i < starts.length && out.length < 400; i++) {
    const s = starts[i].s;
    // Fin : fin de phrase la plus proche de la durée cible, dans les bornes de durée.
    let bestEnd: number | null = null;
    let bestDiff = Infinity;
    let lastE = starts[i].e;
    for (let j = i; j < starts.length; j++) {
      const sj = starts[j];
      if (sj.s - s > ctx.maxDur + 8) break;
      lastE = sj.e;
      const d = sj.e - s;
      if (d < minOk) continue;
      if (d > ctx.maxDur + 8) break;
      const diff = Math.abs(d - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestEnd = sj.e;
      }
      if (d >= target) break;
    }
    let e = bestEnd ?? lastE;
    if (e - s > ctx.maxDur) {
      const ok = starts.slice(i).filter((x) => x.e - s <= ctx.maxDur && x.e - s >= minOk).pop();
      e = ok ? ok.e : Math.min(ctx.duration || e, s + ctx.maxDur);
    }
    if (e - s < minOk) continue;
    const slice = sentences.filter((x) => x.e > s + 0.05 && x.s < e - 0.05);
    if (!slice.length) continue;
    const text = slice.map((x) => x.text).join(" ").trim();
    if (text.split(/\s+/).length < 12) continue;
    const opening = openingText(utts, s);
    const labels = extractLabels(slice, s);
    if (!labels) continue;
    out.push(makeWorkingClip(labels, s, e, text, opening, ctx));
    // Avance d'environ 60 % de la fenêtre pour proposer des moments variés.
    while (i + 1 < starts.length && starts[i + 1].s < s + target * 0.6) i++;
  }
  return out;
}

/** Recale un timing (chemin LLM) sur des débuts et fins de phrases complètes. */
function alignTimingToSentences(
  timing: { s: number; e: number },
  sentences: Sentence[],
  total: number,
  minDur: number,
  maxDur: number,
): { s: number; e: number } {
  if (!sentences.length) return timing;
  let { s, e } = timing;
  const idx = sentences.findIndex((x) => s >= x.s - 0.05 && s < x.e - 0.05);
  if (idx >= 0) {
    const cur = sentences[idx];
    if (cur.kind === "fragment") {
      const next = sentences.slice(idx + 1).find((x) => x.kind !== "fragment");
      if (next && e - next.s >= Math.min(minDur, 8)) s = next.s;
      else if (cur.s > 0 && s - cur.s < 1.5 && e - cur.s <= maxDur) s = cur.s;
    } else if (s - cur.s <= 3.2 && e - cur.s <= maxDur + 2) {
      s = cur.s;
    }
  }
  const endIdx = sentences.findIndex((x) => e > x.s + 0.05 && e <= x.e + 0.3);
  if (endIdx >= 0) e = Math.max(e, sentences[endIdx].e);
  if (e - s < minDur) {
    const nextEnd = sentences.find((x) => x.e > e && x.e - s >= minDur && x.e - s <= maxDur);
    if (nextEnd) e = nextEnd.e;
  }
  e = Math.min(total, e, s + maxDur);
  s = Math.max(0, Math.min(total, s));
  return { s: round(s, 2), e: round(e, 2) };
}

function overlapRatio(a: WorkingClip, b: WorkingClip): number {
  const inter = Math.max(0, Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec));
  const minDur = Math.min(a.durationSec, b.durationSec);
  return minDur > 0 ? inter / minDur : 0;
}

function forbiddenTerms(ctx: AnalyzeContext): string[] {
  return (ctx.campaign?.forbidden || []).map((f) => f.trim().toLowerCase()).filter((f) => f.length >= 3);
}

function violatesForbidden(c: WorkingClip, forbidden: string[]): boolean {
  if (!forbidden.length) return false;
  const hay = `${c.title} ${c.hook} ${c.caption} ${c.description} ${c.quote}`.toLowerCase();
  return forbidden.some((f) => hay.includes(f));
}

/** Sélectionne tous les passages viraux distincts (sans chevauchement) et hors interdictions. */
function pickDistinct(
  candidates: WorkingClip[],
  _ctx: AnalyzeContext,
  forbidden: string[],
  into: WorkingClip[] = [],
  maxOverlap = 0.25,
  minScore = VIRAL_MIN_SCORE,
): WorkingClip[] {
  for (const c of candidates) {
    if (c.score < minScore) continue;
    if (violatesForbidden(c, forbidden)) continue;
    if (into.some((x) => overlapRatio(x, c) > maxOverlap || Math.abs(x.startSec - c.startSec) < 2)) continue;
    into.push(c);
  }
  return into;
}

/** Hashtags imposés par le brief de campagne (prioritaires dans la légende). */
function attachBriefTags(clips: WorkingClip[], ctx: AnalyzeContext): void {
  const briefTags = (ctx.campaign?.tags || []).map((t) => (t.startsWith("#") ? t : `#${t}`)).filter((t) => t.length > 1);
  for (const c of clips) {
    if (!briefTags.length) continue;
    const missing = briefTags.filter((t) => !c.hashtags.some((h) => h.toLowerCase() === t.toLowerCase()));
    if (missing.length) {
      const keep = c.hashtags.filter((h) => !briefTags.some((t) => t.toLowerCase() === h.toLowerCase())).slice(0, Math.max(0, 9 - briefTags.length));
      c.hashtags = Array.from(new Set([...briefTags, ...keep])).slice(0, 10);
      const capMissing = c.hashtags.filter((t) => !c.caption.toLowerCase().includes(t.toLowerCase()));
      if (capMissing.length) c.caption = `${c.caption}\n${capMissing.join(" ")}`.trim().slice(0, 700);
    }
  }
}

/**
 * Bonus de classement fondé sur les études 2026 (viralEvidence.ts) :
 * affirmation directe plutôt que question générique, callout/histoire à la première personne,
 * durée 24-55 s (les clips < 15 s perdent 15-25 % d'engagement), fin sans invitation molle.
 * Appliqué uniquement quand targetClips est demandé, pour ne pas changer le mode « tous les passages ».
 */
function evidenceBonus(c: WorkingClip): number {
  let b = 0;
  const hook = c.hook || "";
  const body = `${c.title} ${c.description} ${c.quote || ""}`;
  if (/[?？]\s*$/.test(hook)) b -= 4;
  if (/^(?:et si|tu savais|vous saviez|est-ce que|pourquoi)\b/i.test(hook)) b -= 2;
  if (/\b(?:je|j'|moi|mon|ma|mes|on|nous|tu|toi|ton|ta|tes|vous)\b/i.test(hook)) b += 2;
  if (/\b(?:pas|jamais|personne|rien|erreur|secret|v[eé]rit[eé]|arr[eê]te|supprime|fais|dois|devez|faut)\b/i.test(hook)) b += 3;
  if (/\d/.test(hook)) b += 1;
  if (/\b(?:en tant que|quand j'[eé]tais|quand j'ai|un jour|moi qui)\b/i.test(hook)) b += 2;
  if (c.durationSec >= 24 && c.durationSec <= 55) b += 4;
  else if (c.durationSec < 15) b -= 5;
  if (/(?:dis[- ]moi en commentaire|dites[- ]moi en commentaire|let me know in the comments|en commentaire si tu es d'accord)\b/i.test(body)) b -= 2;
  return b;
}

function applyEvidenceSelection(clips: WorkingClip[], ctx: AnalyzeContext): WorkingClip[] {
  const target = Math.trunc(Number(ctx.targetClips) || 0);
  if (target <= 0) return clips;
  return [...clips]
    .map((c) => ({ c, rank: c.score + evidenceBonus(c) }))
    .sort((a, b) => b.rank - a.rank || b.c.score - a.c.score || a.c.startSec - b.c.startSec)
    .slice(0, target)
    .map((x) => x.c);
}

function toAnalyzedClips(selected: WorkingClip[], preserveOrder = false): AnalyzedClip[] {
  const sorted = preserveOrder ? [...selected] : [...selected].sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  return sorted.map((c, i) => ({
    idx: i,
    title: c.title,
    hook: c.hook,
    caption: c.caption,
    description: c.description,
    hashtags: c.hashtags,
    quote: c.quote,
    reason: c.reason,
    startSec: c.startSec,
    endSec: c.endSec,
    durationSec: c.durationSec,
    score: c.score,
    scores: c.scores,
  }));
}

/**
 * Campagne stricte : extraction purement déterministe, sans aucune branche LLM.
 * Titre, accroche et légende passent par le moteur extractif Copyos (anti-slop), sans aucun fait inventé ;
 * les hashtags précis viennent de Copyos, puis les tags imposés par le brief sont ajoutés.
 */
function qualityThreshold(ctx: AnalyzeContext): number {
  const qMin = clamp(Math.round(Number(ctx.minScore || 0)), 0, 100);
  return qMin > 0 ? qMin : 0;
}

function extractStrictClips(utts: Utterance[], ctx: AnalyzeContext, total: number, sentences: Sentence[]): AnalyzedClip[] {
  const forbidden = forbiddenTerms(ctx);
  const heur = heuristicCandidates(ctx, sentences);
  heur.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  // Seuil qualité explicite (campagnes) : seuls les clips au-dessus sont retenus, aucun filet sous le seuil.
  const qMin = qualityThreshold(ctx);
  const threshold = qMin > 0 ? qMin : VIRAL_MIN_SCORE;
  // Tous les passages viraux (score ≥ seuil), sans chevauchement : aucun nombre imposé.
  const selected = pickDistinct(heur, ctx, forbidden, [], 0.02, threshold);
  if (qMin <= 0) {
    // Filet de sécurité : aucun passage au-dessus du seuil → on garde le meilleur moment.
    if (!selected.length && heur.length) pickDistinct([heur[0]], ctx, forbidden, selected, 0.02, 35);
    // Dernier filet : une fenêtre extractive sur phrase complète si aucun candidat n'est exploitable.
    if (selected.length === 0) {
      const fb = fallbackClip(ctx, sentences, total);
      if (fb) selected.push(fb);
    }
  }
  attachBriefTags(selected, ctx);
  const limited = applyEvidenceSelection(selected, ctx);
  return toAnalyzedClips(limited, limited !== selected);
}

export type AnalyzeResult = {
  clips: AnalyzedClip[];
  source: "llm" | "mix" | "heuristique";
  strict: boolean;
  /** Seuil qualité appliqué (null si aucun). */
  minScore: number | null;
};

export async function analyzeClips(env: { AI?: AiBinding }, ctx: AnalyzeContext): Promise<AnalyzeResult> {
  const utts = ctx.utterances.filter((u) => u.e > u.s).sort((a, b) => a.s - b.s);
  if (!utts.length) throw new Error("Transcription vide : aucun texte exploitable.");
  const total = ctx.duration || utts[utts.length - 1].e;
  const qMin = qualityThreshold(ctx);
  const minScore = qMin > 0 ? qMin : null;
  // Phrases complètes reconstruites à partir des mots horodatés Whisper (ou des utterances à défaut).
  const sentences = ctx.words?.length ? buildSentencesFromWords(ctx.words) : buildSentencesFromUtterances(utts);
  // Campagne stricte : chemin dédié 100 % extractif, sans aucun appel LLM.
  const strict = ctx.strict === true || ctx.campaign?.strict === true;
  if (strict) {
    return { clips: extractStrictClips(utts, ctx, total, sentences), source: "heuristique", strict: true, minScore };
  }
  // Aucun modèle cloud configuré (production Vercel sans carte bancaire) : analyse 100 % extractive.
  if (!env.AI) {
    return { clips: extractStrictClips(utts, ctx, total, sentences), source: "heuristique", strict: true, minScore };
  }

  const windows = windowUtterances(utts, 5);
  let llmUsed = 0;
  let llmFailed = 0;
  const pool: WorkingClip[] = [];

  // Appels LLM (en parallèle, bornés).
  const results = await Promise.allSettled(
    windows.map(async (w, wi) => {
      const localCtx: AnalyzeContext = { ...ctx, utterances: w.utts, duration: ctx.duration };
      const wDur = Math.max(1, w.utts[w.utts.length - 1].e - w.utts[0].s);
      const target = Math.max(12, (ctx.minDur + ctx.maxDur) / 2);
      const want = clamp(Math.ceil((wDur / target) * w.share) + 1, 2, 8);
      const raw = await llmCandidates(env, localCtx, w.utts, want);
      return raw.map((r) => ({ raw: r, w, wi }));
    }),
  );

  results.forEach((res, i) => {
    if (res.status !== "fulfilled") {
      llmFailed++;
      console.warn(`Fenêtre ${i} en échec`, String(res.reason));
      return;
    }
    const w = windows[res.value[0]?.wi ?? i];
    for (const { raw } of res.value) {
      const rawStart = num(raw.start, NaN);
      const rawEnd = num(raw.end, NaN);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
      let timing = fitClipTiming(rawStart, rawEnd, w.utts, total, ctx.minDur, ctx.maxDur);
      if (!timing) continue;
      // Vérifie que le timing reste dans la fenêtre analysée (sinon l'ajuste).
      const wStart = w.utts[0].s;
      const wEnd = w.utts[w.utts.length - 1].e;
      if (timing.s < wStart - 1) timing = fitClipTiming(wStart, timing.e, w.utts, total, ctx.minDur, ctx.maxDur) || timing;
      if (timing.e > wEnd + 1) timing = fitClipTiming(timing.s, wEnd, w.utts, total, ctx.minDur, ctx.maxDur) || timing;
      // Accroche : le clip démarre et finit sur des phrases complètes.
      timing = alignTimingToSentences(timing, sentences, total, ctx.minDur, ctx.maxDur);
      const clip = materialize(raw, timing, utts, ctx);
      if (clip) {
        pool.push(clip);
        llmUsed++;
      }
    }
  });

  // Interdictions du brief : un clip qui les mentionne est écarté.
  const forbidden = forbiddenTerms(ctx);
  const allowedPool = pool.filter((c) => !violatesForbidden(c, forbidden));
  allowedPool.sort((a, b) => b.score - a.score || a.startSec - b.startSec);

  // Tous les passages viraux, complétés par l'heuristique si besoin (aucun nombre imposé).
  const threshold = qMin > 0 ? qMin : VIRAL_MIN_SCORE;
  const selected = pickDistinct(allowedPool, ctx, forbidden, [], 0.25, threshold);
  const heur = heuristicCandidates(ctx, sentences);
  heur.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  pickDistinct(heur, ctx, forbidden, selected, 0.25, threshold);
  if (qMin <= 0) {
    if (!selected.length && allowedPool.length) selected.push(allowedPool[0]);
    if (!selected.length && heur.length) pickDistinct([heur[0]], ctx, forbidden, selected, 0.25, 35);
    if (!selected.length) {
      const fb = fallbackClip(ctx, sentences, total);
      if (fb) selected.push(fb);
    }
  }

  attachBriefTags(selected, ctx);
  const limited = applyEvidenceSelection(selected, ctx);
  const clips = toAnalyzedClips(limited, limited !== selected);
  const source: "llm" | "mix" | "heuristique" =
    llmUsed === 0 ? "heuristique" : llmFailed > 0 || pool.length < clips.length ? "mix" : "llm";
  return { clips, source, strict, minScore };
}
