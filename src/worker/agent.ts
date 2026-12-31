// Agent Clipio : compréhension du prompt (NLU déterministe, sans LLM externe).
// Transforme une demande en langage naturel (« crée 3 clips viraux pour ces vidéos dans le
// projet Interview », « refais des clips TikTok style néon ») en plan d'exécution :
// campagne existante visée ou nouvelle campagne à créer, style, plateforme, durées, langue.
// Tous les passages viraux sont clippés (aucun nombre de clips imposé).

import type {
  AgentChatInput,
  AgentChatResponse,
  AgentConversationState,
  AgentPlan,
  AgentPlanInput,
  AgentRememberedPrefs,
  Campaign,
  PlatformId,
  StyleId,
} from "../shared/types";
import { DURATIONS, PLATFORMS, STYLES } from "../shared/types";
import { extractDriveUrls, isDriveFolderUrl } from "./drive";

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
  { style: "neon", words: ["neon", "punch", "punchy", "nerveux", "qui claque", "dynamique", "energique"] },
  { style: "clean", words: ["clean", "podcast", "editorial", "minimal", "sobre", "conseil", "talk"] },
  { style: "emerald", words: ["emerald", "finance", "business", "argent", "bourse"] },
  { style: "street", words: ["street", "urbain", "sport", "vlog", "streetwear", "fitness", "gym", "workout", "muscu"] },
  { style: "terracotta", words: ["terracotta", "terre cuite", "signature", "clip and go"] },
  { style: "affiche", words: ["affiche", "manifeste", "poster"] },
  { style: "sky", words: ["sky", "ciel", "bleu", "lifestyle"] },
  { style: "cinema", words: ["cinema", "dore", "film", "storytelling", "recit", "story", "documentaire", "docu"] },
  { style: "violet", words: ["violet", "electrique", "creatif"] },
  { style: "comic", words: ["comic", "bd", "manga", "pop", "gaming", "gamer", "gameplay", "jeu video", "jeux video"] },
];

const PLATFORM_HINTS: { platform: PlatformId; words: string[] }[] = [
  { platform: "reels", words: ["reels", "reel", "instagram", "insta", "ig"] },
  { platform: "shorts", words: ["shorts", "short", "youtube"] },
  { platform: "tiktok", words: ["tiktok", "tik tok", "fyp"] },
];

function findStyle(p: string): StyleId | null {
  for (const h of STYLE_HINTS) if (h.words.some((w) => p.includes(w))) return h.style;
  return null;
}

function findPlatform(p: string): PlatformId | null {
  // « youtube » seul reste ambigu (Shorts) ; on privilégie shorts si « youtube » est cité.
  for (const h of PLATFORM_HINTS) if (h.words.some((w) => p.includes(w))) return h.platform;
  return null;
}

function findDurations(raw: string): { minDur: number; maxDur: number } | null {
  const p = norm(raw);
  const secUnit = "(?:s|sec|secs|secondes?|seconds?)";
  const range = p.match(new RegExp(`(\\d{1,2})\\s*${secUnit}?\\s*(?:-|–|—|a|to|et)\\s*(\\d{1,2})\\s*${secUnit}\\b`));
  if (range) {
    let a = clampInt(Number(range[1]), 10, 90);
    let b = clampInt(Number(range[2]), 12, 120);
    if (b <= a + 4) b = Math.min(120, a + 20);
    return { minDur: a, maxDur: b };
  }
  // Durées en minutes (« 2 minutes », « 1 min 30 ») : converties en secondes (plafond 120 s).
  const minutes = p.match(/\b(\d{1,2})\s*(?:min|mins|minutes?)\b(?:\s*(\d{1,2})\s*(?:s|sec|secs|secondes?|seconds?)\b)?/);
  if (minutes) {
    const total = clampInt(Number(minutes[1]) * 60 + (minutes[2] ? Number(minutes[2]) : 0), 12, 120);
    return { minDur: clampInt(total - 20, 10, 90), maxDur: total };
  }
  const single =
    p.match(new RegExp(`(?:en|de|duree|durent|dure|plutot|fais(?:-moi)?|clips?)\\s+(?:des\\s+clips\\s+de\\s+)?(\\d{1,2})\\s*${secUnit}\\b`)) ||
    p.match(new RegExp(`\\b(\\d{1,2})\\s*${secUnit}\\b`));
  if (single) {
    const d = clampInt(Number(single[1]), 10, 90);
    return { minDur: clampInt(d - 5, 10, 90), maxDur: clampInt(d + 10, 12, 120) };
  }
  if (/\b(courts?|courtes?|brefs?|rapides?|short|shorts|quick|brief)\b/.test(p)) return { minDur: 15, maxDur: 30 };
  if (/\b(longs?|longues?|approfondis?|longer|detailed)\b/.test(p)) return { minDur: 30, maxDur: 60 };
  return null;
}

