// server/vercel.ts
import { Readable } from "node:stream";

// src/worker/index.ts
import { Hono } from "hono";

// src/shared/types.ts
var DEFAULT_OPTIONS = {
  captions: true,
  hook: true,
  progress: true,
  watermark: true
};
function isStrictBrief(brief) {
  if (!brief) return false;
  return typeof brief.strict === "boolean" ? brief.strict : brief.voiceover === false;
}
var PLATFORMS = [
  { id: "tiktok", label: "TikTok", ratio: "9:16", hint: "Texte court, hashtags FYP" },
  { id: "reels", label: "Instagram Reels", ratio: "9:16", hint: "Accroche + valeur" },
  { id: "shorts", label: "YouTube Shorts", ratio: "9:16", hint: "Titre optimis\xE9 recherche" }
];
var STYLES = [
  {
    id: "neon",
    name: "Neon Punch",
    description: "Fond noir, accents lime, gros titres. Le style qui claque sur TikTok.",
    accent: "#d4ff3f",
    onAccent: "#08090c",
    bg: "#08090c",
    ink: "#ffffff",
    font: "Anton",
    preview: "NEON PUNCH"
  },
  {
    id: "clean",
    name: "Podcast Clean",
    description: "Cr\xE8me et encre, typographie \xE9ditoriale. Id\xE9al interviews et conseils.",
    accent: "#ff5a36",
    onAccent: "#08090c",
    bg: "#f4ead8",
    ink: "#15130f",
    font: "Anton",
    preview: "PODCAST CLEAN"
  },
  {
    id: "emerald",
    name: "Bold Finance",
    description: "Vert \xE9meraude sur nuit, chiffres et mots-cl\xE9s surlign\xE9s.",
    accent: "#34e3a0",
    onAccent: "#04140f",
    bg: "#06120f",
    ink: "#ffffff",
    font: "Anton",
    preview: "BOLD FINANCE"
  },
  {
    id: "street",
    name: "Street Energy",
    description: "Orange br\xFBl\xE9, blanc cass\xE9, \xE9nergie brute. Parfait pour le sport et le vlog.",
    accent: "#ff8a1f",
    onAccent: "#120b06",
    bg: "#120b06",
    ink: "#fff6ea",
    font: "Anton",
    preview: "STREET ENERGY"
  },
  {
    id: "terracotta",
    name: "Terre Cuite",
    description: "Cr\xE8me, encre brune et terre cuite : l'\xE9l\xE9gance de CLIP & GO, r\xE9chauff\xE9e d'un ciel bleu.",
    accent: "#d8673a",
    onAccent: "#f6f0e7",
    bg: "#f6f0e7",
    ink: "#2a1a12",
    font: "Anton",
    preview: "TERRE CUITE"
  },
  {
    id: "affiche",
    name: "Affiche Brute",
    description: "Typographie noire et \xE9paisse sur papier cr\xE8me, cadre imprim\xE9 et terre cuite. Un look d'affiche manifeste.",
    accent: "#d8673a",
    onAccent: "#f6f0e7",
    bg: "#f6f0e7",
    ink: "#2a1a12",
    font: "Inter",
    preview: "AFFICHE BRUTE"
  },
  {
    id: "sky",
    name: "Ciel Bleu",
    description: "Bleu ciel et cr\xE8me, cartes douces et lumi\xE8re claire. Parfait pour les formats lifestyle et conseils.",
    accent: "#7fa9cf",
    onAccent: "#12222f",
    bg: "#a9c6e6",
    ink: "#2a1a12",
    font: "Anton",
    preview: "CIEL BLEU"
  },
  {
    id: "cinema",
    name: "Cin\xE9ma Dor\xE9",
    description: "Nuit chaude, touches dor\xE9es, bandes letterbox et typographie espac\xE9e. Pour les r\xE9cits et les ambiances.",
    accent: "#e7c48d",
    onAccent: "#20130c",
    bg: "#140d09",
    ink: "#f7efe2",
    font: "Anton",
    preview: "CINEMA DORE"
  },
  {
    id: "violet",
    name: "Violet \xC9lectrique",
    description: "Halos violets et roses sur nuit profonde, cartes arrondies et \xE9nergie cr\xE9ative.",
    accent: "#b9a3ff",
    onAccent: "#170f2e",
    bg: "#140f24",
    ink: "#ffffff",
    font: "Anton",
    preview: "VIOLET ELECTRIQUE"
  },
  {
    id: "comic",
    name: "Comic Pop",
    description: "Jaune punch, contours noirs \xE9pais et ombres dures : l'\xE9nergie BD qui arr\xEAte le pouce.",
    accent: "#ffd23f",
    onAccent: "#111111",
    bg: "#ffd23f",
    ink: "#111111",
    font: "Inter",
    preview: "COMIC POP"
  }
];
var STYLE_IDS = STYLES.map((s) => s.id);
var DURATIONS = [
  { id: "short", label: "15 \u2013 30 s", min: 15, max: 30 },
  { id: "std", label: "20 \u2013 45 s", min: 20, max: 45 },
  { id: "long", label: "30 \u2013 60 s", min: 30, max: 60 },
  { id: "xl", label: "45 \u2013 75 s", min: 45, max: 75 }
];

// src/worker/util.ts
function nowMs() {
  return Date.now();
}
function newId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}
function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}
function round(n, digits = 2) {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}
function str(v, fallback = "") {
  return typeof v === "string" ? v : fallback;
}
function int(v, fallback, min, max) {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), min, max);
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}
function error(message, status = 400, extra) {
  return json({ error: message, ...extra || {} }, status);
}
function safeJsonParse(raw, fallback) {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b))
  ]);
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const step = 16384;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
function extractJson(text) {
  let t = String(text || "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  t = t.replace(/<\|[^|]*\|>/g, "");
  const first = t.indexOf("{");
  const last = t.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) {
    throw new Error("R\xE9ponse du mod\xE8le sans JSON");
  }
  const slice = t.slice(first, last + 1);
  try {
    return JSON.parse(slice);
  } catch {
    const fixed = slice.replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(fixed);
  }
}

