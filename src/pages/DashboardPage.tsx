import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { Icon, useToast } from "../lib/ui";
import { addBriefFilesToNotes, BRIEF_EXT_RE, prepareLogoFile, sanitizeFileName } from "../lib/files";
import type { AgentChatResponse, AgentConversationState, AgentPlan, Campaign, PlatformId, Project, StyleId } from "../shared/types";
import { DURATIONS, PLATFORMS, STYLES } from "../shared/types";
import { MetalPromptBar } from "../components/ui/metal-prompt-bar";
import { ClipioMascot } from "../components/ClipioMascot";
import { ClipioCompanion } from "../components/ClipioCompanion";
import { Check, FileText, Film, Image as ImageIcon, Plus, Sparkles, X } from "lucide-react";

type AttachKind = "video" | "photo" | "audio" | "brief" | "file";

interface Attachment {
  id: string;
  file: File;
  kind: AttachKind;
  preview?: string;
}

interface PrepState {
  title: string;
  message: string;
  pct: number;
  files: { key: string; name: string; kind: AttachKind; pct: number }[];
}

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  choices?: { label: string; value: string }[];
}

const SUGGESTIONS = [
  "Crée des clips viraux pour ces vidéos",
  "Fais des clips de 30 à 60 s en style podcast",
  "Tire tous les meilleurs moments pour le projet Interview",
  "Clips TikTok style néon, 20 à 45 secondes",
];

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