function findLanguage(raw: string): string | null {
  const p = norm(raw);
  if (/\b(en|version)\s+anglais\b|\benglish\b|\beng\b/.test(p)) return "en";
  if (/\b(en|version)\s+espagnol\b|\bspanish\b/.test(p)) return "es";
  if (/\b(en|version)\s+francais\b|\bfrench\b/.test(p)) return "fr";
  return null;
}

/** Préférences explicitement citées dans un message (style, plateforme, durée, langue). */
export function extractExplicitPreferences(message: string): AgentRememberedPrefs {
  const raw = String(message || "");
  const p = norm(raw);
  const out: AgentRememberedPrefs = {};
  const style = findStyle(p);
  if (style) out.style = style;
  const platform = findPlatform(p);
  if (platform) out.platform = platform;
  const durs = findDurations(raw);
  if (durs) {
    out.minDur = durs.minDur;
    out.maxDur = durs.maxDur;
  }
  const lang = findLanguage(raw);
  if (lang) out.language = lang;
  return out;
}

function hashFactKey(value: string): string {
  let h = 5381;
  const s = norm(value);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return `note_${h.toString(36)}`;
}

/**
 * Apprentissage déterministe immédiat : préférences citées et demandes explicites
 * (« souviens-toi que… », « retiens que… », « je m'appelle… », « je préfère… »).
 * Le modèle complète ensuite cette mémoire quand il est configuré.
 */