// src/worker/ai.ts
var WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";
var LLM_PRIMARY = "@cf/openai/gpt-oss-120b";
var LLM_FALLBACK = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
async function transcribeAudio(env, bytes, language) {
  const ai = env.AI;
  if (!ai) {
    throw new Error("Transcription cloud indisponible : le runner utilise Whisper local dans la sandbox Vercel.");
  }
  const inputs = {
    audio: toBase64(bytes),
    task: "transcribe",
    vad_filter: true
  };
  const lang = (language || "auto").toLowerCase();
  if (lang && lang !== "auto" && /^[a-z]{2}(-[a-z]{2})?$/i.test(lang)) {
    inputs.language = lang.slice(0, 2);
  }
  let raw;
  let lastErr;
  for (const model of [WHISPER_MODEL, "@cf/openai/whisper"]) {
    try {
      raw = await ai.run(model, inputs);
      if (raw && typeof raw === "object") break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!raw || typeof raw !== "object") {
    throw new Error(`Transcription impossible : ${lastErr?.message || "r\xE9ponse vide"}`);
  }
  const res = raw;
  const payload = res.result && typeof res.result === "object" ? res.result : res;
  const segmentsRaw = Array.isArray(payload.segments) ? payload.segments : [];
  const words = [];
  const segments = [];
  for (const seg of segmentsRaw) {
    const s = Number(seg.start ?? 0);
    const e = Number(seg.end ?? s);
    const text2 = String(seg.text ?? "").trim();
    if (text2) segments.push({ s, e, text: text2 });
    const segWords = Array.isArray(seg.words) ? seg.words : [];
    if (segWords.length) {
      for (const w of segWords) {
        const word = String(w.word ?? w.text ?? "").trim();
        if (!word) continue;
        words.push({ w: word, s: Number(w.start ?? s), e: Number(w.end ?? e) });
      }
    } else if (text2) {
      const parts = text2.split(/\s+/).filter(Boolean);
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
var LANG_NAMES = {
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
  zh: "Chinese"
};
var PLATFORM_HASHTAGS = {
  tiktok: ["#pourtoi", "#fyp", "#tiktok"],
  reels: ["#reels", "#instagram", "#viral"],
  shorts: ["#shorts", "#youtube", "#viral"]
};
var PLATFORM_GUIDE = {
  tiktok: "TikTok: caption tr\xE8s courte et directe (1 \xE0 2 lignes), ton parl\xE9, question ou provocation l\xE9g\xE8re, 4 \xE0 6 hashtags dont #pourtoi ou #fyp.",
  reels: "Instagram Reels: caption a\xE9r\xE9e (2 \xE0 3 lignes courtes), promesse de valeur claire, appel \xE0 commenter ou enregistrer, 4 \xE0 6 hashtags pertinents.",
  shorts: "YouTube Shorts: titre riche en mots-cl\xE9s recherch\xE9s, caption qui reprend la promesse, 3 \xE0 5 hashtags dont #shorts."
};
var STRONG_HOOK_RE = /\b(actually|the truth is|most people think|biggest mistake|here'?s why|the real reason|nobody tells you|secret|never|always|what if|stop\s+\w+ing|the reason|en vrai|la v[eé]rit[eé]|tout le monde pense|la plus grande erreur|voici pourquoi|le secret|personne ne|arr[eê]te|incroyable|gratuit|concr[eè]tement)\b|[?？]/i;
var NUMERIC_RE = /(?:\d+(?:[.,]\d+)?\s*(?:%|x\b|k\b|m\b|million|milliard|billion|ans?\b|years?\b|jours?\b|days?\b|euros?\b|dollars?\b|€|\$))|(?:[$€]\s?\d)/i;
var WEAK_START_RE = /^(?:um+|uh+|ah+|euh+|hum+|hmm+|so|well|okay|ok|yeah|right|bon|ben|bah|alors|du coup|donc|voil[aà]|hello everyone|hey guys|welcome back|salut à tous|bienvenue|aujourd'hui on va|dans cette vidéo|on se retrouve)\b[\s,.:!–-]*/i;
function langName(language) {
  const key = (language || "auto").toLowerCase().slice(0, 2);
  if (language && language !== "auto" && LANG_NAMES[key]) return `in ${LANG_NAMES[key]}`;
  return "in the main language of the transcript";
}
function clock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function campaignPrompt(campaign) {
  if (!campaign) return "";
  const lines = [];
  if (campaign.name) lines.push(`- Project: "${campaign.name}".`);
  if (campaign.notes) lines.push(`- Project brief (follow these instructions for selection, hooks and captions): "${campaign.notes}"`);
  if (campaign.cpm != null && Number.isFinite(Number(campaign.cpm))) {
    lines.push(
      `- Target CPM: ${campaign.cpm} \u20AC per 1000 views. Favor clips with the strongest first-3-second hook and high completion/retention, broad enough for the target geography.`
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
      `- STRICT PROHIBITIONS (never select, mention, promise or imply any of these, and do not write hooks/captions that violate them): ${campaign.forbidden.join(" ; ")}.`
    );
  }
  if (!lines.length) return "";
  return `

CAMPAIGN BRIEF (written by the client in brief.json \u2014 apply it strictly):
${lines.join("\n")}`;
}
function systemPrompt(ctx) {
  return `You are the editorial director of an elite short-form clipping studio (TikTok, Instagram Reels, YouTube Shorts). Your job: find the moments in a long video that have the HIGHEST viral potential, then write the packaging around them.

You receive a timestamped transcript. Each line looks like: [start-end] spoken text (times in seconds).

SELECTION RULES (non-negotiable):
1. Each clip must be SELF-CONTAINED. A viewer with zero context must understand it.
2. Start exactly on the first word of a strong hook. Never open on filler or throat-clearing (so, um, well, okay, hello everyone, welcome back, bon, alors, du coup, voil\xE0, aujourd'hui on va...). Prefer an opening with: a bold claim, a question, a surprising number, a contradiction ("most people think..."), a story opening or a clear promise.
3. End right after the payoff, punchline, conclusion or call to action. Never stop mid-idea.
4. Use the line boundaries from the transcript. start/end are in seconds. Keep duration between ${ctx.minDur} and ${ctx.maxDur} seconds \u2014 strictly.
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
function windowUtterances(utts, maxWindows = 5) {
  const totalChars = utts.reduce((n, u) => n + u.text.length, 0);
  if (totalChars <= 9500) return [{ utts, share: 1 }];
  const targetWindows = Math.min(maxWindows, Math.ceil(totalChars / 8500));
  const perWindow = Math.ceil(totalChars / targetWindows);
  const windows = [];
  let current = [];
  let size = 0;
  for (const u of utts) {
    current.push(u);
    size += u.text.length;
    if (size >= perWindow * 0.82 && windows.length < targetWindows - 1) {
      windows.push(current);
      current = [u];
      size = u.text.length;
    }
  }
  if (current.length) windows.push(current);
  return windows.map((w) => ({
    utts: w,
    share: w.reduce((n, u) => n + u.text.length, 0) / Math.max(1, totalChars)
  }));
}
async function callChat(env, model, messages, maxTokens) {
  if (!env.AI) throw new Error("Analyse IA cloud indisponible (aucun mod\xE8le configur\xE9).");
  const res = await env.AI.run(model, {
    messages,
    temperature: 0.45,
    max_tokens: maxTokens
  });
  const choices = res?.choices;
  const content = choices?.[0]?.message?.content ?? res?.response;
  if (typeof content === "string" && content.trim()) return content;
  throw new Error("R\xE9ponse vide du mod\xE8le d'analyse");
}
async function llmCandidates(env, ctx, window, want) {
  const lines = window.map((u) => `[${clock(u.s)}-${clock(u.e)}] (${round(u.s, 1)}-${round(u.e, 1)}s) ${u.text}`).join("\n");
  const userMsg = `Video title: ${ctx.videoTitle || "Untitled"}
Video duration: ${clock(ctx.duration)}
Platform: ${ctx.platform}
Requested clips from this excerpt: ${want}
Duration range: ${ctx.minDur}-${ctx.maxDur} seconds (hard limit)

TRANSCRIPT EXCERPT:
${lines}`;
  const messages = [
    { role: "system", content: systemPrompt({ ...ctx, clipCount: want }) },
    { role: "user", content: userMsg }
  ];
  const maxTokens = Math.min(4200, 1400 + want * 520);
  let raw;
  try {
    raw = await callChat(env, LLM_PRIMARY, messages, maxTokens);
  } catch (e) {
    console.warn("LLM primaire en \xE9chec, bascule sur le mod\xE8le de secours", e.message);
    raw = await callChat(env, LLM_FALLBACK, messages, maxTokens);
  }
  let parsed;
  try {
    parsed = extractJson(raw);
  } catch {
    try {
      raw = await callChat(env, LLM_FALLBACK, messages, maxTokens);
      parsed = extractJson(raw);
    } catch (e2) {
      console.warn("Sortie LLM illisible", String(e2));
      return [];
    }
  }
  const obj = parsed;
  const arr = Array.isArray(obj?.clips) ? obj.clips : Array.isArray(parsed) ? parsed : [];
  return arr.filter((c) => c && typeof c === "object");
}
function hashFromText(title, platform) {
  const stop = /* @__PURE__ */ new Set([
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "your",
    "you",
    "are",
    "was",
    "were",
    "have",
    "has",
    "not",
    "but",
    "all",
    "can",
    "will",
    "how",
    "why",
    "what",
    "when",
    "who",
    "its",
    "it's",
    "dans",
    "pour",
    "avec",
    "les",
    "des",
    "une",
    "vous",
    "nous",
    "mais",
    "pas",
    "que",
    "qui",
    "sur",
    "par",
    "plus",
    "sans",
    "est",
    "sont",
    "cette",
    "comme",
    "tout",
    "tous",
    "faire",
    "\xEAtre",
    "avoir",
    "d'un",
    "d'une",
    "au",
    "aux",
    "du",
    "de",
    "la",
    "le",
    "et",
    "en",
    "\xE0",
    "a",
    "un",
    "ce",
    "ces",
    "ses",
    "son",
    "sa",
    "leur",
    "leurs",
    "donc",
    "alors",
    "voici",
    "voil\xE0",
    "clip",
    "clips"
  ]);
  const words = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !stop.has(w));
  const uniq = Array.from(new Set(words)).slice(0, 2);
  return [...PLATFORM_HASHTAGS[platform], ...uniq.map((w) => `#${w}`)].slice(0, 5);
}
function cleanHashtags(input, fallbackSeed, platform) {
  const out = [];
  const add = (raw) => {
    const t = raw.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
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
function cleanLine(v, maxLen) {
  let s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  s = s.replace(/^["'«»“”]+|["'«»“”]+$/g, "").trim();
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen - 1);
    const sp = cut.lastIndexOf(" ");
    s = (sp > maxLen * 0.6 ? cut.slice(0, sp) : cut).trim() + "\u2026";
  }
  return s;
}
function num(v, fallback) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : fallback;
}
function utteranceText(utts, s, e) {
  return utts.filter((u) => u.e > s + 0.05 && u.s < e - 0.05).map((u) => u.text).join(" ").replace(/\s+/g, " ").trim();
}
function firstSentence(text, maxLen) {
  const clean = text.replace(/^[\s\-–—]+/, "").trim();
  const m = clean.match(/^.+?[.!?…](\s|$)/);
  let s = m ? m[0].trim() : clean;
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen - 1);
    const sp = cut.lastIndexOf(" ");
    s = (sp > maxLen * 0.55 ? cut.slice(0, sp) : cut).trim() + "\u2026";
  }
  return s;
}
function openingText(utts, s, windowSec = 3.2) {
  const rows = utts.filter((u) => u.e > s && u.s < s + windowSec);
  return rows.map((u) => u.text).join(" ").trim() || utteranceText(utts, s, s + 4);
}
function hookAdjustment(opening) {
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
function snapStart(t, utts) {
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
function snapEnd(t, utts) {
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
function fitClipTiming(rawStart, rawEnd, utts, total, minDur, maxDur) {
  if (!utts.length) return null;
  let s = clamp(snapStart(rawStart, utts), 0, Math.max(0, total - 6));
  let e = clamp(snapEnd(rawEnd, utts), 0, total);
  if (!(e > s)) e = clamp(s + Math.min(maxDur, Math.max(minDur, 20)), 0, total);
  const first = utts.find((u) => Math.abs(u.s - s) < 0.05);
  const next = utts.find((u) => first && u.s >= first.e - 0.05);
  if (first && next && WEAK_START_RE.test(first.text) && first.e - first.s < 3.2 && e - next.s >= Math.min(minDur, 12)) {
    s = next.s;
  }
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
      if (okStart !== void 0) s = okStart;
      else s = Math.max(0, e - minDur);
    }
  }
  if (e - s > maxDur) {
    const okEnd = uttEnds.filter((x) => x - s <= maxDur && x - s >= minDur).pop();
    e = okEnd ?? Math.min(total, s + maxDur);
  }
  s = round(clamp(s, 0, total), 2);
  e = round(clamp(e, 0, total), 2);
  if (e - s < 8) return null;
  return { s, e };
}
function materialize(raw, timing, utts, ctx) {
  const opening = openingText(utts, timing.s);
  const bodyText = utteranceText(utts, timing.s, timing.e);
  if (!bodyText) return null;
  const rawScores = raw.scores && typeof raw.scores === "object" ? raw.scores : {};
  const hook = clamp(Math.round(num(rawScores.hook, 7)), 0, 10);
  const clarity = clamp(Math.round(num(rawScores.clarity, 7)), 0, 10);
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
    caption = `${hookLine}

${description}

${hashtags.join(" ")}`.trim();
  } else if (!hashtags.some((h) => caption.toLowerCase().includes(h.toLowerCase()))) {
    caption = `${caption}

${hashtags.join(" ")}`.trim();
  }
  let reason = cleanLine(raw.reason, 180);
  if (!reason) reason = "Moment fort choisi pour son accroche et sa valeur per\xE7ue.";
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
    _rawScore: overall
  };
}
function heuristicCandidates(ctx, need) {
  const utts = ctx.utterances;
  const out = [];
  if (!utts.length) return out;
  const target = (ctx.minDur + ctx.maxDur) / 2;
  for (let i = 0; i < utts.length && out.length < need * 3; i++) {
    const s = utts[i].s;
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
      caption: `${firstSentence(opening, 90)}

${description}

${hashtags.join(" ")}`,
      description,
      hashtags,
      quote: firstSentence(text, 150),
      reason: "S\xE9lection automatique : accroche, chiffres ou question forte dans les premi\xE8res secondes.",
      startSec: round(s, 2),
      endSec: round(e, 2),
      durationSec: round(e - s, 2),
      score: sc,
      scores: { hook, clarity: 7, emotion: clamp(hook - 1, 3, 9), share: hook, overall: sc },
      _rawScore: sc
    });
    while (i + 1 < utts.length && utts[i + 1].s < s + target * 0.6) i++;
  }
  return out;
}
function overlapRatio(a, b) {
  const inter = Math.max(0, Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec));
  const minDur = Math.min(a.durationSec, b.durationSec);
  return minDur > 0 ? inter / minDur : 0;
}
function forbiddenTerms(ctx) {
  return (ctx.campaign?.forbidden || []).map((f) => f.trim().toLowerCase()).filter((f) => f.length >= 3);
}
function violatesForbidden(c, forbidden) {
  if (!forbidden.length) return false;
  const hay = `${c.title} ${c.hook} ${c.caption} ${c.description} ${c.quote}`.toLowerCase();
  return forbidden.some((f) => hay.includes(f));
}
function pickDistinct(candidates, ctx, forbidden, into = [], maxOverlap = 0.25) {
  for (const c of candidates) {
    if (into.length >= ctx.clipCount) break;
    if (violatesForbidden(c, forbidden)) continue;
    if (into.some((x) => overlapRatio(x, c) > maxOverlap || Math.abs(x.startSec - c.startSec) < 2)) continue;
    into.push(c);
  }
  return into;
}
function attachBriefTags(clips, ctx) {
  const briefTags = (ctx.campaign?.tags || []).map((t) => t.startsWith("#") ? t : `#${t}`).filter((t) => t.length > 1);
  for (const c of clips) {
    if (!briefTags.length) continue;
    const missing = briefTags.filter((t) => !c.hashtags.some((h) => h.toLowerCase() === t.toLowerCase()));
    if (missing.length) {
      const keep = c.hashtags.filter((h) => !briefTags.some((t) => t.toLowerCase() === h.toLowerCase())).slice(0, Math.max(0, 9 - briefTags.length));
      c.hashtags = Array.from(/* @__PURE__ */ new Set([...briefTags, ...keep])).slice(0, 10);
      const capMissing = c.hashtags.filter((t) => !c.caption.toLowerCase().includes(t.toLowerCase()));
      if (capMissing.length) c.caption = `${c.caption}
${capMissing.join(" ")}`.trim().slice(0, 700);
    }
  }
}
function toAnalyzedClips(selected, ctx) {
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
    scores: c.scores
  }));
}
function fillGaps(utts, ctx, forbidden, selected, total) {
  if (selected.length >= ctx.clipCount) return;
  const target = (ctx.minDur + ctx.maxDur) / 2;
  const minLen = Math.max(5, ctx.minDur * 0.8);
  const gaps = [];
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
function extractStrictClips(utts, ctx, total) {
  const forbidden = forbiddenTerms(ctx);
  const heur = heuristicCandidates(ctx, ctx.clipCount);
  heur.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  const selected = pickDistinct(heur, ctx, forbidden, [], 0.02);
  fillGaps(utts, ctx, forbidden, selected, total);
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
async function analyzeClips(env, ctx) {
  const utts = ctx.utterances.filter((u) => u.e > u.s).sort((a, b) => a.s - b.s);
  if (!utts.length) throw new Error("Transcription vide : aucun texte exploitable.");
  const total = ctx.duration || utts[utts.length - 1].e;
  const strict = ctx.strict === true || ctx.campaign?.strict === true;
  if (strict) {
    return { clips: extractStrictClips(utts, ctx, total), source: "heuristique", strict: true };
  }
  if (!env.AI) {
    return { clips: extractStrictClips(utts, ctx, total), source: "heuristique", strict: true };
  }
  const windows = windowUtterances(utts, 5);
  let llmUsed = 0;
  let llmFailed = 0;
  const pool = [];
  const results = await Promise.allSettled(
    windows.map(async (w, wi) => {
      const localCtx = { ...ctx, utterances: w.utts, duration: ctx.duration };
      const want = clamp(Math.ceil(ctx.clipCount * w.share) + (windows.length > 1 ? 1 : 0), 2, 8);
      const raw = await llmCandidates(env, localCtx, w.utts, want);
      return raw.map((r) => ({ raw: r, w, wi }));
    })
  );
  results.forEach((res, i) => {
    if (res.status !== "fulfilled") {
      llmFailed++;
      console.warn(`Fen\xEAtre ${i} en \xE9chec`, String(res.reason));
      return;
    }
    const w = windows[res.value[0]?.wi ?? i];
    for (const { raw } of res.value) {
      const rawStart = num(raw.start, NaN);
      const rawEnd = num(raw.end, NaN);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
      let timing = fitClipTiming(rawStart, rawEnd, w.utts, total, ctx.minDur, ctx.maxDur);
      if (!timing) continue;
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
  const forbidden = forbiddenTerms(ctx);
  const allowedPool = pool.filter((c) => !violatesForbidden(c, forbidden));
  allowedPool.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
  const selected = pickDistinct(allowedPool, ctx, forbidden);
  if (selected.length < ctx.clipCount) {
    const heur = heuristicCandidates(ctx, ctx.clipCount - selected.length);
    heur.sort((a, b) => b.score - a.score || a.startSec - b.startSec);
    pickDistinct(heur, ctx, forbidden, selected);
  }
  fillGaps(utts, ctx, forbidden, selected, total);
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
  const source = llmUsed === 0 ? "heuristique" : llmFailed > 0 || pool.length < clips.length ? "mix" : "llm";
  return { clips, source, strict };
}

// src/worker/agent.ts
function norm(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
function clampInt(n, min, max) {
  return Math.min(max, Math.max(min, Math.round(n)));
}
var STYLE_HINTS = [
  { style: "neon", words: ["neon", "punch", "nerveux", "qui claque"] },
  { style: "clean", words: ["clean", "podcast", "editorial", "minimal", "sobre"] },
  { style: "emerald", words: ["emerald", "finance", "business", "argent", "bourse"] },
  { style: "street", words: ["street", "urbain", "sport", "vlog", "streetwear"] },
  { style: "terracotta", words: ["terracotta", "terre cuite", "signature", "clip and go"] },
  { style: "affiche", words: ["affiche", "manifeste", "poster"] },
  { style: "sky", words: ["sky", "ciel", "bleu", "lifestyle"] },
  { style: "cinema", words: ["cinema", "dore", "film", "storytelling", "recit"] },
  { style: "violet", words: ["violet", "electrique", "creatif"] },
  { style: "comic", words: ["comic", "bd", "manga", "pop"] }
];
var PLATFORM_HINTS = [
  { platform: "reels", words: ["reels", "reel", "instagram", "insta", "ig"] },
  { platform: "shorts", words: ["shorts", "short", "youtube"] },
  { platform: "tiktok", words: ["tiktok", "tik tok", "fyp"] }
];
var NUMBER_WORDS = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10
};
function findStyle(p) {
  for (const h of STYLE_HINTS) if (h.words.some((w) => p.includes(w))) return h.style;
  return null;
}
function findPlatform(p) {
  for (const h of PLATFORM_HINTS) if (h.words.some((w) => p.includes(w))) return h.platform;
  return null;
}
function findClipCount(p) {
  const m = p.match(/(\d{1,2})\s*(?:clips?|extraits?|moments?|capsules?)/);
  if (m) return clampInt(Number(m[1]), 1, 10);
  const w = p.match(/\b(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+(?:clips?|extraits?|moments?|capsules?)/);
  if (w) return clampInt(NUMBER_WORDS[w[1]] ?? 5, 1, 10);
  if (/\b(un|1)\s+seul\s+clip\b/.test(p)) return 1;
  if (/\b(plusieurs|plein de|beaucoup de|max(?:imum)?)\s+clips?\b/.test(p)) return 8;
  return null;
}
function findDurations(p) {
  const range = p.match(/(\d{1,2})\s*(?:s|sec|secondes?)?\s*(?:-|–|—|a|et)\s*(\d{1,2})\s*(?:s|sec|secondes?)\b/);
  if (range) {
    let a = clampInt(Number(range[1]), 10, 90);
    let b = clampInt(Number(range[2]), 12, 120);
    if (b <= a + 4) b = Math.min(120, a + 20);
    return { minDur: a, maxDur: b };
  }
  const single = p.match(/(?:en|de|duree|durent|dure)\s+(\d{1,2})\s*(?:s|sec|secondes?)\b/) || p.match(/^(\d{1,2})\s*(?:s|sec|secondes?)\b/);
  if (single) {
    const d = clampInt(Number(single[1]), 10, 90);
    return { minDur: clampInt(d - 5, 10, 90), maxDur: clampInt(d + 10, 12, 120) };
  }
  if (/\b(courts?|courtes?|brefs?|rapides?)\b/.test(p)) return { minDur: 15, maxDur: 30 };
  if (/\b(longs?|longues?|longues|approfondis?)\b/.test(p)) return { minDur: 30, maxDur: 60 };
  return null;
}
function findLanguage(p) {
  if (/\b(en|version)\s+anglais|\benglish\b|\bENG\b/i.test(p)) return "en";
  if (/\b(en|version)\s+espagnol|\bspanish\b/.test(p)) return "es";
  if (/\b(en|version)\s+francais|\bfrench\b/.test(p)) return "fr";
  return null;
}
function extractProjectName(prompt) {
  const raw = String(prompt || "");
  const patterns = [
    /(?:projet|campagne)\s+(?:nomm[ée]e?|appel[ée]e?|intitul[ée]e?)?\s*[:«"“']?\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- ]{0,48})/i,
    /(?:pour|dans)\s+(?:le\s+|la\s+|mon\s+|ma\s+|un\s+|une\s+)?(?:projet|campagne)\s+(?:nomm[ée]e?|appel[ée]e?|intitul[ée]e?)?\s*[:«"“']?\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- ]{0,48})/i,
    /(?:projet|campagne)\s*[:«"“']\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- &]{0,48})/i
  ];
  const cutWords = /* @__PURE__ */ new Set([
    "avec",
    "pour",
    "et",
    "en",
    "qui",
    "que",
    "sur",
    "dans",
    "style",
    "contenant",
    "contexte",
    "brief",
    "video",
    "videos",
    "clip",
    "clips",
    "tiktok",
    "reels",
    "shorts",
    "youtube",
    "instagram",
    "stp",
    "svp",
    "merci",
    "auto",
    "automatique",
    "viral",
    "viraux",
    "francais",
    "anglais"
  ]);
  for (const re of patterns) {
    const m = raw.match(re);
    if (!m) continue;
    const words = m[1].trim().split(/\s+/);
    const kept = [];
    for (const w of words) {
      if (kept.length && cutWords.has(norm(w))) break;
      kept.push(w);
      if (kept.length >= 6) break;
    }
    const name = kept.join(" ").replace(/[.,;:!?]+$/g, "").trim();
    if (name && !cutWords.has(norm(name)) && norm(name).length >= 2) return name.slice(0, 60);
  }
  return null;
}
function buildAgentPlan(input, campaigns) {
  const prompt = String(input.prompt || "").slice(0, 2e3);
  const p = norm(prompt);
  const auto = input.auto === true;
  const sorted = [...campaigns].sort((a, b) => b.name.length - a.name.length);
  const named = sorted.find((c) => {
    const n = norm(c.name).trim();
    return n.length >= 3 && new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(p);
  });
  const explicitName = extractProjectName(prompt);
  const wantsNew = /\b(?:nouveau|nouvelle)\s+(?:projet|campagne)\b|\b(?:creer|cree|creez)\s+(?:un\s+|une\s+)?(?:nouveau\s+|nouvelle\s+)?(?:projet|campagne)\b|\b(?:depuis zero|de zero)\b/.test(p);
  let action;
  let target = null;
  let createName;
  if (named && !explicitName) {
    action = "existing";
    target = named;
  } else if (explicitName) {
    const match = sorted.find((c) => norm(c.name) === norm(explicitName));
    if (match && !wantsNew) {
      action = "existing";
      target = match;
    } else {
      action = "create";
      createName = explicitName;
    }
  } else if (input.campaignId) {
    const c = campaigns.find((x) => x.id === input.campaignId);
    if (c) {
      action = "existing";
      target = c;
    } else {
      action = "create";
    }
  } else if (wantsNew) {
    action = "create";
  } else if (campaigns.length === 0) {
    action = "create";
  } else if (input.attachToCampaign && campaigns.length === 1) {
    action = "existing";
    target = campaigns[0];
  } else {
    action = "choose";
  }
  const today = /* @__PURE__ */ new Date();
  const defaultName = `Projet ${today.getDate().toString().padStart(2, "0")}/${(today.getMonth() + 1).toString().padStart(2, "0")}`;
  if (action === "create") createName = (createName || defaultName).slice(0, 60);
  if (action === "existing" && target) createName = void 0;
  const style = (STYLES.some((s) => s.id === input.style) && !auto ? input.style : null) || findStyle(p) || "neon";
  const platform = (PLATFORMS.some((x) => x.id === input.platform) && !auto ? input.platform : null) || findPlatform(p) || "tiktok";
  const clipCount = (input.clipCount != null && !auto ? clampInt(Number(input.clipCount), 1, 10) : null) || findClipCount(p) || 5;
  const durs = findDurations(p) || { minDur: 20, maxDur: 45 };
  const minDur = input.minDur != null && !auto ? clampInt(Number(input.minDur), 10, 90) : durs.minDur;
  let maxDur = input.maxDur != null && !auto ? clampInt(Number(input.maxDur), 12, 120) : durs.maxDur;
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  const language = (typeof input.language === "string" && /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(input.language) && !auto ? input.language.toLowerCase() : null) || findLanguage(prompt) || "auto";
  const styleMeta = STYLES.find((s) => s.id === style);
  const platformMeta = PLATFORMS.find((x) => x.id === platform);
  const durationMeta = DURATIONS.find((d) => d.min === minDur && d.max === maxDur);
  const steps = [
    "Lecture du brief",
    "Inspection des vid\xE9os",
    "Transcription Whisper",
    "Rep\xE9rage des meilleurs moments",
    "Montage 4K",
    "Contr\xF4le qualit\xE9"
  ];
  let summary;
  if (action === "existing" && target) {
    summary = `Campagne \xAB ${target.name} \xBB \xB7 ${clipCount} clip${clipCount > 1 ? "s" : ""} ${platformMeta?.label || platform} \xB7 style ${styleMeta?.name || style} \xB7 ${minDur}\u2013${maxDur} s`;
  } else if (action === "create") {
    summary = `Nouveau projet \xAB ${createName} \xBB \xB7 ${clipCount} clip${clipCount > 1 ? "s" : ""} ${platformMeta?.label || platform} \xB7 style ${styleMeta?.name || style} \xB7 ${minDur}\u2013${maxDur} s`;
  } else {
    summary = `Choisissez le projet \xE0 utiliser (ou cr\xE9ez-en un nouveau) \xB7 ${clipCount} clips ${platformMeta?.label || platform} \xB7 style ${styleMeta?.name || style}`;
  }
  summary += auto ? " \xB7 mode auto" : "";
  return {
    action,
    campaignId: target?.id,
    campaignName: target?.name,
    createName,
    candidates: campaigns.slice(0, 12).map((c) => ({ id: c.id, name: c.name, status: c.status })),
    create: {
      name: createName || defaultName,
      style,
      platform,
      clipCount,
      minDur,
      maxDur,
      language,
      strict: true
    },
    style,
    platform,
    clipCount,
    minDur,
    maxDur,
    language,
    auto,
    strict: true,
    engine: "remotion",
    summary,
    steps,
    durationLabel: durationMeta?.label || `${minDur} \u2013 ${maxDur} s`,
    styleName: styleMeta?.name || style,
    platformLabel: platformMeta?.label || platform
  };
}

// src/worker/copy.ts
var STOPWORDS = new Set(
  "le la les un une des du de d au aux a et ou mais donc or ni car que qui quoi dont ou que je tu il elle on nous vous ils elles me te se ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs y en est sont etait etaient ai as a avons avez ont suis es sommes etes pas plus moins tres bien fait faire fais font dit dire dis avec sans pour par sur sous dans entre vers chez comme si tout tous toute toutes autre autres meme aussi alors quand comment pourquoi parce ceci cela ca lui eux je j t n l s c qu c est c'est the to and of in is it that this for you on with as be are was were mais alors voila vraiment juste genre truc chose choses".split(/\s+/)
);
function norm2(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
function cleanText(s) {
  return String(s || "").replace(/\s+/g, " ").replace(/^[\s\-–—•»"“']+/g, "").trim();
}
function splitSentences(text) {
  return cleanText(text).split(/(?<=[.!?…])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 12);
}
function capitalize(s) {
  const t = cleanText(s);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}
function truncateSmart(text, max) {
  const s = cleanText(text);
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:!?-]+$/g, "")}\u2026`;
}
function extractKeywords(text, max = 6) {
  const counts = /* @__PURE__ */ new Map();
  for (const raw of norm2(text).split(/[^a-z0-9']+/)) {
    const w = raw.replace(/^'+|'+$/g, "");
    if (w.length < 4 || STOPWORDS.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, max).map(([w]) => w);
}
function hashtag(word) {
  const w = norm2(word).replace(/[^a-z0-9]/g, "");
  return w.length >= 3 ? `#${w}` : "";
}
var PLATFORM_TAGS = {
  tiktok: ["#fyp", "#pourtoi", "#tiktokfrance"],
  reels: ["#reels", "#reelsfrance", "#instagram"],
  shorts: ["#shorts", "#youtubeshorts", "#youtube"]
};
var PLATFORM_CTA = {
  tiktok: [
    "Regarde jusqu'au bout \u{1F440} Dis-moi en commentaire si tu es d'accord.",
    "La fin vaut le d\xE9tour. Enregistre pour ne pas le perdre.",
    "Partage \xE0 quelqu'un qui a besoin d'entendre \xE7a."
  ],
  reels: [
    "Enregistre ce Reel pour le revoir plus tard \u{1F4CC}",
    "Partage-le \xE0 quelqu'un que \xE7a va aider.",
    "Dis-moi en commentaire ce que tu en penses."
  ],
  shorts: [
    "Abonne-toi pour ne pas manquer la suite.",
    "Dis-moi ton avis en commentaire.",
    "Regarde la vid\xE9o compl\xE8te sur la cha\xEEne."
  ]
};
var HOOK_TEMPLATES = [
  (s) => s,
  (s) => `\xAB ${s} \xBB`,
  (s) => `\xC0 retenir : ${s}`,
  (s) => `Le point cl\xE9 : ${s}`,
  (s) => `La phrase qui r\xE9sume tout : ${s}`,
  (s) => `Vous n'avez pas entendu \xE7a assez souvent : ${s}`
];
var TITLE_TEMPLATES = [
  (s) => s,
  (s, kw) => kw ? `Le conseil ${kw} qui change tout : ${s}` : `Le conseil qui change tout : ${s}`,
  (s, kw) => kw ? `${kw} : ce qu'il faut vraiment retenir \u2014 ${s}` : `Ce qu'il faut vraiment retenir \u2014 ${s}`,
  (s) => `\xC0 retenir : ${s}`,
  (s, kw) => kw ? `La v\xE9rit\xE9 sur ${kw} : ${s}` : `La v\xE9rit\xE9 en une phrase : ${s}`,
  (s) => `Ce passage dit tout : ${s}`
];
function pickDifferent(candidates, current, str2, seed) {
  const n = candidates.length;
  if (!n) throw new Error("aucun candidat");
  const start = Math.abs(Math.trunc(seed)) % n;
  for (let i = 0; i < n; i++) {
    const c = candidates[(start + i) % n];
    if (norm2(str2(c)) !== norm2(current)) return c;
  }
  return candidates[start];
}
function recopyClip({ clip, project, round: round2 }) {
  const sentences = splitSentences(clip.quote || clip.description || clip.hook || clip.title);
  const base = sentences[0] || cleanText(clip.quote || clip.title) || "Le moment fort de la vid\xE9o.";
  const second = sentences[1] || "";
  const keywords = extractKeywords(`${clip.quote || ""} ${clip.title || ""} ${clip.description || ""}`);
  const topKw = keywords[0] || "";
  const rawHooks = HOOK_TEMPLATES.map((fn) => capitalize(fn(truncateSmart(base, 110))));
  const hook = pickDifferent(rawHooks, clip.hook, (x) => x, round2 + clip.idx);
  const rawTitles = TITLE_TEMPLATES.map((fn) => capitalize(truncateSmart(fn(truncateSmart(base, 64), topKw), 90)));
  const title = pickDifferent(rawTitles, clip.title, (x) => x, round2 + clip.idx * 3 + 1);
  const ctas = PLATFORM_CTA[project.platform] || PLATFORM_CTA.tiktok;
  const cta = ctas[Math.abs(round2 + clip.idx) % ctas.length];
  const descriptionCore = capitalize(second ? truncateSmart(second, 160) : truncateSmart(base, 160));
  const description = cleanText(`${descriptionCore}${/[.!?…]$/.test(descriptionCore) ? "" : "."} ${cta}`);
  const tags = [];
  const push = (t) => {
    const clean = t.trim().toLowerCase();
    if (clean.length > 2 && !tags.includes(clean) && tags.length < 10) tags.push(clean);
  };
  const rotatedExisting = clip.hashtags.length ? [...clip.hashtags.slice(Math.abs(round2) % clip.hashtags.length), ...clip.hashtags.slice(0, Math.abs(round2) % clip.hashtags.length)] : [];
  rotatedExisting.forEach(push);
  for (const kw of keywords.slice(0, 4)) push(hashtag(kw));
  push("#viral");
  for (const t of PLATFORM_TAGS[project.platform] || PLATFORM_TAGS.tiktok) push(t);
  push("#conseil");
  const caption = truncateSmart(`${hook}

${description}

${tags.join(" ")}`, 2e3);
  return { title, hook, description, caption: cleanText(caption).replace(/ /g, " "), hashtags: tags };
}

// src/worker/neon.ts
import { neon } from "@neondatabase/serverless";
function sqliteToPg(sql) {
  let out = "";
  let n = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === "?" && !inSingle) {
      n++;
      out += `$${n}`;
    } else {
      out += ch;
    }
  }
  return out;
}
function normalizeParams(values) {
  return values.map((v) => v === void 0 ? null : v);
}
function neonD1(connectionString) {
  const sql = neon(connectionString);
  class Prepared {
    text;
    params;
    constructor(text, params = []) {
      this.text = text;
      this.params = params;
    }
    bind(...values) {
      return new Prepared(this.text, normalizeParams(values));
    }
    query() {
      return sql.query(sqliteToPg(this.text), this.params);
    }
    async first() {
      const rows = await this.query();
      return rows[0] ?? null;
    }
    async all() {
      const rows = await this.query();
      return { results: rows };
    }
    async run() {
      const rows = await this.query();
      const list = Array.isArray(rows) ? rows : [];
      return { success: true, meta: { changes: list.length }, results: list };
    }
  }
  return {
    prepare(query) {
      return new Prepared(query);
    },
    async batch(statements) {
      if (!statements.length) return [];
      const queries = statements.map((s) => s.query());
      return sql.transaction(queries);
    }
  };
}
function bytesToBase64(bytes) {
  let bin = "";
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}
function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function neonKV(connectionString) {
  const sql = neon(connectionString);
  return {
    async get(key, type) {
      const rows = await sql.query(
        "SELECT text_value, encode(data, 'base64') AS data_b64, expires_at FROM kv_store WHERE key = $1",
        [key]
      );
      const row = rows[0];
      if (!row) return null;
      if (row.expires_at != null && Number(row.expires_at) < Date.now()) {
        await sql.query("DELETE FROM kv_store WHERE key = $1", [key]).catch(() => void 0);
        return null;
      }
      if (type === "arrayBuffer") {
        if (row.data_b64 == null) return null;
        return base64ToBytes(row.data_b64).buffer;
      }
      return row.text_value ?? null;
    },
    async put(key, value, options) {
      const now = Date.now();
      const ttl = Number(options?.expirationTtl);
      const expiresAt = Number.isFinite(ttl) && ttl > 0 ? now + ttl * 1e3 : null;
      if (typeof value === "string") {
        await sql.query(
          `INSERT INTO kv_store (key, text_value, data, expires_at, created_at, updated_at)
           VALUES ($1, $2, NULL, $3, $4, $4)
           ON CONFLICT(key) DO UPDATE SET text_value = excluded.text_value, data = NULL,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [key, value, expiresAt, now]
        );
      } else {
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
        const b64 = bytesToBase64(bytes);
        await sql.query(
          `INSERT INTO kv_store (key, text_value, data, expires_at, created_at, updated_at)
           VALUES ($1, NULL, decode($2, 'base64'), $3, $4, $4)
           ON CONFLICT(key) DO UPDATE SET text_value = NULL, data = excluded.data,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [key, b64, expiresAt, now]
        );
      }
    },
    async delete(key) {
      await sql.query("DELETE FROM kv_store WHERE key = $1", [key]);
    }
  };
}
async function purgeExpiredNeonKV(env, now = Date.now()) {
  if (!env.NEON_DATABASE_URL) return;
  await env.DB.prepare("DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at < ?").bind(now).run();
}

// src/worker/github.ts
function githubRepo(env) {
  return env.GITHUB_REPO || "SuccessNFB/clip-and-go";
}
function ghHeaders(env, extra = {}) {
  return {
    authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN || ""}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "clip-and-go-worker",
    ...extra
  };
}
function bytesToBase642(bytes) {
  let out = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(out);
}
function base64ToBytes2(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// src/worker/campaigns.ts
var PLATFORMS2 = ["tiktok", "reels", "shorts"];
var STYLES2 = ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"];
var ENGINES = ["remotion", "hyperframes", "ffmpeg"];
var UPLOAD_FOLDERS = ["raw", "refs", "proofs"];
var VIDEO_EXT = ["mp4", "mov", "m4v", "mkv", "webm", "avi"];
var IMAGE_EXT = ["jpg", "jpeg", "png", "webp", "gif"];
var AUDIO_EXT = ["mp3", "wav", "m4a", "aac", "ogg", "flac"];
var ALLOWED_KINDS = {
  raw: ["video", "image", "audio"],
  refs: ["image", "video"],
  proofs: ["image"]
};
var MAX_CHUNKS = 100;
var SMALL_MAX_BYTES = 10 * 1024 * 1024;
var MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/mp4",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  flac: "audio/flac"
};
function slugifyCampaign(name) {
  const s = String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  return s || "projet";
}
async function uniqueSlug(env, base) {
  for (let i = 1; i < 100; i++) {
    const slug = i === 1 ? base : `${base.slice(0, 37)}-${i}`;
    const row = await env.DB.prepare("SELECT id FROM campaigns WHERE slug = ?").bind(slug).first();
    if (!row) return slug;
  }
  return `${base.slice(0, 30)}-${Date.now().toString(36)}`;
}
function chunkBytes(env) {
  return int(env.CHUNK_MB, 4, 1, 20) * 1024 * 1024;
}
function mapCampaign(r) {
  const status = ["draft", "generating", "done", "error"].includes(String(r.status)) ? String(r.status) : "draft";
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name ?? ""),
    status,
    error: r.error ? String(r.error) : null,
    generationId: r.generation_id ? String(r.generation_id) : null,
    folder: `campaigns/${String(r.slug)}`,
    filesCount: r.files_count != null ? Number(r.files_count) : void 0,
    rawVideos: r.raw_videos != null ? Number(r.raw_videos) : void 0,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}
function mapFile(r) {
  const folder = ["raw", "refs", "proofs", "renders"].includes(String(r.folder)) ? r.folder : "raw";
  const kind = ["video", "image", "audio", "file"].includes(String(r.kind)) ? r.kind : "file";
  return {
    id: String(r.id),
    campaignId: String(r.campaign_id),
    folder,
    name: String(r.name),
    path: String(r.path),
    kind,
    size: Number(r.size ?? 0),
    storage: r.storage === "kv" ? "kv" : "repo",
    chunkCount: Number(r.chunk_count ?? 0),
    status: r.status === "ready" ? "ready" : "uploading",
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}
function toList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
  if (typeof v === "string") return v.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
  return [];
}
function sanitizeRelPath(v) {
  return String(v ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "").split("/").filter((p) => p && p !== "." && p !== "..").join("/").replace(/[^A-Za-z0-9._/-]/g, "-").slice(0, 120);
}
function sanitizeFileName(raw) {
  const base = String(raw || "").replace(/\\/g, "/").split("/").pop() || "";
  const m = base.match(/^(.*?)(\.[A-Za-z0-9]{1,6})?$/);
  const stemRaw = m?.[1] || base || "fichier";
  const ext = (m?.[2] || "").toLowerCase();
  const stem = stemRaw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "fichier";
  return `${stem}${ext}`;
}
function extOf(name) {
  const m = name.toLowerCase().match(/\.([a-z0-9]{1,6})$/);
  return m ? m[1] : "";
}
function kindFromExt(ext) {
  if (VIDEO_EXT.includes(ext)) return "video";
  if (IMAGE_EXT.includes(ext)) return "image";
  if (AUDIO_EXT.includes(ext)) return "audio";
  return "file";
}
function mimeOf(name) {
  return MIME[extOf(name)] || "application/octet-stream";
}
function isoDatePlusDays(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1e3).toISOString().slice(0, 10);
}
function normalizeBriefInput(input, meta) {
  const prev = meta.existing;
  const has = (k) => input[k] !== void 0;
  const pick = (k, fallback) => has(k) ? input[k] : fallback;
  const prevStrict = prev ? isStrictBrief(prev) : true;
  const strict = typeof input.strict === "boolean" ? input.strict : prevStrict;
  const voiceover = strict ? false : typeof input.voiceover === "boolean" ? input.voiceover : prev ? prev.voiceover !== false : true;
  let cpm = prev ? prev.cpm : null;
  if (has("cpm")) {
    if (input.cpm === null || input.cpm === "") cpm = null;
    else {
      const n = Number(input.cpm);
      if (!Number.isFinite(n) || n < 0 || n > 1e5) throw new Error("CPM invalide : indiquez un nombre positif (ex. 2,5).");
      cpm = Math.round(n * 100) / 100;
    }
  }
  const geo = has("geo") ? Array.from(new Set(toList(input.geo).map((g) => g.toUpperCase().slice(0, 24)))).filter((g) => /^[A-Z0-9 -]{2,24}$/.test(g)).slice(0, 12) : prev ? prev.geo : ["FR"];
  const tags = has("tags") ? Array.from(
    new Set(
      toList(input.tags).map((t) => `#${t.replace(/^#+/, "").replace(/[^\p{L}\p{N}_-]+/gu, "").slice(0, 30)}`).filter((t) => t.length > 1)
    )
  ).slice(0, 15) : prev ? prev.tags : [];
  const forbidden = has("forbidden") ? toList(input.forbidden).map((f) => f.slice(0, 140)).slice(0, 20) : prev ? prev.forbidden : [];
  let accounts = prev ? prev.accounts : [];
  if (has("accounts")) {
    const raw = Array.isArray(input.accounts) ? input.accounts : toList(input.accounts);
    accounts = raw.map((a) => {
      if (a && typeof a === "object") {
        const o = a;
        return { network: str(o.network).trim().toLowerCase().slice(0, 24), handle: str(o.handle).trim().slice(0, 60) };
      }
      const s = String(a ?? "").trim();
      const m = s.match(/^([^:]+):\s*(.+)$/);
      return m ? { network: m[1].trim().toLowerCase().slice(0, 24), handle: m[2].trim().slice(0, 60) } : { network: "compte", handle: s.slice(0, 60) };
    }).filter((a) => a.handle);
    accounts = accounts.slice(0, 12);
  }
  const logo = has("logo") ? sanitizeRelPath(input.logo) : prev ? prev.logo : "";
  const music = has("music") ? sanitizeRelPath(input.music) : prev ? prev.music : "";
  const notes = has("notes") ? str(input.notes).trim().slice(0, 6e3) : prev?.notes ?? "";
  let driveUrl = prev ? prev.driveUrl : "";
  if (has("driveUrl")) {
    const v = str(input.driveUrl).trim();
    if (!v) driveUrl = "";
    else if (!/^https?:\/\/[^\s]+$/i.test(v) || v.length > 600) throw new Error("Lien Drive invalide : collez une adresse https://\u2026");
    else driveUrl = v;
  }
  const inProof = input.proofJ3 && typeof input.proofJ3 === "object" ? input.proofJ3 : {};
  const prevProof = prev?.proofJ3;
  const dueDate = typeof inProof.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(inProof.dueDate) ? inProof.dueDate : prevProof?.dueDate || isoDatePlusDays(3);
  const proofJ3 = {
    dueDate,
    done: typeof inProof.done === "boolean" ? inProof.done : prevProof?.done ?? false,
    note: inProof.note !== void 0 ? str(inProof.note).trim().slice(0, 500) : prevProof?.note ?? ""
  };
  const platform = PLATFORMS2.includes(pick("platform", prev?.platform ?? "tiktok")) ? pick("platform", prev?.platform ?? "tiktok") : "tiktok";
  const style = STYLES2.includes(pick("style", prev?.style ?? "neon")) ? pick("style", prev?.style ?? "neon") : "neon";
  const engine = ENGINES.includes(pick("engine", prev?.engine ?? "remotion")) ? pick("engine", prev?.engine ?? "remotion") : "remotion";
  const rawLang = str(pick("language", prev?.language ?? "auto"), "auto").toLowerCase();
  const language = /^[a-z]{2}(-[a-z]{2})?$|^auto$/.test(rawLang) ? rawLang : "auto";
  const clipCount = int(pick("clipCount", prev?.clipCount ?? 5), 5, 1, 10);
  const minDur = int(pick("minDur", prev?.minDur ?? 15), 15, 10, 90);
  let maxDur = int(pick("maxDur", prev?.maxDur ?? 60), 60, 12, 120);
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  const sfx = typeof input.sfx === "boolean" ? input.sfx : prev ? prev.sfx : true;
  const cutSilences = typeof input.cutSilences === "boolean" ? input.cutSilences : prev ? prev.cutSilences : true;
  const inOpts = has("options") && input.options && typeof input.options === "object" ? input.options : {};
  const prevOpts = prev?.options;
  const optBool = (k) => typeof inOpts[k] === "boolean" ? inOpts[k] : typeof prevOpts?.[k] === "boolean" ? prevOpts[k] : true;
  const options = {
    captions: optBool("captions"),
    hook: optBool("hook"),
    progress: optBool("progress"),
    watermark: optBool("watermark")
  };
  return {
    version: 1,
    slug: meta.slug,
    name: meta.name,
    notes,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    strict,
    voiceover,
    cpm,
    geo,
    tags,
    logo,
    forbidden,
    accounts,
    driveUrl,
    proofJ3,
    platform,
    style,
    engine,
    language,
    clipCount,
    minDur,
    maxDur,
    sfx,
    cutSilences,
    music,
    options
  };
}
async function deleteProjectRelease(env, projectId) {
  if (!env.GITHUB_DISPATCH_TOKEN) return;
  const repo = githubRepo(env);
  const tag = `media-${projectId}`;
  const headers = ghHeaders(env);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (res.ok) {
      const rel = await res.json();
      if (rel.id) await fetch(`https://api.github.com/repos/${repo}/releases/${rel.id}`, { method: "DELETE", headers });
    }
    await fetch(`https://api.github.com/repos/${repo}/git/refs/tags/${encodeURIComponent(tag)}`, { method: "DELETE", headers });
  } catch {
  }
}
async function cleanupFileChunks(env, campaignId, fileId, chunkCount) {
  const jobs = [];
  for (let i = 0; i < Math.min(chunkCount, MAX_CHUNKS); i++) {
    jobs.push(env.UPLOADS.delete(`cup/${campaignId}/${fileId}/${i}`).catch(() => void 0));
  }
  await Promise.all(jobs);
}
async function failStaleCampaignFiles(env) {
  const cutoff = nowMs() - 2 * 60 * 60 * 1e3;
  const { results } = await env.DB.prepare("SELECT * FROM campaign_files WHERE status='uploading' AND updated_at < ? LIMIT 30").bind(cutoff).all();
  for (const row of results || []) {
    await cleanupFileChunks(env, String(row.campaign_id), String(row.id), Number(row.chunk_count ?? 0));
    await env.DB.prepare("DELETE FROM campaign_files WHERE id = ?").bind(String(row.id)).run();
  }
}
async function getCampaignRow(env, id) {
  return env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first();
}
function registerCampaignRoutes(app2, deps) {
  app2.get("/api/campaigns", async (c) => {
    await failStaleCampaignFiles(c.env);
    const { results } = await c.env.DB.prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM campaign_files f WHERE f.campaign_id = c.id AND f.status = 'ready') AS files_count,
        (SELECT COUNT(*) FROM campaign_files f WHERE f.campaign_id = c.id AND f.status = 'ready' AND f.folder = 'raw' AND f.kind = 'video') AS raw_videos
       FROM campaigns c ORDER BY c.created_at DESC LIMIT 60`
    ).all();
    return json({
      campaigns: (results || []).map((r) => ({ ...mapCampaign(r), brief: safeJsonParse(r.brief, void 0) }))
    });
  });
  app2.post("/api/campaigns", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return error("Requ\xEAte invalide.");
    const name = str(body.name).trim().replace(/\s+/g, " ").slice(0, 90);
    if (name.length < 2) return error("Donnez un nom \xE0 la campagne (2 caract\xE8res minimum).");
    const env = c.env;
    const now = nowMs();
    const slug = await uniqueSlug(env, slugifyCampaign(name));
    const iso = new Date(now).toISOString();
    let brief;
    try {
      brief = normalizeBriefInput(body, { slug, name, createdAt: iso, updatedAt: iso, existing: null });
    } catch (e) {
      return error(e.message);
    }
    const id = newId("cmp");
    await env.DB.prepare(
      "INSERT INTO campaigns (id, slug, name, brief, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?)"
    ).bind(id, slug, name, JSON.stringify(brief), now, now).run();
    const row = await getCampaignRow(env, id);
    const campaign = { ...mapCampaign(row || {}), brief, filesCount: 0, rawVideos: 0 };
    return json({ campaign }, 201);
  });
  app2.get("/api/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    await failStaleCampaignFiles(c.env);
    const row = await getCampaignRow(c.env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse(row.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    const { results } = await c.env.DB.prepare(
      "SELECT * FROM campaign_files WHERE campaign_id = ? AND status = 'ready' ORDER BY folder, name"
    ).bind(id).all();
    let generation = null;
    if (row.generation_id) {
      const p = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(String(row.generation_id)).first();
      if (p) {
        generation = {
          id: String(p.id),
          title: String(p.title ?? ""),
          status: String(p.status ?? "queued"),
          progress: Number(p.progress ?? 0),
          stage: String(p.stage ?? ""),
          error: p.error ? String(p.error) : null
        };
      }
    }
    return json({
      campaign: { ...mapCampaign(row), brief },
      files: (results || []).map(mapFile),
      generation
    });
  });
  app2.put("/api/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return error("Requ\xEAte invalide.");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const existing = safeJsonParse(row.brief, null);
    if (!existing) return error("Brief de campagne illisible.", 500);
    if (row.status === "generating") return error("G\xE9n\xE9ration en cours : modifiez le brief une fois le rendu termin\xE9.", 409);
    const name = body.name !== void 0 ? str(body.name).trim().replace(/\s+/g, " ").slice(0, 90) : String(row.name);
    if (name.length < 2) return error("Nom de campagne trop court.");
    const now = nowMs();
    let brief;
    try {
      brief = normalizeBriefInput(body, {
        slug: String(row.slug),
        name,
        createdAt: existing.createdAt,
        updatedAt: new Date(now).toISOString(),
        existing
      });
    } catch (e) {
      return error(e.message);
    }
    await env.DB.prepare("UPDATE campaigns SET name = ?, brief = ?, updated_at = ? WHERE id = ?").bind(name, JSON.stringify(brief), now, id).run();
    const updated = await getCampaignRow(env, id);
    return json({ campaign: { ...mapCampaign(updated || row), brief } });
  });
  app2.delete("/api/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    if (row.status === "generating") return error("G\xE9n\xE9ration en cours : attendez la fin avant de supprimer la campagne.", 409);
    const { results } = await env.DB.prepare("SELECT * FROM campaign_files WHERE campaign_id = ?").bind(id).all();
    const files = results || [];
    for (const f of files) {
      await cleanupFileChunks(env, id, String(f.id), Number(f.chunk_count ?? 0));
    }
    const { results: genRows } = await env.DB.prepare("SELECT id FROM projects WHERE campaign_id = ?").bind(id).all();
    const projectIds = (genRows || []).map((r) => String(r.id));
    const stmts = [
      env.DB.prepare("DELETE FROM campaign_files WHERE campaign_id = ?").bind(id),
      env.DB.prepare("DELETE FROM campaigns WHERE id = ?").bind(id)
    ];
    for (const pid of projectIds) {
      stmts.push(env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(pid));
      stmts.push(env.DB.prepare("DELETE FROM posts WHERE project_id = ?").bind(pid));
      stmts.push(env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(pid));
      await env.UPLOADS.delete(`manifest/${pid}`).catch(() => void 0);
    }
    await env.DB.batch(stmts);
    for (const pid of projectIds) await deleteProjectRelease(env, pid);
    return json({ ok: true, deletedProjects: projectIds.length });
  });
  app2.post("/api/campaigns/:id/files", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    if (!body) return error("Requ\xEAte invalide.");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    if (row.status === "generating") return error("G\xE9n\xE9ration en cours : attendez la fin avant d'ajouter des fichiers.", 409);
    const folder = str(body.folder);
    if (!UPLOAD_FOLDERS.includes(folder)) return error("Dossier invalide (raw, refs ou proofs).");
    const name = sanitizeFileName(str(body.name));
    const ext = extOf(name);
    const kind = kindFromExt(ext);
    if (!ALLOWED_KINDS[folder].includes(kind)) {
      const allowed = folder === "proofs" ? "images (JPG, PNG, WEBP)" : folder === "refs" ? "images et vid\xE9os" : "vid\xE9os (MP4, MOV, MKV, WEBM), musique (MP3, WAV, M4A, AAC, OGG, FLAC) ou image du logo (JPG, PNG, WEBP, GIF)";
      return error(`Type de fichier non accept\xE9 dans ${folder}/ : ${allowed}.`);
    }
    const rawSize = Number(body.size);
    if (!Number.isFinite(rawSize) || rawSize < 64) return error("Fichier vide ou invalide.");
    const maxUploadMb = int(env.MAX_UPLOAD_MB, 400, 10, 2e3);
    const size = Math.round(rawSize);
    if (size > maxUploadMb * 1024 * 1024) return error(`Vid\xE9o trop lourde (max ${maxUploadMb} Mo).`);
    if (kind !== "video" && size > SMALL_MAX_BYTES) return error("Fichier trop lourd : 10 Mo maximum pour les images et l'audio.");
    const storage = "kv";
    const chunkSize = chunkBytes(env);
    const chunks = Math.max(1, Math.ceil(size / chunkSize));
    if (chunks > MAX_CHUNKS) return error("Vid\xE9o trop lourde pour l'envoi direct.");
    const existing = await env.DB.prepare("SELECT * FROM campaign_files WHERE campaign_id = ? AND folder = ? AND name = ?").bind(id, folder, name).first();
    if (existing) {
      if (existing.storage === "kv") await cleanupFileChunks(env, id, String(existing.id), Number(existing.chunk_count ?? 0));
      await env.DB.prepare("DELETE FROM campaign_files WHERE id = ?").bind(String(existing.id)).run();
    }
    const fileId = newId("cf");
    const now = nowMs();
    await env.DB.prepare(
      `INSERT INTO campaign_files (id, campaign_id, folder, name, path, kind, size, storage, chunk_count, uploaded_chunks, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'uploading', ?, ?)`
    ).bind(fileId, id, folder, name, `campaigns/${String(row.slug)}/${folder}/${name}`, kind, size, storage, chunks, now, now).run();
    const fileRow = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ?").bind(fileId).first();
    return json(
      {
        file: mapFile(fileRow || {}),
        upload: { chunkSize, chunks, chunkUrl: `/api/campaigns/${id}/files/${fileId}/chunks` }
      },
      201
    );
  });
  app2.put("/api/campaigns/:id/files/:fileId/chunks/:index", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const index = int(c.req.param("index"), -1, -1, MAX_CHUNKS);
    const env = c.env;
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first();
    if (!file) return error("Fichier introuvable.", 404);
    if (file.status !== "uploading") return error("Cet envoi est d\xE9j\xE0 termin\xE9.", 409);
    const chunks = Number(file.chunk_count ?? 0);
    if (index < 0 || index >= chunks) return error("Morceau invalide.", 400);
    const chunkSize = chunkBytes(env);
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength <= 0) return error("Morceau vide.", 400);
    if (buf.byteLength > chunkSize) return error("Morceau trop volumineux.", 413);
    await env.UPLOADS.put(`cup/${id}/${fileId}/${index}`, buf);
    const uploaded = safeJsonParse(file.uploaded_chunks, []);
    if (!uploaded.includes(index)) {
      uploaded.push(index);
      uploaded.sort((a, b) => a - b);
      await env.DB.prepare("UPDATE campaign_files SET uploaded_chunks = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(uploaded), nowMs(), fileId).run();
    }
    return json({ ok: true, index, received: uploaded.length, chunks });
  });
  app2.post("/api/campaigns/:id/files/:fileId/complete", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first();
    if (!row || !file) return error("Fichier introuvable.", 404);
    if (file.status === "ready") return json({ file: mapFile(file) });
    const chunks = Number(file.chunk_count ?? 0);
    const uploaded = new Set(safeJsonParse(file.uploaded_chunks, []));
    const missing = [];
    for (let i = 0; i < chunks; i++) if (!uploaded.has(i)) missing.push(i);
    if (missing.length) return error("Il manque des morceaux du fichier.", 400, { missing });
    await env.DB.prepare("UPDATE campaign_files SET status = 'ready', storage = 'kv', updated_at = ? WHERE id = ?").bind(nowMs(), fileId).run();
    const updated = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ?").bind(fileId).first();
    return json({ ok: true, file: mapFile(updated || file) });
  });
  app2.delete("/api/campaigns/:id/files/:fileId", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first();
    if (!row || !file) return error("Fichier introuvable.", 404);
    if (row.status === "generating") return error("G\xE9n\xE9ration en cours : attendez la fin avant de supprimer un fichier.", 409);
    await cleanupFileChunks(env, id, fileId, Number(file.chunk_count ?? 0));
    await env.DB.prepare("DELETE FROM campaign_files WHERE id = ?").bind(fileId).run();
    return json({ ok: true });
  });
  app2.get("/api/campaigns/:id/files/:fileId/content", async (c) => {
    const id = c.req.param("id");
    const fileId = c.req.param("fileId");
    const env = c.env;
    const file = await env.DB.prepare("SELECT * FROM campaign_files WHERE id = ? AND campaign_id = ?").bind(fileId, id).first();
    if (!file || file.status !== "ready") return error("Fichier introuvable.", 404);
    const chunks = Math.max(1, Number(file.chunk_count ?? 0));
    const name = String(file.name);
    const first = await env.UPLOADS.get(`cup/${id}/${fileId}/0`, "arrayBuffer");
    if (!first) return error("Fichier introuvable dans le stockage priv\xE9.", 404);
    let pending = first;
    let index = 1;
    const stream = new ReadableStream({
      async pull(controller) {
        if (pending) {
          controller.enqueue(new Uint8Array(pending));
          pending = null;
          return;
        }
        if (index >= chunks) {
          controller.close();
          return;
        }
        const part = await env.UPLOADS.get(`cup/${id}/${fileId}/${index}`, "arrayBuffer");
        if (!part) {
          controller.error(new Error("Morceau de fichier introuvable."));
          return;
        }
        controller.enqueue(new Uint8Array(part));
        index++;
      }
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": mimeOf(name),
        "content-length": String(Number(file.size ?? 0)),
        "content-disposition": `inline; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"`,
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff"
      }
    });
  });
  app2.post("/api/campaigns/:id/generate", async (c) => {
    const id = c.req.param("id");
    const env = c.env;
    const row = await getCampaignRow(env, id);
    if (!row) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse(row.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    const activeGen = await env.DB.prepare(
      `SELECT id FROM projects WHERE campaign_id = ? AND status IN (${deps.activeStatuses.map(() => "?").join(",")}) LIMIT 1`
    ).bind(id, ...deps.activeStatuses).first();
    if (activeGen) return error("Une g\xE9n\xE9ration est d\xE9j\xE0 en cours pour cette campagne.", 409);
    const rawMedia = await env.DB.prepare(
      "SELECT id FROM campaign_files WHERE campaign_id = ? AND folder = 'raw' AND kind = 'video' AND status = 'ready' LIMIT 1"
    ).bind(id).first();
    if (!rawMedia) {
      return error("Ce projet ne contient aucune vid\xE9o. Ajoutez au moins une vid\xE9o avant de cr\xE9er les clips.");
    }
    const active = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM projects WHERE status IN (${deps.activeStatuses.map(() => "?").join(",")})`
    ).bind(...deps.activeStatuses).first();
    if (Number(active?.n ?? 0) >= 3) {
      return error("3 projets sont d\xE9j\xE0 en file. Attendez qu'ils se terminent avant de lancer une g\xE9n\xE9ration.", 429);
    }
    const pid = newId("prj");
    const now = nowMs();
    const title = `${String(row.name).slice(0, 90)} \u2014 clips`;
    const strictBrief = isStrictBrief(brief);
    const briefOpts = brief.options;
    const options = {
      captions: briefOpts?.captions !== false,
      hook: briefOpts?.hook !== false,
      progress: briefOpts?.progress !== false,
      watermark: briefOpts?.watermark !== false,
      strict: strictBrief,
      voiceover: strictBrief ? false : brief.voiceover
    };
    await env.DB.prepare(
      `INSERT INTO projects (id, title, source_type, source_url, file_name, file_size, chunk_count, platform, style, language,
        clip_count, min_dur, max_dur, engine, options, status, progress, stage, campaign_id, created_at, updated_at)
       VALUES (?, ?, 'campaign', ?, NULL, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, 'En file d\u2019attente', ?, ?, ?)`
    ).bind(
      pid,
      title,
      `campaigns/${String(row.slug)}`,
      brief.platform,
      brief.style,
      brief.language,
      brief.clipCount,
      brief.minDur,
      brief.maxDur,
      brief.engine,
      JSON.stringify(options),
      id,
      now,
      now
    ).run();
    await env.DB.prepare("UPDATE campaigns SET status = 'generating', generation_id = ?, error = NULL, updated_at = ? WHERE id = ?").bind(pid, now, id).run();
    const dispatch = await deps.triggerRunner(env);
    const updated = await getCampaignRow(env, id);
    return json({
      ok: true,
      generation: { id: pid, title, status: "queued", progress: 0, stage: "En file d\u2019attente", error: null },
      campaign: mapCampaign(updated || row),
      dispatch
    });
  });
  app2.get("/api/runner/campaigns/:campaignId/brief", async (c) => {
    const campaignId = c.req.param("campaignId");
    const camp = await c.env.DB.prepare("SELECT id, slug, name, brief FROM campaigns WHERE id = ?").bind(campaignId).first();
    if (!camp) return error("Campagne introuvable.", 404);
    const brief = safeJsonParse(camp.brief, null);
    if (!brief) return error("Brief de campagne illisible.", 500);
    return json({
      campaign: { id: String(camp.id), slug: String(camp.slug), name: String(camp.name) },
      brief
    });
  });
  app2.get("/api/runner/campaigns/:campaignId/files", async (c) => {
    const campaignId = c.req.param("campaignId");
    const { results } = await c.env.DB.prepare(
      "SELECT id, folder, name, kind, storage, chunk_count FROM campaign_files WHERE campaign_id = ? AND status = 'ready' ORDER BY folder, name"
    ).bind(campaignId).all();
    return json({
      files: (results || []).map((r) => ({
        id: String(r.id),
        folder: String(r.folder),
        name: String(r.name),
        kind: String(r.kind),
        storage: r.storage === "kv" ? "kv" : "repo",
        chunkCount: Number(r.chunk_count ?? 0)
      }))
    });
  });
  app2.get("/api/runner/campaigns/:campaignId/files/:fileId/chunk", async (c) => {
    const campaignId = c.req.param("campaignId");
    const fileId = c.req.param("fileId");
    const index = int(c.req.query("index"), 0, 0, MAX_CHUNKS);
    const data = await c.env.UPLOADS.get(`cup/${campaignId}/${fileId}/${index}`, "arrayBuffer");
    if (!data) return error("Morceau de fichier introuvable.", 404);
    return new Response(data, {
      status: 200,
      headers: { "content-type": "application/octet-stream", "content-length": String(data.byteLength) }
    });
  });
}

// src/worker/sandboxRunner.ts
import { Sandbox } from "@vercel/sandbox";

// src/worker/constants.ts
var RUNNER_STATUSES = ["claimed", "downloading", "transcribing", "analyzing", "rendering"];
var ACTIVE_STATUSES = ["uploading", "queued", ...RUNNER_STATUSES];
var RUNNER_OFFLINE_MS = 3 * 60 * 1e3;

// src/worker/engine.ts
function engineState(settings, now = Date.now()) {
  const raw = settings.cloud_runner_last_seen;
  const n = raw ? Number(raw) : NaN;
  const lastSeen = Number.isFinite(n) && n > 0 ? n : null;
  const cloudOnline = lastSeen != null && now - lastSeen < RUNNER_OFFLINE_MS;
  return {
    mode: "cloud",
    runnerOnline: cloudOnline,
    cloudOnline,
    lastSeen
  };
}

// src/worker/settings.ts
async function getSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  const out = {};
  for (const row of results || []) out[String(row.key)] = String(row.value);
  return out;
}
async function setSetting(env, key, value) {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(key, value, nowMs()).run();
}
async function deleteSetting(env, key) {
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}

// src/worker/sandboxRunner.ts
var SANDBOX_NAME = "clipio-render";
var SANDBOX_TIMEOUT_MS = 40 * 60 * 1e3;
var TRIGGER_COOLDOWN_MS = 15e3;
var ROOT = "/home/ubuntu";
function bootstrapScript(env) {
  const repo = githubRepo(env);
  return [
    "set -e",
    "export DEBIAN_FRONTEND=noninteractive",
    `rm -f ${ROOT}/BOOTSTRAP_OK ${ROOT}/BOOTSTRAP_FAILED`,
    `trap 'touch ${ROOT}/BOOTSTRAP_FAILED' ERR`,
    "apt-get update -qq",
    "apt-get install -y -qq ffmpeg gh fonts-dejavu-core libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2t64 libpango-1.0-0 libcairo2 libatspi2.0-0 libxshmfence1 || true",
    `mkdir -p ${ROOT} && chown ubuntu:ubuntu ${ROOT}`,
    `runuser -u ubuntu -- env HOME=${ROOT} bash -lc 'set -e
      cd ${ROOT}
      rm -rf clip-and-go
      git clone --depth 1 https://github.com/${repo}.git clip-and-go
      cd clip-and-go/runner && npm ci --no-audit --no-fund && npx remotion browser ensure
      uv venv --python 3.12 ${ROOT}/whisper-env
      uv pip install --python ${ROOT}/whisper-env/bin/python faster-whisper
      ${ROOT}/whisper-env/bin/python -c "from faster_whisper import WhisperModel; WhisperModel(\\"small\\", device=\\"cpu\\", compute_type=\\"int8\\", download_root=\\"${ROOT}/whisper-models\\")"
      uv tool install yt-dlp
      curl -fsSL https://deno.land/install.sh | sh -s -- -y
    '`,
    `touch ${ROOT}/BOOTSTRAP_OK`
  ].join("\n");
}
function workerLaunchScript(env) {
  const gating = [
    `for i in $(seq 1 240); do`,
    `  [ -f ${ROOT}/BOOTSTRAP_OK ] && break`,
    `  [ -f ${ROOT}/BOOTSTRAP_FAILED ] && { echo "bootstrap en \xE9chec" >> ${ROOT}/worker.log; exit 1; }`,
    "  sleep 5",
    "done",
    `[ -f ${ROOT}/BOOTSTRAP_OK ] || { echo "bootstrap non termin\xE9" >> ${ROOT}/worker.log; exit 1; }`
  ].join("\n");
  return [
    "set -e",
    gating,
    `cd ${ROOT}/clip-and-go`,
    "git fetch --depth 1 origin main >/dev/null 2>&1 && git reset --hard origin/main >/dev/null 2>&1 || true",
    `echo "=== run $(date -u +%FT%TZ) ===" >> ${ROOT}/worker.log`,
    `exec node runner/worker.mjs >> ${ROOT}/worker.log 2>&1`
  ].join("\n");
}
function runnerEnv(env) {
  const token = env.GITHUB_DISPATCH_TOKEN || "";
  return {
    APP_URL: env.APP_URL || "https://clip-and-go.vercel.app",
    RUNNER_SECRET: env.RUNNER_SECRET || "",
    GITHUB_REPO: githubRepo(env),
    GITHUB_DISPATCH_TOKEN: token,
    GH_TOKEN: token,
    GITHUB_TOKEN: token,
    WHISPER_LOCAL_ONLY: "1",
    STOP_ON_EXIT: "1",
    WHISPER_PY: `${ROOT}/whisper-env/bin/python`,
    WHISPER_MODEL: "small",
    WHISPER_CACHE: `${ROOT}/whisper-models`,
    MAX_RUN_SECONDS: "2100",
    IDLE_EXIT_SECONDS: "30",
    REMOTION_CONCURRENCY: "4",
    HOME: ROOT,
    PATH: `${ROOT}/.local/bin:${ROOT}/.deno/bin:/vercel/.local/bin:/vercel/.deno/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`
  };
}
function sandboxName(env) {
  return env.RENDER_SANDBOX_NAME || SANDBOX_NAME;
}
async function triggerRunner(env, opts = {}) {
  try {
    const settings = await getSettings(env);
    const now = nowMs();
    const engine = engineState(settings, now);
    if (!opts.force && engine.runnerOnline) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud d\xE9j\xE0 en cours." };
    }
    const last = Number(settings.sandbox_last_trigger || 0);
    if (!opts.force && last > 0 && now - last < TRIGGER_COOLDOWN_MS) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud d\xE9j\xE0 lanc\xE9." };
    }
    await setSetting(env, "sandbox_last_trigger", String(now));
    const sandbox = await Sandbox.getOrCreate({
      name: sandboxName(env),
      timeout: SANDBOX_TIMEOUT_MS,
      resources: { vcpus: 4 },
      onCreate: async (sb) => {
        await sb.runCommand({ cmd: "bash", args: ["-c", bootstrapScript(env)], detached: true, sudo: true }).catch((e) => console.error("sandbox bootstrap", e));
      }
    });
    await sandbox.runCommand({
      cmd: "bash",
      args: ["-c", workerLaunchScript(env)],
      cwd: ROOT,
      env: runnerEnv(env),
      detached: true
    });
    try {
      await sandbox.extendTimeout(10 * 60 * 1e3);
    } catch {
    }
    await setSetting(env, "sandbox_name", sandboxName(env));
    return { ok: true, mode: "cloud", detail: "Rendu lanc\xE9 dans le cloud Vercel." };
  } catch (e) {
    return { ok: false, mode: "cloud", detail: `Sandbox Vercel : ${e.message || "erreur inconnue"}` };
  }
}
async function stopSandbox(env, name) {
  try {
    const sandbox = await Sandbox.get({ name: name || sandboxName(env) });
    await sandbox.stop();
    return true;
  } catch (e) {
    console.warn("stopSandbox", e.message);
    return false;
  }
}

