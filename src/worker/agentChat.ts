// Orchestration d'un tour de conversation avec Clipio :
// 1. le moteur déterministe (agent.ts) calcule l'état, le plan et la décision (fiabilité) ;
// 2. Clipio mène sa vraie enquête : marque/créateur (recherche web + pages + oEmbed), veille
//    tendances & sons, apprentissages terrain, direction visuelle fidèle à la marque ;
// 3. le vrai cerveau (brain.ts) rédige la réponse en streaming à partir de ce dossier ;
// 4. une proposition finale prête à lancer est renvoyée avec la réponse ;
// 5. la mémoire (memory.ts) est fusionnée puis réinjectée aux tours suivants.
// Chaque étape est émise en NDJSON (`activity`) pour que l'interface montre l'agent au travail.

import type {
  AgentActivityItem,
  AgentChatInput,
  AgentChatResponse,
  AgentMemoryProfile,
  AgentPlan,
  AgentProposal,
  AgentStreamEvent,
  BrandKit,
  BrandVideo,
  Campaign,
  AgentTrendBrief,
  DriveSummary,
} from "../shared/types";
import { PLATFORMS, STYLES } from "../shared/types";
import { buildAgentConversation, extractExplicitPreferences, isFeedbackMessage, learnFromMessage } from "./agent";
import { opuscarInfo, pickOpuscarDa } from "./opuscar";
import { createConversation, getConversation, saveConversationTurn } from "./conversations";
import { humanizeText } from "./humanizer";
import { driveCountsLine, driveTextForBrain, isDriveFolderUrl, scanDriveFolderCached, summarizeDriveScan } from "./drive";
import {
  brainConfig,
  buildClipioMessages,
  extractMemoryFromMessage,
  streamBrainChat,
} from "./brain";
import type { Bindings } from "./env";
import { emptyMemory, factSignature, getAgentMemory, mergeAgentMemory, type AgentMemoryPatch } from "./memory";
import { brandSummary, extractBrandProfile } from "./research";
import { getTrendBrief, trendBriefText } from "./trends";
import { getAgentInsights, insightsText } from "./learning";