export function learnFromMessage(message: string): {
  preferences: AgentRememberedPrefs;
  facts: { key: string; value: string }[];
} {
  const raw = String(message || "").trim().slice(0, 2000);
  const preferences = extractExplicitPreferences(raw);
  const facts: { key: string; value: string }[] = [];

  const nameMatch = raw.match(
    /\b(?:je m'appelle|je me nomme|mon nom est|appelle[- ]moi|tu peux m'appeler)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’\- ]{1,32})/i,
  );
  if (nameMatch) {
    const stop = new Set(["et", "je", "qui", "que", "pour", "merci", "stp", "svp", "voila", "voilà", "mais", "car"]);
    const kept: string[] = [];
    for (const w of nameMatch[1].trim().split(/\s+/)) {
      if (kept.length && stop.has(norm(w))) break;
      kept.push(w);
      if (kept.length >= 3) break;
    }
    const name = kept.join(" ").replace(/[.,;:!?]+$/g, "").trim();
    if (name.length >= 2) facts.push({ key: "user_name", value: name.slice(0, 60) });
  }

  const rememberRe =
    /\b(?:souviens[- ]toi(?:\s+que)?|retiens(?:\s+que)?|rappelle[- ]toi(?:\s+que)?|n'oublie pas que|m[ée]morise(?:\s+que)?)\b\s*[:,]?\s*(.{3,220})/i;
  const rememberMatch = raw.match(rememberRe);
  let rememberedSomething = false;
  if (rememberMatch) {
    const value = rememberMatch[1].replace(/\s+/g, " ").replace(/[.!?]+$/g, "").trim().slice(0, 220);
    if (value.length >= 3) {
      facts.push({ key: hashFactKey(value), value });
      rememberedSomething = true;
    }
  }

  if (!rememberedSomething && !Object.keys(preferences).length) {
    const prefMatch = raw.match(/\b(?:je pr[ée]f[èe]re|j'aime bien|j'aime|je veux toujours|d[ée]sormais|à l'avenir)\b\s+(.{4,180})/i);
    if (prefMatch) {
      const value = prefMatch[1].replace(/\s+/g, " ").replace(/[.!?]+$/g, "").trim().slice(0, 180);
      if (value.length >= 4) facts.push({ key: hashFactKey(value), value });
    }
  }
  return { preferences, facts };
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
  // Nombre de clips : plus de plafond (0 = auto, tous les passages viraux).
  const clipCount = 0;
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

  // Résumé sans distinction de plateforme : le même clip peut être publié partout.
  let summary: string;
  if (action === "existing" && target) {
    summary = `Campagne « ${target.name} » · style ${styleMeta?.name || style} · ${minDur}–${maxDur} s · tous les passages viraux`;
  } else if (action === "create") {
    summary = `Nouveau projet « ${createName} » · style ${styleMeta?.name || style} · ${minDur}–${maxDur} s · tous les passages viraux`;
  } else {
    summary = `Choisissez le projet à utiliser (ou créez-en un nouveau) · style ${styleMeta?.name || style} · ${minDur}–${maxDur} s · tous les passages viraux`;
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
    engine: "hyperframes",
    summary,
    steps,
    durationLabel: durationMeta?.label || `${minDur} – ${maxDur} s`,
    styleName: styleMeta?.name || style,
    platformLabel: platformMeta?.label || platform,
  };
}

// ---------------------------------------------------------------------------
// Conversation avec Clipio : multi-tours, mémoire des choix, questions et confirmation
// ---------------------------------------------------------------------------

const CONFIRM_RE =
  /^(?:oui|ouais|ok|okay|d'accord|dac|parfait|super|top|go|vas[- ]?y|lance|lance[- ]?moi|c'est bon|c bon|c'est parti|envoie|fonce|yes|yep|je confirme|valide|ca marche)(?:[\s,!.]+(?:merci|clipio|stp|svp))*[\s!.]*$/i;
const LAUNCH_HINT_RE = /\b(?:lance|lance[- ]?moi|go|vas[- ]?y|fonce|envoie|c'est parti)\b/i;
const NEGATIVE_LAUNCH_RE = /\b(?:ne\s+(?:lance|go|envoie)|pas\s+(?:maintenant|tout de suite)|attends|stop)\b/i;
const RESET_RE = /^(?:annule|annuler|recommence|reset|efface|oublie|stop|non merci|non|rien)\b[\s!.]*$/i;
const HELP_RE =
  /^(?:salut|bonjour|bonsoir|coucou|hey|hello|tu peux|que peux|que sais|comment (?:ca|ça) marche|aide|help|t'es qui|qui es[- ]tu)\b/i;
const NEW_PROJECT_RE =
  /\b(?:nouveau|nouvelle)\s+(?:projet|campagne)\b|\b(?:creer|cree|creez)\s+(?:un\s+|une\s+)?(?:nouveau\s+|nouvelle\s+)?(?:projet|campagne)\b|\bautre projet\b/;
// Retour négatif sur la direction proposée (« le style est pas bon », « c'est nul », « ça colle pas »…).
const FEEDBACK_RE =
  /\b(?:pas bon(?:ne)?|pas top|pas terrible|nul(?:le)?|bof|j'aime pas(?: (?:ca|trop))?|ca colle pas|pas ce style|mauvais style|pas la bonne direction|c'est pas ca|pas du tout|change(?:r)? de style|change(?:r)? la direction|corrige|recommence(?:r)? le style|c'est de la merde)\b/i;
// Thème « jeu / gaming » : pilote le style quand l'utilisateur corrige (« c'est un jeu »).
const GAME_RE =
  /\b(?:jeu(?:x)?(?: video)?|gaming|gamer|gameplay|game|esport|e-sport|minecraft|fortnite|roblox|valorant|fifa|gta|console|playstation|xbox|nintendo|switch|stream)\b/i;
const STYLE_ROTATION: StyleId[] = ["violet", "comic", "neon", "cinema", "emerald", "clean", "street", "sky", "terracotta", "affiche"];

/** Vrai si le message est un retour négatif sur la proposition (style, direction…). */
export function isFeedbackMessage(message: string): boolean {
  return FEEDBACK_RE.test(chatNorm(message));
}

function chatNorm(s: string): string {
  return norm(s).replace(/[’]/g, "'");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanProjectName(raw: string): string {
  return raw
    .replace(/[.,;:!?»"”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

function renameRequested(prompt: string): string | null {
  const m = prompt.match(
    /(?:nomme[- ]?(?:le|la)|appelle[- ]?(?:le|la)|renomme[- ]?(?:le|la)|nom(?:me)?[- ]?(?:le|la)?|nom du projet)\s*[:=«"']?\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9'’\- ]{1,48})/i,
  );
  if (!m) return null;
  const cutWords = new Set(["avec", "pour", "et", "en", "qui", "que", "sur", "dans", "style", "plateforme", "format"]);
  const kept: string[] = [];
  for (const w of m[1].trim().split(/\s+/)) {
    if (kept.length && cutWords.has(norm(w))) break;
    kept.push(w);
    if (kept.length >= 6) break;
  }
  const name = cleanProjectName(kept.join(" "));
  return name.length >= 2 ? name : null;
}

/**
 * Réponse conversationnelle de Clipio : comprend le message, garde les choix des tours
 * précédents (style, plateforme, durée, langue, projet, lien), pose les questions
 * manquantes et ne lance le montage qu'après confirmation (« go », « oui », « lance »…).
 */
export function buildAgentConversation(input: AgentChatInput, campaigns: Campaign[]): AgentChatResponse {
  const message = String(input.message ?? "").trim().slice(0, 2000);
  const pn = chatNorm(message);
  const prev = input.state && typeof input.state === "object" ? input.state : null;
  const firstTurn = !prev || !prev.started;
  const today = new Date();
  const defaultName = `Projet ${today.getDate().toString().padStart(2, "0")}/${(today.getMonth() + 1).toString().padStart(2, "0")}`;

  const manualStyle =
    !input.auto && STYLES.some((s) => s.id === input.style) ? (input.style as StyleId) : null;
  const manualPlatform =
    !input.auto && PLATFORMS.some((x) => x.id === input.platform) ? (input.platform as PlatformId) : null;
  const manualMin = !input.auto && input.minDur != null ? clampInt(Number(input.minDur), 10, 90) : null;
  const manualMax = !input.auto && input.maxDur != null ? clampInt(Number(input.maxDur), 12, 120) : null;
  const manualLanguage =
    !input.auto && typeof input.language === "string" && /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(input.language)
      ? input.language.toLowerCase()
      : null;
  const rem = input.remembered && typeof input.remembered === "object" ? input.remembered : null;
  const rememberedStyle = rem && STYLES.some((s) => s.id === rem.style) ? (rem.style as StyleId) : null;
  const rememberedPlatform = rem && PLATFORMS.some((x) => x.id === rem.platform) ? (rem.platform as PlatformId) : null;
  const rememberedMin =
    rem && rem.minDur != null && Number.isFinite(Number(rem.minDur)) ? clampInt(Number(rem.minDur), 10, 90) : null;
  const rememberedMax =
    rem && rem.maxDur != null && Number.isFinite(Number(rem.maxDur)) ? clampInt(Number(rem.maxDur), 12, 120) : null;
  const rememberedLanguage =
    rem && typeof rem.language === "string" && /^[a-z]{2}(-[a-z]{2})?$|^auto$/i.test(rem.language)
      ? rem.language.toLowerCase()
      : null;

  const composePlan = (
    state: AgentConversationState,
    action: AgentPlan["action"],
    targetCampaign: Campaign | null,
    createName?: string,
  ): AgentPlan => {
    const style = (state.style || "neon") as StyleId;
    const platform = (state.platform || "tiktok") as PlatformId;
    const minDur = state.minDur ?? 20;
    const maxDur = state.maxDur ?? 45;
    const language = state.language || "auto";
    const styleMeta = STYLES.find((s) => s.id === style);
    const platformMeta = PLATFORMS.find((x) => x.id === platform);
    const durationMeta = DURATIONS.find((d) => d.min === minDur && d.max === maxDur);
    const styleName = styleMeta?.name || style;
    const platformLabel = platformMeta?.label || platform;
    const durationLabel = durationMeta?.label || `${minDur} – ${maxDur} s`;
    const base = buildAgentPlan(
      {
        prompt: state.request || message,
        campaignId: action === "existing" ? state.campaignId ?? null : null,
        style,
        platform,
        minDur,
        maxDur,
        language,
        auto: false,
        hasFiles: input.hasFiles,
        attachToCampaign: input.attachToCampaign,
      },
      campaigns,
    );
    const finalCreateName = action === "create" ? createName || state.createName || defaultName : undefined;
    // Résumé sans plateforme : un bon clip se publie partout, seul le style et la durée comptent.
    let summary: string;
    if (action === "existing" && targetCampaign) {
      summary = `Projet « ${targetCampaign.name} » · style ${styleName} · ${minDur}–${maxDur} s · tous les passages viraux`;
    } else if (action === "create") {
      summary = `Nouveau projet « ${finalCreateName} » · style ${styleName} · ${minDur}–${maxDur} s · tous les passages viraux`;
    } else {
      summary = `Projet à choisir · style ${styleName} · ${minDur}–${maxDur} s · tous les passages viraux`;
    }
    if (state.sourceUrl) summary += " · depuis le lien";
    if (state.driveUrl) summary += " · depuis le Drive";
    if (input.auto === true) summary += " · mode auto";
    return {
      ...base,
      action,
      campaignId: action === "existing" ? targetCampaign?.id : undefined,
      campaignName: action === "existing" ? targetCampaign?.name : undefined,
      createName: finalCreateName,
      candidates: campaigns.slice(0, 12).map((c) => ({ id: c.id, name: c.name, status: c.status })),
      create: {
        ...base.create,
        name: finalCreateName || defaultName,
        style,
        platform,
        clipCount: 0,
        minDur,
        maxDur,
        language,
        strict: true,
      },
      style,
      platform,
      clipCount: 0,
      minDur,
      maxDur,
      language,
      auto: input.auto === true,
      strict: true,
      engine: base.engine || "hyperframes",
      summary,
      durationLabel,
      styleName,
      platformLabel,
    };
  };

  // Annulation : on repart de zéro.
  if (RESET_RE.test(pn)) {
    const emptyState: AgentConversationState = { started: false };
    return {
      action: "reset",
      reply: "D'accord, on repart de zéro (je garde en mémoire ce que j'ai appris sur toi). Dépose tes vidéos ou colle un lien, puis dis-moi ce que tu veux.",
      plan: composePlan(emptyState, campaigns.length ? "choose" : "create", null, defaultName),
      state: emptyState,
    };
  }

  // Question d'aide / salut sans demande de montage : Clipio répond simplement.
  const isHelp =
    HELP_RE.test(pn) &&
    !/https?:\/\//.test(message) &&
    !/\b(?:clip|clips|montage|lance|projet|campagne|video|videos|style|tiktok|reels|shorts|instagram|youtube)\b/.test(pn);
  if (isHelp) {
    const helpState: AgentConversationState = {
      started: false,
      style: manualStyle || rememberedStyle || "neon",
      platform: manualPlatform || rememberedPlatform || "tiktok",
      minDur: manualMin ?? rememberedMin ?? 20,
      maxDur: manualMax ?? rememberedMax ?? 45,
      language: manualLanguage || rememberedLanguage || "auto",
    };
    return {
      action: "answer",
      reply:
        "Salut ! Je suis Clipio. Dépose une ou plusieurs vidéos, colle le lien d'une vidéo, ou donne-moi le lien d'un dossier Google Drive partagé (vidéos, CTA, B-roll, briefs : j'ouvre tout et je classe chaque fichier), puis dis-moi ce que tu veux en langage naturel : projet, style, durée. Je te propose un plan, tu peux l'ajuster (« plutôt style podcast », « 30 à 60 s », « plus punchy »), et tu lances quand c'est prêt avec « go ». Je retiens tes préférences pour les prochaines fois.",
      plan: composePlan(helpState, campaigns.length ? "choose" : "create", null, defaultName),
      state: prev || { started: false },
    };
  }

  // --- Fusion de l'état : les choix précédents sont conservés, le nouveau message les complète.
  // Les préférences apprises servent de valeurs par défaut au premier tour et sur un nouveau projet. ---
  let style: StyleId = prev?.style || manualStyle || rememberedStyle || "neon";
  let platform: PlatformId = prev?.platform || manualPlatform || rememberedPlatform || "tiktok";
  let minDur = prev?.minDur ?? manualMin ?? rememberedMin ?? 20;
  let maxDur = prev?.maxDur ?? manualMax ?? rememberedMax ?? 45;
  let language = prev?.language || manualLanguage || rememberedLanguage || "auto";

  const foundStyle = findStyle(pn);
  if (foundStyle && (!firstTurn || !manualStyle)) style = foundStyle;
  // Retour négatif (« le style est pas bon vu que c'est un jeu ») : on change vraiment de style
  // au lieu de répéter la même proposition ; le style refusé n'est pas reproposé.
  const feedbackNow = FEEDBACK_RE.test(pn);
  const rejectedBefore: StyleId[] = Array.isArray(prev?.rejectedStyles)
    ? prev.rejectedStyles.filter((s) => STYLES.some((x) => x.id === s))
    : [];
  const rejectedStyles: StyleId[] = [...rejectedBefore];
  const prevStyle: StyleId = prev?.style || style;
  let styleChangedByFeedback = false;
  if (feedbackNow && !foundStyle) {
    if (!rejectedStyles.includes(style)) rejectedStyles.push(style);
    const themeStyle: StyleId | null = GAME_RE.test(pn) ? "comic" : null;
    const pool: StyleId[] = [...(themeStyle ? [themeStyle] : []), ...STYLE_ROTATION];
    const next = pool.find((s) => s !== style && !rejectedBefore.includes(s));
    if (next) {
      style = next;
      styleChangedByFeedback = next !== prevStyle;
    }
  }
  const foundPlatform = findPlatform(pn);
  if (foundPlatform && (!firstTurn || !manualPlatform)) platform = foundPlatform;
  const foundDur = findDurations(message);
  if (foundDur && (!firstTurn || manualMin == null)) {
    minDur = foundDur.minDur;
    maxDur = foundDur.maxDur;
  }
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  const foundLang = findLanguage(message);
  if (foundLang && (!firstTurn || !manualLanguage)) language = foundLang;

  let sourceUrl: string | null = prev?.sourceUrl || null;
  // Lien de dossier Google Drive : il n'est jamais traité comme une vidéo à télécharger ;
  // le moteur ouvre le dossier et en extrait les vidéos, CTA, B-roll et briefs.
  let driveUrl: string | null = prev?.driveUrl || null;
  const urls = Array.from(message.matchAll(/https?:\/\/[^\s<>"']+/gi)).map((m) => m[0].replace(/[),.;!?]+$/, ""));
  const driveLinks = extractDriveUrls(message);
  const videoLink = urls.find((u) => !isDriveFolderUrl(u));
  if (driveLinks.length) {
    // Un lien Drive donné dans ce message devient LA source : il remplace un ancien lien vidéo.
    driveUrl = driveLinks[0];
    sourceUrl = videoLink || null;
  } else if (videoLink) {
    // Nouveau lien vidéo sans Drive dans ce message : il remplace le dossier Drive précédent.
    sourceUrl = videoLink;
    driveUrl = null;
  }

  let target: AgentConversationState["target"] = prev?.target;
  let campaignId: string | null = prev?.campaignId ?? null;
  let createName: string | null = prev?.createName ?? null;
  const manualNewName = typeof input.createName === "string" ? cleanProjectName(input.createName) : "";

  const sorted = [...campaigns].sort((a, b) => b.name.length - a.name.length);
  const named = sorted.find((c) => {
    const n = norm(c.name).trim();
    return n.length >= 3 && new RegExp(`(^|[^a-z0-9])${escapeRegExp(n)}([^a-z0-9]|$)`).test(pn);
  });
  // Réponse rapide d'un bouton de choix : « Utilise le projet « A » » (accepte les noms courts).
  const quickChoice = pn.match(/^utilise le projet\s*«?\s*(.+?)\s*»?\s*$/);
  const chosen = quickChoice ? campaigns.find((c) => norm(c.name).trim() === quickChoice[1].trim()) || null : null;
  const explicitName = extractProjectName(message);
  const wantsNew = NEW_PROJECT_RE.test(pn);
  const renamed = renameRequested(message);

  if (chosen && !wantsNew) {
    target = "existing";
    campaignId = chosen.id;
    createName = null;
  } else if (wantsNew) {
    target = "create";
    campaignId = null;
    createName = explicitName ? cleanProjectName(explicitName) : createName || null;
  } else if (named && !explicitName) {
    target = "existing";
    campaignId = named.id;
    createName = null;
  } else if (explicitName) {
    const match = campaigns.find((c) => norm(c.name) === norm(explicitName));
    if (match) {
      target = "existing";
      campaignId = match.id;
      createName = null;
    } else {
      target = "create";
      campaignId = null;
      createName = cleanProjectName(explicitName) || createName;
    }
  } else if (renamed) {
    target = "create";
    campaignId = null;
    createName = renamed;
  } else if (input.newProject) {
    // Réglage manuel « Nouveau projet » : prime sur un projet choisi aux tours précédents.
    target = "create";
    campaignId = null;
    createName = manualNewName || createName;
  } else if (input.campaignId) {
    // Réglage manuel « Projet » : suit la sélection courante, même en cours de conversation.
    const manualCamp = campaigns.find((c) => c.id === input.campaignId);
    if (manualCamp) {
      target = "existing";
      campaignId = manualCamp.id;
      createName = null;
    }
  }

  if (!target) {
    if (campaigns.length === 0) target = "create";
    else if (input.attachToCampaign && campaigns.length === 1) {
      target = "existing";
      campaignId = campaigns[0].id;
    } else target = "choose";
  }
  if (target === "existing" && !campaigns.some((c) => c.id === campaignId)) {
    target = campaigns.length ? "choose" : "create";
    campaignId = null;
  }
  if (target === "create" && !createName) createName = defaultName;

  const tc = target === "existing" ? campaigns.find((c) => c.id === campaignId) || null : null;
  const targetHasVideos = tc ? (typeof tc.rawVideos === "number" ? tc.rawVideos > 0 : true) : false;
  const mediaAvailable =
    Boolean(input.hasFiles) || Boolean(sourceUrl) || Boolean(driveUrl) || (target === "existing" && targetHasVideos);

  // --- Texte de la demande (consignes du brief) : on cumule les demandes, pas les « go ». ---
  const isPureConfirm = CONFIRM_RE.test(pn) || /^(?:oui|ok|go|lance|oui,?\s+lance(?:\s+les\s+clips)?)[\s!.]*$/i.test(pn);
  let request = prev?.request || "";
  if (!isPureConfirm) {
    const cleaned = message
      .replace(/\s*(?:,|et)?\s*\b(?:lance[- ]?moi|lance|go|vas[- ]?y|fonce|envoie|c'est parti)\b[.!]*\s*$/i, "")
      .trim();
    if (cleaned) request = `${request ? `${request}\n` : ""}${cleaned}`.slice(0, 1600);
  }

  const feedback = feedbackNow
    ? `${prev?.feedback ? `${prev.feedback}\n` : ""}${message}`.slice(0, 800)
    : prev?.feedback;
  const state: AgentConversationState = {
    started: true,
    target,
    campaignId: target === "existing" ? campaignId : null,
    createName: target === "create" ? createName : null,
    style,
    platform,
    minDur,
    maxDur,
    language,
    sourceUrl,
    driveUrl,
    request,
    ...(feedback ? { feedback } : {}),
    ...(rejectedStyles.length ? { rejectedStyles } : {}),
  };

  const plan = composePlan(
    state,
    target === "existing" ? "existing" : target === "create" ? "create" : "choose",
    tc,
    createName || undefined,
  );
  const styleLabel = plan.styleName || style;
  const platformLabel = plan.platformLabel || platform;
  const durationText = `${minDur}–${maxDur} s`;
  const targetText = target === "existing" && tc
    ? `le projet « ${tc.name} »`
    : target === "create"
      ? `le nouveau projet « ${createName} »`
      : "un projet";

  // 1. Projet ambigu avec plusieurs campagnes : Clipio demande lequel (boutons de réponse rapide).
  if (target === "choose") {
    return {
      action: "choose",
      reply: `J'ai bien noté : style ${styleLabel}, clips de ${durationText}. Dans quel projet je range les clips ? Choisis ci-dessous ou dis-moi « nouveau projet ».`,
      plan,
      state,
      choices: [
        ...campaigns.slice(0, 6).map((c) => ({
          label: `${c.name}${c.status === "generating" ? " · en cours" : ""}`,
          value: `Utilise le projet « ${c.name} »`,
        })),
        { label: "Nouveau projet", value: "Crée un nouveau projet" },
      ],
    };
  }

  // 2. Projet déjà en cours de génération : inutile de lancer (l'API refuserait en 409).
  if (tc && tc.status === "generating") {
    return {
      action: "clarify",
      reply: `Le projet « ${tc.name} » a déjà une génération en cours. Attends qu'elle se termine ou choisis un autre projet.`,
      plan,
      state,
      choices: [
        ...campaigns
          .filter((c) => c.id !== tc.id && c.status !== "generating")
          .slice(0, 5)
          .map((c) => ({ label: c.name, value: `Utilise le projet « ${c.name} »` })),
        { label: "Nouveau projet", value: "Crée un nouveau projet" },
      ],
    };
  }

  // 3. Il manque une source vidéo : on demande un fichier ou un lien.
  if (!mediaAvailable) {
    return {
      action: "clarify",
      reply: `C'est noté : style ${styleLabel}, clips de ${durationText} pour ${targetText}. Il me manque juste les vidéos : dépose-les avec le trombone, colle le lien d'une vidéo, ou donne-moi le lien d'un dossier Google Drive partagé, puis dis-moi « go ».`,
      plan,
      state,
    };
  }

  // 4. Confirmation ou ordre de lancement : on lance le montage.
  const isQuestion = /\?\s*$/.test(message) || /^(?:comment|pourquoi|quoi|quel|quelle|est-ce que|peux-tu|tu peux)\b/i.test(pn);
  const launchRequested =
    !NEGATIVE_LAUNCH_RE.test(pn) &&
    (CONFIRM_RE.test(pn) || /^(?:oui|ok|go|lance)\b.*\b(?:lance|go|clips?|monte|envoie|fonce|parti)\b/i.test(pn) || LAUNCH_HINT_RE.test(pn)) &&
    (!isQuestion || CONFIRM_RE.test(pn));

  if (launchRequested) {
    const mode: "existing" | "create" = target === "existing" ? "existing" : "create";
    return {
      action: "launch",
      reply: `C'est parti ! Je lance ${targetText} en style ${styleLabel}, clips de ${durationText}${sourceUrl ? " depuis ton lien" : driveUrl ? " depuis ton Drive" : ""}. J'ouvre le suivi de la session.`,
      plan,
      state,
      launch: {
        mode,
        ...(mode === "existing" ? { campaignId: tc?.id } : { createName: createName || defaultName }),
      },
    };
  }

  // 5. Tout est prêt mais l'utilisateur n'a pas encore confirmé : Clipio propose et demande « go ».
  // Après un retour négatif, la réponse change réellement (style corrigé) au lieu de se répéter.
  const lastAssistant = Array.isArray(input.history)
    ? [...input.history].reverse().find((t) => t && t.role === "assistant" && String(t.text || "").trim())?.text || ""
    : "";
  const prevStyleName = STYLES.find((s) => s.id === prevStyle)?.name || prevStyle;
  const suffix = sourceUrl ? " · depuis ton lien" : driveUrl ? " · depuis ton Drive" : "";
  let reply: string;
  if (feedbackNow) {
    reply = styleChangedByFeedback
      ? `Compris, je corrige : le style ${prevStyleName} ne collait pas. Je repars sur « ${styleLabel} » pour ${targetText}, clips de ${durationText}${suffix}. Je lance ?`
      : `Bien noté, je corrige la direction : ${targetText} · style ${styleLabel} · clips de ${durationText}${suffix}. Dis-moi ce qui cloche encore ou lance avec « go ».`;
  } else {
    reply = `J'ai tout ce qu'il me faut : ${targetText} · style ${styleLabel} · clips de ${durationText}${suffix}. Je lance ? Tu peux encore ajuster (« style podcast », « 30 à 60 s », « plus punchy »).`;
  }
  if (lastAssistant && chatNorm(reply) === chatNorm(lastAssistant)) {
    reply = `Le plan est prêt : ${targetText} · style ${styleLabel} · clips de ${durationText}${suffix}. Dis « go » pour lancer, ou demande-moi un autre style.`;
  }
  return {
    action: "clarify",
    reply,
    plan,
    state,
    choices: [{ label: "Oui, lance les clips", value: "Oui, lance les clips" }],
  };
}