// src/worker/watchdog.ts
var MAX_AUTO_ATTEMPTS = 3;
var ACTIVE_STALE_MS = 2 * 60 * 1e3;
var FAILED_MSG = "Le moteur de rendu a \xE9t\xE9 interrompu plusieurs fois. Relancez le projet.";
var WATCHDOG_THROTTLE_MS = 6e4;
var QUEUED_STALL_MS = 9e4;
async function requeueStaleProjects(env, now, runnerOnline) {
  const placeholders = RUNNER_STATUSES.map(() => "?").join(", ");
  const offlineCutoff = now - ACTIVE_STALE_MS;
  const { results } = await env.DB.prepare(
    `SELECT id, campaign_id, attempts FROM projects
     WHERE status IN (${placeholders})
       AND ((lease_until IS NOT NULL AND lease_until < ?) OR (? = 1 AND updated_at < ?))`
  ).bind(...RUNNER_STATUSES, now, runnerOnline ? 0 : 1, offlineCutoff).all();
  const rows = results || [];
  if (!rows.length) return { requeued: 0, failed: 0 };
  const stmts = [];
  let requeued = 0;
  let failed = 0;
  for (const r of rows) {
    const id = String(r.id);
    const attempts = Number(r.attempts ?? 0);
    if (attempts >= MAX_AUTO_ATTEMPTS) {
      failed++;
      stmts.push(
        env.DB.prepare(
          `UPDATE projects SET status='error', stage='Erreur', error=?, lease_until=NULL, updated_at=?
           WHERE id=? AND status IN (${placeholders})`
        ).bind(FAILED_MSG, now, id, ...RUNNER_STATUSES)
      );
      if (r.campaign_id) {
        stmts.push(
          env.DB.prepare(
            "UPDATE campaigns SET status='error', error=?, updated_at=? WHERE generation_id=? AND status='generating'"
          ).bind(FAILED_MSG, now, id)
        );
      }
    } else {
      requeued++;
      stmts.push(
        env.DB.prepare(
          `UPDATE projects SET status='queued', stage='Reprise apr\xE8s interruption', lease_until=NULL, updated_at=?
           WHERE id=? AND status IN (${placeholders})`
        ).bind(now, id, ...RUNNER_STATUSES)
      );
      if (r.campaign_id) {
        stmts.push(
          env.DB.prepare(
            "UPDATE campaigns SET status='generating', error=NULL, updated_at=? WHERE generation_id=? AND status != 'generating'"
          ).bind(now, id)
        );
      }
    }
  }
  await env.DB.batch(stmts);
  return { requeued, failed };
}
async function runWatchdog(env, opts = {}) {
  const now = opts.now ?? Date.now();
  const engine = engineState(await getSettings(env), now);
  const runnerOnline = engine.runnerOnline;
  const { requeued, failed } = await requeueStaleProjects(env, now, runnerOnline);
  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status='queued'").first();
  const queued = Number(countRow?.n ?? 0);
  const placeholders = RUNNER_STATUSES.map(() => "?").join(", ");
  const liveRow = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${placeholders}) AND lease_until IS NOT NULL AND lease_until > ?`
  ).bind(...RUNNER_STATUSES, now).first();
  const activeLive = Number(liveRow?.n ?? 0);
  const oldestRow = await env.DB.prepare("SELECT MIN(updated_at) AS oldest FROM projects WHERE status='queued'").first();
  const queuedWaitingMs = queued > 0 ? now - Number(oldestRow?.oldest ?? now) : 0;
  const runnerStalled = requeued > 0 || queuedWaitingMs >= QUEUED_STALL_MS;
  let stopped = false;
  let dispatched = false;
  let detail = "";
  if (queued === 0 && requeued === 0) {
    detail = activeLive > 0 ? "projet actif (verrou vivant)" : "file vide";
  } else if (runnerOnline && (activeLive > 0 || !runnerStalled)) {
    detail = "runner actif";
  } else {
    if (runnerOnline) {
      await stopSandbox(env);
      await setSetting(env, "cloud_runner_last_seen", "0").catch(() => void 0);
      stopped = true;
    }
    const res = await triggerRunner(env, { force: true });
    dispatched = res.ok;
    detail = res.ok ? stopped ? "runner bloqu\xE9 relanc\xE9 dans une sandbox neuve" : "moteur Vercel r\xE9veill\xE9" : res.detail || "\xE9chec du d\xE9clenchement";
  }
  const result = {
    at: now,
    requeued,
    failed,
    queued,
    runnerOnline,
    workflowActive: null,
    stopped,
    dispatched,
    detail
  };
  await purgeExpiredNeonKV(env, now).catch((e) => console.error("purge kv_store error", e));
  await setSetting(env, "watchdog_last_run", String(now));
  await setSetting(
    env,
    "watchdog_last_status",
    JSON.stringify({ requeued, failed, queued, runnerOnline, stopped, dispatched, detail })
  );
  if (dispatched) await setSetting(env, "watchdog_last_dispatch", String(now));
  return result;
}
async function maybeWatchdog(env, minIntervalMs = WATCHDOG_THROTTLE_MS) {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'watchdog_last_run'").first();
    const last = Number(row?.value || 0);
    const now = nowMs();
    if (last > 0 && now - last < minIntervalMs) return null;
    return await runWatchdog(env, { now });
  } catch (e) {
    console.error("maybeWatchdog", e);
    return null;
  }
}

// src/worker/auth.ts
var COOKIE_NAME = "cg_session";
var SESSION_TTL_SEC = 60 * 60 * 24 * 30;
function b64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64url(new Uint8Array(sig));
}
async function createSessionCookie(secret, secure = true) {
  const exp = Math.floor(Date.now() / 1e3) + SESSION_TTL_SEC;
  const sig = await hmac(secret, `cg1:${exp}`);
  const value = `${exp}.${sig}`;
  const parts = [
    `${COOKIE_NAME}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SEC}`
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
function clearSessionCookie(secure = true) {
  const parts = [`${COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
function readCookie(request, name) {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}
async function isAuthenticated(request, secret) {
  if (!secret) return false;
  const raw = readCookie(request, COOKIE_NAME);
  if (!raw) return false;
  const [expRaw, sig] = raw.split(".");
  const exp = parseInt(expRaw, 10);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1e3)) return false;
  const expected = await hmac(secret, `cg1:${exp}`);
  return safeEqual(sig || "", expected);
}
async function checkPassword(input, expected) {
  if (!expected) return false;
  return safeEqual(input || "", expected);
}

