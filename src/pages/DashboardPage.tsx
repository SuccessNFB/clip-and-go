import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, uploadCampaignFile, type SettingsResponse } from "../lib/api";
import { useToast } from "../lib/ui";
import type { AgentPlan, Campaign, PlatformId, Project, StyleId } from "../shared/types";
import { DURATIONS, PLATFORMS, STYLES } from "../shared/types";
import { MetalPromptBar } from "../components/ui/metal-prompt-bar";
import { ClipioMascot } from "../components/ClipioMascot";
import { ClipioCompanion } from "../components/ClipioCompanion";
import { Check, FileText, Film, Image as ImageIcon, Plus, Sparkles, X } from "lucide-react";

type AttachKind = "video" | "photo" | "brief" | "file";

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

const SUGGESTIONS = [
  "Crée 5 clips viraux pour ces vidéos",
  "Fais 3 clips de 30 à 60 s en style podcast",
  "Tire les meilleurs moments pour le projet Interview",
  "Clips TikTok style néon, 20 à 45 secondes",
];

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mts|3gp)$/i;
const PHOTO_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;
const BRIEF_EXT = /\.(txt|md|markdown|pdf|doc|docx|rtf|odt)$/i;

function kindOf(file: File): AttachKind {
  const type = file.type || "";
  if (type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (type.startsWith("image/") || PHOTO_EXT.test(file.name)) return "photo";
  if (type.startsWith("text/") || BRIEF_EXT.test(file.name)) return "brief";
  return "file";
}

function kindLabel(kind: AttachKind): string {
  if (kind === "video") return "Vidéo";
  if (kind === "photo") return "Photo";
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
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [limits, setLimits] = useState({ maxUploadMb: 400, maxSourceMin: 45 });

  // Réglages manuels (utilisés quand le mode auto est désactivé)
  const [projectChoice, setProjectChoice] = useState<string>("auto");
  const [newProjectName, setNewProjectName] = useState("");
  const [style, setStyle] = useState<StyleId>("neon");
  const [platform, setPlatform] = useState<PlatformId>("tiktok");
  const [clipCount, setClipCount] = useState(5);
  const [durationIdx, setDurationIdx] = useState(1);
  const [language, setLanguage] = useState("auto");
  const [options, setOptions] = useState({ captions: true, hook: true, progress: true, watermark: true });

  // Agent Clipio
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [clipioOpen, setClipioOpen] = useState(false);
  const [chooser, setChooser] = useState<{ plan: AgentPlan; text: string } | null>(null);
  const [chooserName, setChooserName] = useState("");
  const [prep, setPrep] = useState<PrepState | null>(null);
  const [error, setError] = useState("");

  // Cookies YouTube
  const [showYt, setShowYt] = useState(false);
  const [ytText, setYtText] = useState("");
  const [ytBusy, setYtBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  attachmentsRef.current = attachments;

  useEffect(() => {
    let alive = true;
    api.campaigns.list().then((r) => alive && setCampaigns(r.campaigns)).catch(() => undefined);
    api.projects.list().then((r) => alive && setProjects(r.projects)).catch(() => undefined);
    api.settings.get().then((s) => alive && setSettings(s)).catch(() => undefined);
    api.status().then((s) => alive && setLimits({ maxUploadMb: s.limits.maxUploadMb, maxSourceMin: s.limits.maxSourceMin })).catch(() => undefined);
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
    () => projects.find((p) => ["uploading", "queued", "claimed", "downloading", "transcribing", "analyzing", "rendering"].includes(p.status)),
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
        if (kind === "video" && file.size > limits.maxUploadMb * 1024 * 1024) {
          skipped++;
          continue;
        }
        if (file.size === 0) {
          skipped++;
          continue;
        }
        const preview = kind === "video" || kind === "photo" ? URL.createObjectURL(file) : undefined;
        next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, kind, preview });
      }
      if (skipped) toast(`${skipped} fichier(s) ignoré(s) (vide ou supérieur à ${limits.maxUploadMb} Mo).`, "error");
      setAttachments((prev) => [...prev, ...next]);
      setFocusKey((k) => k + 1);
    },
    [limits.maxUploadMb, toast],
  );

  const removeAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.preview) URL.revokeObjectURL(target.preview);
      return prev.filter((a) => a.id !== id);
    });
  };

  // --- Aperçu du plan (debounce) ---
  const planInput = useMemo(
    () => ({
      prompt: prompt.trim(),
      auto,
      campaignId: projectChoice !== "auto" && projectChoice !== "new" ? projectChoice : null,
      style: auto ? null : style,
      platform: auto ? null : platform,
      clipCount: auto ? null : clipCount,
      minDur: auto ? null : DURATIONS[durationIdx].min,
      maxDur: auto ? null : DURATIONS[durationIdx].max,
      language: auto ? null : language,
      hasFiles: attachments.length > 0,
      attachToCampaign: projectChoice !== "auto" && projectChoice !== "new",
    }),
    [prompt, auto, projectChoice, style, platform, clipCount, durationIdx, language, attachments.length],
  );

  useEffect(() => {
    const text = planInput.prompt;
    if (!text && !planInput.hasFiles) {
      setPlan(null);
      return;
    }
    let alive = true;
    setPlanLoading(true);
    const t = window.setTimeout(() => {
      api.agent
        .plan(planInput)
        .then((r) => {
          if (!alive) return;
          let p = r.plan;
          // Sélection manuelle d'un projet : elle prime sur la détection par nom.
          if (projectChoice === "new") {
            const name = newProjectName.trim();
            p = {
              ...p,
              action: "create",
              campaignId: undefined,
              campaignName: undefined,
              createName: name || p.create.name,
              create: { ...p.create, name: name || p.create.name },
              summary: `Nouveau projet « ${name || p.create.name} » · ${p.clipCount} clip${p.clipCount > 1 ? "s" : ""} ${p.platformLabel} · style ${p.styleName} · ${p.durationLabel}`,
            };
          } else if (projectChoice !== "auto") {
            const c = campaigns.find((x) => x.id === projectChoice);
            if (c) {
              p = {
                ...p,
                action: "existing",
                campaignId: c.id,
                campaignName: c.name,
                createName: undefined,
                candidates: p.candidates,
                summary: `Campagne « ${c.name} » · ${p.clipCount} clip${p.clipCount > 1 ? "s" : ""} ${p.platformLabel} · style ${p.styleName} · ${p.durationLabel}`,
              };
            }
          }
          setPlan(p);
        })
        .catch(() => alive && setPlan(null))
        .finally(() => alive && setPlanLoading(false));
    }, 380);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [planInput, projectChoice, newProjectName, campaigns]);

  // --- Pipeline de session ---
  async function runPipeline(text: string, basePlan: AgentPlan, choice: { campaignId?: string; createName?: string; mode: "existing" | "create" }) {
    const promptText = text.trim();
    const files = attachmentsRef.current;
    const videos = files.filter((a) => a.kind === "video");
    const urlMatch = promptText.match(/https?:\/\/[^\s]+/i);
    setError("");
    setChooser(null);
    setPrompt("");
    setClipioOpen(false);

    // Briefs texte joints : leur contenu est ajouté au brief de la campagne.
    const briefBlocks: string[] = [];
    for (const a of files) {
      if (a.kind === "brief" && /\.(txt|md|markdown)$/i.test(a.file.name)) {
        try {
          const content = (await a.file.text()).trim();
          if (content) briefBlocks.push(`Brief joint (${a.file.name}) :\n${content.slice(0, 3500)}`);
        } catch {
          // fichier illisible : ignoré
        }
      }
    }
    const notes = [promptText ? `Demande : ${promptText}` : "", ...briefBlocks].filter(Boolean).join("\n\n").slice(0, 6000);

    // Lien seul, sans vidéo et sans campagne existante : projet rapide depuis une URL.
    const wantsExisting = choice.mode === "existing" && choice.campaignId;
    if (!videos.length && urlMatch && !wantsExisting) {
      setPrep({ title: "Clipio prépare votre projet", message: "Enregistrement du lien vidéo…", pct: 30, files: [] });
      try {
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
          engine: "remotion",
          options: { ...options },
        });
        setPrep(null);
        navigate(`/studio/session/${res.project.id}`);
      } catch (e) {
        setPrep(null);
        setPrompt(promptText);
        setError(errMessage(e));
        toast(errMessage(e), "error");
      }
      return;
    }

    const prepFiles = files.map((a) => ({ key: a.id, name: a.file.name, kind: a.kind, pct: 0 }));
    setPrep({ title: "Clipio prépare votre session", message: "Lecture du brief et du projet…", pct: 6, files: prepFiles });

    try {
      // 1. Résolution de la campagne cible.
      let campaignId = "";
      let campaignName = "";
      let hadVideos = false;
      if (choice.mode === "existing" && choice.campaignId) {
        campaignId = choice.campaignId;
        const detail = await api.campaigns.get(campaignId);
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
          strict: true,
          voiceover: false,
          style: basePlan.style,
          platform: basePlan.platform,
          clipCount: basePlan.clipCount,
          minDur: basePlan.minDur,
          maxDur: basePlan.maxDur,
          language: basePlan.language,
          options: { ...options },
        });
      }

      if (!hadVideos && !videos.length) {
        throw new ApiError("Ce projet ne contient aucune vidéo. Ajoute au moins une vidéo pour créer les clips.", 400);
      }

      // 3. Envoi des vidéos (raw/) et photos/briefs (refs/).
      let sent = 0;
      for (const a of files) {
        const folder = a.kind === "video" ? "raw" : "refs";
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
      const gen = await api.campaigns.generate(campaignId);
      setAttachments((prev) => {
        for (const a of prev) if (a.preview) URL.revokeObjectURL(a.preview);
        return [];
      });
      setPrep((p) => (p ? { ...p, message: "Session lancée ! Ouverture du suivi…", pct: 100 } : p));
      navigate(`/studio/session/${gen.generation.id}`);
    } catch (e) {
      setPrep(null);
      setPrompt(promptText);
      setError(errMessage(e));
      toast(errMessage(e), "error");
    }
  }

  async function handleSubmit(text: string): Promise<boolean> {
    if (prep) return false;
    setError("");
    const files = attachmentsRef.current;
    const videos = files.filter((a) => a.kind === "video");
    const hasUrl = /https?:\/\/[^\s]+/i.test(text);
    const manualExisting = projectChoice !== "auto" && projectChoice !== "new" ? campaigns.find((c) => c.id === projectChoice) : null;
    if (!videos.length && !hasUrl && !manualExisting) {
      const msg = "Ajoute au moins une vidéo, un lien vidéo, ou choisis un projet qui contient déjà des vidéos.";
      setError(msg);
      toast(msg, "error");
      return false;
    }

    setPlanLoading(true);
    try {
      const res = await api.agent.plan({
        ...planInput,
        prompt: text,
        hasFiles: files.length > 0,
      });
      let p = res.plan;
      if (projectChoice === "new") {
        const name = newProjectName.trim() || p.create.name;
        p = { ...p, action: "create", createName: name, create: { ...p.create, name }, campaignId: undefined, campaignName: undefined };
        await runPipeline(text, p, { mode: "create", createName: name });
        return true;
      }
      if (projectChoice !== "auto") {
        const c = campaigns.find((x) => x.id === projectChoice);
        if (c) {
          await runPipeline(text, p, { mode: "existing", campaignId: c.id });
          return true;
        }
      }
      if (p.action === "existing" && p.campaignId) {
        const target = campaigns.find((c) => c.id === p.campaignId);
        if (target && target.status === "generating") {
          const msg = "Une génération est déjà en cours pour ce projet. Attends la fin ou choisis-en un autre.";
          setError(msg);
          toast(msg, "error");
          return false;
        }
        await runPipeline(text, p, { mode: "existing", campaignId: p.campaignId });
        return true;
      }
      if (p.action === "create") {
        await runPipeline(text, p, { mode: "create", createName: p.createName || p.create.name });
        return true;
      }
      // Plusieurs campagnes possibles et aucune n'est nommée : Clipio demande laquelle.
      setChooser({ plan: p, text });
      setChooserName(p.create.name);
      return true;
    } catch (e) {
      setError(errMessage(e));
      toast(errMessage(e), "error");
      return false;
    } finally {
      setPlanLoading(false);
    }
  }

  function onChipClick(chip: string) {
    if (chip === "Auto") {
      setAuto((v) => !v);
      setError("");
      return;
    }
    if (chip === "Agent") setClipioOpen(true);
  }

  async function saveCookies() {
    if (!ytText.trim() || ytBusy) return;
    setYtBusy(true);
    try {
      const s = await api.settings.put({ ytCookiesText: ytText.trim() });
      setSettings(s);
      setYtText("");
      toast("Cookies YouTube enregistrés", "success");
      setShowYt(false);
    } catch (e) {
      toast(errMessage(e), "error");
    } finally {
      setYtBusy(false);
    }
  }

  async function clearCookies() {
    setYtBusy(true);
    try {
      const s = await api.settings.put({ clearYtCookies: true });
      setSettings(s);
      toast("Cookies YouTube supprimés", "success");
    } catch (e) {
      toast(errMessage(e), "error");
    } finally {
      setYtBusy(false);
    }
  }

  const videoCount = attachments.filter((a) => a.kind === "video").length;
  const dur = DURATIONS[durationIdx];
  const currentStyle = STYLES.find((s) => s.id === style);

  return (
    <div className="home">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,.txt,.md,.pdf,.doc,.docx"
        className="home-file-input"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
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
          <div className="home-clipio-bubble" data-busy={prep ? "true" : "false"}>
            <ClipioMascot awake={clipioOpen || Boolean(prep)} talking={clipioOpen} mood={prep ? "working" : plan ? "happy" : "idle"} />
            <div>
              <b>{prep ? "Je travaille…" : plan ? "J'ai compris !" : "Salut, moi c'est Clipio"}</b>
              <span>{prep ? prep.message : plan ? plan.summary : "Ton agent de clipping. Décris ce que tu veux."}</span>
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
              "Dis-moi le nom du projet : « pour le projet Interview ».",
              "Pas de projet nommé ? J'en crée un nouveau tout seul.",
              "Le mode Auto me laisse choisir style, format et rythme.",
            ]}
            actions={[
              { label: "Écrire mon prompt", hint: "Ex. « crée 5 clips viraux pour ces vidéos »", onClick: () => setFocusKey((k) => k + 1), icon: <Sparkles size={15} /> },
              { label: "Voir la bibliothèque", hint: "Tous les clips rangés par projet", href: "/studio/library", icon: <Film size={15} /> },
            ]}
            prompt="Crée des clips viraux pour ces vidéos."
          />
        </div>
      </header>

      <section className="home-composer" aria-label="Demande de clips">
        <MetalPromptBar
          value={prompt}
          onChange={(v) => {
            setPrompt(v);
            if (error) setError("");
          }}
          placeholder="Ex. « crée des clips viraux pour ces vidéos » ou « fais 3 clips style podcast pour le projet Interview »…"
          chips={["Agent", "Auto"]}
          activeChips={auto ? ["Agent", "Auto"] : ["Agent"]}
          onChipClick={onChipClick}
          onAttach={() => fileInputRef.current?.click()}
          attachCount={attachments.length}
          focusKey={focusKey}
          disabled={Boolean(prep)}
          hint={auto ? "Mode auto · Entrée pour envoyer" : "Entrée pour envoyer"}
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
                    {a.kind === "video" ? <Film size={16} /> : a.kind === "photo" ? <ImageIcon size={16} /> : <FileText size={16} />}
                  </span>
                )}
                <span className="home-file-meta">
                  <b title={a.file.name}>{a.file.name}</b>
                  <small>
                    {kindLabel(a.kind)} · {humanSize(a.file.size)}
                  </small>
                </span>
                <button type="button" className="home-file-x" aria-label={`Retirer ${a.file.name}`} onClick={() => removeAttachment(a.id)}>
                  <X size={14} />
                </button>
              </li>
            ))}
            <li className="home-files-add">
              <button type="button" onClick={() => fileInputRef.current?.click()}>
                <Plus size={14} /> Ajouter
              </button>
            </li>
          </ul>
        )}

        <div className="home-composer-foot">
          <span>
            {videoCount > 0 ? `${videoCount} vidéo${videoCount > 1 ? "s" : ""} prête${videoCount > 1 ? "s" : ""}` : "Autant de vidéos que tu veux"} · photos et briefs
            bienvenus · {limits.maxUploadMb} Mo max par vidéo
          </span>
          <button type="button" className="home-link-btn" onClick={() => setShowYt((v) => !v)}>
            {settings?.hasYtCookies ? "Cookies YouTube ✓" : "Cookies YouTube"}
          </button>
        </div>

        {showYt && (
          <div className="home-yt">
            <label htmlFor="home-yt-text" className="home-yt-label">
              Collez le contenu de votre fichier <code>cookies.txt</code> (format Netscape) pour les liens YouTube bloqués dans le cloud.
            </label>
            <div className="home-yt-row">
              <input
                type="file"
                accept=".txt"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setYtText(await f.text());
                  e.target.value = "";
                }}
              />
            </div>
            <textarea
              id="home-yt-text"
              rows={3}
              value={ytText}
              onChange={(e) => setYtText(e.target.value)}
              placeholder="# Netscape HTTP Cookie File…"
            />
            <div className="home-yt-actions">
              <button type="button" className="btn btn-primary btn-sm" disabled={!ytText.trim() || ytBusy} onClick={saveCookies}>
                {ytBusy ? "Enregistrement…" : "Enregistrer les cookies"}
              </button>
              {settings?.hasYtCookies && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={ytBusy} onClick={clearCookies}>
                  Supprimer
                </button>
              )}
              <span className="home-yt-status">
                {settings?.hasYtCookies
                  ? `Cookies actifs${settings.ytCookiesUpdatedAt ? ` · maj ${new Date(settings.ytCookiesUpdatedAt).toLocaleDateString("fr-FR")}` : ""}`
                  : "Aucun cookie enregistré"}
              </span>
            </div>
          </div>
        )}

        {plan && prompt.trim().length > 2 && (
          <div className="home-plan" data-loading={planLoading ? "true" : "false"} aria-live="polite">
            <span className="home-plan-icon">
              <Sparkles size={15} />
            </span>
            <div className="home-plan-text">
              <b>Clipio prévoit :</b> {plan.summary}
              {plan.action === "choose" && <span> · Choisis le projet au lancement.</span>}
              {plan.action === "existing" && plan.campaignId && campaigns.find((c) => c.id === plan.campaignId)?.status === "generating" && (
                <span className="home-plan-warn"> · Génération en cours sur ce projet</span>
              )}
            </div>
            {plan.auto && <span className="home-plan-tag">Auto</span>}
          </div>
        )}

        {error && (
          <p className="home-error" role="alert">
            {error}
          </p>
        )}

        {auto ? (
          <div className="home-auto-note">
            <span>
              <b>Mode auto :</b> Clipio choisit le projet, le style, la plateforme, le nombre de clips et la durée selon
              ta demande.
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
              <span className="home-settings-label">Nombre de clips</span>
              <div className="home-pills">
                {[3, 5, 8, 10].map((n) => (
                  <button key={n} type="button" className={`home-pill ${clipCount === n ? "on" : ""}`} onClick={() => setClipCount(n)}>
                    {n}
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
                <span className="home-settings-muted">max {limits.maxSourceMin} min de vidéo source</span>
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
              {currentStyle?.name} · {PLATFORMS.find((p) => p.id === platform)?.label} · {clipCount} clips · {dur.label} · rendu 4K (2160×3840)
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

      {chooser && (
        <div className="home-modal" role="dialog" aria-modal="true" aria-label="Choisir un projet">
          <div className="home-modal-card">
            <div className="home-modal-head">
              <ClipioMascot awake talking mood="thinking" />
              <div>
                <b>Dans quel projet je range ces clips ?</b>
                <span>{chooser.plan.summary}</span>
              </div>
              <button type="button" className="home-modal-x" aria-label="Fermer" onClick={() => setChooser(null)}>
                <X size={18} />
              </button>
            </div>
            <ul className="home-choose-list">
              {chooser.plan.candidates?.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    disabled={c.status === "generating"}
                    onClick={() => runPipeline(chooser.text, chooser.plan, { mode: "existing", campaignId: c.id })}
                  >
                    <span>
                      <b>{c.name}</b>
                      <small>
                        {c.status === "generating" ? "Génération en cours" : c.status === "done" ? "Clips disponibles" : c.status === "error" ? "Dernière génération en erreur" : "Brouillon"}
                      </small>
                    </span>
                    <span className="home-choose-go">Utiliser ce projet →</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="home-choose-new">
              <span className="home-settings-label">Ou créer un nouveau projet</span>
              <div className="home-choose-new-row">
                <input value={chooserName} onChange={(e) => setChooserName(e.target.value)} maxLength={90} placeholder="Nom du projet" />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => runPipeline(chooser.text, chooser.plan, { mode: "create", createName: chooserName.trim() || chooser.plan.create.name })}
                >
                  Créer et lancer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