const TRIVIAL_TURN_RE =
  /^(?:oui|ouais|ok|okay|go|lance|vas[- ]?y|fonce|envoie|c'est parti|non|annule|annuler|reset|stop|merci|top|parfait)[\s!.,]*$/i;
/** Attente maximale de l'extraction mémoire avant d'envoyer `done` (elle a déjà tourné pendant la réponse). */
const EXTRACTION_BEFORE_DONE_MS = 350;
/** Attente maximale après `done` pour recevoir l'extraction tardive. */
const EXTRACTION_AFTER_DONE_MS = 5000;
const LOCAL_STREAM_DELAY_MS = 22;

function isTrivialTurn(message: string): boolean {
  const m = String(message || "").trim();
  return m.length < 8 || TRIVIAL_TURN_RE.test(m);
}

function hasPatch(patch: AgentMemoryPatch | null | undefined): patch is AgentMemoryPatch {
  if (!patch) return false;
  return Boolean(
    (patch.preferences && Object.keys(patch.preferences).length > 0) || (patch.facts && patch.facts.length > 0),
  );
}

function mergePatches(
  a: AgentMemoryPatch | null | undefined,
  b: AgentMemoryPatch | null | undefined,
): AgentMemoryPatch | null {
  const prefs = { ...(a?.preferences || {}), ...(b?.preferences || {}) };
  const factsMap = new Map<string, { key?: string; value: string }>();
  for (const f of [...(a?.facts || []), ...(b?.facts || [])]) {
    if (!f || !f.value) continue;
    const sig = factSignature(f.value);
    const existing = factsMap.get(sig);
    // Deux formulations proches du même souvenir : on garde la plus précise (la plus longue).
    if (!existing || f.value.length > existing.value.length) factsMap.set(sig, f);
  }
  const facts = Array.from(factsMap.values()).slice(0, 8);
  if (!Object.keys(prefs).length && !facts.length) return null;
  return {
    ...(Object.keys(prefs).length ? { preferences: prefs } : {}),
    ...(facts.length ? { facts } : {}),
  };
}

function splitForLocalStream(text: string): string[] {
  const parts = String(text || "").match(/[^.!?…\n]+[.!?…]*\s*/g);
  return parts && parts.length ? parts : [String(text || "")];
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function settleWithTimeout<T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ timedOut: boolean; value?: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function localReply(
  baseReply: string,
  brand: BrandKit | null | undefined,
  trends: AgentTrendBrief | null | undefined,
  plan: AgentPlan,
  ready: boolean,
  drive?: DriveSummary | null,
  extra: { feedback?: boolean; styleChanged?: boolean; video?: BrandVideo | null } = {},
): string {
  const parts: string[] = [];
  const video = extra.video || brand?.video || null;
  const subject = video?.subject || brand?.categoryLabel || brand?.category || "";
  if (brand) {
    if (video && (video.title || video.authorName)) {
      // Preuve de lecture : la vidéo a été récupérée (miniature + titre + auteur + sujet).
      const title = video.title ? ` « ${video.title} »` : "";
      const author = video.authorName ? ` de ${video.authorName}` : "";
      parts.push(
        `J'ai bien récupéré la vidéo${title}${author}${subject ? ` (sujet : ${subject})` : ""} : sa miniature et ce que j'en ai compris sont affichés ci-dessous.`,
      );
    }
    if (extra.feedback && extra.styleChanged) {
      parts.push(
        `J'ai analysé ${brand.name} (${brand.categoryLabel || brand.category}) : je change de direction et pars sur le style « ${plan.styleName || plan.style} », fidèle à sa palette.`,
      );
    } else if (!video) {
      parts.push(`J'ai analysé ${brand.name} (${brand.categoryLabel || brand.category}) et choisi une direction fidèle à sa palette.`);
    }
  }
  parts.push(baseReply);
  if (drive) {
    parts.push(`J'ai ouvert ton Drive « ${drive.name} » : ${driveCountsLine(drive.counts)}.`);
    if (drive.counts.mains) parts.push("Je découpe les passages viraux des vidéos principales, j'insère les B-roll en coupes pendant la voix et j'ajoute le CTA à la fin de chaque clip.");
  }
  if (trends?.live && trends.sounds.length) {
    parts.push(`Son tendance repéré : ${trends.sounds[0].title} (à ajouter au moment de la publication).`);
  } else if (trends?.live && trends.trends.length) {
    parts.push(`Tendance repérée : ${trends.trends[0].title}.`);
  }
  if (!ready && plan.action !== "choose") parts.push("Il me manque une vidéo ou un lien pour lancer.");
  return parts.join(" ");
}

export interface RunAgentStreamArgs {
  env: Bindings;
  body: AgentChatInput;
  campaigns: Campaign[];
  emit: (event: AgentStreamEvent) => void;
  /** Délai entre fragments en repli local (0 pour la version non streaming). */
  localStreamDelayMs?: number;
}

/**
 * Produit un tour complet de conversation et émet les événements NDJSON :
 * meta → activity* → meta (marque + veille) → delta* → done (→ memory).
 * En cas d'erreur du modèle, la réponse locale est envoyée en streaming.
 */
export async function runAgentStream(
  args: RunAgentStreamArgs,
): Promise<{ response: AgentChatResponse; memory: AgentMemoryProfile }> {
  const { env, body, campaigns, emit } = args;
  const localDelay = args.localStreamDelayMs ?? LOCAL_STREAM_DELAY_MS;
  const message = String(body.message ?? "").trim().slice(0, 2000);

  // Conversation persistante : on recharge l'état et l'historique enregistrés pour reprendre
  // exactement où l'utilisateur s'était arrêté, même après un changement d'appareil.
  let convId: string | null = String(body.conversationId ?? "").trim() || null;
  const inputWithConv: AgentChatInput = { ...body };
  if (convId) {
    const stored = await getConversation(env, convId, { maxMessages: 60 });
    if (stored) {
      if (!inputWithConv.state && stored.conversation.state) inputWithConv.state = stored.conversation.state;
      if (!(inputWithConv.history && inputWithConv.history.length)) {
        inputWithConv.history = stored.messages
          .filter((m) => m.text.trim())
          .slice(-12)
          .map((m) => ({ role: m.role, text: m.text }));
      }
    } else {
      convId = null;
    }
  }
  if (!convId && message) {
    try {
      const created = await createConversation(env, {});
      convId = created.id;
    } catch {
      convId = null;
    }
  }

  let memory: AgentMemoryProfile = emptyMemory();
  try {
    memory = await getAgentMemory(env);
  } catch {
    memory = emptyMemory();
  }
  const initialMemory = memory;

  const base = buildAgentConversation(
    { ...inputWithConv, message, remembered: initialMemory.preferences || {} } as AgentChatInput,
    campaigns,
  );
  const cfg = brainConfig(env);
  emit({
    type: "meta",
    action: base.action,
    plan: base.plan,
    state: base.state,
    choices: base.choices,
    brain: cfg ? "live" : "local",
    ...(convId ? { conversationId: convId } : {}),
  });

  const activity = (
    id: string,
    type: AgentActivityItem["type"],
    label: string,
    status: AgentActivityItem["status"],
    meta?: string,
    detail?: string,
  ) => {
    emit({ type: "activity", item: { id, type, label, status, meta, detail } });
  };

  // Apprentissage déterministe immédiat (préférences et demandes explicites).
  const learned = learnFromMessage(message);
  // Extraction mémoire par le modèle, lancée en parallèle pour ne pas ajouter de latence.
  const extractionPromise: Promise<AgentMemoryPatch | null> | null =
    cfg && !isTrivialTurn(message)
      ? extractMemoryFromMessage(cfg, { message, memory: initialMemory }).catch(() => null)
      : null;

  // --- 1. Compréhension de la demande ---
  activity("understand", "step", "Je lis ta demande et le contexte du studio", "active");
  let plan: AgentPlan = base.plan;
  let state = base.state;
  activity(
    "understand",
    "step",
    "Demande comprise",
    "complete",
    plan.action === "existing"
      ? `Projet « ${plan.campaignName || plan.createName} »`
      : plan.action === "create"
        ? `Nouveau projet « ${plan.createName || plan.create.name} »`
        : plan.action === "choose"
          ? "Projet à choisir"
          : "Conseil / réponse",
  );

  // --- 1 bis. Dossier Google Drive : ouverture réelle, classement des fichiers, lecture des briefs ---
  let driveSummary: DriveSummary | null = null;
  let driveError: string | null = null;
  if (state.driveUrl && base.action !== "reset") {
    activity("drive", "tool", "J'ouvre ton dossier Drive et je lis chaque fichier", "active");
    try {
      const scan = await scanDriveFolderCached(env, state.driveUrl, { readBriefs: true });
      driveSummary = summarizeDriveScan(scan);
      activity(
        "drive",
        "tool",
        `Drive « ${driveSummary.name} » ouvert`,
        "complete",
        `${driveCountsLine(driveSummary.counts)}${driveSummary.briefTexts?.length ? ` · ${driveSummary.briefTexts.length} brief(s) lu(s)` : ""}`,
      );
      if (driveSummary.counts.videos === 0) {
        driveSummary = null;
        driveError = "Le dossier Drive ne contient aucune vidéo exploitable (MP4, MOV, MKV, WEBM…).";
        activity("drive", "tool", "Dossier Drive sans vidéo exploitable", "error", driveError.slice(0, 120));
      } else if (driveSummary.counts.mains === 0) {
        driveError = "Le dossier Drive ne contient que des CTA / B-roll : ajoute au moins une vidéo à clipper (dialogue).";
      }
    } catch (e) {
      driveError = (e as Error)?.message || "Dossier Drive illisible.";
      activity("drive", "tool", "Dossier Drive illisible", "error", driveError.slice(0, 140));
    }
  }

  // --- 2. Marque & créateur : vraie recherche + extraction complète ---
  activity("brand", "tool", "J'analyse la marque, le créateur et les vidéos", "active");
  const targetCampaign =
    plan.action === "existing" ? campaigns.find((c) => c.id === plan.campaignId) || null : null;
  let brand: BrandKit | null = null;
  try {
    brand = await extractBrandProfile(
      env,
      cfg,
      {
        message,
        urls: state.sourceUrl ? [state.sourceUrl] : [],
        fileNames: body.fileNames,
        campaignName: targetCampaign?.name || plan.createName,
        campaignNotes: targetCampaign?.brief?.notes,
      },
      (label, meta) => activity("brand", "tool", "J'analyse la marque, le créateur et les vidéos", "active", meta ?? label),
    );
  } catch (e) {
    console.warn("Analyse de marque ignorée", (e as Error)?.message || e);
    brand = null;
  }
  if (brand) {
    activity(
      "brand",
      "tool",
      `Marque identifiée : ${brand.name}`,
      "complete",
      `${brand.categoryLabel || brand.category}${brand.video?.title ? ` · vidéo « ${brand.video.title.slice(0, 48)} »` : ""}${brand.sources.length ? ` · ${brand.sources.length} source(s)` : ""}`,
    );
  } else {
    activity("brand", "tool", "Marque analysée", "complete", "Aucune marque précise détectée — direction au plus juste");
  }

  // --- 3. Veille tendances & sons (réelle, sinon playbook sans invention) ---
  activity("trends", "search", "Je cherche les tendances et les sons du moment", "active");
  let trends: AgentTrendBrief | null = null;
  try {
    trends = await getTrendBrief(
      env,
      cfg,
      {
        platform: plan.platform,
        language: state.language && state.language !== "auto" ? state.language : undefined,
        brand,
        message,
      },
      (label, meta) => activity("trends", "search", "Je cherche les tendances et les sons du moment", "active", meta ?? label),
    );
  } catch (e) {
    console.warn("Veille tendances ignorée", (e as Error)?.message || e);
    trends = null;
  }
  if (trends) {
    activity(
      "trends",
      "search",
      trends.live ? "Tendances et sons vérifiés sur le web" : "Tendances : playbook clipping",
      "complete",
      trends.live
        ? `${trends.trends.length} tendance(s) · ${trends.sounds.length} son(s) · ${trends.provider || "recherche"}`
        : "Recherche web indisponible — aucune tendance inventée",
    );
  } else {
    activity("trends", "search", "Tendances : playbook clipping", "complete", "Veille indisponible pour ce tour");
  }

  // Tour de correction : l'utilisateur critique la direction proposée (ex. « le style est pas bon vu que c'est un jeu »).
  // Le style corrigé par agent.ts est prioritaire : la marque ne doit pas le réécraser au tour suivant.
  const prevState = inputWithConv.state;
  const feedbackTurn = isFeedbackMessage(message);
  const rejectedBefore = Array.isArray(prevState?.rejectedStyles) ? prevState.rejectedStyles : [];

  // --- 4. Direction visuelle fidèle à la marque (sauf style explicite / préféré / rejeté) ---
  activity("style", "step", "Je choisis une direction visuelle fidèle à la marque", "active");
  const manualStyle = body.auto === false && STYLES.some((s) => s.id === body.style) ? body.style : null;
  const explicitStyle =
    extractExplicitPreferences(base.state.request || "").style || manualStyle || initialMemory.preferences?.style || null;
  let brandStyleApplied = false;
  const oldStyleName = plan.styleName || STYLES.find((s) => s.id === plan.style)?.name || plan.style;
  const brandStyleRejected = Boolean(brand && (feedbackTurn || rejectedBefore.includes(brand.baseStyle)));
  if (brand && !explicitStyle && !brandStyleRejected) {
    const nextStyle = brand.baseStyle;
    const nextName = STYLES.find((s) => s.id === nextStyle)?.name || nextStyle;
    state = { ...state, style: nextStyle };
    plan = {
      ...plan,
      style: nextStyle,
      styleName: nextName,
      create: { ...plan.create, style: nextStyle },
      brand,
      styleReason: brand.styleRationale || `Direction ${brand.categoryLabel || brand.category} fidèle à la marque ${brand.name}.`,
      summary: plan.summary.replace(`style ${oldStyleName}`, `style ${nextName}`),
    };
    brandStyleApplied = true;
    activity(
      "style",
      "step",
      `Direction visuelle : ${nextName} · palette ${brand.name}`,
      "complete",
      `${brand.categoryLabel || brand.category} · accent ${brand.colors.accent}`,
    );
  } else if (brand) {
    plan = {
      ...plan,
      brand,
      styleReason: brandStyleRejected
        ? "Style corrigé après ton retour : la marque ne l'écrase pas."
        : explicitStyle
          ? "Style demandé ou préféré par l'utilisateur, conservé."
          : "Style par défaut.",
    };
    activity(
      "style",
      "step",
      `Direction visuelle : ${plan.styleName || plan.style}`,
      "complete",
      brandStyleRejected ? "Style corrigé après ton retour, conservé" : "Style demandé ou préféré conservé",
    );
  } else {
    activity("style", "step", `Direction visuelle : ${plan.styleName || plan.style}`, "complete", "Aucune marque à appliquer");
  }
  const styleChanged = Boolean(prevState?.started && prevState.style && state.style && prevState.style !== state.style);

  // --- 5. Apprentissages terrain ---
  activity("learn", "trace", "Je relis ce qui a marché (ou pas) pour toi", "active");
  let insights = await getAgentInsights(env).catch(() => null);
  activity(
    "learn",
    "trace",
    "Apprentissages terrain relus",
    "complete",
    insights && insights.rated > 0
      ? `${insights.rated} retour(s) · ${insights.winRate ?? 0} % positifs`
      : insights && insights.totalLaunches > 0
        ? `${insights.totalLaunches} lancement(s), en attente de retours`
        : "Premier lancement — rien à comparer pour l'instant",
  );

  // --- 6. Proposition finale (exactement ce que la personne a écrit) ---
  activity("plan", "step", "Je prépare la proposition de lancement", "active");
  const messageLink = (message.match(/https?:\/\/[^\s<>"']+/i)?.[0] || "").replace(/[),.;!?]+$/, "");
  const targetHasVideos = targetCampaign ? (targetCampaign.rawVideos ?? 0) > 0 : false;
  const hasVideos = Boolean(body.hasFiles) || targetHasVideos;
  // Dossier Drive déjà ouvert et contenant au moins une vidéo principale : c'est une source valide.
  const hasDriveSource = Boolean(driveSummary && driveSummary.counts.mains > 0);
  // Quand un dossier Drive est fourni, il est LA source : un ancien lien vidéo n'est jamais réutilisé.
  const driveActive = Boolean(state.driveUrl && base.action !== "reset");
  const urlFromState = driveActive
    ? null
    : state.sourceUrl || (messageLink && !isDriveFolderUrl(messageLink) ? messageLink : null) || null;
  const sourceReady = Boolean(hasVideos || urlFromState || hasDriveSource);
  const needsProjectChoice = plan.action === "choose";
  const generating = targetCampaign?.status === "generating";
  const ready = sourceReady && !needsProjectChoice && !generating;
  const missing = generating
    ? "Ce projet a déjà un rendu en cours. Attends la fin ou choisis un autre projet."
    : needsProjectChoice
      ? "Choisis un projet existant ci-dessous ou dis « nouveau projet » pour lancer."
      : sourceReady
        ? undefined
        : driveError && state.driveUrl
          ? driveError
          : "Ajoute une vidéo (trombone), colle le lien d'une vidéo, ou donne le lien d'un dossier Google Drive partagé, puis relance ou clique sur Lancer.";
  const proposalTitle = targetCampaign?.name || plan.createName || plan.create?.name || "Nouveau projet";
  const styleMeta = STYLES.find((s) => s.id === plan.style);
  const platformMeta = PLATFORMS.find((p) => p.id === plan.platform);
  // Direction artistique Lemo-Opuscar en complément : choisie selon la marque, le style et la demande.
  const daMeta = opuscarInfo(
    pickOpuscarDa(
      [plan.style, brand?.name, brand?.categoryLabel, brand?.category, brand?.visualStyle, state.request, message]
        .filter(Boolean)
        .join(" "),
    ),
  );
  const proposal: AgentProposal = {
    id: `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    mode: plan.action === "existing" ? "existing" : "create",
    campaignId: targetCampaign?.id,
    title: proposalTitle,
    request: (state.request || message).trim().slice(0, 1800),
    summary: `${plan.summary}${brand ? ` · marque ${brand.name}` : ""}`,
    platform: plan.platform,
    platformLabel: plan.platformLabel || platformMeta?.label || plan.platform,
    style: plan.style,
    styleName: plan.styleName || styleMeta?.name || plan.style,
    styleReason: plan.styleReason,
    da: daMeta?.slug,
    daName: daMeta?.name,
    daCategory: daMeta?.category,
    minDur: plan.minDur,
    maxDur: plan.maxDur,
    durationLabel: plan.durationLabel || `${plan.minDur} – ${plan.maxDur} s`,
    language: plan.language,
    clipCount: plan.clipCount,
    ready,
    missing,
    sourceUrl: urlFromState,
    driveUrl: driveSummary?.url || state.driveUrl || null,
    drive: driveSummary,
    brand: brand || undefined,
    trends: trends || undefined,
    sounds: trends?.sounds || [],
    launch:
      plan.action === "existing" && targetCampaign
        ? { mode: "existing", campaignId: targetCampaign.id }
        : plan.action === "create"
          ? { mode: "create", createName: proposalTitle }
          : undefined,
    createdAt: Date.now(),
  };
  activity(
    "plan",
    "step",
    ready ? "Proposition prête à lancer" : "Proposition préparée",
    "complete",
    `${proposal.styleName} · ${proposal.minDur}–${proposal.maxDur} s${brandStyleApplied ? " · palette marque" : ""}${daMeta ? ` · DA ${daMeta.name}` : ""}${ready ? "" : " · source manquante"}`,
  );

  // Mise à jour du plan pour l'interface (marque, style, tendances).
  emit({
    type: "meta",
    action: base.action,
    plan,
    state,
    choices: base.choices,
    brain: cfg ? "live" : "local",
    drive: driveSummary,
    brand: brand || undefined,
    trends: trends || undefined,
    ...(convId ? { conversationId: convId } : {}),
  });

  // --- 7. Réponse rédigée par le vrai modèle en streaming ---
  let reply = "";
  let usedBrain = false;
  let llmPartial = "";
  if (cfg) activity("reply", "text", "Clipio rédige ses conseils", "active", "Réponse en direct");
  try {
    if (cfg) {
      const messages = buildClipioMessages({
        base: { ...base, plan, state },
        memory: initialMemory,
        campaigns,
        message,
        history: inputWithConv.history,
        hasFiles: body.hasFiles,
        brandText: brandSummary(brand),
        trendsText: trendBriefText(trends),
        insightsText: insightsText(insights),
        driveText: driveTextForBrain(driveSummary, driveError),
        proposalText: `${proposal.title} · ${proposal.styleName} · ${proposal.minDur}–${proposal.maxDur} s${brand ? ` · marque ${brand.name}` : ""}${brand?.video?.title ? ` · vidéo « ${brand.video.title} »` : ""} · ${ready ? "prête à lancer" : `pas encore prête (${missing || "source manquante"})`}`,
      });
      const full = await streamBrainChat(cfg, messages, (text) => {
        if (!text) return;
        llmPartial += text;
        emit({ type: "delta", text });
      });
      reply = (full || llmPartial).trim();
      if (reply) usedBrain = true;
    }
  } catch (e) {
    console.warn("Cerveau Clipio indisponible, bascule sur la réponse locale :", (e as Error)?.message || e);
    if (llmPartial.trim()) {
      reply = llmPartial.trim();
      usedBrain = true;
    }
  }
  if (cfg) {
    activity(
      "reply",
      "text",
      usedBrain ? "Réponse rédigée par Clipio" : "Réponse locale (modèle indisponible)",
      usedBrain ? "complete" : "error",
      usedBrain ? "Streaming terminé" : "Bascule sur le moteur local",
    );
  }

  if (!reply.trim()) {
    reply = localReply(base.reply, brand, trends, plan, ready, driveSummary, {
      feedback: feedbackTurn,
      styleChanged,
      video: brand?.video || null,
    });
    const chunks = splitForLocalStream(reply);
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (!chunk) continue;
      emit({ type: "delta", text: chunk });
      if (localDelay > 0 && i < chunks.length - 1) await sleep(localDelay);
    }
  }

  // Mémoire : l'extraction a tourné pendant la recherche et la réponse. On l'attend très peu
  // avant `done`, sinon elle continue après `done` et la mémoire est poussée via `memory`.
  let earlyExtraction: AgentMemoryPatch | null = null;
  let pendingExtraction: Promise<AgentMemoryPatch | null> | null = null;
  if (extractionPromise) {
    const first = await settleWithTimeout(extractionPromise, EXTRACTION_BEFORE_DONE_MS);
    if (first.timedOut) pendingExtraction = extractionPromise;
    else earlyExtraction = first.value ?? null;
  }
  const earlyPatch = mergePatches(learned as AgentMemoryPatch, earlyExtraction);
  if (hasPatch(earlyPatch)) {
    try {
      memory = await mergeAgentMemory(env, earlyPatch);
    } catch {
      memory = initialMemory;
    }
  }

  // Couche Humanizer (blader/humanizer) : les réponses de Clipio sont nettoyées des tics IA
  // détectables (résidus de chatbot, transitions creuses, tirets cadratins…). La réponse finale
  // remplace le flux déjà affiché côté client ; chiffres et faits sont intacts.
  reply = humanizeText(reply, { chat: true });

  const response: AgentChatResponse = {
    ...base,
    reply,
    plan,
    state,
    brain: usedBrain ? "live" : "local",
    memory,
    ...(brand ? { brand } : {}),
    ...(brand?.video ? { video: brand.video } : {}),
    ...(driveSummary ? { drive: driveSummary } : {}),
    ...(trends ? { trends } : {}),
    proposal,
    ...(insights ? { insights } : {}),
    ...(convId ? { conversationId: convId } : {}),
  };
  emit({ type: "done", response });

  // Persistance de la conversation APRÈS `done` : l'interface est déjà débloquée, on n'ajoute
  // aucune latence à la production. Un échec de base ne casse jamais le chat.
  if (convId && message) {
    try {
      await saveConversationTurn(env, {
        conversationId: convId,
        userText: message,
        replyText: reply,
        state,
        campaignId: proposal.mode === "existing" ? proposal.campaignId : undefined,
        assistantData: {
          proposal,
          ...(brand ? { brand } : {}),
          ...(trends ? { trends } : {}),
          ...(base.choices && base.choices.length ? { choices: base.choices } : {}),
          brain: usedBrain ? "live" : "local",
        },
      });
    } catch {
      // Conversation non enregistrée : le chat reste utilisable.
    }
  }

  let finalMemory = memory;
  if (pendingExtraction) {
    let lateExtraction: AgentMemoryPatch | null = null;
    try {
      const late = await settleWithTimeout(pendingExtraction, EXTRACTION_AFTER_DONE_MS);
      lateExtraction = late.timedOut ? null : late.value ?? null;
    } catch {
      lateExtraction = null;
    }
    if (hasPatch(lateExtraction)) {
      try {
        finalMemory = await mergeAgentMemory(env, lateExtraction);
        emit({ type: "memory", memory: finalMemory });
      } catch {
        // Mémoire tardive non enregistrée : la conversation reste valide.
      }
    }
  }

  return { response: { ...response, memory: finalMemory }, memory: finalMemory };
}

/** Version non streaming de /api/agent/chat (même cerveau, même mémoire). */
export async function runAgentChat(
  env: Bindings,
  body: AgentChatInput,
  campaigns: Campaign[],
): Promise<AgentChatResponse> {
  const doneResponses: AgentChatResponse[] = [];
  const lateMemories: AgentMemoryProfile[] = [];
  await runAgentStream({
    env,
    body,
    campaigns,
    localStreamDelayMs: 0,
    emit: (event) => {
      if (event.type === "done") doneResponses.push(event.response);
      else if (event.type === "memory") lateMemories.push(event.memory);
    },
  });
  const baseResponse = doneResponses[doneResponses.length - 1];
  if (!baseResponse) throw new Error("Réponse vide de l'agent.");
  const lateMemory = lateMemories[lateMemories.length - 1];
  return lateMemory ? { ...baseResponse, memory: lateMemory } : baseResponse;
}