// src/worker/postiz.ts
function resolvePostizBase(input) {
  let raw = String(input || "").trim();
  if (!raw) raw = "https://api.postiz.com";
  if (/\s/.test(raw)) throw new Error("Adresse Postiz invalide : pas d'espace dans l'URL.");
  const scheme = raw.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme && !/^https?$/i.test(scheme[1])) {
    throw new Error("Adresse Postiz invalide : utilisez une adresse https:// (ou http:// en local).");
  }
  if (!scheme) raw = `https://${raw}`;
  raw = raw.replace(/\/+$/, "");
  if (/\/public\/v1$/i.test(raw)) {
    let already;
    try {
      already = new URL(raw);
    } catch {
      throw new Error("Adresse Postiz invalide.");
    }
    if (!already.hostname) throw new Error("Adresse Postiz invalide.");
    return raw;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Adresse Postiz invalide.");
  }
  if (!url.hostname || !url.hostname.includes(".") && url.hostname !== "localhost") {
    throw new Error("Adresse Postiz invalide : indiquez le domaine de votre instance (ex. https://postiz.mondomaine.com).");
  }
  if (url.hostname === "api.postiz.com") return `${url.origin}/public/v1`;
  return `${raw}/api/public/v1`;
}
async function postizFetch(cfg, path, init = {}) {
  const url = `${cfg.base.replace(/\/+$/, "")}${path}`;
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", cfg.key);
  if (!(init.body instanceof FormData) && init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  let res;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e) {
    throw new Error(
      `Impossible de joindre Postiz (${cfg.base}). V\xE9rifiez l'URL de votre instance. ${e.message}`
    );
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = extractPostizError(data) || `Erreur Postiz (${res.status})`;
    throw new Error(`Postiz ${res.status} : ${msg}`);
  }
  return data;
}
function extractPostizError(data) {
  if (!data) return "";
  if (typeof data === "string") return data.slice(0, 300);
  const d = data;
  if (typeof d.message === "string") return d.message;
  if (typeof d.msg === "string") return d.msg;
  if (typeof d.error === "string") return d.error;
  if (Array.isArray(d.message)) return d.message.join(", ");
  if (d.error && typeof d.error === "object") {
    const e = d.error;
    if (typeof e.message === "string") return e.message;
  }
  return JSON.stringify(data).slice(0, 300);
}
async function listIntegrations(cfg) {
  const data = await postizFetch(cfg, "/integrations", { method: "GET" });
  const list = Array.isArray(data) ? data : data?.integrations ?? [];
  if (!Array.isArray(list)) return [];
  return list.filter((i) => !!i && typeof i === "object").map((i) => ({
    id: String(i.id ?? ""),
    name: String(i.name ?? i.identifier ?? "Cha\xEEne"),
    identifier: String(i.identifier ?? ""),
    picture: typeof i.picture === "string" ? i.picture : void 0,
    disabled: Boolean(i.disabled),
    customer: i.customer && typeof i.customer === "object" ? {
      id: String(i.customer.id ?? ""),
      name: String(i.customer.name ?? "")
    } : void 0
  })).filter((i) => i.id);
}
async function uploadMedia(cfg, videoUrl, filename) {
  const mediaRes = await fetch(videoUrl);
  if (!mediaRes.ok) {
    throw new Error(`Impossible de r\xE9cup\xE9rer le clip \xE0 envoyer (${mediaRes.status})`);
  }
  const blob = await mediaRes.blob();
  const form = new FormData();
  form.append("file", new File([blob], filename, { type: "video/mp4" }));
  form.append("adjust", "false");
  const data = await postizFetch(cfg, "/upload", { method: "POST", body: form });
  const id = typeof data?.id === "string" ? data.id : "";
  const path = typeof data?.path === "string" ? data.path : "";
  if (!id || !path) {
    throw new Error("Postiz n'a pas renvoy\xE9 de m\xE9dia valide apr\xE8s l'upload");
  }
  return { id, path };
}
function providerSettings({ provider, title, hashtags }) {
  const p = provider.toLowerCase();
  const cleanTitle = String(title || "Clip").replace(/\s+/g, " ").trim();
  const tags = hashtags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean);
  switch (p) {
    case "tiktok":
    case "tiktok-business":
      return {
        __type: p,
        title: cleanTitle.slice(0, 90),
        privacy_level: "PUBLIC_TO_EVERYONE",
        duet: true,
        stitch: true,
        comment: true,
        autoAddMusic: "no",
        brand_content_toggle: false,
        brand_organic_toggle: false,
        video_made_with_ai: false,
        content_posting_method: "DIRECT_POST"
      };
    case "youtube": {
      const ytTags = [];
      let len = 0;
      for (const t of tags) {
        const add = t.length + (/\s/.test(t) ? 2 : 0);
        if (len + add > 480) break;
        len += add;
        ytTags.push({ value: t, label: t });
      }
      return {
        __type: "youtube",
        title: cleanTitle.slice(0, 100),
        type: "public",
        selfDeclaredMadeForKids: "no",
        tags: ytTags,
        made_with_ai: false
      };
    }
    case "instagram":
    case "instagram-standalone":
      return {
        __type: p,
        post_type: "post",
        collaborators: [],
        made_with_ai: false,
        paid_partnership: false
      };
    case "x":
      return { __type: "x", who_can_reply_post: "everyone" };
    case "linkedin":
    case "linkedin-page":
      return { __type: p, post_as_images_carousel: false };
    case "facebook":
      return { __type: "facebook", post_type: "post", made_with_ai: false, title: cleanTitle.slice(0, 120) };
    case "threads":
      return { __type: "threads", made_with_ai: false };
    case "bluesky":
    case "telegram":
    case "mastodon":
    case "nostr":
    case "vk":
      return { __type: p };
    default:
      return { __type: provider };
  }
}
async function createPostizPost(cfg, args) {
  const when = args.scheduledAt ? new Date(args.scheduledAt) : /* @__PURE__ */ new Date();
  if (Number.isNaN(when.getTime())) throw new Error("Date de publication invalide");
  const body = {
    type: args.scheduledAt ? "schedule" : "now",
    date: when.toISOString(),
    shortLink: false,
    tags: [],
    posts: [
      {
        integration: { id: args.integrationId },
        value: [
          {
            content: args.content,
            image: [{ id: args.media.id, path: args.media.path }]
          }
        ],
        settings: providerSettings({
          provider: args.provider,
          title: args.title,
          hashtags: args.hashtags
        })
      }
    ]
  };
  return postizFetch(cfg, "/posts", { method: "POST", body: JSON.stringify(body) });
}
function parsePostizIds(res) {
  try {
    if (Array.isArray(res)) {
      const ids = res.map((r) => r && typeof r === "object" ? r.postId ?? r.id : null).filter(Boolean);
      if (ids.length) return JSON.stringify(ids);
    }
    if (res && typeof res === "object") {
      const r = res;
      if (r.postId || r.id) return JSON.stringify([r.postId ?? r.id]);
      if (Array.isArray(r.posts)) return JSON.stringify(r.posts.map((p) => p.postId ?? p.id).filter(Boolean));
    }
  } catch {
  }
  return safeJsonParse("[]", "[]");
}

