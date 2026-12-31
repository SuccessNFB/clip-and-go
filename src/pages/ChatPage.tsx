import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Brain,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Music2,
  Palette,
  Pencil,
  Plus,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { api, ApiError, streamAgentChat, uploadCampaignFile } from "../lib/api";
import { Icon, useToast } from "../lib/ui";
import { addBriefFilesToNotes, BRIEF_EXT_RE, prepareLogoFile, sanitizeFileName } from "../lib/files";
import { driveCountsLabel, findDriveUrl, importDriveIntoCampaign, nonDriveUrl } from "../lib/driveImport";
import type {
  AgentActivityItem,
  AgentChatResponse,
  AgentConversation,
  AgentConversationState,
  AgentFeedbackRating,
  AgentInsightSummary,
  AgentMemoryProfile,
  AgentProposal,
  AgentTrendBrief,
  BrandKit,
  Campaign,
} from "../shared/types";
import { PLATFORMS, STYLES } from "../shared/types";
import { MetalPromptBar } from "../components/ui/metal-prompt-bar";
import { ClipioMascot } from "../components/ClipioMascot";
import { PrepDialog, type PrepState } from "../components/PrepDialog";
import { AgentActivity } from "../components/AgentActivity";
import "../chatspace.css";

type AttachKind = "video" | "photo" | "audio" | "brief" | "file";

interface Attachment {
  id: string;
  file: File;
  kind: AttachKind;
  preview?: string;
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  choices?: { label: string; value: string }[];
  streaming?: boolean;
  activity?: AgentActivityItem[];
  activityStatus?: "working" | "complete";
  activityStartedAt?: number;
  activityDuration?: number;
  proposal?: AgentProposal;
  brand?: BrandKit;
  trends?: AgentTrendBrief;
  brain?: "live" | "local";
}

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mts|3gp)$/i;
const PHOTO_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