export default function DashboardPage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [prompt, setPrompt] = useState("");
  const [auto, setAuto] = useState(true);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [focusKey, setFocusKey] = useState(0);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [maxSourceMin, setMaxSourceMin] = useState(45);
  const [logoFileId, setLogoFileId] = useState<string | null>(null);

  // Réglages manuels (utilisés quand le mode auto est désactivé)
  const [projectChoice, setProjectChoice] = useState<string>("auto");
  const [newProjectName, setNewProjectName] = useState("");
  const [style, setStyle] = useState<StyleId>("neon");
  const [platform, setPlatform] = useState<PlatformId>("tiktok");
  const [durationIdx, setDurationIdx] = useState(1);
  const [language, setLanguage] = useState("auto");
  const [options, setOptions] = useState({ captions: true, hook: true, progress: true, watermark: true });

  // Agent Clipio (conversation multi-tours)
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [clipioOpen, setClipioOpen] = useState(false);
  const [chat, setChat] = useState<ChatTurn[]>([]);
  const [chatState, setChatState] = useState<AgentConversationState | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [prep, setPrep] = useState<PrepState | null>(null);
  const [error, setError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  attachmentsRef.current = attachments;
  const logoFileIdRef = useRef<string | null>(null);
  logoFileIdRef.current = logoFileId;

  useEffect(() => {
    let alive = true;
    api.campaigns.list().then((r) => alive && setCampaigns(r.campaigns)).catch(() => undefined);
    api.projects.list().then((r) => alive && setProjects(r.projects)).catch(() => undefined);
    api.status().then((s) => alive && setMaxSourceMin(s.limits.maxSourceMin)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      for (const a of attachmentsRef.current) if (a.preview) URL.revokeObjectURL(a.preview);
    };
  }, []);

  const latestProject = useMemo(() => projects.find((p) => p.sourceType === "campaign") || projects[0] || null, [projects]);
  const activeProject = useMemo(
    () => projects.find((p) => ["queued", "claimed", "downloading", "transcribing", "analyzing", "rendering"].includes(p.status)),
    [projects],
  );

  // --- Pièces jointes ---
  const addFiles = useCallback(
    (list: FileList | File[]) => {
      const files = Array.from(list);
      if (!files.length) return;
      setError("");
      const next: Attachment[] = [];
      let skipped = 0;
      for (const file of files) {
        const kind = kindOf(file);
        if (file.size === 0) {
          skipped++;
          continue;
        }
        const preview = kind === "video" || kind === "photo" ? URL.createObjectURL(file) : undefined;
        next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, kind, preview });
      }
      if (skipped) toast(`${skipped} fichier(s) ignoré(s) (vide).`, "error");
      setAttachments((prev) => [...prev, ...next]);
      setFocusKey((k) => k + 1);
    },
    [toast],
  );

  const removeAttachment = (id: string) => {
    if (logoFileIdRef.current === id) setLogoFileId(null);
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((a) => a.id !== id);
    });
  };

  async function addLogoAttachment(file: File) {
    try {
      const logo = await prepareLogoFile(file);
      const preview = URL.createObjectURL(logo);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setAttachments((prev) => [...prev.filter((a) => !(a.kind === "photo" && a.file.name === logo.name)), { id, file: logo, kind: "photo", preview }]);
      setLogoFileId(id);
      setFocusKey((k) => k + 1);
    } catch (e) {
      toast((e as Error)?.message || "Logo illisible.", "error");
    }
  }

  async function markAsLogo(a: Attachment) {
    if (logoFileIdRef.current === a.id) {
      setLogoFileId(null);
      return;
    }
    try {
      const logo = await prepareLogoFile(a.file);
      setAttachments((prev) => prev.map((x) => (x.id === a.id ? { ...x, file: logo, kind: "photo" } : x)));
      setLogoFileId(a.id);
      toast(`${logo.name} servira de logo (filigrane).`, "success");
    } catch (e) {
      toast((e as Error)?.message || "Logo illisible.", "error");
    }
  }

  // --- Pipeline de session ---
  async function runPipeline(
    text: string,
    basePlan: AgentPlan,
    choice: { campaignId?: string; createName?: string; mode: "existing" | "create"; sourceUrl?: string | null },
  ): Promise<boolean> {
    const promptText = text.trim();
    const files = attachmentsRef.current;
    const videos = files.filter((a) => a.kind === "video");
    const explicitSource = typeof choice.sourceUrl === "string" ? choice.sourceUrl.trim().replace(/[),.;!?]+$/g, "") : "";
    const urlMatch = /^https?:\/\/[^\s<>"']+$/i.test(explicitSource)
      ? [explicitSource]
      : promptText.match(/https?:\/\/[^\s<>"']+/i);
    const prepFiles = files.map((a) => ({ key: a.id, name: a.file.name, kind: a.kind, pct: 0 }));
    const logoAtt = files.find((a) => a.id === logoFileIdRef.current && a.kind === "photo");
    const logoName = logoAtt ? sanitizeFileName(logoAtt.file.name) : "";
    setError("");
    setPrompt("");
    setClipioOpen(false);

    // Briefs joints (.txt, .md, PDF, DOCX) : leur texte extrait est ajouté au brief de la campagne.
    let notes = promptText ? `Demande : ${promptText}` : "";
    const briefSources = files.filter((a) => a.kind === "brief").map((a) => ({ file: a.file }));
    if (briefSources.length) {
      const res = await addBriefFilesToNotes(notes, briefSources, (label, err) =>
        toast(`Texte de ${label} non extrait : ${err.message}. Le fichier reste joint.`, "error"),
      );
      notes = res.notes;
    }

    // Lien seul (sans vidéo jointe) : montage depuis le lien.
    if (!videos.length && urlMatch) {
      setPrep({ title: "Clipio prépare le montage", message: "Enregistrement du lien vidéo…", pct: 30, files: prepFiles });
      try {
        // Projet existant nommé ou choisi : le montage utilise son brief, son logo et ses options.
        if (choice.mode === "existing" && choice.campaignId) {
          setPrep((p) => (p ? { ...p, message: "Lecture du brief…", pct: 40 } : p));
          let prevNotes = "";
          try {
            const d = await api.campaigns.get(choice.campaignId);
            if (d.campaign.status === "generating") {
              throw new ApiError("Une génération est déjà en cours pour ce projet. Attends la fin ou choisis-en un autre.", 409);
            }
            prevNotes = d.campaign.brief?.notes || "";
          } catch (e) {
            if (e instanceof ApiError) throw e;
          }
          setPrep((p) => (p ? { ...p, message: "Mise à jour du brief…", pct: 46 } : p));
          const merged = [prevNotes, notes].filter(Boolean).join("\n\n").slice(0, 6000);
          await api.campaigns.update(choice.campaignId, {
            notes: merged,
            ...(logoName ? { logo: logoName } : {}),
            strict: true,
            voiceover: false,
            style: basePlan.style,
            platform: basePlan.platform,
            clipCount: basePlan.clipCount,
            minDur: basePlan.minDur,
            maxDur: basePlan.maxDur,
            language: basePlan.language,
            ...(auto ? {} : { options: { ...options } }),
          });
          // Pièces jointes (logo, briefs, audio) : envoyées au projet avant le lancement.
          let sent = 0;
          for (const a of files) {
            const folder = a.kind === "video" || a.kind === "photo" || a.kind === "audio" ? "raw" : "refs";
            const basePct = 50 + (sent / Math.max(1, files.length)) * 28;
            const span = 28 / Math.max(1, files.length);
            setPrep((p) => (p ? { ...p, message: `Envoi de ${a.file.name}…`, pct: basePct } : p));
            await uploadCampaignFile(choice.campaignId, folder, a.file, (pct) => {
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
          setPrep((p) => (p ? { ...p, message: "Lancement du montage depuis le lien…", pct: 82 } : p));
          const gen = await api.campaigns.generate(choice.campaignId, {
            style: basePlan.style,
            platform: basePlan.platform,
            language: basePlan.language,
            minDur: basePlan.minDur,
            maxDur: basePlan.maxDur,
            engine: basePlan.engine || "remotion",
            sourceUrl: urlMatch[0],
          });
          setPrep(null);
          navigate(`/studio/session/${gen.generation.id}`);
          return true;
        }
        const title = (choice.mode === "create" && choice.createName ? choice.createName : "").trim().slice(0, 100);
        const res = await api.projects.create({
          title: title || undefined,
          sourceType: "url",
          sourceUrl: urlMatch[0],
          platform: basePlan.platform,
          style: basePlan.style,
          language: basePlan.language,
          clipCount: basePlan.clipCount,
          minDur: basePlan.minDur,
          maxDur: basePlan.maxDur,
          engine: basePlan.engine || "remotion",
          options: { ...options },
        });
        setPrep(null);
        navigate(`/studio/session/${res.project.id}`);
        return true;
      } catch (e) {
        setPrep(null);
        setPrompt(promptText);
        setError(errMessage(e));
        toast(errMessage(e), "error");
        return false;
      }
    }

    setPrep({ title: "Clipio prépare votre session", message: "Lecture du brief et du projet…", pct: 6, files: prepFiles });

    try {
      // 1. Résolution de la campagne cible.
      let campaignId = "";
      let campaignName = "";
      let hadVideos = false;
      if (choice.mode === "existing" && choice.campaignId) {
        campaignId = choice.campaignId;
        const detail = await api.campaigns.get(campaignId);
        if (detail.campaign.status === "generating") {
          throw new ApiError("Une génération est déjà en cours pour ce projet. Attends la fin ou choisis-en un autre.", 409);
        }
        campaignName = detail.campaign.name;
        hadVideos = detail.files.some((f) => f.folder === "raw" && f.kind === "video");
      } else {
        const name = (choice.createName || basePlan.create.name || "Nouveau projet").trim().slice(0, 90);
        if (!videos.length) {
          throw new ApiError("Ajoute au moins une vidéo (ou indique un lien vidéo) pour créer les clips.", 400);
        }
        setPrep((p) => (p ? { ...p, message: `Création du projet « ${name} »…`, pct: 12 } : p));
        const created = await api.campaigns.create({
          name,
          notes,
          ...(logoName ? { logo: logoName } : {}),
          strict: true,
          voiceover: false,
          engine: "remotion",
          style: basePlan.style,
          platform: basePlan.platform,
          language: basePlan.language,
          clipCount: basePlan.clipCount,
          minDur: basePlan.minDur,
          maxDur: basePlan.maxDur,
          cutSilences: true,
          sfx: true,
          options: { ...options },
        });
        campaignId = created.campaign.id;
        campaignName = created.campaign.name;
      }

      // 2. Brief et réglages de la campagne mis à jour avec le plan de Clipio.
      if (choice.mode === "existing") {
        setPrep((p) => (p ? { ...p, message: "Mise à jour du brief…", pct: 16 } : p));
        let prevNotes = "";
        try {
          const detail = await api.campaigns.get(campaignId);
          prevNotes = detail.campaign.brief?.notes || "";
        } catch {
          // brief illisible : on écrase avec la nouvelle demande
        }
        const merged = [prevNotes, notes].filter(Boolean).join("\n\n").slice(0, 6000);
        await api.campaigns.update(campaignId, {
          notes: merged,
          ...(logoName ? { logo: logoName } : {}),
          strict: true,
          voiceover: false,
          style: basePlan.style,
          platform: basePlan.platform,
          clipCount: basePlan.clipCount,
          minDur: basePlan.minDur,
          maxDur: basePlan.maxDur,
          language: basePlan.language,
          ...(auto ? {} : { options: { ...options } }),
        });
      }

      if (!hadVideos && !videos.length) {
        throw new ApiError("Ce projet ne contient aucune vidéo. Ajoute au moins une vidéo pour créer les clips.", 400);
      }

      // 3. Envoi des vidéos, photos (logo) et audios dans raw/ ; briefs dans refs/.
      let sent = 0;
      for (const a of files) {
        const folder = a.kind === "video" || a.kind === "photo" || a.kind === "audio" ? "raw" : "refs";
        const basePct = 18 + (sent / Math.max(1, files.length)) * 64;
        const span = 64 / Math.max(1, files.length);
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

      // 4. Lancement du rendu.
      setPrep((p) => (p ? { ...p, message: `Lancement du montage pour « ${campaignName} »…`, pct: 90 } : p));
      const gen = await api.campaigns.generate(campaignId, {
        style: basePlan.style,
        platform: basePlan.platform,
        language: basePlan.language,
        minDur: basePlan.minDur,
        maxDur: basePlan.maxDur,
        engine: basePlan.engine || "remotion",
      });
      setAttachments((prev) => {
        for (const a of prev) if (a.preview) URL.revokeObjectURL(a.preview);
        return [];
      });
      setLogoFileId(null);
      setPrep((p) => (p ? { ...p, message: "Session lancée ! Ouverture du suivi…", pct: 100 } : p));
      navigate(`/studio/session/${gen.generation.id}`);
      return true;
    } catch (e) {
      setPrep(null);
      setPrompt(promptText);
      setError(errMessage(e));
      toast(errMessage(e), "error");
      return false;
    }
  }

  async function handleSubmit(text: string): Promise<boolean> {
    if (prep || chatBusy) return false;
    const msg = text.trim();
    if (!msg) return false;
    setError("");
    const files = attachmentsRef.current;
    const hasVideoFiles = files.some((a) => a.kind === "video");
    const userTurn: ChatTurn = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      text: msg,
    };
    setChat((prev) => [...prev, userTurn]);
    setChatBusy(true);
    let res: AgentChatResponse;
    try {
      res = await api.agent.chat({
        message: msg,
        state: chatState,
        auto,
        hasFiles: hasVideoFiles,
        campaignId: projectChoice !== "auto" && projectChoice !== "new" ? projectChoice : null,
        attachToCampaign: projectChoice !== "auto" && projectChoice !== "new",
        newProject: projectChoice === "new",
        createName: projectChoice === "new" && newProjectName.trim() ? newProjectName.trim() : null,
        style: auto ? null : style,
        platform: auto ? null : platform,
        minDur: auto ? null : DURATIONS[durationIdx].min,
        maxDur: auto ? null : DURATIONS[durationIdx].max,
        language: auto ? null : language,
      });
    } catch (e) {
      const msgErr = errMessage(e);
      setError(msgErr);
      toast(msgErr, "error");
      setChat((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "assistant",
          text: `Je n'ai pas réussi à répondre : ${msgErr}`,
        },
      ]);
      setChatBusy(false);
      return false;
    }

    setChat((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: "assistant",
        text: res.reply,
        choices: res.choices,
      },
    ]);

    if (res.action === "reset") {
      setChatState(null);
      setPlan(null);
      setChatBusy(false);
      return true;
    }

    setChatState(res.state);
    setPlan(res.plan);

    if (res.action === "launch" && res.launch) {
      setChatBusy(false);
      return await runPipeline(res.state.request || msg, res.plan, {
        mode: res.launch.mode,
        campaignId: res.launch.mode === "existing" ? res.launch.campaignId : undefined,
        createName: res.launch.mode === "create" ? res.launch.createName : undefined,
        sourceUrl: res.state.sourceUrl,
      });
    }

    setChatBusy(false);
    return true;
  }

  function sendChoice(value: string) {
    if (prep || chatBusy) return;
    setPrompt("");
    void handleSubmit(value);
  }

  function resetChat() {
    if (prep || chatBusy) return;
    setChat([]);
    setChatState(null);
    setPlan(null);
    setError("");
    setFocusKey((k) => k + 1);
  }

  function onChipClick(chip: string) {
    if (chip === "Auto") {
      setAuto((v) => !v);
      setError("");
      return;
    }
    if (chip === "Agent") setClipioOpen(true);
  }

  const videoCount = attachments.filter((a) => a.kind === "video").length;
  const dur = DURATIONS[durationIdx];
  const currentStyle = STYLES.find((s) => s.id === style);
  const lastAssistant = [...chat].reverse().find((m) => m.role === "assistant")?.text || "";

  return (
    <div className="home">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,audio/*,.txt,.md,.markdown,.pdf,.doc,.docx,.rtf,.odt"
        className="home-file-input"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="home-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void addLogoAttachment(f);
          e.target.value = "";
        }}
      />

      <header className="home-hero">
        <div className="home-hero-copy">
          <span className="home-kicker">Studio · Accueil</span>
          <h1 className="home-title">
            Que veux-tu <em>clipper</em> aujourd'hui ?
          </h1>
          <p className="home-sub">
            Dépose tes vidéos, écris ton idée : <b>Clipio</b> lit le brief, regarde les vidéos, choisit les meilleurs
            moments et monte des clips en <b>4K</b> prêts à publier.
          </p>
        </div>
        <div className="home-hero-side">
          <div className="home-clipio-bubble" data-busy={prep || chatBusy ? "true" : "false"}>
            <ClipioMascot
              awake={clipioOpen || Boolean(prep) || chatBusy}
              talking={clipioOpen || chatBusy}
              mood={prep ? "working" : chatBusy ? "thinking" : plan ? "happy" : "idle"}
            />
            <div>
              <b>{prep ? "Je travaille…" : chatBusy ? "Je réfléchis…" : lastAssistant ? "Clipio" : "Salut, moi c'est Clipio"}</b>
              <span>
                {prep
                  ? prep.message
                  : chatBusy
                    ? "Un instant…"
                    : lastAssistant || "Ton agent de clipping. Parle-moi comme à un collègue : je garde le fil de la conversation."}
              </span>
            </div>
          </div>
          <ClipioCompanion
            label="Demander à Clipio"
            size="compact"
            side="bottom"
            align="end"
            open={clipioOpen}
            onOpenChange={setClipioOpen}
            title="Salut, moi c'est Clipio 👋"
            description="Ton agent de clipping. Je lis ton brief, je regarde les vidéos et je fabrique les clips."
            tips={[
              "Dépose autant de vidéos que tu veux, des photos et tes briefs.",
              "Parle-moi normalement : je garde le fil entre chaque message.",
              "Ajuste en cours de route : « plutôt style podcast », « 30 à 60 s », « sur Instagram ».",
              "Quand tout te convient, dis « go » ou clique sur « Oui, lance les clips ».",
            ]}
            actions={[
              { label: "Écrire mon prompt", hint: "Ex. « crée des clips viraux pour ces vidéos »", onClick: () => setFocusKey((k) => k + 1), icon: <Sparkles size={15} /> },
              { label: "Voir la bibliothèque", hint: "Tous les clips rangés par projet", href: "/studio/library", icon: <Film size={15} /> },
            ]}
            prompt="Crée des clips viraux pour ces vidéos."
          />
        </div>
      </header>

      <section className="home-composer" aria-label="Demande de clips">
        {chat.length > 0 && (
          <div className="home-chat-head">
            <span>
              <Sparkles size={13} /> Conversation avec Clipio
            </span>
            <button type="button" className="home-link-btn" onClick={resetChat} disabled={chatBusy || Boolean(prep)}>
              Nouvelle conversation
            </button>
          </div>
        )}
        {chat.length > 0 && (
          <div className="home-chat" aria-live="polite">
            {chat.map((m) => (
              <div key={m.id} className={`home-chat-msg home-chat-${m.role}`}>
                {m.role === "assistant" && (
                  <span className="home-chat-avatar" aria-hidden="true">
                    <Sparkles size={13} />
                  </span>
                )}
                <div className="home-chat-bubble">
                  <p>{m.text}</p>
                  {m.role === "assistant" && m.choices && m.choices.length > 0 && (
                    <div className="home-chat-choices">
                      {m.choices.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          onClick={() => sendChoice(c.value)}
                          disabled={chatBusy || Boolean(prep)}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {chatBusy && (
              <div className="home-chat-msg home-chat-assistant">
                <span className="home-chat-avatar" aria-hidden="true">
                  <Sparkles size={13} />
                </span>
                <div className="home-chat-bubble home-chat-typing" aria-label="Clipio écrit">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            )}
          </div>
        )}
        <MetalPromptBar
          value={prompt}
          onChange={(v) => {
            setPrompt(v);
            if (error) setError("");
          }}
          placeholder={
            chatState?.started
              ? "Réponds à Clipio ou ajuste : « style podcast », « 30 à 60 s », « go »…"
              : "Dis-moi ce que tu veux : « fais des clips viraux pour le projet Interview »…"
          }
          chips={["Agent", "Auto"]}
          activeChips={auto ? ["Agent", "Auto"] : ["Agent"]}
          onChipClick={onChipClick}
          onAttach={() => fileInputRef.current?.click()}
          attachCount={attachments.length}
          focusKey={focusKey}
          disabled={Boolean(prep) || chatBusy}
          hint={chatBusy ? "Clipio répond…" : auto ? "Mode auto · Entrée pour envoyer" : "Entrée pour envoyer"}
          onSubmit={handleSubmit}
          theme="dark"
        />

        {attachments.length > 0 && (
          <ul className="home-files" aria-label="Fichiers joints">
            {attachments.map((a) => (
              <li key={a.id} className={`home-file home-file-${a.kind}`}>
                {a.kind === "photo" && a.preview ? (
                  <img src={a.preview} alt="" className="home-file-thumb" />
                ) : (
                  <span className="home-file-icon">
                    {a.kind === "video" ? <Film size={16} /> : a.kind === "photo" ? <ImageIcon size={16} /> : a.kind === "audio" ? <Icon name="bolt" size={16} /> : <FileText size={16} />}
                  </span>
                )}
                <span className="home-file-meta">
                  <b title={a.file.name}>{a.file.name}</b>
                  <small>
                    {kindLabel(a.kind)} · {humanSize(a.file.size)}
                  </small>
                </span>
                {a.kind === "photo" && (
                  <button
                    type="button"
                    className={`home-file-logo ${logoFileId === a.id ? "on" : ""}`}
                    title="Définir cette image comme logo (filigrane)"
                    onClick={() => void markAsLogo(a)}
                  >
                    {logoFileId === a.id ? "Logo ✓" : "Logo"}
                  </button>
                )}
                <button type="button" className="home-file-x" aria-label={`Retirer ${a.file.name}`} onClick={() => removeAttachment(a.id)}>
                  <X size={14} />
                </button>
              </li>
            ))}
            <li className="home-files-add">
              <button type="button" onClick={() => fileInputRef.current?.click()}>
                <Plus size={14} /> Ajouter
              </button>
              <button type="button" onClick={() => logoInputRef.current?.click()} title="Déposer une image logo (PNG, JPG, WEBP)">
                <ImageIcon size={14} /> Logo
              </button>
            </li>
          </ul>
        )}

        <div className="home-composer-foot">
          <span>
            {videoCount > 0 ? `${videoCount} vidéo${videoCount > 1 ? "s" : ""} prête${videoCount > 1 ? "s" : ""}` : "Autant de vidéos que tu veux"} · photos et briefs
            bienvenus · colle un lien YouTube, TikTok ou Instagram pour créer les clips directement
          </span>
        </div>

        {error && (
          <p className="home-error" role="alert">
            {error}
          </p>
        )}

        {auto ? (
          <div className="home-auto-note">
            <span>
              <b>Mode auto :</b> Clipio choisit le projet, le style, la plateforme et la durée selon ta demande.
            </span>
            <button type="button" className="home-link-btn" onClick={() => setAuto(false)}>
              Régler manuellement
            </button>
          </div>
        ) : (
          <div className="home-settings">
            <div className="home-settings-head">
              <b>Réglages manuels</b>
              <button type="button" className="home-link-btn" onClick={() => setAuto(true)}>
                Repasser en mode auto
              </button>
            </div>
            <div className="home-settings-grid">
              <label className="home-field">
                <span>Projet</span>
                <select value={projectChoice} onChange={(e) => setProjectChoice(e.target.value)}>
                  <option value="auto">Auto (d'après le prompt)</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.status === "generating" ? "· en cours" : ""}
                    </option>
                  ))}
                  <option value="new">➕ Nouveau projet…</option>
                </select>
              </label>
              {projectChoice === "new" && (
                <label className="home-field">
                  <span>Nom du nouveau projet</span>
                  <input value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} placeholder="Ex. Interview de Julie" maxLength={90} />
                </label>
              )}
              <label className="home-field">
                <span>Style</span>
                <select value={style} onChange={(e) => setStyle(e.target.value as StyleId)}>
                  {STYLES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="home-field">
                <span>Langue</span>
                <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                  <option value="auto">Détection auto</option>
                  <option value="fr">Français</option>
                  <option value="en">Anglais</option>
                  <option value="es">Espagnol</option>
                </select>
              </label>
            </div>

            <div className="home-settings-row">
              <span className="home-settings-label">Plateforme</span>
              <div className="home-pills">
                {PLATFORMS.map((p) => (
                  <button key={p.id} type="button" className={`home-pill ${platform === p.id ? "on" : ""}`} onClick={() => setPlatform(p.id)}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="home-settings-row">
              <span className="home-settings-label">Durée des clips</span>
              <div className="home-pills">
                {DURATIONS.map((d, i) => (
                  <button key={d.id} type="button" className={`home-pill ${durationIdx === i ? "on" : ""}`} onClick={() => setDurationIdx(i)}>
                    {d.label}
                  </button>
                ))}
                <span className="home-settings-muted">max {maxSourceMin} min de vidéo source</span>
              </div>
            </div>
            <div className="home-settings-row">
              <span className="home-settings-label">Options</span>
              <div className="home-checks">
                {(
                  [
                    ["captions", "Sous-titres animés"],
                    ["hook", "Accroche"],
                    ["progress", "Barre de progression"],
                    ["watermark", "Filigrane"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="home-check">
                    <input
                      type="checkbox"
                      checked={options[key]}
                      onChange={(e) => setOptions((o) => ({ ...o, [key]: e.target.checked }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
            <p className="home-settings-preview">
              {currentStyle?.name} · {PLATFORMS.find((p) => p.id === platform)?.label} · tous les passages viraux · {dur.label} · rendu 4K (2160×3840)
            </p>
          </div>
        )}

        <div className="home-suggests">
          <span>Idées :</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setPrompt(s);
                setFocusKey((k) => k + 1);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      </section>

      {activeProject && (
        <Link to={`/studio/session/${activeProject.id}`} className="home-active">
          <span className="home-active-dot" />
          <div>
            <b>{activeProject.title}</b>
            <small>
              {activeProject.stage || "Rendu en cours"} · {Math.round(activeProject.progress)} %
            </small>
          </div>
          <span className="home-active-cta">Suivre la session →</span>
        </Link>
      )}

      <section className="home-cards" aria-label="Raccourcis">
        <Link to="/studio/campaigns" className="home-card">
          <span className="home-card-icon home-card-icon-brown">
            <Film size={20} />
          </span>
          <b>Projets</b>
          <p>Le tableau de bord de vos campagnes : clips, durée, progression, métriques.</p>
          <span className="home-card-link">Ouvrir le dashboard →</span>
        </Link>
        <Link to="/studio/library" className="home-card">
          <span className="home-card-icon home-card-icon-sky">
            <ImageIcon size={20} />
          </span>
          <b>Bibliothèque</b>
          <p>Vos clips rangés par campagne et par projet, prêts à visionner ou télécharger.</p>
          <span className="home-card-link">Parcourir les clips →</span>
        </Link>
        <Link to="/studio/campaigns/new" className="home-card">
          <span className="home-card-icon home-card-icon-terra">
            <Plus size={20} />
          </span>
          <b>Nouveau projet</b>
          <p>Montez une campagne avec vos vidéos, vos photos et votre brief, puis générez les clips.</p>
          <span className="home-card-link">Créer un projet →</span>
        </Link>
        {latestProject && (
          <Link to={`/studio/session/${latestProject.id}`} className="home-card">
            <span className="home-card-icon home-card-icon-cream">
              <Sparkles size={20} />
            </span>
            <b>Dernière session</b>
            <p>
              {latestProject.title} · {latestProject.clipsCount ?? 0} clip{(latestProject.clipsCount ?? 0) > 1 ? "s" : ""} ·{" "}
              {latestProject.status === "done" ? "terminée" : latestProject.status === "error" ? "en erreur" : "en cours"}
            </p>
            <span className="home-card-link">Reprendre la session →</span>
          </Link>
        )}
      </section>

      {prep && (
        <div className="home-prep" role="dialog" aria-modal="true" aria-label="Préparation de la session">
          <div className="home-prep-card">
            <div className="home-prep-top">
              <ClipioMascot awake talking mood="working" />
              <div>
                <b>{prep.title}</b>
                <span>{prep.message}</span>
              </div>
              <span className="home-prep-pct">{Math.round(prep.pct)} %</span>
            </div>
            <div className="home-prep-bar" aria-hidden="true">
              <i style={{ width: `${Math.max(4, Math.min(100, prep.pct))}%` }} />
            </div>
            {prep.files.length > 0 && (
              <ul className="home-prep-files">
                {prep.files.map((f) => (
                  <li key={f.key}>
                    <span>
                      {f.kind === "video" ? <Film size={14} /> : <FileText size={14} />} {f.name}
                    </span>
                    <b>{f.pct >= 100 ? <Check size={14} /> : `${f.pct} %`}</b>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