// src/worker/index.ts
var app = new Hono();
var PLATFORMS3 = ["tiktok", "reels", "shorts"];
var STYLES3 = ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"];
var ENGINES2 = ["remotion", "hyperframes", "ffmpeg"];
function mapProject(r, withTranscript = false) {
  const p = {
    id: String(r.id),
    title: String(r.title ?? ""),
    sourceType: r.source_type === "upload" ? "upload" : r.source_type === "campaign" ? "campaign" : "url",
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    sourceUrl: r.source_url ? String(r.source_url) : null,
    fileName: r.file_name ? String(r.file_name) : null,
    fileSize: Number(r.file_size ?? 0),
    platform: PLATFORMS3.includes(r.platform) ? r.platform : "tiktok",
    style: STYLES3.includes(r.style) ? r.style : "neon",
    language: String(r.language ?? "auto"),
    clipCount: Number(r.clip_count ?? 5),
    minDur: Number(r.min_dur ?? 15),
    maxDur: Number(r.max_dur ?? 60),
    engine: ENGINES2.includes(r.engine) ? r.engine : "remotion",
    options: { ...DEFAULT_OPTIONS, ...safeJsonParse(r.options, {}) },
    status: String(r.status ?? "queued"),
    progress: Number(r.progress ?? 0),
    stage: String(r.stage ?? ""),
    error: r.error ? String(r.error) : null,
    durationSec: r.duration_sec != null ? Number(r.duration_sec) : null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
    clipsCount: r.clips_count != null ? Number(r.clips_count) : void 0
  };
  if (withTranscript) {
    p.transcript = safeJsonParse(r.transcript, null);
  }
  return p;
}
function mapClip(r) {
  const scores = safeJsonParse(r.scores, {});
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    idx: Number(r.idx ?? 0),
    title: String(r.title ?? ""),
    hook: String(r.hook ?? ""),
    description: String(r.description ?? ""),
    caption: String(r.caption ?? ""),
    hashtags: safeJsonParse(r.hashtags, []),
    quote: String(r.quote ?? ""),
    reason: String(r.reason ?? ""),
    startSec: Number(r.start_sec ?? 0),
    endSec: Number(r.end_sec ?? 0),
    score: Number(r.score ?? 0),
    scores,
    videoUrl: r.video_url ? String(r.video_url) : null,
    coverUrl: r.cover_url ? String(r.cover_url) : null,
    renderEngine: r.render_engine ? String(r.render_engine) : null,
    width: r.width != null ? Number(r.width) : null,
    height: r.height != null ? Number(r.height) : null,
    durationSec: r.duration_sec != null ? Number(r.duration_sec) : null,
    sizeBytes: r.size_bytes != null ? Number(r.size_bytes) : null,
    createdAt: Number(r.created_at ?? 0)
  };
}
function chunkSizeBytes(env) {
  return int(env.CHUNK_MB, 4, 1, 20) * 1024 * 1024;
}
async function cleanupUploads(env, projectId, chunkCount) {
  const jobs = [];
  const total = Math.min(chunkCount, 100);
  for (let i = 0; i < total; i++) {
    jobs.push(env.UPLOADS.delete(`up/${projectId}/${i}`).catch(() => void 0));
  }
  await Promise.all(jobs);
}
var GITHUB_HEADERS = {
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": "clip-and-go-worker",
  "content-type": "application/json"
};
async function deleteReleaseAssets(env, projectId) {
  const token = env.GITHUB_DISPATCH_TOKEN;
  if (!token) return;
  const repo = env.GITHUB_REPO || "SuccessNFB/clip-and-go";
  const tag = `media-${projectId}`;
  const headers = { ...GITHUB_HEADERS, authorization: `Bearer ${token}` };
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (res.ok) {
      const rel = await res.json();
      if (rel.id) {
        await fetch(`https://api.github.com/repos/${repo}/releases/${rel.id}`, { method: "DELETE", headers });
      }
    }
    await fetch(`https://api.github.com/repos/${repo}/git/refs/tags/${encodeURIComponent(tag)}`, {
      method: "DELETE",
      headers
    });
  } catch {
  }
}
async function failStaleUploads(env) {
  const now = nowMs();
  const cutoff = now - 2 * 60 * 60 * 1e3;
  await env.DB.prepare(
    `UPDATE projects SET status='error', stage='Erreur', lease_until=NULL, updated_at=?,
       error='Envoi interrompu : le fichier n''a pas \xE9t\xE9 re\xE7u en entier. Relancez l''import.'
     WHERE status='uploading' AND updated_at < ?`
  ).bind(now, cutoff).run();
}
async function authed(c) {
  return isAuthenticated(c.req.raw, c.env.SESSION_SECRET);
}
app.use("/api/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/runner/") || path.startsWith("/api/auth/") || path.startsWith("/api/cron/") || path === "/api/public/status") {
    await next();
    return;
  }
  if (!await authed(c)) {
    return error("Session expir\xE9e. Reconnectez-vous au studio.", 401);
  }
  await next();
});
app.get("/api/public/status", async (c) => {
  await maybeWatchdog(c.env);
  const engine = engineState(await getSettings(c.env));
  const counts = await c.env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM projects) AS projects, (SELECT COUNT(*) FROM clips WHERE video_url IS NOT NULL) AS clips"
  ).first();
  return json({
    appName: c.env.APP_NAME,
    runnerOnline: engine.runnerOnline,
    stats: { projects: Number(counts?.projects ?? 0), clips: Number(counts?.clips ?? 0) }
  });
});
app.get("/api/cron/watchdog", async (c) => {
  const secret = c.env.CRON_SECRET;
  const auth = c.req.header("authorization") || "";
  const vercelCron = Boolean(c.req.header("x-vercel-cron"));
  if (secret && auth !== `Bearer ${secret}` && !vercelCron) return error("Non autoris\xE9.", 401);
  return json(await runWatchdog(c.env));
});
app.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const password = str(body.password);
  if (!c.env.STUDIO_PASSWORD || !c.env.SESSION_SECRET) {
    return error("Le studio n'est pas encore configur\xE9 (mot de passe manquant).", 503);
  }
  if (!password || !await checkPassword(password, c.env.STUDIO_PASSWORD)) {
    await new Promise((r) => setTimeout(r, 450));
    return error("Code d'acc\xE8s incorrect.", 401);
  }
  const cookie = await createSessionCookie(c.env.SESSION_SECRET, new URL(c.req.url).protocol === "https:");
  const res = json({ ok: true });
  res.headers.set("set-cookie", cookie);
  return res;
});
app.post("/api/auth/logout", async (c) => {
  const res = json({ ok: true });
  res.headers.set("set-cookie", clearSessionCookie(new URL(c.req.url).protocol === "https:"));
  return res;
});
app.get("/api/auth/me", async (c) => json({ authed: await authed(c), appName: c.env.APP_NAME }));
app.get("/api/projects", async (c) => {
  await failStaleUploads(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM clips c WHERE c.project_id = p.id AND c.video_url IS NOT NULL) AS clips_count
     FROM projects p ORDER BY p.created_at DESC LIMIT 60`
  ).all();
  return json({ projects: (results || []).map((r) => mapProject(r)) });
});
app.post("/api/projects", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) return error("Requ\xEAte invalide.");
  const sourceType = body.sourceType === "upload" ? "upload" : "url";
  const env = c.env;
  const maxUploadMb = int(env.MAX_UPLOAD_MB, 400, 10, 2e3);
  const chunkBytes2 = chunkSizeBytes(env);
  const id = newId("prj");
  const now = nowMs();
  await failStaleUploads(env);
  const active = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM projects WHERE status IN (${ACTIVE_STATUSES.map(() => "?").join(",")})`
  ).bind(...ACTIVE_STATUSES).first();
  if (Number(active?.n ?? 0) >= 3) {
    return error("3 projets sont d\xE9j\xE0 en file. Attendez qu'ils se terminent avant d'en lancer un nouveau.", 429);
  }
  const platform = PLATFORMS3.includes(body.platform) ? body.platform : "tiktok";
  const style = STYLES3.includes(body.style) ? body.style : "neon";
  const engine = ENGINES2.includes(body.engine) ? body.engine : "remotion";
  const language = /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(str(body.language, "auto")) ? str(body.language, "auto").toLowerCase() : "auto";
  const clipCount = int(body.clipCount, 5, 1, 10);
  let minDur = int(body.minDur, 15, 10, 90);
  let maxDur = int(body.maxDur, 60, 12, 120);
  if (maxDur <= minDur + 4) maxDur = minDur + 15;
  if (maxDur > 120) maxDur = 120;
  const rawOptions = body.options && typeof body.options === "object" ? body.options : {};
  const options = {
    captions: rawOptions.captions !== false,
    hook: rawOptions.hook !== false,
    progress: rawOptions.progress !== false,
    watermark: rawOptions.watermark !== false
  };
  let title = str(body.title).trim().slice(0, 110);
  let sourceUrl = null;
  let fileName = null;
  let fileSize = 0;
  let chunks = 0;
  let status = "queued";
  let stage = "En file d\u2019attente";
  if (sourceType === "url") {
    sourceUrl = str(body.sourceUrl).trim();
    if (!/^https?:\/\/[^\s]+$/i.test(sourceUrl) || sourceUrl.length > 1200) {
      return error("Collez un lien vid\xE9o valide (YouTube, TikTok, Instagram, ou un lien .mp4).");
    }
    try {
      if (!title) title = new URL(sourceUrl).hostname.replace(/^www\./, "");
    } catch {
      return error("Lien invalide.");
    }
  } else {
    fileName = str(body.fileName).trim().slice(0, 160) || "video.mp4";
    const rawFileSize = Number(body.fileSize);
    if (!Number.isFinite(rawFileSize) || rawFileSize < 1024) return error("Fichier vide ou invalide.");
    if (rawFileSize > maxUploadMb * 1024 * 1024) return error(`Fichier trop lourd (max ${maxUploadMb} Mo).`);
    fileSize = Math.round(rawFileSize);
    chunks = Math.ceil(fileSize / chunkBytes2);
    const maxChunksMb = Math.min(maxUploadMb, 100 * Math.round(chunkBytes2 / 1048576));
    if (chunks > 100) return error(`Fichier trop lourd pour l'envoi direct (max ${maxChunksMb} Mo).`);
    status = "uploading";
    stage = "Envoi de la vid\xE9o";
    if (!title) title = fileName.replace(/\.[a-z0-9]{2,5}$/i, "").slice(0, 100);
  }
  if (!title) title = "Projet sans titre";
  await env.DB.prepare(
    `INSERT INTO projects (id, title, source_type, source_url, file_name, file_size, chunk_count, platform, style, language,
      clip_count, min_dur, max_dur, engine, options, status, progress, stage, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    title,
    sourceType,
    sourceUrl,
    fileName,
    fileSize,
    chunks,
    platform,
    style,
    language,
    clipCount,
    minDur,
    maxDur,
    engine,
    JSON.stringify(options),
    status,
    0,
    stage,
    now,
    now
  ).run();
  let dispatch = { ok: false };
  if (sourceType === "url") dispatch = await triggerRunner(env);
  const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  const project = mapProject(row || {});
  return json(
    {
      project,
      upload: sourceType === "upload" ? { chunkSize: chunkBytes2, chunks, chunkUrl: `/api/projects/${id}/upload` } : null,
      dispatch
    },
    201
  );
});
app.get("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  await maybeWatchdog(c.env);
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  if (!row) return error("Projet introuvable.", 404);
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all();
  const project = mapProject(row, true);
  const clips = (results || []).map(mapClip);
  const chunkBytes2 = chunkSizeBytes(c.env);
  return json({
    project,
    clips,
    upload: project.status === "uploading" ? { chunkSize: chunkBytes2, chunks: Number(row.chunk_count ?? 0), chunkUrl: `/api/projects/${id}/upload` } : null
  });
});
app.post("/api/agent/plan", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { results } = await c.env.DB.prepare("SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 60").all();
  const campaigns = (results || []).map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name ?? ""),
    status: ["draft", "generating", "done", "error"].includes(String(r.status)) ? String(r.status) : "draft",
    error: r.error ? String(r.error) : null,
    generationId: r.generation_id ? String(r.generation_id) : null,
    folder: `campaigns/${String(r.slug)}`,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  }));
  const plan = buildAgentPlan(body, campaigns);
  return json({ plan });
});
app.post("/api/projects/:id/recopy", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  if (!row) return error("Projet introuvable.", 404);
  const body = await c.req.json().catch(() => ({}));
  const project = mapProject(row);
  const { results } = await c.env.DB.prepare("SELECT * FROM clips WHERE project_id = ? ORDER BY idx ASC").bind(id).all();
  const clips = (results || []).map(mapClip);
  if (!clips.length) return error("Aucun clip \xE0 r\xE9\xE9crire pour ce projet.", 409);
  const seedNum = Number(body.seed);
  const seed = Number.isFinite(seedNum) ? Math.floor(seedNum) : Math.floor(nowMs() / 1e3);
  const stmts = [];
  const updated = [];
  clips.forEach((clip, i) => {
    if (body.clipId && clip.id !== body.clipId) return;
    const copy = recopyClip({ clip, project, round: seed + i });
    stmts.push(
      c.env.DB.prepare("UPDATE clips SET title = ?, hook = ?, description = ?, caption = ?, hashtags = ? WHERE id = ?").bind(
        copy.title,
        copy.hook,
        copy.description,
        copy.caption,
        JSON.stringify(copy.hashtags),
        clip.id
      )
    );
    updated.push({ ...clip, ...copy });
  });
  if (!stmts.length) return error("Clip introuvable dans ce projet.", 404);
  await c.env.DB.batch(stmts);
  return json({ ok: true, clips: updated, updated: updated.length });
});
app.delete("/api/projects/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  if (!row) return error("Projet introuvable.", 404);
  const delStmts = [
    c.env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM posts WHERE project_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(id)
  ];
  if (row.source_type === "campaign" && row.campaign_id) {
    delStmts.push(
      c.env.DB.prepare("UPDATE campaigns SET generation_id = NULL, status = 'draft', error = NULL, updated_at = ? WHERE id = ? AND generation_id = ?").bind(
        nowMs(),
        String(row.campaign_id),
        id
      )
    );
  }
  await c.env.DB.batch(delStmts);
  await cleanupUploads(c.env, id, Number(row.chunk_count ?? 0));
  await c.env.UPLOADS.delete(`manifest/${id}`).catch(() => void 0);
  await deleteReleaseAssets(c.env, id);
  return json({ ok: true });
});
app.post("/api/projects/:id/retry", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "error") return error("Ce projet n'est pas en erreur.", 409);
  if (row.source_type === "upload") {
    const first = await c.env.UPLOADS.get(`up/${id}/0`, "arrayBuffer");
    if (!first) {
      return error("Le fichier source a \xE9t\xE9 nettoy\xE9 apr\xE8s le traitement. Relancez un nouvel import.", 410);
    }
  }
  const now = nowMs();
  const retryStmts = [
    c.env.DB.prepare("DELETE FROM clips WHERE project_id = ? AND video_url IS NULL").bind(id),
    c.env.DB.prepare(
      "UPDATE projects SET status='queued', error=NULL, progress=0, stage='En file d\u2019attente', lease_until=NULL, attempts=0, updated_at=? WHERE id=?"
    ).bind(now, id)
  ];
  if (row.source_type === "campaign" && row.campaign_id) {
    retryStmts.push(
      c.env.DB.prepare("UPDATE campaigns SET status='generating', error=NULL, updated_at=? WHERE id=?").bind(now, String(row.campaign_id))
    );
  }
  await c.env.DB.batch(retryStmts);
  const dispatch = await triggerRunner(c.env);
  return json({ ok: true, dispatch });
});
app.put("/api/projects/:id/upload/:index", async (c) => {
  const id = c.req.param("id");
  const index = int(c.req.param("index"), -1, -1, 100);
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "uploading") return error("Cet envoi est d\xE9j\xE0 termin\xE9.", 409);
  const chunks = Number(row.chunk_count ?? 0);
  if (index < 0 || index >= chunks) return error("Morceau invalide.", 400);
  const chunkBytes2 = chunkSizeBytes(c.env);
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength <= 0) return error("Morceau vide.", 400);
  if (buf.byteLength > chunkBytes2) return error("Morceau trop volumineux.", 413);
  await c.env.UPLOADS.put(`up/${id}/${index}`, buf, { expirationTtl: 60 * 60 * 24 * 7 });
  const uploaded = safeJsonParse(row.uploaded_chunks, []);
  if (!uploaded.includes(index)) {
    uploaded.push(index);
    uploaded.sort((a, b) => a - b);
    await c.env.DB.prepare("UPDATE projects SET uploaded_chunks = ?, progress = ?, stage = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(uploaded), Math.min(95, Math.round(uploaded.length / chunks * 100)), "Envoi de la vid\xE9o", nowMs(), id).run();
  }
  return json({ ok: true, index, received: uploaded.length, chunks });
});
app.post("/api/projects/:id/upload/complete", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  if (!row) return error("Projet introuvable.", 404);
  if (row.status !== "uploading") return json({ ok: true, project: mapProject(row) });
  const chunks = Number(row.chunk_count ?? 0);
  const uploaded = new Set(safeJsonParse(row.uploaded_chunks, []));
  const missing = [];
  for (let i = 0; i < chunks; i++) if (!uploaded.has(i)) missing.push(i);
  if (missing.length) return error("Il manque des morceaux de la vid\xE9o.", 400, { missing });
  const now = nowMs();
  await c.env.DB.prepare(
    "UPDATE projects SET status='queued', progress=0, stage='En file d\u2019attente', updated_at=? WHERE id=? AND status='uploading'"
  ).bind(now, id).run();
  const dispatch = await triggerRunner(c.env);
  const updated = await c.env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
  return json({ ok: true, project: mapProject(updated || row), dispatch });
});
app.get("/api/clips", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, p.title AS project_title, p.platform AS project_platform
     FROM clips c JOIN projects p ON p.id = c.project_id
     WHERE c.video_url IS NOT NULL ORDER BY c.created_at DESC, c.idx ASC LIMIT 200`
  ).all();
  const clips = (results || []).map((r) => ({
    ...mapClip(r),
    projectTitle: String(r.project_title ?? ""),
    projectPlatform: r.project_platform
  }));
  return json({ clips });
});
app.patch("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const row = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first();
  if (!row) return error("Clip introuvable.", 404);
  const clip = mapClip(row);
  const title = body.title !== void 0 ? str(body.title).trim().slice(0, 90) : clip.title;
  const hook = body.hook !== void 0 ? str(body.hook).trim().slice(0, 90) : clip.hook;
  const caption = body.caption !== void 0 ? str(body.caption).trim().slice(0, 1200) : clip.caption;
  const description = body.description !== void 0 ? str(body.description).trim().slice(0, 400) : clip.description;
  let hashtags = clip.hashtags;
  if (Array.isArray(body.hashtags)) {
    hashtags = body.hashtags.map((t) => String(t).trim()).filter(Boolean).map((t) => t.startsWith("#") ? t : `#${t}`).slice(0, 10);
  }
  if (!title) return error("Le titre ne peut pas \xEAtre vide.");
  await c.env.DB.prepare("UPDATE clips SET title=?, hook=?, caption=?, description=?, hashtags=? WHERE id=?").bind(title, hook, caption, description, JSON.stringify(hashtags), id).run();
  const updated = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(id).first();
  return json({ clip: mapClip(updated || row) });
});
app.delete("/api/clips/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM clips WHERE id = ?").bind(id).run();
  return json({ ok: true });
});
function postizBaseFromSettings(s) {
  try {
    return resolvePostizBase(s.postiz_base || "https://api.postiz.com");
  } catch {
    return "https://api.postiz.com/public/v1";
  }
}
function channelsFromSettings(s) {
  return safeJsonParse(s.postiz_integrations, []);
}
function settingsPayload(s) {
  return {
    postizBase: s.postiz_base ? postizBaseFromSettings(s) : "https://api.postiz.com",
    hasPostizKey: Boolean(s.postiz_key),
    channels: channelsFromSettings(s),
    lastPostizTest: s.postiz_last_test ? Number(s.postiz_last_test) : null,
    hasYtCookies: Boolean(s.yt_cookies_b64),
    ytCookiesUpdatedAt: s.yt_cookies_updated_at ? Number(s.yt_cookies_updated_at) : null
  };
}
app.get("/api/settings", async (c) => {
  return json(settingsPayload(await getSettings(c.env)));
});
app.put("/api/settings", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (typeof body.postizBase === "string" && body.postizBase.trim()) {
    let base;
    try {
      base = resolvePostizBase(body.postizBase);
    } catch (e) {
      return error(e.message);
    }
    await setSetting(c.env, "postiz_base", base);
  }
  if (typeof body.postizKey === "string" && body.postizKey.trim()) {
    await setSetting(c.env, "postiz_key", body.postizKey.trim());
  }
  if (body.clearPostizKey === true) {
    await deleteSetting(c.env, "postiz_key");
    await deleteSetting(c.env, "postiz_integrations");
  }
  if (typeof body.ytCookiesText === "string" && body.ytCookiesText.trim()) {
    const txt = body.ytCookiesText.trim();
    if (txt.length < 20 || txt.length > 4e5 || !/youtube\.com/i.test(txt) || !/\t/.test(txt)) {
      return error("Fichier cookies YouTube invalide : exportez cookies.txt au format Netscape depuis votre navigateur.");
    }
    await setSetting(c.env, "yt_cookies_b64", bytesToBase642(new TextEncoder().encode(txt)));
    await setSetting(c.env, "yt_cookies_updated_at", String(nowMs()));
  }
  if (body.clearYtCookies === true) {
    await deleteSetting(c.env, "yt_cookies_b64");
    await deleteSetting(c.env, "yt_cookies_updated_at");
  }
  return json(settingsPayload(await getSettings(c.env)));
});
app.post("/api/postiz/test", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const s = await getSettings(c.env);
  let base;
  try {
    base = resolvePostizBase(str(body.postizBase) || s.postiz_base || "https://api.postiz.com");
  } catch (e) {
    return error(e.message);
  }
  const key = str(body.postizKey).trim() || s.postiz_key || "";
  if (!key) return error("Ajoutez d'abord votre cl\xE9 API Postiz (R\xE9glages \u2192 API).");
  try {
    const channels = await listIntegrations({ base, key });
    await setSetting(c.env, "postiz_base", base);
    await setSetting(c.env, "postiz_key", key);
    await setSetting(c.env, "postiz_integrations", JSON.stringify(channels));
    await setSetting(c.env, "postiz_last_test", String(nowMs()));
    return json({ ok: true, base, channels });
  } catch (e) {
    return error(e.message, 502);
  }
});
app.post("/api/postiz/schedule", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const clipId = str(body.clipId);
  const integrationId = str(body.integrationId);
  const content = str(body.content).trim().slice(0, 2200);
  const scheduledAt = body.scheduledAt ? str(body.scheduledAt) : null;
  if (!clipId || !integrationId) return error("Clip et cha\xEEne sont obligatoires.");
  if (!content) return error("La l\xE9gende ne peut pas \xEAtre vide.");
  if (scheduledAt) {
    const d = new Date(scheduledAt);
    if (Number.isNaN(d.getTime())) return error("Date de publication invalide.");
    if (d.getTime() < Date.now() + 30 * 1e3) return error("Choisissez une date dans le futur (ou publiez maintenant).");
  }
  const s = await getSettings(c.env);
  const key = s.postiz_key || "";
  if (!key) return error("Postiz n'est pas connect\xE9. Ajoutez votre cl\xE9 API dans Publier \u2192 Connexion Postiz.", 412);
  const cfg = { base: postizBaseFromSettings(s), key };
  const clipRow = await c.env.DB.prepare("SELECT * FROM clips WHERE id = ?").bind(clipId).first();
  if (!clipRow) return error("Clip introuvable.", 404);
  const clip = mapClip(clipRow);
  if (!clip.videoUrl) return error("Ce clip n'a pas encore de fichier vid\xE9o.", 409);
  const postId = newId("post");
  const now = nowMs();
  try {
    let channels = channelsFromSettings(s);
    let channel = channels.find((ch) => ch.id === integrationId);
    if (!channel) {
      channels = await listIntegrations(cfg);
      await setSetting(c.env, "postiz_integrations", JSON.stringify(channels));
      channel = channels.find((ch) => ch.id === integrationId);
    }
    if (!channel) throw new Error("Cha\xEEne introuvable dans Postiz. Reconnectez vos r\xE9seaux puis actualisez.");
    if (channel.disabled) throw new Error("Cette cha\xEEne est d\xE9sactiv\xE9e dans Postiz. Reconnectez-la.");
    const media = await uploadMedia(cfg, clip.videoUrl, `${clip.id}.mp4`);
    const res = await createPostizPost(cfg, {
      integrationId,
      provider: channel.identifier,
      content,
      media,
      title: clip.title,
      hashtags: clip.hashtags,
      scheduledAt
    });
    const postizIds = parsePostizIds(res);
    await c.env.DB.prepare(
      `INSERT INTO posts (id, clip_id, project_id, provider, integration_id, integration_name, content, scheduled_at, status, postiz_post_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      postId,
      clip.id,
      clip.projectId,
      channel.identifier,
      integrationId,
      channel.name,
      content,
      scheduledAt ? new Date(scheduledAt).toISOString() : new Date(now).toISOString(),
      scheduledAt ? "scheduled" : "published",
      postizIds,
      now
    ).run();
    return json({ ok: true, id: postId, postiz: res });
  } catch (e) {
    const message = e.message || "Erreur Postiz";
    await c.env.DB.prepare(
      `INSERT INTO posts (id, clip_id, project_id, provider, integration_id, integration_name, content, scheduled_at, status, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'error', ?, ?)`
    ).bind(postId, clip.id, clip.projectId, null, integrationId, null, content, scheduledAt, message.slice(0, 500), now).run();
    return error(message, 502);
  }
});
app.get("/api/posts", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT po.*, c.title AS clip_title, c.cover_url AS clip_cover
     FROM posts po LEFT JOIN clips c ON c.id = po.clip_id
     ORDER BY po.created_at DESC LIMIT 60`
  ).all();
  const posts = (results || []).map((r) => ({
    id: String(r.id),
    clipId: r.clip_id ? String(r.clip_id) : null,
    projectId: r.project_id ? String(r.project_id) : null,
    provider: r.provider ? String(r.provider) : null,
    integrationId: r.integration_id ? String(r.integration_id) : null,
    integrationName: r.integration_name ? String(r.integration_name) : null,
    content: String(r.content ?? ""),
    scheduledAt: r.scheduled_at ? String(r.scheduled_at) : null,
    status: String(r.status ?? "scheduled"),
    postizPostId: r.postiz_post_id ? String(r.postiz_post_id) : null,
    error: r.error ? String(r.error) : null,
    createdAt: Number(r.created_at ?? 0),
    clipTitle: r.clip_title ? String(r.clip_title) : null,
    clipCover: r.clip_cover ? String(r.clip_cover) : null
  }));
  return json({ posts });
});
app.get("/api/status", async (c) => {
  const env = c.env;
  await maybeWatchdog(env);
  const s = await getSettings(env);
  const counts = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM projects) AS projects,
            (SELECT COUNT(*) FROM clips WHERE video_url IS NOT NULL) AS clips,
            (SELECT COUNT(*) FROM posts) AS posts`
  ).first();
  const engine = engineState(s);
  const info = {
    appName: env.APP_NAME,
    appUrl: env.APP_URL,
    runner: {
      online: engine.runnerOnline,
      lastSeen: engine.lastSeen,
      mode: engine.mode,
      cloudOnline: engine.cloudOnline
    },
    postiz: {
      configured: Boolean(s.postiz_key),
      base: postizBaseFromSettings(s),
      channels: channelsFromSettings(s)
    },
    github: { dispatchConfigured: Boolean(env.GITHUB_DISPATCH_TOKEN), repo: env.GITHUB_REPO || "SuccessNFB/clip-and-go" },
    watchdog: {
      lastRun: s.watchdog_last_run ? Number(s.watchdog_last_run) : null,
      lastDispatch: s.watchdog_last_dispatch ? Number(s.watchdog_last_dispatch) : null,
      lastStatus: safeJsonParse(s.watchdog_last_status, null)
    },
    storage: "github-releases",
    limits: {
      maxUploadMb: int(env.MAX_UPLOAD_MB, 400, 10, 2e3),
      chunkMb: int(env.CHUNK_MB, 4, 1, 20),
      maxSourceMin: int(env.MAX_SOURCE_MIN, 45, 5, 180)
    },
    stats: { projects: Number(counts?.projects ?? 0), clips: Number(counts?.clips ?? 0), posts: Number(counts?.posts ?? 0) }
  };
  return json(info);
});
app.post("/api/dispatch", async (c) => {
  const res = await triggerRunner(c.env);
  return json(res, res.ok ? 200 : 502);
});
app.use("/api/runner/*", async (c, next) => {
  const auth = c.req.header("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  const okCloud = Boolean(c.env.RUNNER_SECRET) && await safeEqual(token, c.env.RUNNER_SECRET);
  if (!token || !okCloud) {
    return error("Runner non autoris\xE9.", 401);
  }
  await next();
});
registerCampaignRoutes(app, { triggerRunner, activeStatuses: ACTIVE_STATUSES });
async function runnerProject(env, id) {
  return env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
}
async function campaignBriefForProject(env, row) {
  if (row.source_type !== "campaign" || !row.campaign_id) return null;
  const camp = await env.DB.prepare("SELECT brief FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first();
  const brief = safeJsonParse(camp?.brief, null);
  return brief && typeof brief === "object" ? brief : null;
}
app.get("/api/runner/yt-cookies", async (c) => {
  const s = await getSettings(c.env);
  return json({ ytCookiesB64: s.yt_cookies_b64 || "" });
});
app.get("/api/runner/ping", async (c) => {
  const now = nowMs();
  await setSetting(c.env, "cloud_runner_last_seen", String(now));
  await setSetting(c.env, "runner_last_seen", String(now));
  await setSetting(c.env, "runner_mode", "cloud");
  const counts = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE status = 'queued' ").first();
  return json({ ok: true, now, mode: "cloud", queued: Number(counts?.n ?? 0) });
});
app.post("/api/runner/watchdog", async (c) => json(await runWatchdog(c.env)));
app.post("/api/runner/sleep", async (c) => {
  await setSetting(c.env, "cloud_runner_last_seen", "0").catch(() => void 0);
  const stop = stopSandbox(c.env, c.env.RENDER_SANDBOX_NAME || void 0).catch(() => false);
  const stopped = await Promise.race([
    stop,
    new Promise((resolve) => setTimeout(() => resolve(false), 9e4))
  ]);
  if (!stopped) console.warn("sleep : sandbox non arr\xEAt\xE9e dans le d\xE9lai");
  return json({ ok: true, stopped });
});
app.post("/api/runner/claim", async (c) => {
  const env = c.env;
  const now = nowMs();
  const lease = now + 30 * 60 * 1e3;
  const engine = engineState(await getSettings(env), now);
  await requeueStaleProjects(env, now, engine.runnerOnline);
  const res = await env.DB.prepare(
    `UPDATE projects SET status='claimed', stage='Moteur connect\xE9', progress=3, lease_until=?, attempts=attempts+1, updated_at=?
     WHERE id = (SELECT id FROM projects WHERE status='queued' ORDER BY created_at ASC LIMIT 1) AND status='queued'
     RETURNING *`
  ).bind(lease, now).run();
  const row = res.results?.[0];
  if (!row) return c.body(null, 204);
  const project = mapProject(row, true);
  let campaign = null;
  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await env.DB.prepare("SELECT id, slug, name FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first();
    if (camp) campaign = { id: String(camp.id), slug: String(camp.slug), name: String(camp.name) };
  }
  return json({
    project: {
      ...project,
      campaign,
      upload: project.sourceType === "upload" ? { chunks: Number(row.chunk_count ?? 0), fileSize: Number(row.file_size ?? 0) } : null
    }
  });
});
app.get("/api/runner/projects/:id/source", async (c) => {
  const id = c.req.param("id");
  const index = int(c.req.query("chunk"), 0, 0, 100);
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const data = await c.env.UPLOADS.get(`up/${id}/${index}`, "arrayBuffer");
  if (!data) return error("Morceau source introuvable.", 404);
  return new Response(data, {
    status: 200,
    headers: { "content-type": "application/octet-stream", "content-length": String(data.byteLength) }
  });
});
app.post("/api/runner/projects/:id/progress", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const allowed = ["downloading", "transcribing", "analyzing", "rendering"];
  const status = allowed.includes(str(body.status)) ? str(body.status) : null;
  const progress = clamp(int(body.progress, Number(row.progress ?? 0), 0, 99), 0, 99);
  const stage = str(body.stage, String(row.stage ?? "")).slice(0, 160);
  const leaseSec = int(body.leaseSec, 1200, 60, 3600);
  const now = nowMs();
  await c.env.DB.prepare(
    `UPDATE projects SET status = COALESCE(?, status), progress = ?, stage = ?, lease_until = ?,
       duration_sec = COALESCE(?, duration_sec), updated_at = ? WHERE id = ?`
  ).bind(status, progress, stage, now + leaseSec * 1e3, body.durationSec != null ? Number(body.durationSec) : null, now, id).run();
  return json({ ok: true });
});
app.post("/api/runner/projects/:id/transcribe", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const project = mapProject(row);
  const offset = Math.max(0, parseFloat(c.req.query("offset") || "0") || 0);
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength < 200) return error("Audio vide.", 400);
  const now = nowMs();
  await env.DB.prepare("UPDATE projects SET status='transcribing', lease_until=?, updated_at=? WHERE id=?").bind(now + 20 * 60 * 1e3, now, id).run();
  try {
    const t = await transcribeAudio(env, buf, project.language);
    const words = t.words.map((w) => ({ w: w.w, s: round(w.s + offset, 3), e: round(w.e + offset, 3) }));
    const segments = t.segments.map((s) => ({ s: round(s.s + offset, 3), e: round(s.e + offset, 3), text: s.text }));
    return json({ text: t.text, words, segments });
  } catch (e) {
    return error(e.message || "Transcription impossible", 502);
  }
});
app.post("/api/runner/projects/:id/tts", async (c) => {
  const id = c.req.param("id");
  const row = await runnerProject(c.env, id);
  if (!row) return error("Projet introuvable.", 404);
  const brief = await campaignBriefForProject(c.env, row);
  if (brief && (isStrictBrief(brief) || brief.voiceover === false)) {
    return error("Voix-off IA d\xE9sactiv\xE9e pour cette campagne (campagne stricte ou Sans voix-off).", 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const text = str(body.text).replace(/\s+/g, " ").trim().slice(0, 240);
  if (text.length < 2) return error("Texte de voix-off vide.", 400);
  const lang = str(body.lang, "fr").slice(0, 2).toLowerCase();
  const model = lang === "es" ? "@cf/deepgram/aura-2-es" : lang === "en" ? "@cf/deepgram/aura-2-en" : null;
  if (!model) return error(`Voix-off IA indisponible pour la langue \xAB ${lang} \xBB (anglais et espagnol uniquement).`, 422);
  const aiBinding = c.env.AI;
  if (!aiBinding) {
    return error("Voix-off IA indisponible : aucun mod\xE8le cloud n'est configur\xE9 (utilisez la voix originale du clip).", 503);
  }
  let out;
  try {
    const inputs = lang === "es" ? { text } : { text, speaker: "luna" };
    const aiRun = aiBinding.run.bind(aiBinding);
    out = await aiRun(model, inputs, { returnRawResponse: true });
  } catch (e) {
    return error(`Voix-off IA indisponible : ${e.message}`, 502);
  }
  let bytes = null;
  try {
    const stream = out && typeof out.getReader === "function" ? out : null;
    if (out && typeof out.arrayBuffer === "function" && !stream) {
      bytes = new Uint8Array(await out.arrayBuffer());
    } else if (out instanceof ArrayBuffer) bytes = new Uint8Array(out);
    else if (out instanceof Uint8Array) bytes = out;
    else if (stream) {
      const reader = stream.getReader();
      const parts = [];
      let total = 0;
      for (; ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.length) {
          parts.push(value);
          total += value.length;
        }
      }
      bytes = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        bytes.set(p, off);
        off += p.length;
      }
    } else if (out && typeof out.audio === "string") {
      bytes = base64ToBytes2(out.audio);
    }
  } catch {
    bytes = null;
  }
  if (!bytes || bytes.length < 500) return error("Voix-off IA : r\xE9ponse vide du mod\xE8le.", 502);
  return json({ ok: true, model, mime: "audio/mpeg", audio: bytesToBase642(bytes) });
});
app.post("/api/runner/projects/:id/analyze", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const project = mapProject(row);
  const body = await c.req.json().catch(() => ({}));
  const duration = Number(body.duration || 0);
  const utterances = Array.isArray(body.utterances) ? body.utterances : [];
  const append = body.append === true;
  const idxOffset = int(body.idxOffset, 0, 0, 50);
  const briefRaw = body.brief && typeof body.brief === "object" ? body.brief : null;
  const dbBrief = await campaignBriefForProject(env, row);
  const strict = isStrictBrief(dbBrief) || briefRaw?.strict === true;
  const campaign = briefRaw ? {
    strict,
    name: str(briefRaw.name).slice(0, 90) || void 0,
    notes: str(briefRaw.notes).replace(/\s+/g, " ").trim().slice(0, 2e3) || void 0,
    cpm: briefRaw.cpm != null && Number.isFinite(Number(briefRaw.cpm)) ? Number(briefRaw.cpm) : null,
    geo: Array.isArray(briefRaw.geo) ? briefRaw.geo.map((x) => String(x).slice(0, 24)).slice(0, 12) : [],
    tags: Array.isArray(briefRaw.tags) ? briefRaw.tags.map((x) => String(x).slice(0, 40)).slice(0, 15) : [],
    forbidden: Array.isArray(briefRaw.forbidden) ? briefRaw.forbidden.map((x) => String(x).slice(0, 140)).slice(0, 20) : [],
    accounts: Array.isArray(briefRaw.accounts) ? briefRaw.accounts.map((a) => ({ network: str(a?.network).slice(0, 24), handle: str(a?.handle).slice(0, 60) })).filter((a) => a.handle).slice(0, 12) : []
  } : null;
  const clean = utterances.filter((u) => u && typeof u.text === "string" && Number.isFinite(Number(u.s)) && Number.isFinite(Number(u.e))).map((u) => ({ s: Math.max(0, Number(u.s)), e: Math.max(0, Number(u.e)), text: String(u.text).slice(0, 2e3) })).slice(0, 3e3);
  if (!clean.length) return error("Transcription vide.", 400);
  const now = nowMs();
  await env.DB.prepare(
    "UPDATE projects SET status='analyzing', duration_sec=?, transcript=?, lease_until=?, updated_at=? WHERE id=?"
  ).bind(duration || null, JSON.stringify(clean.slice(0, 1500)), now + 15 * 60 * 1e3, now, id).run();
  try {
    const { clips, source, strict: strictApplied } = await analyzeClips(env, {
      utterances: clean,
      duration: duration || clean[clean.length - 1].e,
      clipCount: project.clipCount,
      minDur: project.minDur,
      maxDur: project.maxDur,
      platform: project.platform,
      language: project.language,
      videoTitle: project.title,
      campaign,
      strict
    });
    const created = nowMs();
    const stmts = append ? [] : [env.DB.prepare("DELETE FROM clips WHERE project_id = ?").bind(id)];
    const outClips = [];
    clips.forEach((cl, i) => {
      const clipId = newId("clip");
      const idx = idxOffset + i;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO clips (id, project_id, idx, title, hook, description, caption, hashtags, quote, reason,
             start_sec, end_sec, score, scores, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          clipId,
          id,
          idx,
          cl.title,
          cl.hook,
          cl.description,
          cl.caption,
          JSON.stringify(cl.hashtags),
          cl.quote,
          cl.reason,
          cl.startSec,
          cl.endSec,
          cl.score,
          JSON.stringify(cl.scores),
          created + idx
        )
      );
      outClips.push(clipRowToClip(clipId, id, idx, cl, created + idx));
    });
    await env.DB.batch(stmts);
    return json({ clips: outClips, source, strict: strictApplied, count: outClips.length });
  } catch (e) {
    return error(e.message || "Analyse impossible", 502);
  }
});
function clipRowToClip(clipId, projectId, idx, cl, createdAt) {
  return {
    id: clipId,
    projectId,
    idx,
    title: cl.title,
    hook: cl.hook,
    description: cl.description,
    caption: cl.caption,
    hashtags: cl.hashtags,
    quote: cl.quote,
    reason: cl.reason,
    startSec: cl.startSec,
    endSec: cl.endSec,
    score: cl.score,
    scores: cl.scores,
    videoUrl: null,
    coverUrl: null,
    renderEngine: null,
    width: null,
    height: null,
    durationSec: cl.durationSec,
    sizeBytes: null,
    createdAt
  };
}
app.post("/api/runner/projects/:id/complete", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = await c.req.json().catch(() => ({}));
  const rendered = Array.isArray(body.clips) ? body.clips : [];
  const now = nowMs();
  const stmts = [];
  let count = 0;
  const { results: existingClipRows } = await env.DB.prepare("SELECT id, idx FROM clips WHERE project_id = ?").bind(id).all();
  const existingByIdx = new Map((existingClipRows || []).map((r) => [Number(r.idx ?? 0), String(r.id)]));
  for (const cl of rendered) {
    const idx = int(cl.idx, -1, -1, 50);
    const videoUrl = str(cl.videoUrl);
    const coverUrl = str(cl.coverUrl);
    if (idx < 0 || !/^https:\/\//i.test(videoUrl)) continue;
    const engine = str(cl.renderEngine, "remotion");
    const width = cl.width != null ? Number(cl.width) : null;
    const height = cl.height != null ? Number(cl.height) : null;
    const durationSec = cl.durationSec != null ? Number(cl.durationSec) : null;
    const sizeBytes = cl.sizeBytes != null ? Number(cl.sizeBytes) : null;
    const cover = /^https:\/\//i.test(coverUrl) ? coverUrl : null;
    if (existingByIdx.has(idx)) {
      stmts.push(
        env.DB.prepare(
          `UPDATE clips SET video_url=?, cover_url=?, render_engine=?, width=?, height=?, duration_sec=?, size_bytes=?
           WHERE project_id=? AND idx=?`
        ).bind(videoUrl, cover, engine, width, height, durationSec, sizeBytes, id, idx)
      );
    } else {
      const title = str(cl.title).slice(0, 200) || str(cl.hook).slice(0, 200) || "Clip";
      const hashtags = Array.isArray(cl.hashtags) ? cl.hashtags.map((h) => String(h).slice(0, 60)).slice(0, 30) : [];
      stmts.push(
        env.DB.prepare(
          `INSERT INTO clips (id, project_id, idx, title, hook, description, caption, hashtags, quote, reason,
             start_sec, end_sec, score, scores, video_url, cover_url, render_engine, width, height, duration_sec, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          newId("clip"),
          id,
          idx,
          title,
          str(cl.hook).slice(0, 300) || title,
          str(cl.description).slice(0, 1e3) || null,
          str(cl.caption).slice(0, 2e3) || null,
          JSON.stringify(hashtags),
          str(cl.quote).slice(0, 500) || null,
          str(cl.reason).slice(0, 500) || null,
          cl.startSec != null && Number.isFinite(Number(cl.startSec)) ? Number(cl.startSec) : 0,
          cl.endSec != null && Number.isFinite(Number(cl.endSec)) ? Number(cl.endSec) : durationSec ?? 0,
          cl.score != null && Number.isFinite(Number(cl.score)) ? Math.round(Number(cl.score)) : 0,
          videoUrl,
          cover,
          engine,
          width,
          height,
          durationSec,
          sizeBytes,
          now + idx
        )
      );
      existingByIdx.set(idx, "new");
    }
    count++;
  }
  if (!count) return error("Aucun clip valide \xE0 enregistrer.", 400);
  stmts.push(
    env.DB.prepare(
      "UPDATE projects SET status='done', progress=100, stage='Clips pr\xEAts', error=NULL, lease_until=NULL, duration_sec=COALESCE(?, duration_sec), updated_at=? WHERE id=?"
    ).bind(body.durationSec != null ? Number(body.durationSec) : null, now, id)
  );
  await env.DB.batch(stmts);
  await cleanupUploads(env, id, Number(row.chunk_count ?? 0));
  if (row.source_type === "campaign" && row.campaign_id) {
    const camp = await env.DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(String(row.campaign_id)).first();
    if (camp) {
      const slug = String(camp.slug);
      await env.DB.prepare("UPDATE campaigns SET status='done', error=NULL, updated_at=? WHERE id=?").bind(now, String(camp.id)).run();
      const brief = safeJsonParse(camp.brief, {});
      const strictBrief = isStrictBrief(brief);
      const { results: clipRows } = await env.DB.prepare("SELECT * FROM clips WHERE project_id = ? AND video_url IS NOT NULL ORDER BY idx ASC").bind(id).all();
      const manifest = {
        campaign: { slug, name: String(camp.name) },
        projectId: id,
        generatedAt: new Date(now).toISOString(),
        source: { brief: "brief.json", raw: "raw/" },
        brief: {
          strict: strictBrief,
          voiceover: strictBrief ? false : brief.voiceover !== false,
          platform: brief.platform,
          style: brief.style,
          engine: brief.engine,
          clipCount: brief.clipCount,
          sfx: brief.sfx !== false,
          cutSilences: brief.cutSilences !== false,
          music: brief.music || ""
        },
        render: body.meta && typeof body.meta === "object" ? body.meta : {},
        clips: (clipRows || []).map((cl) => ({
          idx: Number(cl.idx ?? 0),
          title: String(cl.title ?? ""),
          hook: String(cl.hook ?? ""),
          durationSec: cl.duration_sec != null ? Number(cl.duration_sec) : null,
          score: Number(cl.score ?? 0),
          renderEngine: cl.render_engine ? String(cl.render_engine) : null,
          videoUrl: String(cl.video_url),
          coverUrl: cl.cover_url ? String(cl.cover_url) : null
        }))
      };
      try {
        await env.UPLOADS.put(`manifest/${id}`, `${JSON.stringify(manifest, null, 2)}
`);
      } catch (e) {
        console.error(`manifeste priv\xE9 manifest/${id} non \xE9crit : ${e?.message || e}`);
      }
    }
  }
  return json({ ok: true, clips: count });
});
app.post("/api/runner/projects/:id/fail", async (c) => {
  const id = c.req.param("id");
  const env = c.env;
  const row = await runnerProject(env, id);
  if (!row) return error("Projet introuvable.", 404);
  const body = await c.req.json().catch(() => ({}));
  const message = str(body.error, "Le rendu a \xE9chou\xE9.").slice(0, 600);
  const now = nowMs();
  const failStmts = [
    env.DB.prepare("DELETE FROM clips WHERE project_id = ? AND video_url IS NULL").bind(id),
    env.DB.prepare("UPDATE projects SET status='error', stage='Erreur', error=?, lease_until=NULL, updated_at=? WHERE id=?").bind(message, now, id)
  ];
  if (row.source_type === "campaign" && row.campaign_id) {
    failStmts.push(
      env.DB.prepare("UPDATE campaigns SET status='error', error=?, updated_at=? WHERE id=?").bind(message, now, String(row.campaign_id))
    );
  }
  await env.DB.batch(failStmts);
  return json({ ok: true });
});
app.notFound(async (c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/")) return error("Route introuvable.", 404);
  if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  return error("Route introuvable.", 404);
});
app.onError((err, c) => {
  console.error("worker error", err);
  return error(`Erreur interne : ${err.message || "inconnue"}`, 500);
});