function kindOf(file: File): AttachKind {
  const type = file.type || "";
  if (type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (type.startsWith("image/") || PHOTO_EXT.test(file.name)) return "photo";
  if (type.startsWith("audio/") || AUDIO_EXT.test(file.name)) return "audio";
  if (type.startsWith("text/") || BRIEF_EXT_RE.test(file.name)) return "brief";
  return "file";
}

function kindLabel(kind: AttachKind): string {
  if (kind === "video") return "Vidéo";
  if (kind === "photo") return "Photo";
  if (kind === "audio") return "Audio";
  if (kind === "brief") return "Brief";
  return "Fichier";
}

function humanSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${bytes} o`;
}

function errMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : (e as Error)?.message || "Une erreur est survenue.";
}

function relativeTime(ms: number): string {
  const diff = Math.max(0, Date.now() - (Number(ms) || 0));
  const min = Math.floor(diff / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.floor(h / 24);
  if (d === 1) return "hier";
  if (d < 7) return `il y a ${d} jours`;
  try {
    return new Date(ms).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  } catch {
    return "";
  }
}

function brandNote(brand: BrandKit | null | undefined): string {
  if (!brand) return "";
  return [
    `[Marque] ${brand.name} — ${brand.categoryLabel || brand.category}.`,
    brand.tone.length ? `Ton : ${brand.tone.join(", ")}.` : "",
    brand.audience ? `Audience : ${brand.audience}.` : "",
    brand.values.length ? `Valeurs : ${brand.values.join(", ")}.` : "",
    brand.keywords.length ? `Mots-clés : ${brand.keywords.join(", ")}.` : "",
    brand.doList.length ? `À faire : ${brand.doList.join(" ; ")}.` : "",
    brand.avoid.length ? `À éviter : ${brand.avoid.join(" ; ")}.` : "",
    `Palette : ${brand.colors.accent} / ${brand.colors.bg} / ${brand.colors.ink}.`,
    brand.visualStyle ? `Direction visuelle : ${brand.visualStyle}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const SUGGESTIONS = [
  {
    icon: <TrendingUp size={15} />,
    title: "Tendances & sons TikTok",
    text: "Quelles sont les tendances et les sons TikTok du moment pour un streamer gaming ?",
  },
  {
    icon: <Palette size={15} />,
    title: "Clips pour une association",
    text: "Je suis une association humanitaire : trouve ma direction visuelle et propose des clips qui touchent.",
  },
  {
    icon: <Search size={15} />,
    title: "Analyse un créateur",
    text: "Analyse cette chaîne YouTube et propose des clips fidèles à ma marque : ",
  },
];

export default function ChatPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [conversations, setConversations] = useState<AgentConversation[]>([]);
  const [conversationId, setConversationId] = useState("");
  const [convLoading, setConvLoading] = useState(false);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [logoId, setLogoId] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [chat, setChat] = useState<ChatTurn[]>([]);
  const [chatState, setChatState] = useState<AgentConversationState | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [memory, setMemory] = useState<AgentMemoryProfile | null>(null);
  const [insights, setInsights] = useState<AgentInsightSummary | null>(null);
  const [prep, setPrep] = useState<PrepState | null>(null);
  const [error, setError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  attachmentsRef.current = attachments;
  const logoIdRef = useRef<string | null>(null);
  logoIdRef.current = logoId;

  useEffect(() => {
    let alive = true;
    api.campaigns.list().then((r) => alive && setCampaigns(r.campaigns)).catch(() => undefined);
    api.agent.memory().then((r) => alive && setMemory(r.memory)).catch(() => undefined);
    api.agent.insights().then((r) => alive && setInsights(r.insights)).catch(() => undefined);
    api.agent.conversations.list().then((r) => alive && setConversations(r.conversations)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Ouvre la conversation demandée dans l'URL (?c=…) : reprise exacte après un retour ou un partage.
  useEffect(() => {
    const cParam = searchParams.get("c") || "";
    if (cParam && cParam !== conversationIdRef.current) {
      void openConversation(cParam);
    } else if (!cParam && conversationIdRef.current) {
      conversationIdRef.current = "";
      setConversationId("");
      setChat([]);
      setChatState(null);
    }
  }, [searchParams]);

  useEffect(() => {
    return () => {
      for (const a of attachmentsRef.current) if (a.preview) URL.revokeObjectURL(a.preview);
    };
  }, []);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat]);

  const busy = chatBusy || Boolean(prep);
  const latestTurn = useMemo(
    () => [...chat].reverse().find((t) => t.role === "assistant" && (t.brand || t.trends || t.proposal)),
    [chat],
  );
  const latestBrand = latestTurn?.brand || null;
  const latestTrends = latestTurn?.trends || null;
  const workingTurn = [...chat].reverse().find((t) => t.role === "assistant" && t.activityStatus === "working");
  const activeStep = workingTurn?.activity?.find((a) => a.status === "active");
  const isSpeaking = chatBusy && chat.some((t) => t.streaming && t.text.trim().length > 0);
  const clipioStatus = prep
    ? "Je prépare le lancement…"
    : chatBusy
      ? isSpeaking
        ? "Je te réponds en direct…"
        : activeStep?.label || "Je réfléchis…"
      : chat.length
        ? "Prêt à ajuster ou à lancer"
        : "Je t'écoute";
  const clipioMood = prep || chatBusy ? (isSpeaking ? "working" : "thinking") : chat.length ? "happy" : "idle";

  const videoCount = attachments.filter((a) => a.kind === "video").length;
  const memorySummary = useMemo(() => {
    if (!memory) return "";
    const parts: string[] = [];
    const st = STYLES.find((s) => s.id === memory.preferences.style);
    if (st) parts.push(st.name);
    const pl = PLATFORMS.find((p) => p.id === memory.preferences.platform);
    if (pl) parts.push(pl.label);
    if (memory.preferences.minDur != null || memory.preferences.maxDur != null) {
      parts.push(`${memory.preferences.minDur ?? 20}–${memory.preferences.maxDur ?? 45} s`);
    }
    const factCount = memory.facts?.length ?? 0;
    if (parts.length) return parts.join(" · ") + (factCount ? ` · +${factCount}` : "");
    if (factCount) {
      const first = memory.facts[0]?.value || "";
      return factCount === 1 ? (first.length > 36 ? `${first.slice(0, 35)}…` : first) : `${factCount} souvenirs`;
    }
    return "";
  }, [memory]);

  // --- Pièces jointes ---
  function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (!files.length) return;
    setError("");
    const next: Attachment[] = [];
    let skipped = 0;
    for (const file of files) {
      if (file.size === 0) {
        skipped++;
        continue;
      }
      const kind = kindOf(file);
      const preview = kind === "video" || kind === "photo" ? URL.createObjectURL(file) : undefined;
      next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, kind, preview });
    }
    if (skipped) toast(`${skipped} fichier(s) ignoré(s) (vide).`, "error");
    setAttachments((prev) => [...prev, ...next]);
    setFocusKey((k) => k + 1);
  }

  async function addLogo(file: File) {
    try {
      const logo = await prepareLogoFile(file);
      const preview = URL.createObjectURL(logo);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setAttachments((prev) => [
        ...prev.filter((a) => !(a.kind === "photo" && a.file.name === logo.name)),
        { id, file: logo, kind: "photo", preview },
      ]);
      setLogoId(id);
      setFocusKey((k) => k + 1);
    } catch (e) {
      toast((e as Error)?.message || "Logo illisible.", "error");
    }
  }

  async function markAsLogo(a: Attachment) {
    if (logoIdRef.current === a.id) {
      setLogoId(null);
      return;
    }
    try {
      const logo = await prepareLogoFile(a.file);
      setAttachments((prev) => prev.map((x) => (x.id === a.id ? { ...x, file: logo, kind: "photo" } : x)));
      setLogoId(a.id);
      toast(`${logo.name} servira de logo (filigrane).`, "success");
    } catch (e) {
      toast((e as Error)?.message || "Logo illisible.", "error");
    }
  }

  function removeAttachment(id: string) {
    if (logoIdRef.current === id) setLogoId(null);
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((a) => a.id !== id);
    });
  }

  // --- Conversations persistantes ---
  function refreshConversations() {
    api.agent.conversations
      .list()
      .then((r) => setConversations(r.conversations))
      .catch(() => undefined);
  }

  async function openConversation(cid: string) {
    if (!cid) return;
    setConvLoading(true);
    try {
      const res = await api.agent.conversations.get(cid);
      const turns: ChatTurn[] = res.messages.map((m) =>
        m.role === "user"
          ? { id: m.id, role: "user" as const, text: m.text }
          : {
              id: m.id,
              role: "assistant" as const,
              text: m.text,
              choices: m.data?.choices,
              proposal: m.data?.proposal,
              brand: m.data?.brand,
              trends: m.data?.trends,
              brain: m.data?.brain,
              activityStatus: "complete" as const,
            },
      );
      setChat(turns);
      setChatState(res.conversation.state || null);
      setConversationId(res.conversation.id);
      conversationIdRef.current = res.conversation.id;
      setError("");
      setSearchParams({ c: res.conversation.id }, { replace: true });
    } catch (e) {
      toast(errMessage(e), "error");
    } finally {
      setConvLoading(false);
    }
  }

  async function renameConversation(conv: AgentConversation) {
    const next = window.prompt("Nom de la conversation", conv.title);
    if (next == null) return;
    const title = next.trim().slice(0, 90);
    if (!title || title === conv.title) return;
    try {
      await api.agent.conversations.patch(conv.id, { title });
      refreshConversations();
    } catch (e) {
      toast(errMessage(e), "error");
    }
  }

  async function removeConversation(conv: AgentConversation) {
    if (!window.confirm(`Supprimer la conversation « ${conv.title} » ? Les projets déjà lancés ne sont pas touchés.`)) return;
    try {
      await api.agent.conversations.remove(conv.id);
      if (conv.id === conversationIdRef.current) resetChat();
      refreshConversations();
      toast("Conversation supprimée.", "success");
    } catch (e) {
      toast(errMessage(e), "error");
    }
  }

  // --- Conversation ---
  async function handleSubmit(text: string): Promise<boolean> {
    if (prep || chatBusy) return false;
    const msg = String(text || "").trim();
    if (!msg) return false;
    setError("");
    const files = attachmentsRef.current;
    const hasVideoFiles = files.some((a) => a.kind === "video");
    const userId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const assistantId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const startedAt = Date.now();
    const history = chat
      .filter((m) => m.text.trim())
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));
    setChat((prev) => [
      ...prev,
      { id: userId, role: "user", text: msg },
      {
        id: assistantId,
        role: "assistant",
        text: "",
        activity: [],
        activityStatus: "working",
        activityStartedAt: startedAt,
      },
    ]);
    setChatBusy(true);
    setPrompt("");
    setFocusKey((k) => k + 1);

    let acc = "";
    let metaBrand: BrandKit | undefined;
    let metaTrends: AgentTrendBrief | undefined;

    const patchAssistant = (updater: (turn: ChatTurn) => ChatTurn) => {
      setChat((prev) => prev.map((t) => (t.id === assistantId ? updater(t) : t)));
    };

    let res: AgentChatResponse;
    try {
      res = await streamAgentChat(
        {
          message: msg,
          state: chatState,
          history,
          auto: true,
          hasFiles: hasVideoFiles,
          fileNames: files.slice(0, 8).map((a) => a.file.name),
          conversationId: conversationIdRef.current || undefined,
        },
        {
          onMeta: (meta) => {
            if (meta.conversationId && meta.conversationId !== conversationIdRef.current) {
              conversationIdRef.current = meta.conversationId;
              setConversationId(meta.conversationId);
              setSearchParams({ c: meta.conversationId }, { replace: true });
            }
            if (meta.brand) metaBrand = meta.brand;
            if (meta.trends) metaTrends = meta.trends;
            if (metaBrand || metaTrends) {
              patchAssistant((t) => ({
                ...t,
                brand: metaBrand || t.brand,
                trends: metaTrends || t.trends,
              }));
            }
          },
          onActivity: (item) => {
            patchAssistant((t) => {
              const items = [...(t.activity || [])];
              const idx = items.findIndex((x) => x.id === item.id);
              if (idx >= 0) items[idx] = item;
              else items.push(item);
              return { ...t, activity: items, brand: metaBrand || t.brand, trends: metaTrends || t.trends };
            });
          },
          onDelta: (_delta, full) => {
            acc = full;
            patchAssistant((t) => ({ ...t, text: full, streaming: true }));
          },
          onMemory: (nextMemory) => {
            setMemory(nextMemory);
          },
        },
      );
    } catch (e) {
      const msgErr = errMessage(e);
      setError(msgErr);
      toast(msgErr, "error");
      const fallbackText = acc || `Je n'ai pas réussi à répondre : ${msgErr}`;
      patchAssistant((t) => ({
        ...t,
        text: fallbackText,
        streaming: false,
        activityStatus: "complete",
        activityDuration: (Date.now() - startedAt) / 1000,
      }));
      setChatBusy(false);
      return false;
    }

    const finalText = res.reply || acc;
    const durationSec = (Date.now() - startedAt) / 1000;
    patchAssistant((t) => ({
      ...t,
      text: finalText,
      streaming: false,
      choices: res.choices,
      activityStatus: "complete",
      activityDuration: durationSec,
      proposal: res.proposal,
      brand: res.brand || metaBrand,
      trends: res.trends || metaTrends,
      brain: res.brain,
    }));
    if (res.memory) setMemory(res.memory);
    if (res.insights) setInsights(res.insights);
    if (res.conversationId && res.conversationId !== conversationIdRef.current) {
      conversationIdRef.current = res.conversationId;
      setConversationId(res.conversationId);
      setSearchParams({ c: res.conversationId }, { replace: true });
    }
    // La conversation est enregistrée juste après `done` côté serveur : on rafraîchit la liste.
    window.setTimeout(refreshConversations, 900);

    if (res.action === "reset") {
      setChatState(null);
      setChatBusy(false);
      return true;
    }
    setChatState(res.state);

    if (res.action === "launch" && res.proposal) {
      setChatBusy(false);
      return await launchProposal(res.proposal);
    }
    setChatBusy(false);
    return true;
  }

  function sendChoice(value: string) {
    if (prep || chatBusy) return;
    setPrompt("");
    void handleSubmit(value);
  }

  // Nouvelle conversation : la précédente reste dans la liste, on peut y revenir à tout moment.
  function resetChat() {
    if (busy) return;
    setChat([]);
    setChatState(null);
    setError("");
    conversationIdRef.current = "";
    setConversationId("");
    setSearchParams({}, { replace: true });
    setFocusKey((k) => k + 1);
  }

  async function forgetMemory() {
    try {
      const res = await api.agent.forget();
      setMemory(res.memory);
      toast("Mémoire effacée.", "success");
    } catch (e) {
      toast(errMessage(e), "error");
    }
  }

  async function refreshInsights() {
    try {
      const res = await api.agent.insights();
      setInsights(res.insights);
    } catch {
      // Apprentissages illisibles : le chat reste utilisable.
    }
  }

  async function sendFeedback(launchId: string, rating: AgentFeedbackRating) {
    try {
      const res = await api.agent.feedback({ launchId, rating });
      setInsights(res.insights);
      toast(
        rating === "top" ? "Bien noté : Clipio retient que ça a marché." : rating === "ok" ? "Bien noté : résultat moyen." : "Bien noté : Clipio retiendra que c'était un flop.",
        "success",
      );
    } catch (e) {
      toast(errMessage(e), "error");
    }
  }

  // --- Lancement fidèle à la proposition ---
  async function launchProposal(proposal: AgentProposal): Promise<boolean> {
    if (prep) return false;
    const files = attachmentsRef.current;
    const videos = files.filter((a) => a.kind === "video");
    // Dossier Google Drive : ses vidéos, CTA, B-roll et briefs sont importés dans le projet.
    // Quand un Drive est fourni, il est LA source : aucun lien vidéo n'est envoyé à côté.
    const driveUrl = (proposal.driveUrl || findDriveUrl(proposal.request) || "").trim();
    const sourceUrl = (driveUrl ? "" : proposal.sourceUrl || nonDriveUrl(proposal.request) || "").trim();
    const useUrl = !videos.length && sourceUrl ? sourceUrl : null;
    const mode = proposal.mode;
    if (mode === "create" && !videos.length && !useUrl && !driveUrl) {
      setError("Ajoute au moins une vidéo (ou indique un lien vidéo ou un dossier Drive) pour lancer exactement cette proposition.");
      return false;
    }
    const logoAtt = files.find((a) => a.id === logoIdRef.current && a.kind === "photo");
    const logoName = logoAtt ? sanitizeFileName(logoAtt.file.name) : "";
    const prepFiles = files.map((a) => ({ key: a.id, name: a.file.name, kind: a.kind, pct: 0 }));
    setError("");
    setPrep({ title: "Clipio lance la proposition", message: "Lecture de la demande et de la marque…", pct: 6, files: prepFiles });

    try {
      // 1. Notes du brief : demande exacte + briefs joints + identité de marque + son conseillé.
      let notes = proposal.request ? `Demande : ${proposal.request}` : "";
      const briefSources = files.filter((a) => a.kind === "brief").map((a) => ({ file: a.file }));
      if (briefSources.length) {
        const res = await addBriefFilesToNotes(notes, briefSources, (label, err) =>
          toast(`Texte de ${label} non extrait : ${err.message}. Le fichier reste joint.`, "error"),
        );
        notes = res.notes;
      }
      const brandLine = brandNote(proposal.brand);
      const soundLine = proposal.sounds?.length
        ? `[Son conseillé] ${proposal.sounds[0].title}${proposal.sounds[0].artist ? ` — ${proposal.sounds[0].artist}` : ""} À ajouter dans ${proposal.platformLabel} au moment de publier (pas dans le rendu du clip).`
        : "";
      notes = [notes, brandLine, soundLine].filter(Boolean).join("\n\n").slice(0, 6000);

      // 2. Campagne cible : existante ou nouvelle.
      let campaignId = "";
      let campaignName = proposal.title;
      let hadVideos = false;
      let savedBrand = proposal.brand || null;
      if (mode === "existing" && proposal.campaignId) {
        campaignId = proposal.campaignId;
        const detail = await api.campaigns.get(campaignId);
        if (detail.campaign.status === "generating") {
          throw new ApiError("Une génération est déjà en cours pour ce projet. Attends la fin ou choisis un autre projet.", 409);
        }
        campaignName = detail.campaign.name;
        hadVideos = detail.files.some((f) => f.folder === "raw" && f.kind === "video");
        // Ne jamais effacer la marque déjà enregistrée si ce tour n'en a pas redétecté.
        savedBrand = proposal.brand || detail.campaign.brief?.brandKit || null;
        setPrep((p) => (p ? { ...p, message: `Mise à jour du brief « ${campaignName} »…`, pct: 12 } : p));
        const merged = [detail.campaign.brief?.notes || "", notes].filter(Boolean).join("\n\n").slice(0, 6000);
        await api.campaigns.update(campaignId, {
          notes: merged,
          ...(logoName ? { logo: logoName } : {}),
          ...(driveUrl ? { driveUrl } : {}),
          strict: true,
          voiceover: false,
          style: proposal.style,
          platform: proposal.platform,
          clipCount: 0,
          minDur: proposal.minDur,
          maxDur: proposal.maxDur,
          language: proposal.language,
          brandKit: savedBrand,
          ...(proposal.da ? { da: proposal.da } : {}),
        });
      } else {
        const name = (proposal.launch?.createName || proposal.title || "Nouveau projet").trim().slice(0, 90);
        setPrep((p) => (p ? { ...p, message: `Création du projet « ${name} »…`, pct: 12 } : p));
        const created = await api.campaigns.create({
          name,
          notes,
          ...(logoName ? { logo: logoName } : {}),
          ...(driveUrl ? { driveUrl } : {}),
          strict: true,
          voiceover: false,
          engine: "hyperframes",
          style: proposal.style,
          platform: proposal.platform,
          language: proposal.language,
          clipCount: 0,
          minDur: proposal.minDur,
          maxDur: proposal.maxDur,
          cutSilences: true,
          sfx: true,
          brandKit: savedBrand,
          ...(proposal.da ? { da: proposal.da } : {}),
        });
        campaignId = created.campaign.id;
        campaignName = created.campaign.name;
      }

      // 2 bis. Dossier Drive : chaque fichier est ouvert et importé (vidéos, CTA, B-roll, briefs).
      let driveVideos = 0;
      if (driveUrl) {
        setPrep((p) => (p ? { ...p, message: "Analyse du dossier Drive…", pct: 15 } : p));
        try {
          const res = await importDriveIntoCampaign(campaignId, driveUrl, (info) => {
            setPrep((p) => (p ? { ...p, message: info.message, pct: Math.round(15 + (info.pct / 100) * 45) } : p));
          });
          // Seules les vidéos principales comptent (un Drive de CTA / B-roll ne lance pas de clips).
          driveVideos = res.scan.counts.mains;
          for (const w of res.warnings.slice(0, 3)) toast(w, "error");
        } catch (e) {
          throw new ApiError((e as Error)?.message || "Import du Drive impossible.", 400);
        }
      }

      if (!hadVideos && !videos.length && !useUrl && !driveVideos) {
        throw new ApiError(
          driveUrl
            ? "Le dossier Drive ne contient aucune vidéo à clipper (seulement des CTA / B-roll ?). Ajoute au moins une vidéo avec dialogue."
            : "Ce projet ne contient aucune vidéo. Ajoute au moins une vidéo pour créer les clips.",
          400,
        );
      }

      // 3. Envoi des fichiers (raw/ pour médias, refs/ pour briefs).
      const filesBase = driveUrl ? 62 : 18;
      const filesSpan = driveUrl ? 22 : 64;
      let sent = 0;
      for (const a of files) {
        const folder = a.kind === "video" || a.kind === "photo" || a.kind === "audio" ? "raw" : "refs";
        const basePct = filesBase + (sent / Math.max(1, files.length)) * filesSpan;
        const span = filesSpan / Math.max(1, files.length);
        setPrep((p) => (p ? { ...p, message: `Envoi de ${a.file.name}…`, pct: basePct } : p));
        await uploadCampaignFile(campaignId, folder, a.file, (pct) => {
          setPrep((p) =>
            p
              ? {
                  ...p,
                  pct: basePct + (pct / 100) * span,
                  files: p.files.map((f) => (f.key === a.id ? { ...f, pct } : f)),
                }
              : p,
          );
        });
        sent++;
      }

      // 4. Lancement du rendu avec exactement les réglages de la proposition.
      setPrep((p) => (p ? { ...p, message: `Lancement du montage pour « ${campaignName} »…`, pct: 90 } : p));
      const gen = await api.campaigns.generate(campaignId, {
        style: proposal.style,
        platform: proposal.platform,
        language: proposal.language,
        minDur: proposal.minDur,
        maxDur: proposal.maxDur,
        engine: "hyperframes",
        ...(useUrl && !hadVideos ? { sourceUrl: useUrl } : {}),
      });

      // 5. Apprentissage terrain : le lancement est enregistré pour que Clipio suive le résultat.
      void api.agent
        .recordLaunch({
          projectId: gen.generation.id,
          campaignId,
          title: campaignName,
          request: proposal.request,
          style: proposal.style,
          platform: proposal.platform,
          minDur: proposal.minDur,
          maxDur: proposal.maxDur,
          brandName: proposal.brand?.name,
          brandCategory: savedBrand?.categoryLabel || savedBrand?.category,
          sound: proposal.sounds?.[0]?.title,
          conversationId: conversationIdRef.current || null,
        })
        .catch(() => undefined);
      void refreshInsights();

      setAttachments((prev) => {
        for (const a of prev) if (a.preview) URL.revokeObjectURL(a.preview);
        return [];
      });
      setLogoId(null);
      setPrep((p) => (p ? { ...p, message: "Session lancée ! Ouverture du suivi…", pct: 100 } : p));
      navigate(`/studio/session/${gen.generation.id}`);
      return true;
    } catch (e) {
      const msgErr = errMessage(e);
      setPrep(null);
      setError(msgErr);
      toast(msgErr, "error");
      return false;
    }
  }

  return (
    <div className="chatspace">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,audio/*,.txt,.md,.markdown,.pdf,.doc,.docx,.rtf,.odt"
        className="cs-file-input"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="cs-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void addLogo(f);
          e.target.value = "";
        }}
      />

      <header className="cs-hero">
        <div>
          <span className="cs-kicker">Studio · Espace chat Clipio</span>
          <h1 className="cs-title">
            Clipio, ton <em>cerveau clipping</em>.
          </h1>
          <p className="cs-sub">
            Il identifie la marque et le créateur, cherche les tendances et les sons du moment, retient ce qui marche et te
            propose un lancement prêt à partir.
          </p>
        </div>
        <div className="cs-hero-badges" aria-label="Fonctions du chat Clipio">
          <span>
            <Search size={13} /> Recherche web réelle
          </span>
          <span>
            <Palette size={13} /> Marque & palette
          </span>
          <span>
            <Brain size={13} /> Apprend de tes résultats
          </span>
        </div>
      </header>

      <div className="cs-grid">
        <section className="cs-panel" aria-label="Conversation avec Clipio">
          <div className="cs-agentbar" data-busy={busy ? "true" : "false"}>
            <span className="cs-agent-mascot" aria-hidden="true">
              <ClipioMascot awake talking={isSpeaking || Boolean(prep)} mood={clipioMood} size="default" />
            </span>
            <span className="cs-agent-id">
              <b>Clipio</b>
              <span>{clipioStatus}</span>
            </span>
            {busy && (
              <span className="cs-live-pill" aria-hidden="true">
                <i /> En direct
              </span>
            )}
            <div className="cs-agent-actions">
              {chat.length > 0 && (
                <button type="button" className="cs-ghost-btn" onClick={resetChat} disabled={busy}>
                  Nouvelle conversation
                </button>
              )}
            </div>
          </div>

          <div className="cs-thread" ref={threadRef} aria-live="polite">
            {chat.length === 0 && (
              <div className="cs-welcome">
                <div className="cs-welcome-bubble">
                  <ClipioMascot awake talking={false} mood="happy" size="compact" />
                  <div>
                    <b>Salut, moi c'est Clipio.</b>
                    <p>
                      Parle-moi de ta marque ou colle un lien vidéo : je fais les recherches, je choisis une direction fidèle à
                      ton identité et je te prépare exactement ce que tu veux lancer.
                    </p>
                  </div>
                </div>
                <div className="cs-suggests">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s.title}
                      type="button"
                      className="cs-suggest"
                      onClick={() => {
                        setPrompt(s.text);
                        setFocusKey((k) => k + 1);
                      }}
                    >
                      <span className="cs-suggest-icon">{s.icon}</span>
                      <span>
                        <b>{s.title}</b>
                        <small>{s.text}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {chat.map((turn) =>
              turn.role === "user" ? (
                <div key={turn.id} className="cs-msg cs-msg-user">
                  <div className="cs-user-bubble">
                    <p>{turn.text}</p>
                  </div>
                </div>
              ) : (
                <div key={turn.id} className="cs-msg cs-msg-assistant">
                  <div className="cs-assistant-head">
                    <span className="cs-avatar" aria-hidden="true">
                      <ClipioMascot
                        awake
                        size="compact"
                        mood={turn.activityStatus === "working" ? "thinking" : turn.streaming ? "working" : "done"}
                        talking={Boolean(turn.streaming)}
                      />
                    </span>
                    <b>Clipio</b>
                    {turn.brain === "live" ? (
                      <span className="cs-brain-tag">cerveau en direct</span>
                    ) : turn.brain === "local" ? (
                      <span className="cs-brain-tag cs-brain-local">mode local</span>
                    ) : null}
                  </div>
                  <div className="cs-assistant-card">
                    {turn.activity && turn.activity.length > 0 && (
                      <AgentActivity
                        items={turn.activity}
                        status={turn.activityStatus === "complete" ? "complete" : "working"}
                        duration={
                          turn.activityDuration ??
                          (turn.activityStartedAt ? Math.max(0, (Date.now() - turn.activityStartedAt) / 1000) : 0)
                        }
                        maxHeight={196}
                      />
                    )}
                    {turn.text ? (
                      <div className={`cs-reply${turn.streaming ? " is-streaming" : ""}`}>
                        <p>{turn.text}</p>
                      </div>
                    ) : turn.activityStatus === "working" && (!turn.activity || turn.activity.length === 0) ? (
                      <p className="cs-wait">Clipio réfléchit…</p>
                    ) : null}
                    {turn.choices && turn.choices.length > 0 && !turn.streaming && (
                      <div className="cs-choices">
                        {turn.choices.map((c) => (
                          <button key={c.value} type="button" onClick={() => sendChoice(c.value)} disabled={busy}>
                            {c.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {turn.proposal && !turn.streaming && (
                      <ProposalCard
                        proposal={turn.proposal}
                        disabled={busy}
                        attachmentsCount={videoCount}
                        onLaunch={() => void launchProposal(turn.proposal!)}
                      />
                    )}
                  </div>
                </div>
              ),
            )}
          </div>

          <div className="cs-composer">
            <MetalPromptBar
              value={prompt}
              onChange={(v) => {
                setPrompt(v);
                if (error) setError("");
              }}
              placeholder={chatState?.started ? "Ajuste (durée, « go »)…" : "Marque, créateur, lien vidéo ou question clipping…"}
              chips={[]}
              activeChips={[]}
              onAttach={() => fileInputRef.current?.click()}
              attachCount={attachments.length}
              focusKey={focusKey}
              disabled={busy}
              hint={chatBusy ? "Clipio travaille…" : prep ? "Lancement en cours…" : "Entrée pour envoyer"}
              onSubmit={handleSubmit}
              theme="dark"
            />
            {attachments.length > 0 && (
              <ul className="cs-files" aria-label="Fichiers joints">
                {attachments.map((a) => (
                  <li key={a.id} className={`cs-file cs-file-${a.kind}`}>
                    {a.kind === "photo" && a.preview ? (
                      <img src={a.preview} alt="" className="cs-file-thumb" />
                    ) : (
                      <span className="cs-file-icon">
                        {a.kind === "video" ? <Film size={14} /> : a.kind === "photo" ? <ImageIcon size={14} /> : a.kind === "audio" ? <Icon name="bolt" size={14} /> : <FileText size={14} />}
                      </span>
                    )}
                    <span className="cs-file-meta">
                      <b title={a.file.name}>{a.file.name}</b>
                      <small>
                        {kindLabel(a.kind)} · {humanSize(a.file.size)}
                      </small>
                    </span>
                    {a.kind === "photo" && (
                      <button
                        type="button"
                        className={`cs-file-logo${logoId === a.id ? " on" : ""}`}
                        title="Définir cette image comme logo (filigrane)"
                        onClick={() => void markAsLogo(a)}
                      >
                        {logoId === a.id ? "Logo ✓" : "Logo"}
                      </button>
                    )}
                    <button type="button" className="cs-file-x" aria-label={`Retirer ${a.file.name}`} onClick={() => removeAttachment(a.id)}>
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {attachments.length === 0 && (
              <div className="cs-composer-add">
                <button type="button" onClick={() => fileInputRef.current?.click()}>
                  <Plus size={13} /> Vidéos / briefs
                </button>
                <button type="button" onClick={() => logoInputRef.current?.click()}>
                  <ImageIcon size={13} /> Logo
                </button>
              </div>
            )}
            {memorySummary && (
              <div className="cs-memory">
                <span>
                  <Brain size={13} aria-hidden="true" /> Mémoire : {memorySummary}
                </span>
                <button type="button" onClick={() => void forgetMemory()}>
                  Oublier
                </button>
              </div>
            )}
            {error && (
              <p className="cs-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </section>

        <aside className="cs-side" aria-label="Contexte et apprentissages de Clipio">
          <section className="cs-side-card cs-convs" aria-label="Conversations avec Clipio">
            <div className="cs-convs-head">
              <h3>
                <MessageSquare size={15} /> Conversations
              </h3>
              {(conversations.length > 0 || chat.length > 0 || conversationId) && (
                <button type="button" className="cs-convs-new" onClick={resetChat} disabled={busy}>
                  <Plus size={13} /> Nouvelle
                </button>
              )}
            </div>
            {conversations.length === 0 ? (
              <p className="cs-convs-empty">
                Tes conversations avec Clipio sont enregistrées ici. Tu peux les reprendre à tout moment, même après avoir
                fermé la page.
              </p>
            ) : (
              <ul className="cs-convs-list">
                {conversations.map((c) => (
                  <li key={c.id} className={`cs-conv${c.id === conversationId ? " on" : ""}`}>
                    <button
                      type="button"
                      className="cs-conv-open"
                      onClick={() => void openConversation(c.id)}
                      disabled={busy || convLoading}
                      title={c.lastMessage || c.title}
                    >
                      <b>{c.title}</b>
                      <small>
                        {c.messageCount ? `${c.messageCount} message${c.messageCount > 1 ? "s" : ""} · ` : ""}
                        {relativeTime(c.updatedAt)}
                      </small>
                    </button>
                    <span className="cs-conv-actions">
                      <button type="button" aria-label="Renommer la conversation" title="Renommer" onClick={() => void renameConversation(c)}>
                        <Pencil size={12} />
                      </button>
                      <button type="button" aria-label="Supprimer la conversation" title="Supprimer" onClick={() => void removeConversation(c)}>
                        <Trash2 size={12} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {latestBrand ? (
            <BrandCard brand={latestBrand} />
          ) : (
            <section className="cs-side-card cs-side-placeholder">
              <h3>
                <Palette size={15} /> Marque
              </h3>
              <p>
                Colle un lien YouTube/TikTok ou décris ton activité (humanitaire, streamer, jeu vidéo, vidéaste…) : Clipio
                identifie la marque, sa palette et son ton, et n'utilise pas un style générique à contresens.
              </p>
            </section>
          )}
          {latestTrends ? (
            <TrendsCard trends={latestTrends} />
          ) : (
            <section className="cs-side-card cs-side-placeholder">
              <h3>
                <TrendingUp size={15} /> Tendances & sons
              </h3>
              <p>
                Demande les tendances ou les sons du moment : Clipio interroge le web, cite ses sources et ne recommande que
                ce qui est réellement vérifié.
              </p>
            </section>
          )}
          <InsightsCard insights={insights} onFeedback={(id, rating) => void sendFeedback(id, rating)} />
        </aside>
      </div>

      <PrepDialog prep={prep} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Proposition de lancement
// ---------------------------------------------------------------------------

function ProposalCard({
  proposal,
  onLaunch,
  disabled,
  attachmentsCount,
}: {
  proposal: AgentProposal;
  onLaunch: () => void;
  disabled: boolean;
  attachmentsCount: number;
}) {
  const brand = proposal.brand;
  const requestUrl = nonDriveUrl(proposal.request) || "";
  const hasDrive = Boolean(proposal.driveUrl || findDriveUrl(proposal.request));
  // Drive illisible ou sans vidéo à clipper : le bouton reste bloqué (la raison est affichée).
  const blocked = /déjà un rendu|Choisis un projet/i.test(proposal.missing || "") || (hasDrive && proposal.ready === false);
  const explicitSource = attachmentsCount > 0 || Boolean(proposal.sourceUrl || requestUrl || hasDrive);
  // Un projet existant avec vidéos reste lançable ; un nouveau projet exige une source au moment du clic.
  const canLaunch = !blocked && (explicitSource || (proposal.ready && proposal.mode === "existing"));
  const styleMeta = STYLES.find((s) => s.id === proposal.style);
  const platformMeta = PLATFORMS.find((p) => p.id === proposal.platform);
  return (
    <article
      className="cs-proposal"
      style={
        {
          "--p-accent": brand?.colors.accent || "#d8673a",
          "--p-bg": brand?.colors.bg || "#f6f0e7",
          "--p-ink": brand?.colors.ink || "#2a1a12",
        } as React.CSSProperties
      }
    >
      <header className="cs-proposal-head">
        <span className="cs-proposal-kicker">
          <Sparkles size={12} /> Proposition prête à lancer
        </span>
        <h3>{proposal.title}</h3>
        <p>{proposal.summary}</p>
      </header>

      <div className="cs-proposal-grid">
        <div className="cs-prop-row">
          <span>Projet</span>
          <b>
            {proposal.mode === "existing" ? "Projet existant" : "Nouveau projet"} · {proposal.title}
          </b>
        </div>
        {proposal.drive && (
          <div className="cs-prop-row">
            <span>Drive</span>
            <b>
              {proposal.drive.name} · {driveCountsLabel(proposal.drive.counts)}
            </b>
          </div>
        )}
        <div className="cs-prop-row">
          <span>Plateforme</span>
          <b>{proposal.platformLabel || platformMeta?.label || proposal.platform}</b>
        </div>
        <div className="cs-prop-row">
          <span>Montage</span>
          <b>{brand ? "Style appris sur tes références · palette de marque" : "Style appris sur tes vidéos de référence"}</b>
        </div>
        {proposal.da && (
          <div className="cs-prop-row">
            <span>Direction artistique</span>
            <b>
              {proposal.daName || proposal.da}
              {proposal.daCategory ? ` · ${proposal.daCategory}` : ""} — Lemo-Opuscar, en complément du montage
            </b>
          </div>
        )}
        <div className="cs-prop-row">
          <span>Durée</span>
          <b>
            {proposal.durationLabel} · tous les passages viraux (aucun plafond)
          </b>
        </div>
        {brand && (
          <div className="cs-prop-row">
            <span>Marque</span>
            <b>
              {brand.name} · {brand.categoryLabel || brand.category}
            </b>
          </div>
        )}
        <div className="cs-prop-row">
          <span>Son conseillé</span>
          <b>
            {proposal.sounds.length
              ? proposal.sounds
                  .slice(0, 2)
                  .map((s) => `${s.title}${s.artist ? ` — ${s.artist}` : ""}`)
                  .join(" · ")
              : proposal.trends?.live
                ? "Aucun son précis confirmé par la veille"
                : "Veille hors ligne : choisis un son dans l'app à la publication"}
          </b>
        </div>
      </div>

      {brand?.styleRationale && (
        <p className="cs-proposal-reason">
          <Palette size={13} /> {brand.styleRationale}
        </p>
      )}

      {brand && (brand.tone.length > 0 || brand.doList.length > 0 || brand.avoid.length > 0) && (
        <details className="cs-proposal-brand">
          <summary>Brief de marque extrait ({brand.name})</summary>
          {brand.tone.length > 0 && <p><b>Ton :</b> {brand.tone.join(", ")}</p>}
          {brand.audience && <p><b>Audience :</b> {brand.audience}</p>}
          {brand.values.length > 0 && <p><b>Valeurs :</b> {brand.values.join(", ")}</p>}
          {brand.doList.length > 0 && <p><b>À faire :</b> {brand.doList.join(" ; ")}</p>}
          {brand.avoid.length > 0 && <p><b>À éviter :</b> {brand.avoid.join(" ; ")}</p>}
          {brand.visualStyle && <p><b>Direction visuelle :</b> {brand.visualStyle}</p>}
        </details>
      )}

      <div className="cs-proposal-request">
        <span>Ta demande, telle quelle</span>
        <q>{proposal.request}</q>
      </div>

      {proposal.missing && <p className="cs-proposal-missing">{proposal.missing}</p>}
      {proposal.trends?.musicTip && (
        <p className="cs-proposal-tip">
          <Music2 size={13} /> {proposal.trends.musicTip}
        </p>
      )}

      <div className="cs-proposal-actions">
        <button type="button" className="cs-launch-btn" onClick={onLaunch} disabled={disabled || !canLaunch}>
          {disabled ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
          Lancer ces clips <ArrowRight size={15} />
        </button>
        {!canLaunch && !blocked && (
          <span className="cs-proposal-hint">Ajoute une vidéo (trombone) ou un lien, puis relance.</span>
        )}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Panneaux latéraux : marque, tendances, apprentissages
// ---------------------------------------------------------------------------

function BrandCard({ brand }: { brand: BrandKit }) {
  const styleName = "Montage sur mesure";
  return (
    <section className="cs-side-card cs-brand">
      <div className="cs-side-head">
        <h3>
          <Palette size={15} /> Marque extraite
        </h3>
        {brand.confidence != null && <span className="cs-side-tag">{Math.round(brand.confidence * 100)} %</span>}
      </div>
      <div className="cs-brand-title">
        <b>{brand.name}</b>
        <span>{brand.categoryLabel || brand.category}</span>
      </div>
      {brand.tagline && <p className="cs-brand-tagline">{brand.tagline}</p>}
      <div className="cs-palette" aria-label="Palette de la marque">
        {([brand.colors.accent, brand.colors.bg, brand.colors.ink] as const).map((hex, i) => (
          <span key={`${hex}-${i}`} className="cs-swatch" title={hex}>
            <i style={{ background: hex }} />
            <code>{hex}</code>
          </span>
        ))}
      </div>
      {brand.tone.length > 0 && (
        <div className="cs-chips">
          {brand.tone.slice(0, 5).map((t) => (
            <span key={t} className="cs-chip">
              {t}
            </span>
          ))}
        </div>
      )}
      <p className="cs-side-line">
        <b>Montage :</b> {styleName}
        {brand.styleRationale ? ` · ${brand.styleRationale}` : ""}
      </p>
      {brand.audience && (
        <p className="cs-side-line">
          <b>Audience :</b> {brand.audience}
        </p>
      )}
      {brand.values.length > 0 && (
        <p className="cs-side-line">
          <b>Valeurs :</b> {brand.values.join(", ")}
        </p>
      )}
      {brand.keywords.length > 0 && (
        <div className="cs-chips cs-chips-soft">
          {brand.keywords.slice(0, 8).map((k) => (
            <span key={k} className="cs-chip cs-chip-soft">
              {k}
            </span>
          ))}
        </div>
      )}
      {brand.musicVibe.length > 0 && (
        <p className="cs-side-line">
          <b>Univers musical :</b> {brand.musicVibe.join(", ")}
        </p>
      )}
      {brand.sources.length > 0 && (
        <details className="cs-sources">
          <summary>{brand.sources.length} source(s) consultée(s)</summary>
          <ul>
            {brand.sources.slice(0, 6).map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title || s.url} <ExternalLink size={11} />
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function TrendsCard({ trends }: { trends: AgentTrendBrief }) {
  return (
    <section className="cs-side-card cs-trends">
      <div className="cs-side-head">
        <h3>
          <TrendingUp size={15} /> Tendances & sons
        </h3>
        <span className={`cs-side-tag${trends.live ? " is-live" : " is-offline"}`}>
          {trends.live ? `Web · ${trends.provider || "direct"}` : "Playbook"}
        </span>
      </div>
      <p className="cs-side-line">{trends.summary}</p>
      {trends.trends.length > 0 && (
        <>
          <h4 className="cs-side-sub">Ce qui monte</h4>
          <ul className="cs-trend-list">
            {trends.trends.slice(0, 4).map((t) => (
              <li key={t.title}>
                <b>{t.title}</b>
                <span>{t.detail}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {trends.sounds.length > 0 && (
        <>
          <h4 className="cs-side-sub">
            <Music2 size={12} /> Sons à ajouter sur {trends.platform === "tiktok" ? "TikTok" : trends.platform === "reels" ? "Reels" : "Shorts"}
          </h4>
          <ul className="cs-sound-list">
            {trends.sounds.slice(0, 5).map((s) => (
              <li key={`${s.title}-${s.artist || ""}`}>
                <b>{s.title}</b>
                <span>
                  {[s.artist, s.vibe, s.useFor].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {trends.hashtags.length > 0 && (
        <div className="cs-chips">
          {trends.hashtags.slice(0, 8).map((h) => (
            <span key={h} className="cs-chip">
              {h}
            </span>
          ))}
        </div>
      )}
      <p className="cs-side-tip">
        <Music2 size={12} /> {trends.musicTip}
      </p>
      {trends.playbook.length > 0 && (
        <details className="cs-sources">
          <summary>Playbook clipping ({trends.playbook.length} règles)</summary>
          <ul className="cs-playbook">
            {trends.playbook.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
      {trends.sources.length > 0 && (
        <details className="cs-sources">
          <summary>{trends.sources.length} source(s) web</summary>
          <ul>
            {trends.sources.slice(0, 5).map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title || s.url} <ExternalLink size={11} />
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function InsightsCard({
  insights,
  onFeedback,
}: {
  insights: AgentInsightSummary | null;
  onFeedback: (launchId: string, rating: AgentFeedbackRating) => void;
}) {
  return (
    <section className="cs-side-card cs-insights">
      <div className="cs-side-head">
        <h3>
          <Brain size={15} /> Ce que Clipio apprend
        </h3>
        {insights && insights.winRate != null && <span className="cs-side-tag is-live">{insights.winRate} % positifs</span>}
      </div>
      {!insights ? (
        <p className="cs-side-line">Chargement des apprentissages…</p>
      ) : (
        <>
          <div className="cs-insight-stats">
            <span>
              <b>{insights.totalLaunches}</b> lancement{insights.totalLaunches > 1 ? "s" : ""}
            </span>
            <span>
              <b>{insights.rated}</b> retour{insights.rated > 1 ? "s" : ""}
            </span>
            <span>
              <b>{insights.wins}</b> succès
            </span>
          </div>
          <ul className="cs-lessons">
            {insights.lessons.slice(0, 6).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {insights.recent.length > 0 && (
            <>
              <h4 className="cs-side-sub">Tes derniers lancements</h4>
              <ul className="cs-recent">
                {insights.recent.slice(0, 4).map((r) => (
                  <li key={r.id}>
                    <div className="cs-recent-top">
                      <b>{r.title}</b>
                      <small>
                        {PLATFORMS.find((p) => p.id === r.platform)?.label || r.platform}
                        {r.clipsCount ? ` · ${r.clipsCount} clip(s)` : ""}
                        {r.status === "done" ? " · rendu prêt" : r.status === "error" ? " · erreur" : r.status ? " · en cours" : ""}
                      </small>
                    </div>
                    {r.projectId && (
                      <Link to={`/studio/session/${r.projectId}`} className="cs-recent-link">
                        Voir la session <ArrowRight size={11} />
                      </Link>
                    )}
                    <div className="cs-feedback" role="group" aria-label={`Résultat pour ${r.title}`}>
                      {(
                        [
                          ["top", "Ça marche", <ThumbsUp size={11} key="u" />],
                          ["ok", "Moyen", <Icon name="bolt" size={11} key="b" />],
                          ["flop", "Flop", <ThumbsDown size={11} key="d" />],
                        ] as const
                      ).map(([rating, label, icon]) => (
                        <button
                          key={rating}
                          type="button"
                          className={`cs-feedback-btn${r.feedback === rating ? " on" : ""}`}
                          onClick={() => onFeedback(r.id, rating)}
                          aria-pressed={r.feedback === rating}
                        >
                          {icon} {label}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
