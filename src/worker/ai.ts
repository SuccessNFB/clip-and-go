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
  /** Campagne stricte : analyse 100 % extractive, aucun appel LLM. */
  strict?: boolean;
}

export interface AnalyzeContext {
  utterances: Utterance[];
  duration: number;
  clipCount: number;
  minDur: number;
  maxDur: number;
  platform: PlatformId;
  language: string;
  videoTitle: string;
  campaign?: CampaignContext | null;
  /** Force le mode strict (aucun appel LLM) même sans campagne. */
  strict?: boolean;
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

const PLATFORM_HASHTAGS: Record<PlatformId, string[]> = {
  tiktok: ["#pourtoi", "#fyp", "#tiktok"],
  reels: ["#reels", "#instagram", "#viral"],
  shorts: ["#shorts", "#youtube", "#viral"],
};

const PLATFORM_GUIDE: Record<PlatformId, string> = {
  tiktok:
    "TikTok: caption très courte et directe (1 à 2 lignes), ton parlé, question ou provocation légère, 4 à 6 hashtags dont #pourtoi ou #fyp.",
  reels:
    "Instagram Reels: caption aérée (2 à 3 lignes courtes), promesse de valeur claire, appel à commenter ou enregistrer, 4 à 6 hashtags pertinents.",
  shorts:
    "YouTube Shorts: titre riche en mots-clés recherchés, caption qui reprend la promesse, 3 à 5 hashtags dont #shorts.",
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
  return `You are the editorial director of an elite short-form clipping studio (TikTok, Instagram Reels, YouTube Shorts). Your job: find the moments in a long video that have the HIGHEST viral potential, then write the packaging around them.

You receive a timestamped transcript. Each line looks like: [start-end] spoken text (times in seconds).

SELECTION RULES (non-negotiable):
1. Each clip must be SELF-CONTAINED. A viewer with zero context must understand it.
2. Start exactly on the first word of a strong hook. Never open on filler or throat-clearing (so, um, well, okay, hello everyone, welcome back, bon, alors, du coup, voilà, aujourd'hui on va...). Prefer an opening with: a bold claim, a question, a surprising number, a contradiction ("most people think..."), a story opening or a clear promise.
3. End right after the payoff, punchline, conclusion or call to action. Never stop mid-idea.
4. Use the line boundaries from the transcript. start/end are in seconds. Keep duration between ${ctx.minDur} and ${ctx.maxDur} seconds — strictly.
5. Choose ${ctx.clipCount} DISTINCT moments. No overlap between clips.
6. Ranking priority: (a) hook strength in the first 3 seconds, (b) emotional or surprising value, (c) clarity and completeness, (d) shareability / relatability, (e) concrete payoff (number, tip, result, story, lesson).
7. Never invent facts, numbers or quotes. Everything must come from the transcript.

PACKAGING RULES:
- Write title, hook, caption, description, hashtags and reason ${langName(ctx.language)}.
- title: scroll-stopping headline, max 60 characters, no hashtags, no quotes, no clickbait lie.
- hook: the short on-screen opening line (max 55 characters) that teases the payoff of the clip without lying.
- caption: ready-to-post caption. ${PLATFORM_GUIDE[ctx.platform]} Max 300 characters. Include 4 to 6 hashtags at the end.
- description: 1 to 2 sentences summarizing the clip.
- hashtags: 4 to 6 relevant hashtags, mix of broad and niche, each starting with #.
- quote: the most important exact sentence from the transcript (verbatim, short).
- scores: integers. hook, clarity, emotion, share from 0 to 10; overall from 0 to 100. Calibrate: 85+ only for truly outstanding moments, 70-84 good, below 70 weak.
- reason: one short sentence ${langName(ctx.language)} explaining why this clip can perform.${campaignPrompt(ctx.campaign)}

Return ONLY valid JSON, no Markdown, with this exact shape:
{"clips":[{"start":12.3,"end":42.9,"title":"...","hook":"...","caption":"...","description":"...","hashtags":["#..."],"quote":"...","reason":"...","scores":{"hook":9,"clarity":8,"emotion":8,"share":9,"overall":88}}]}`;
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
Platform: ${ctx.platform}
Requested clips from this excerpt: ${want}
Duration range: ${ctx.minDur}-${ctx.maxDur} seconds (hard limit)

TRANSCRIPT EXCERPT:
${lines}`;
  const messages = [
    { role: "system", content: systemPrompt({ ...ctx, clipCount: want }) },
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

function hashFromText(title: string, platform: PlatformId): string[] {
  const stop = new Set([
    "the","and","for","with","that","this","from","your","you","are","was","were","have","has","not","but","all","can","will","how","why","what","when","who","its","it's","dans","pour","avec","les","des","une","vous","nous","mais","pas","que","qui","sur","par","plus","sans","est","sont","cette","comme","tout","tous","faire","être","avoir","d'un","d'une","au","aux","du","de","la","le","et","en","à","a","un","ce","ces","ses","son","sa","leur","leurs","donc","alors","voici","voilà","clip","clips",
  ]);
  const words = title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
  const uniq = Array.from(new Set(words)).slice(0, 2);
  return [...PLATFORM_HASHTAGS[platform], ...uniq.map((w) => `#${w}`)].slice(0, 5);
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

function cleanLine(v: unknown, maxLen: number): string {
  let s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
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
  const clean = text.replace(/^[\s\-–—]+/, "").trim();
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

  const quote = cleanLine(raw.quote, 180) || firstSentence(bodyText, 140);
  let title = cleanLine(raw.title, 62);
  if (!title) title = firstSentence(opening || bodyText, 58);
  let hookLine = cleanLine(raw.hook, 58);
  if (!hookLine) hookLine = firstSentence(opening || bodyText, 55);
  let description = cleanLine(raw.description, 220);
  if (!description) description = firstSentence(bodyText.slice(opening.length).trim() || bodyText, 180);
  const hashtags = cleanHashtags(raw.hashtags, `${title} ${description}`, ctx.platform);
  let caption = typeof raw.caption === "string" ? raw.caption.replace(/\r/g, "").trim() : "";
  caption = caption.replace(/\n{3,}/g, "\n\n").slice(0, 420);
  if (!caption) {
    caption = `${hookLine}\n\n${description}\n\n${hashtags.join(" ")}`.trim();
  } else if (!hashtags.some((h) => caption.toLowerCase().includes(h.toLowerCase()))) {
    caption = `${caption}\n\n${hashtags.join(" ")}`.trim();
  }
  let reason = cleanLine(raw.reason, 180);
  if (!reason) reason = "Moment fort choisi pour son accroche et sa valeur perçue.";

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

function heuristicCandidates(ctx: AnalyzeContext, need: number): WorkingClip[] {
  const utts = ctx.utterances;
  const out: WorkingClip[] = [];
  if (!utts.length) return out;
  const target = (ctx.minDur + ctx.maxDur) / 2;
  for (let i = 0; i < utts.length && out.length < need * 3; i++) {
    const s = utts[i].s;
    // Cherche la fin de phrase la plus proche de la durée cible.
    let bestJ = i;
    let bestDiff = Infinity;
    for (let j = i; j < utts.length; j++) {
      const d = utts[j].e - s;
      if (d < ctx.minDur) continue;
      if (d > ctx.maxDur + 8) break;
      const diff = Math.abs(d - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestJ = j;
      }
      if (d >= target) break;
    }
    const e = utts[bestJ].e;
    if (e - s < ctx.minDur * 0.8) continue;
    const text = utts.slice(i, bestJ + 1).map((u) => u.text).join(" ").trim();
    const opening = openingText(utts, s);
    if (text.split(/\s+/).length < 12) continue;
    let score = 62 + hookAdjustment(opening) * 2;
    if (/[!?…]/.test(opening)) score += 2;
    if (/\b(tip|astuce|method|méthode|secret|erreur|mistake|argent|money|client|view|vue)\b/i.test(text)) score += 4;
    const first = firstSentence(opening, 58);
    const title = first.length >= 18 ? first : firstSentence(text, 58);
    const description = firstSentence(text.slice(opening.length).trim() || text, 170);
    const hashtags = hashFromText(`${title} ${text}`, ctx.platform);
    const sc = clamp(Math.round(score), 40, 90);
    const hook = clamp(Math.round(sc / 10), 3, 9);
    out.push({
      idx: 0,
      title,
      hook: firstSentence(opening, 55),
      caption: `${firstSentence(opening, 90)}\n\n${description}\n\n${hashtags.join(" ")}`,
      description,
      hashtags,
      quote: firstSentence(text, 150),
      reason: "Sélection automatique : accroche, chiffres ou question forte dans les premières secondes.",
      startSec: round(s, 2),
      endSec: round(e, 2),
      durationSec: round(e - s, 2),
      score: sc,
      scores: { hook, clarity: 7, emotion: clamp(hook - 1, 3, 9), share: hook, overall: sc },
      _rawScore: sc,
    });
    // Avance d'environ 60 % de la fenêtre pour proposer des moments variés.
    while (i + 1 < utts.length && utts[i + 1].s < s + target * 0.6) i++;
  }
  return out;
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

/** Sélectionne des clips distincts (sans chevauchement) et hors interdictions, en complétant `into`. */
function pickDistinct(candidates: WorkingClip[], ctx: AnalyzeContext, forbidden: string[], into: WorkingClip[] = [], maxOverlap = 0.25): WorkingClip[] {
  for (const c of candidates) {
    if (into.length >= ctx.clipCount) break;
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

function toAnalyzedClips(selected: WorkingClip[], ctx: AnalyzeContext): AnalyzedClip[] {
  const sorted = [...selected].sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  return sorted.slice(0, ctx.clipCount).map((c, i) => ({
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
 * Titre, accroche, citation et texte de légende sont des phrases mot pour mot de la transcription ;
 * seuls les hashtags sont complétés (brief, mots du texte, plateforme).
 */
/**
 * Complète la sélection avec des fenêtres extractives dans les zones libres (sans chevauchement),
 * pour utiliser la durée disponible jusqu'au nombre de clips demandé.
 */
function fillGaps(utts: Utterance[], ctx: AnalyzeContext, forbidden: string[], selected: WorkingClip[], total: number): void {
  if (selected.length >= ctx.clipCount) return;
  const target = (ctx.minDur + ctx.maxDur) / 2;
  const minLen = Math.max(5, ctx.minDur * 0.8);
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const c of [...selected].sort((a, b) => a.startSec - b.startSec)) {
    if (c.startSec - cursor >= minLen) gaps.push([cursor, c.startSec]);
    cursor = Math.max(cursor, c.endSec);
  }
  if (total - cursor >= minLen) gaps.push([cursor, total]);
  for (const [gs, ge] of gaps) {
    let s = gs;
    while (selected.length < ctx.clipCount && ge - s >= minLen) {
      const remaining = ge - s;
      const want = remaining <= ctx.maxDur ? remaining : Math.max(ctx.minDur, target);
      let end = NaN;
      let bestDiff = Infinity;
      for (const u of utts) {
        if (u.e <= s + minLen * 0.5) continue;
        if (u.s > s + ctx.maxDur + 0.5) break;
        const d = u.e - s;
        if (d > ctx.maxDur + 0.5) break;
        const diff = Math.abs(d - want);
        if (diff < bestDiff) {
          bestDiff = diff;
          end = u.e;
        }
      }
      if (!Number.isFinite(end) || end - s < minLen || end - s > ctx.maxDur + 0.5) break;
      const c = materialize({}, { s: round(s, 2), e: round(Math.min(ge, end), 2) }, utts, ctx);
      if (c && !violatesForbidden(c, forbidden) && !selected.some((x) => overlapRatio(x, c) > 0.25)) {
        selected.push(c);
      }
      s = Math.max(end + 0.01, s + 1);
    }
  }
}

function extractStrictClips(utts: Utterance[], ctx: AnalyzeContext, total: number): AnalyzedClip[] {
  const forbidden = forbiddenTerms(ctx);
  const heur = heuristicCandidates(ctx, ctx.clipCount);
  heur.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  // En strict, pas de chevauchement : les zones libres sont complétées juste après.
  const selected = pickDistinct(heur, ctx, forbidden, [], 0.02);
  // Complète avec les zones libres de la durée disponible.
  fillGaps(utts, ctx, forbidden, selected, total);
  // Dernier filet de sécurité : fenêtres régulières.
  if (selected.length === 0) {
    const dur = Math.min(ctx.maxDur, Math.max(ctx.minDur, total * 0.3));
    for (let i = 0; i < ctx.clipCount; i++) {
      const s = round((total - dur) * (ctx.clipCount === 1 ? 0 : i / (ctx.clipCount - 1)), 2);
      const e = round(Math.min(total, s + dur), 2);
      if (e - s < 5) break;
      const c = materialize({}, { s, e }, utts, ctx);
      if (c) selected.push(c);
    }
  }
  attachBriefTags(selected, ctx);
  return toAnalyzedClips(selected, ctx);
}

export async function analyzeClips(
  env: { AI?: AiBinding },
  ctx: AnalyzeContext,
): Promise<{ clips: AnalyzedClip[]; source: "llm" | "mix" | "heuristique"; strict: boolean }> {
  const utts = ctx.utterances.filter((u) => u.e > u.s).sort((a, b) => a.s - b.s);
  if (!utts.length) throw new Error("Transcription vide : aucun texte exploitable.");
  const total = ctx.duration || utts[utts.length - 1].e;
  // Campagne stricte : chemin dédié 100 % extractif, sans aucun appel LLM.
  const strict = ctx.strict === true || ctx.campaign?.strict === true;
  if (strict) {
    return { clips: extractStrictClips(utts, ctx, total), source: "heuristique", strict: true };
  }
  // Aucun modèle cloud configuré (production Vercel sans carte bancaire) : analyse 100 % extractive.
  if (!env.AI) {
    return { clips: extractStrictClips(utts, ctx, total), source: "heuristique", strict: true };
  }

  const windows = windowUtterances(utts, 5);
  let llmUsed = 0;
  let llmFailed = 0;
  const pool: WorkingClip[] = [];

  // Appels LLM (en parallèle, bornés).
  const results = await Promise.allSettled(
    windows.map(async (w, wi) => {
      const localCtx: AnalyzeContext = { ...ctx, utterances: w.utts, duration: ctx.duration };
      const want = clamp(Math.ceil(ctx.clipCount * w.share) + (windows.length > 1 ? 1 : 0), 2, 8);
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

  // Complète avec l'heuristique si besoin.
  const selected = pickDistinct(allowedPool, ctx, forbidden);
  if (selected.length < ctx.clipCount) {
    const heur = heuristicCandidates(ctx, ctx.clipCount - selected.length);
    heur.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
    pickDistinct(heur, ctx, forbidden, selected);
  }
  fillGaps(utts, ctx, forbidden, selected, total);

  // Dernier filet de sécurité : fenêtres régulières.
  if (selected.length === 0) {
    const dur = Math.min(ctx.maxDur, Math.max(ctx.minDur, total * 0.3));
    for (let i = 0; i < ctx.clipCount; i++) {
      const s = round((total - dur) * (ctx.clipCount === 1 ? 0 : i / (ctx.clipCount - 1)), 2);
      const e = round(Math.min(total, s + dur), 2);
      if (e - s < 5) break;
      const c = materialize({}, { s, e }, utts, ctx);
      if (c) selected.push(c);
    }
  }

  attachBriefTags(selected, ctx);
  const clips = toAnalyzedClips(selected, ctx);
  const source: "llm" | "mix" | "heuristique" =
    llmUsed === 0 ? "heuristique" : llmFailed > 0 || pool.length < clips.length ? "mix" : "llm";
  return { clips, source, strict };
}