// server/vercel.ts
var config = {
  api: { bodyParser: false },
  maxDuration: 300
};
function vercelEnv() {
  const url = process.env.NEON_DATABASE_URL || "";
  if (!url) throw new Error("NEON_DATABASE_URL manquant dans les variables d'environnement Vercel.");
  const proto = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://clip-and-go.vercel.app");
  return {
    DB: neonD1(url),
    UPLOADS: neonKV(url),
    APP_NAME: process.env.APP_NAME || "CLIP & GO",
    APP_URL: proto,
    GITHUB_REPO: process.env.GITHUB_REPO || "SuccessNFB/clip-and-go",
    CHUNK_MB: process.env.CHUNK_MB || "4",
    MAX_UPLOAD_MB: process.env.MAX_UPLOAD_MB || "400",
    MAX_SOURCE_MIN: process.env.MAX_SOURCE_MIN || "45",
    STUDIO_PASSWORD: process.env.STUDIO_PASSWORD,
    SESSION_SECRET: process.env.SESSION_SECRET,
    RUNNER_SECRET: process.env.RUNNER_SECRET,
    GITHUB_DISPATCH_TOKEN: process.env.GITHUB_DISPATCH_TOKEN || process.env.GITHUB_TOKEN,
    NEON_DATABASE_URL: url,
    RENDER_SANDBOX_NAME: process.env.RENDER_SANDBOX_NAME || "clipio-render",
    CRON_SECRET: process.env.CRON_SECRET
  };
}
function firstHeader(v) {
  const s = Array.isArray(v) ? v[0] : v || "";
  return s.split(",")[0].trim();
}
async function handleNode(req, res) {
  const env = vercelEnv();
  const proto = firstHeader(req.headers["x-forwarded-proto"]) || "https";
  const host = firstHeader(req.headers["x-forwarded-host"]) || req.headers.host || "localhost";
  const url = `${proto}://${host}${req.url || "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null) continue;
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else headers.set(key, value);
  }
  const method = req.method || "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  let request;
  try {
    request = new Request(url, {
      method,
      headers,
      body: hasBody ? Readable.toWeb(req) : void 0,
      // @ts-expect-error duplex est requis par undici pour un corps en streaming.
      duplex: "half"
    });
  } catch (e) {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: e.message || "Requ\xEAte invalide." }));
    return;
  }
  let response;
  try {
    response = await app.fetch(request, env);
  } catch (e) {
    console.error("api error", e);
    response = new Response(JSON.stringify({ ok: false, error: `Erreur interne : ${e.message || "inconnue"}` }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" }
    });
  }
  res.statusCode = response.status;
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    res.setHeader(key, value);
  });
  if (setCookies.length) res.setHeader("set-cookie", setCookies);
  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        if (!res.write(Buffer.from(value))) {
          await new Promise((resolve) => res.once("drain", () => resolve()));
        }
      }
    }
  } catch (e) {
    console.error("api stream error", e);
  } finally {
    res.end();
  }
}
async function handler(req, res) {
  if (req instanceof Request) {
    return app.fetch(req, vercelEnv());
  }
  await handleNode(req, res);
}
export {
  config,
  handler as default
};
