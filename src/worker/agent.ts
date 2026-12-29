// Agent Clipio : compréhension du prompt (NLU déterministe, sans LLM externe).
// Transforme une demande en langage naturel (« crée 3 clips viraux pour ces vidéos dans le
// projet Interview », « refais des clips TikTok style néon ») en plan d'exécution :
// campagne existante visée ou nouvelle campagne à créer, style, plateforme, nombre de clips,
// durées, langue. Le studio applique ensuite ce plan via les routes campagnes/génération.

import type {
  AgentPlan,
  AgentPlanInput,
  Campaign,
  PlatformId,
  StyleId,
} from "../shared/types";
import { DURATIONS, PLATFORMS, STYLES } from "../shared/types";

function norm(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function clampInt(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(n)));
}

const STYLE_HINTS: { style: StyleId; words: string[] }[] = [
  { style: "neon", words: ["neon", "punch", "nerveux", "qui claque"] },
  { style: "clean", words: ["clean", "podcast", "editorial", "minimal", "sobre"] },
  { style: "emerald", words: ["emerald", "finance", "business", "argent", "bourse"] },
  { style: "street", words: ["street", "urbain", "sport", "vlog", "streetwear"] },
  { style: "terracotta", words: ["terracotta", "terre cuite", "signature", "clip and go"] },
  { style: "affiche", words: ["affiche", "manifeste", "poster"] },
  { style: "sky", words: ["sky", "ciel", "bleu", "lifestyle"] },
  { style: "cinema", words: ["cinema", "dore", "film", "storytelling", "recit"] },
  { style: "violet", words: ["violet", "electrique", "creatif"] },
  { style: "comic", words: ["comic", "bd", "manga", "pop"] },
];

const PLATFORM_HINTS: { platform: PlatformId; words: string[] }[] = [
  { platform: "reels", words: ["reels", "reel", "instagram", "insta", "ig"] },
  { platform: "shorts", words: ["shorts", "short", "youtube"] },
  { platform: "tiktok", words: ["tiktok", "tik tok", "fyp"] },
];

const NUMBER_WORDS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
};

function findStyle(p: string): StyleId | null {
  for (const h of STYLE_HINTS) if (h.words.some((w) => p.includes(w))) return h.style;
  return null;
}

function findPlatform(p: string): PlatformId | null {
  // « youtube » seul reste ambigu (Shorts) ; on privilégie shorts si « youtube » est cité.
  for (const h of PLATFORM_HINTS) if (h.words.some((w) => p.includes(w))) return h.platform;
  return null;
}

function findClipCount(p: string): number | null {
  const m = p.match(/(\d{1,2})\s*(?:clips?|extraits?|moments?|capsules?)/);
  if (m) return clampInt(Number(m[1]), 1, 10);
  const w = p.match(/\b(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+(?:clips?|extraits?|moments?|capsules?)/);
  if (w) return clampInt(NUMBER_WORDS[w[1]] ?? 5, 1, 10);
  if (/\b(un|1)\s+seul\s+clip\b/.test(p)) return 1;
  if (/\b(plusieurs|plein de|beaucoup de|max(?:imum)?)\s+clips?\b/.test(p)) return 8;
  return null;
}

function findDurations(p: string): { minDur: number; maxDur: number } | null {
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

function findLanguage(p: string): string | null {
  if (/\b(en|version)\s+anglais|\benglish\b|\bENG\b/i.test(p)) return "en";
  if (/\b(en|version)\s+espagnol|\bspanish\b/.test(p)) return "es";
  if (/\b(en|version)\s+francais|\bfrench\b/.test(p)) return "fr";
  return null;
}

/** Extrait un nom de projet/campagne explicitement demandé (« projet Interview », « campagne : été »). */
function extractProjectName(prompt: string): string | null {
  const raw = String(prompt || "");
  const patterns = [
    /(?:projet|campagne)\s+(?:nomm[ée]e?|appel[ée]e?|intitul[ée]e?)?\s*[:«"“']?\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- ]{0,48})/i,
    /(?:pour|dans)\s+(?:le\s+|la\s+|mon\s+|ma\s+|un\s+|une\s+)?(?:projet|campagne)\s+(?:nomm[ée]e?|appel[ée]e?|intitul[ée]e?)?\s*[:«"“']?\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- ]{0,48})/i,
    /(?:projet|campagne)\s*[:«"“']\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- &]{0,48})/i,
  ];
  const cutWords = new Set([
    "avec", "pour", "et", "en", "qui", "que", "sur", "dans", "style", "contenant", "contexte",
    "brief", "video", "videos", "clip", "clips", "tiktok", "reels", "shorts", "youtube", "instagram", "stp", "svp",
    "merci", "auto", "automatique", "viral", "viraux", "francais", "anglais",
  ]);
  for (const re of patterns) {
    const m = raw.match(re);
    if (!m) continue;
    const words = m[1].trim().split(/\s+/);
    const kept: string[] = [];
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

export function buildAgentPlan(input: AgentPlanInput, campaigns: Campaign[]): AgentPlan {
  const prompt = String(input.prompt || "").slice(0, 2000);
  const p = norm(prompt);
  const auto = input.auto === true;

  // Choix de campagne : mention explicite dans le prompt (nom le plus long trouvé), sinon
  // campagne présélectionnée, sinon création / choix.
  const sorted = [...campaigns].sort((a, b) => b.name.length - a.name.length);
  const named = sorted.find((c) => {
    const n = norm(c.name).trim();
    return n.length >= 3 && new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(p);
  });
  const explicitName = extractProjectName(prompt);
  // « Créer des clips » n'est pas une demande de nouveau projet : seul « nouveau projet /
  // nouvelle campagne », « créer un projet » ou « depuis zéro » déclenche une création directe.
  const wantsNew = /\b(?:nouveau|nouvelle)\s+(?:projet|campagne)\b|\b(?:creer|cree|creez)\s+(?:un\s+|une\s+)?(?:nouveau\s+|nouvelle\s+)?(?:projet|campagne)\b|\b(?:depuis zero|de zero)\b/.test(p);

  let action: AgentPlan["action"];
  let target: Campaign | null = null;
  let createName: string | undefined;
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

  const today = new Date();
  const defaultName = `Projet ${today.getDate().toString().padStart(2, "0")}/${(today.getMonth() + 1).toString().padStart(2, "0")}`;
  if (action === "create") createName = (createName || defaultName).slice(0, 60);
  if (action === "existing" && target) createName = undefined;

  // Paramètres : en mode auto, seuls le prompt et les réglages intelligents décident ;
  // sinon les sélecteurs explicites du studio priment.
  const style: StyleId =
    (STYLES.some((s) => s.id === input.style) && !auto ? (input.style as StyleId) : null) ||
    findStyle(p) ||
    "neon";
  const platform: PlatformId =
    (PLATFORMS.some((x) => x.id === input.platform) && !auto ? (input.platform as PlatformId) : null) ||
    findPlatform(p) ||
    "tiktok";
  const clipCount =
    (input.clipCount != null && !auto ? clampInt(Number(input.clipCount), 1, 10) : null) ||
    findClipCount(p) ||
    5;
  const durs = findDurations(p) || { minDur: 20, maxDur: 45 };
  const minDur = input.minDur != null && !auto ? clampInt(Number(input.minDur), 10, 90) : durs.minDur;
  let maxDur = input.maxDur != null && !auto ? clampInt(Number(input.maxDur), 12, 120) : durs.maxDur;
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  const language =
    (typeof input.language === "string" && /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(input.language) && !auto ? input.language.toLowerCase() : null) ||
    findLanguage(prompt) ||
    "auto";

  const styleMeta = STYLES.find((s) => s.id === style);
  const platformMeta = PLATFORMS.find((x) => x.id === platform);
  const durationMeta = DURATIONS.find((d) => d.min === minDur && d.max === maxDur);

  const steps = [
    "Lecture du brief",
    "Inspection des vidéos",
    "Transcription Whisper",
    "Repérage des meilleurs moments",
    "Montage 4K",
    "Contrôle qualité",
  ];

  let summary: string;
  if (action === "existing" && target) {
    summary = `Campagne « ${target.name} » · ${clipCount} clip${clipCount > 1 ? "s" : ""} ${platformMeta?.label || platform} · style ${styleMeta?.name || style} · ${minDur}–${maxDur} s`;
  } else if (action === "create") {
    summary = `Nouveau projet « ${createName} » · ${clipCount} clip${clipCount > 1 ? "s" : ""} ${platformMeta?.label || platform} · style ${styleMeta?.name || style} · ${minDur}–${maxDur} s`;
  } else {
    summary = `Choisissez le projet à utiliser (ou créez-en un nouveau) · ${clipCount} clips ${platformMeta?.label || platform} · style ${styleMeta?.name || style}`;
  }
  summary += auto ? " · mode auto" : "";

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
      strict: true,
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
    durationLabel: durationMeta?.label || `${minDur} – ${maxDur} s`,
    styleName: styleMeta?.name || style,
    platformLabel: platformMeta?.label || platform,
  };
}
