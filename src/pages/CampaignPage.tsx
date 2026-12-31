import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import MediaLibrary from "../components/MediaLibrary";
import { ClipioCompanion } from "../components/ClipioCompanion";
import type { MediaCategoryId } from "../shared/mediaLibrary";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { campaignEmptyThreshold } from "../lib/campaignState";
import { Icon, Spinner, formatBytes, timeAgo, useToast } from "../lib/ui";
import { addBriefFilesToNotes, BRIEF_EXT_RE, isBriefTextExtractable, LOGO_EXT_RE, prepareLogoFile, removeBriefTextBlock, sanitizeFileName } from "../lib/files";
import BriefFields, { LANGUAGES, briefToForm, formToBriefInput, type BriefForm } from "../components/BriefFields";
import "../components/automation.css";
import {
  ACTIVE_CLIP_STATUSES,
  DURATIONS,
  ENGINES_META,
  PLATFORMS,
  STYLES,
  engineLabel,
  type CampaignBrief,
  type CampaignDetail,
  type CampaignFile,
  type CampaignGeneration,
  type EngineId,
  type PlatformId,
  type StyleId,
} from "../shared/types";

const RAW_ACCEPT =
  ".mp4,.mov,.m4v,.mkv,.webm,.avi,.mp3,.wav,.m4a,.aac,.ogg,.flac,.jpg,.jpeg,.png,.webp,.gif,.txt,.md,.markdown,.pdf,.doc,.docx,.rtf,.odt";

const RAW_ACCEPT_LEGEND =
  "MP4, MOV, MKV, WEBM · MP3, M4A, WAV · vidéos sans limite de taille (plusieurs Go) · logos PNG, JPG, WEBP · briefs .txt, .md, .pdf, .docx";

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "pill-muted" },
  generating: { label: "Création…", cls: "pill-run" },
  done: { label: "Clips prêts", cls: "pill-ok" },
  error: { label: "Erreur", cls: "pill-err" },
};

interface UploadRow {
  key: string;
  name: string;
  pct: number;
  error?: string;
}

interface GenSettings {
  style: StyleId;
  platform: PlatformId;
  engine: EngineId;
  language: string;
  durId: string;
}

function genFromBrief(brief: CampaignBrief, generation?: CampaignGeneration | null): GenSettings {
  const minDur = generation?.minDur || brief.minDur;
  const maxDur = generation?.maxDur || brief.maxDur;
  const dur =
    DURATIONS.find((d) => d.min === minDur && d.max === maxDur) ||
    DURATIONS.find((d) => d.min === minDur) ||
    DURATIONS[1];
  return {
    style: generation?.style && STYLES.some((s) => s.id === generation.style) ? generation.style : brief.style,
    platform: generation?.platform && PLATFORMS.some((p) => p.id === generation.platform) ? generation.platform : brief.platform,
    engine: generation?.engine && ENGINES_META.some((e) => e.id === generation.engine) ? generation.engine : brief.engine,
    language: generation?.language || brief.language,
    durId: dur.id,
  };
}

export default function CampaignPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<BriefForm | null>(null);
  const [gen, setGen] = useState<GenSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [generatingLink, setGeneratingLink] = useState(false);
  const [busy, setBusy] = useState("");
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [autoActive, setAutoActive] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);

  const rawInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    api.automation
      .get()
      .then((s) => {
        if (alive) setAutoActive(s.campaigns.some((x) => x.id === id && x.active));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);

  async function toggleAuto() {
    if (autoBusy) return;
    setAutoBusy(true);
    try {
      const next = !autoActive;
      const res = await api.automation.setCampaign(id, next);
      setAutoActive(res.state.campaigns.some((x) => x.id === id && x.active));
      toast(next ? "Campagne activée pour l'agent automatique quotidien." : "Campagne retirée de l'agent automatique.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Modification impossible.", "error");
    } finally {
      setAutoBusy(false);
    }
  }

  const load = useCallback(async () => {
    try {
      const res = await api.campaigns.get(id);
      setDetail(res);
      setForm((prev) => prev ?? briefToForm(res.campaign.brief));
      setGen((prev) => prev ?? genFromBrief(res.campaign.brief, res.generation));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Projet introuvable.");
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setForm(null);
    setGen(null);
    setDirty(false);
    load();
  }, [load]);

  const generation = detail?.generation ?? null;
  const genActive = Boolean(
    detail && (detail.campaign.status === "generating" || (generation && ACTIVE_CLIP_STATUSES.includes(generation.status))),
  );

  useEffect(() => {
    if (!genActive) return;
    const t = window.setInterval(async () => {
      try {
        const res = await api.campaigns.get(id);
        setDetail(res);
      } catch {
        // silencieux : le prochain tick réessaie
      }
    }, 4000);
    return () => window.clearInterval(t);
  }, [genActive, id]);

  // Fichiers servis par l'API du studio depuis le stockage privé (cookie de session).
  const fileUrl = (f: CampaignFile) => `/api/campaigns/${encodeURIComponent(f.campaignId)}/files/${encodeURIComponent(f.id)}/content`;

  const rawFiles = useMemo(() => (detail?.files || []).filter((f) => f.folder === "raw"), [detail]);
  const refFiles = useMemo(() => (detail?.files || []).filter((f) => f.folder === "refs"), [detail]);
  const audioFiles = useMemo(() => rawFiles.filter((f) => f.kind === "audio").map((f) => f.name), [rawFiles]);
  const rawVideos = useMemo(() => rawFiles.filter((f) => f.kind === "video"), [rawFiles]);
  const logoName = (form?.logo || "").trim().replace(/^raw\//, "").replace(/^\/+/, "");
  const driveUrl = useMemo(() => {
    const b = detail?.campaign.brief;
    const u = (b?.driveUrl || "").trim();
    if (u) return u;
    const fid = (b?.driveFolderId || "").trim();
    return fid ? `https://drive.google.com/drive/folders/${fid}` : "";
  }, [detail]);

  const onChange = (patch: Partial<BriefForm>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setDirty(true);
  };

  async function saveBrief(e?: React.FormEvent) {
    e?.preventDefault();
    if (!form || saving || !detail) return;
    if (form.name.trim().length < 2) {
      toast("Le nom du projet est trop court.", "error");
      return;
    }
    setSaving(true);
    try {
      await api.campaigns.update(id, formToBriefInput(form));
      toast("Brief enregistré.", "success");
      setDirty(false);
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Enregistrement impossible.", "error");
    }
    setSaving(false);
  }

  async function handleFiles(fileList: FileList | File[] | null) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setBusy("upload");
    const baseNotes = form?.notes || "";
    const briefSources: { file: File; label: string }[] = [];
    for (const file of files) {
      const isDoc = BRIEF_EXT_RE.test(file.name);
      const folder = isDoc ? "refs" : "raw";
      const key = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const name = `${folder}/${file.name}`;
      setUploads((u) => [...u, { key, name, pct: 0 }]);
      try {
        const uploaded = await uploadCampaignFile(id, folder, file, (pct) =>
          setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x))),
        );
        setUploads((u) => u.filter((x) => x.key !== key));
        toast(`${folder}/${uploaded.name} ajouté au projet`, "success");
        if (isDoc && isBriefTextExtractable(file.name)) briefSources.push({ file, label: uploaded.name });
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "Envoi impossible.";
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: msg } : x)));
        toast(msg, "error");
      }
    }
    if (briefSources.length) {
      const { notes, added } = await addBriefFilesToNotes(baseNotes, briefSources, (label, err) =>
        toast(`Texte de ${label} non extrait : ${err.message}. Le fichier reste joint.`, "error"),
      );
      if (added) {
        setForm((prev) => (prev ? { ...prev, notes } : prev));
        setDirty(true);
        toast("Brief lu pour l'analyse : enregistrez le brief.", "info");
      }
    }
    setBusy("");
    await load();
  }

  /** Relit les briefs déjà présents dans refs/ (PDF, DOCX, .txt, .md) et complète les consignes. */
  async function extractRefBriefs() {
    if (genActive || busy) return;
    const targets = refFiles.filter((f) => isBriefTextExtractable(f.name));
    if (!targets.length) {
      toast("Aucun brief lisible (.txt, .md, .pdf, .docx) dans ce projet.", "error");
      return;
    }
    setBusy("briefs");
    try {
      const sources: { file: File; label: string }[] = [];
      for (const f of targets) {
        const res = await fetch(fileUrl(f), { credentials: "same-origin" });
        if (!res.ok) {
          toast(`Texte de ${f.name} non extrait : fichier introuvable.`, "error");
          continue;
        }
        const blob = await res.blob();
        sources.push({ file: new File([blob], f.name, { type: blob.type || "application/octet-stream" }), label: f.name });
      }
      const { notes, added } = await addBriefFilesToNotes(form?.notes || "", sources, (label, err) =>
        toast(`Texte de ${label} non extrait : ${err.message}.`, "error"),
      );
      if (!added) {
        toast("Le texte de ces briefs est déjà pris en compte.", "info");
        return;
      }
      setForm((prev) => (prev ? { ...prev, notes } : prev));
      setDirty(true);
      toast(`Texte de ${added} brief(s) ajouté à l'analyse : enregistrez le brief.`, "success");
    } finally {
      setBusy("");
    }
  }

  async function handleLogoFile(file: File) {
    if (busy) return;
    setBusy("logo");
    try {
      const logo = await prepareLogoFile(file);
      const uploaded = await uploadCampaignFile(id, "raw", logo, () => undefined);
      await api.campaigns.update(id, { logo: uploaded.name });
      setForm((f) => (f ? { ...f, logo: uploaded.name } : f));
      toast(`Logo défini : ${uploaded.name}`, "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : (err as Error)?.message || "Logo impossible.", "error");
    }
    setBusy("");
  }

  async function defineLogo(f: CampaignFile) {
    if (genActive || busy) return;
    setBusy(`logo-${f.id}`);
    try {
      if (!LOGO_EXT_RE.test(f.name)) throw new Error("Logo : déposez une image PNG, JPG ou WEBP.");
      // Récupère l'image du projet, la redimensionne et la compresse (≤ 600 Ko) puis l'enregistre comme logo.
      const res = await fetch(fileUrl(f), { credentials: "same-origin" });
      if (!res.ok) throw new Error("Image introuvable dans le projet.");
      const blob = await res.blob();
      const src = new File([blob], f.name, { type: blob.type || "image/png", lastModified: Date.now() });
      const logo = await prepareLogoFile(src);
      const uploaded = await uploadCampaignFile(id, "raw", logo, () => undefined);
      await api.campaigns.update(id, { logo: uploaded.name });
      setForm((prev) => (prev ? { ...prev, logo: uploaded.name } : prev));
      toast(`Logo défini : ${uploaded.name}`, "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : (err as Error)?.message || "Logo impossible.", "error");
    }
    setBusy("");
  }

  async function clearLogo() {
    if (genActive || busy) return;
    setBusy("logo-clear");
    try {
      await api.campaigns.update(id, { logo: "" });
      setForm((prev) => (prev ? { ...prev, logo: "" } : prev));
      toast("Logo retiré.", "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Logo impossible.", "error");
    }
    setBusy("");
  }

  async function removeFile(f: CampaignFile) {
    if (!window.confirm(`Supprimer ${f.name} du projet ?`)) return;
    setBusy(f.id);
    try {
      const wasLogo = Boolean(form?.logo) && sanitizeFileName(form!.logo) === sanitizeFileName(f.name);
      const cleanedNotes =
        form && f.folder === "refs" && f.kind === "file"
          ? removeBriefTextBlock(form.notes, f.name)
          : { notes: form?.notes || "", removed: false };
      await api.campaigns.removeFile(id, f.id);
      if (wasLogo) {
        await api.campaigns.update(id, { logo: "" });
        setForm((prev) => (prev ? { ...prev, logo: "" } : prev));
      }
      if (cleanedNotes.removed) {
        setForm((prev) => (prev ? { ...prev, notes: cleanedNotes.notes } : prev));
      }
      toast(
        cleanedNotes.removed
          ? `${f.name} supprimé. Son texte a été retiré des consignes.`
          : `${f.name} supprimé.`,
        "success",
      );
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Suppression impossible.", "error");
    }
    setBusy("");
  }

  async function setFileCategory(f: CampaignFile, category: MediaCategoryId | null) {
    if (!detail) return;
    const next: Record<string, MediaCategoryId | null> = {
      ...(detail.campaign.brief?.fileCategories || {}),
      [f.name]: category,
    };
    const optimistic: Record<string, MediaCategoryId> = { ...(detail.campaign.brief?.fileCategories || {}) };
    if (category) optimistic[f.name] = category;
    else delete optimistic[f.name];
    setDetail((d) =>
      d
        ? { ...d, campaign: { ...d.campaign, brief: { ...(d.campaign.brief as CampaignBrief), fileCategories: optimistic } } }
        : d,
    );
    try {
      await api.campaigns.update(id, { fileCategories: next });
      toast(category ? "Fichier reclassé." : "Classement automatique rétabli.", "success");
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Classement impossible.", "error");
      await load();
    }
  }

  async function generate() {
    if (!detail || generating || !gen) return;
    if (dirty) {
      toast("Enregistrez d'abord le brief avant de créer les clips.", "error");
      return;
    }
    setGenerating(true);
    try {
      const dur = DURATIONS.find((d) => d.id === gen.durId) || DURATIONS[1];
      const res = await api.campaigns.generate(id, {
        style: gen.style,
        platform: gen.platform,
        engine: gen.engine,
        language: gen.language,
        minDur: dur.min,
        maxDur: dur.max,
        targetClips: 10,
        fastBatch: true,
      });
      const detailMsg = res.dispatch?.detail || "";
      toast(
        res.dispatch?.ok
          ? "Création lancée : Clipio monte les 10 meilleurs clips dans le cloud (style appris sur tes références)."
          : detailMsg
            ? `Création en file : ${detailMsg}`
            : "Création en file : Clipio démarre dès que possible.",
        res.dispatch?.ok ? "success" : "info",
      );
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Lancement impossible.", "error");
    }
    setGenerating(false);
  }

  async function generateFromLink(e?: React.FormEvent) {
    e?.preventDefault();
    if (!detail || generating || generatingLink || genActive) return;
    const url = linkUrl.trim();
    let valid = false;
    try {
      const parsed = new URL(url);
      valid = /^https?:$/.test(parsed.protocol) && url.length <= 1200;
    } catch {
      valid = false;
    }
    if (!valid) {
      toast("Collez un lien vidéo valide (YouTube, TikTok, Instagram ou lien .mp4).", "error");
      return;
    }
    if (dirty) {
      toast("Enregistrez d'abord le brief avant de créer les clips.", "error");
      return;
    }
    const settings = gen ?? genFromBrief(detail.campaign.brief, detail.generation);
    const dur = DURATIONS.find((d) => d.id === settings.durId) || DURATIONS[1];
    setGeneratingLink(true);
    try {
      const res = await api.campaigns.generate(id, {
        style: settings.style,
        platform: settings.platform,
        engine: settings.engine,
        language: settings.language,
        minDur: dur.min,
        maxDur: dur.max,
        sourceUrl: url,
      });
      const detailMsg = res.dispatch?.detail || "";
      toast(
        res.dispatch?.ok
          ? "Lien enregistré : Clipio télécharge la vidéo et lance le montage."
          : detailMsg
            ? `Montage depuis le lien en file : ${detailMsg}`
            : "Montage depuis le lien en file : Clipio démarre dès que possible.",
        res.dispatch?.ok ? "success" : "info",
      );
      setLinkUrl("");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Lancement impossible.", "error");
    }
    setGeneratingLink(false);
  }

  async function removeCampaign() {
    if (!detail) return;
    if (
      !window.confirm(
        `Supprimer le projet « ${detail.campaign.name} », ses médias (stockage privé) et ses clips déjà générés ?`,
      )
    )
      return;
    setBusy("delete-campaign");
    try {
      await api.campaigns.remove(id);
      toast("Projet supprimé (médias compris).", "success");
      navigate("/studio/campaigns");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Suppression impossible.", "error");
      setBusy("");
    }
  }

  if (!detail && !error) {
    return (
      <div className="full-loader">
        <Spinner size={26} />
      </div>
    );
  }

  if (!detail || !form) {
    return (
      <div className="page">
        <div className="card card-pad cf-error">
          <Icon name="alert" size={18} /> {error || "Projet introuvable."}
          <Link to="/studio/campaigns" className="btn btn-soft btn-sm">
            Retour aux projets
          </Link>
        </div>
      </div>
    );
  }

  const c = detail.campaign;
  const genList = detail.generations || [];
  const totalCampaignClips = genList.reduce((n, x) => n + x.clips, 0);
  const generationClips = generation ? genList.find((x) => x.id === generation.id)?.clips : undefined;
  const generationEmpty =
    generation?.status === "done" &&
    (/^Aucun clip au-dessus/i.test(generation.stage || "") || generationClips === 0);
  const campaignEmpty = campaignEmptyThreshold({ status: c.status, generations: genList, latest: generation });
  const st = campaignEmpty ? { label: "Aucun clip retenu", cls: "pill-warn" } : STATUS_LABEL[c.status] || STATUS_LABEL.draft;
  const g: GenSettings = gen ?? genFromBrief(c.brief);
  const refStyle = c.brief.referenceStyle || null;
  const refUrls = Array.isArray(c.brief.referenceUrls) ? c.brief.referenceUrls : [];
  const styleSummary = refStyle
    ? `${refStyle.cutsPerMin} coupes/min · accent ${refStyle.accentHex}`
    : "Style appris sur tes références";
  const engName = engineLabel(g.engine);
  const mediaCount = rawVideos.length;
  const hasMusic = form.music.trim().length > 0;

  return (
    <div className="page cf-page">
      <header className="ax-hero cf-hero">
        <div className="ax-hero-copy">
          <Link to="/studio/campaigns" className="kicker kicker-link ax-hero-kicker">
            ← Projets
          </Link>
          <h1 className="ax-title">
            {c.name}{" "}
            <span className={`pill ${st.cls}`}>
              <i className="pill-dot" /> {st.label}
            </span>
          </h1>
          <p className="ax-sub">
            Vidéos, logos et briefs réunis dans ce projet privé. Ajoutez une ou plusieurs vidéos de référence dans le
            brief, puis lancez « Créer les clips » : les 10 meilleurs moments sortent en quelques minutes.
          </p>
        </div>
        <div className="ax-hero-actions">
          <ClipioCompanion
            label="Demander à Clipio"
            size="compact"
            side="bottom"
            align="end"
            title="Clipio veille sur ce projet"
            description="Ajoute tes vidéos et briefs, je classe les consignes et je prépare les meilleurs clips."
            tips={[
              "Dépose vidéos, logos et briefs dans la médiathèque.",
              "Les captures et notes écrites sont rangées dans Consignes.",
              "Choisis le style puis lance « Créer les clips ».",
            ]}
            actions={[
              { label: "Voir le brief du projet", hint: "Style, plateformes et consignes", onClick: () => document.getElementById("cf-brief")?.scrollIntoView({ behavior: "smooth", block: "start" }) },
              { label: "Ouvrir le chat", hint: "Parler à Clipio en direct", href: "/studio/chat" },
            ]}
          />
          <button type="button" className="btn btn-danger-ghost" onClick={removeCampaign} disabled={busy === "delete-campaign" || genActive}>
            <Icon name="trash" size={15} /> Supprimer le projet
          </button>
        </div>
      </header>

      {/* Création des clips : style et réglages choisis ici, modifiables à volonté ensuite */}
      <section className="card card-pad cf-gen">
        <div className="card-head">
          <span className="step-badge ok">
            <Icon name="sparkles" size={16} />
          </span>
          <div>
            <h2>Créer les clips</h2>
            <p>
              10 meilleurs clips • {refStyle ? "style appris sur ta référence" : refUrls.length ? "style de référence analysé au lancement" : "montage sobre par défaut"} • {engName} •{" "}
              {hasMusic ? `musique du projet (${form.music.trim()})` : "sans musique, pour ajouter le son tendance dans TikTok"}.
            </p>
          </div>
          <button
            type="button"
            className={`auto-mini ${autoActive ? "on" : ""}`}
            onClick={toggleAuto}
            disabled={autoBusy}
            title="L'agent automatique lance cette campagne chaque jour et prévient dès que les clips ≥ 90 sont prêts"
          >
            <Icon name="clock" size={14} /> {autoActive ? "Agent auto activé" : "Activer l'agent auto"}
          </button>
        </div>

        <div className="cf-gen-settings">
          <div className="field">
            <span>Style visuel</span>
            <div className="cf-ref-current">
              <b>{refStyle ? "Style appris" : "Sur mesure"}</b>
              <small>
                {refStyle
                  ? `${refStyle.cutsPerMin} coupes/min, plan médian ${refStyle.shotLengthSec} s, accent ${refStyle.accentHex}`
                  : refUrls.length
                    ? `${refUrls.length} vidéo(s) de référence à analyser au lancement`
                    : "Ajoute des vidéos de référence dans le brief (styles préfaits supprimés)"}
              </small>
            </div>
          </div>
          <label className="field">
            <span>Plateforme cible</span>
            <select
              value={g.platform}
              disabled={genActive}
              onChange={(e) => setGen((prev) => ({ ...(prev ?? g), platform: e.target.value as PlatformId }))}
            >
              {PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Durée cible</span>
            <select
              value={g.durId}
              disabled={genActive}
              onChange={(e) => setGen((prev) => ({ ...(prev ?? g), durId: e.target.value }))}
            >
              {DURATIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Langue</span>
            <select
              value={g.language}
              disabled={genActive}
              onChange={(e) => setGen((prev) => ({ ...(prev ?? g), language: e.target.value }))}
            >
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Moteur de rendu</span>
            <select
              value={g.engine}
              disabled={genActive}
              onChange={(e) => setGen((prev) => ({ ...(prev ?? g), engine: e.target.value as EngineId }))}
            >
              {ENGINES_META.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {(refUrls.length > 0 || refStyle) && (
          <div className="cf-ref-box">
            <b>
              <Icon name="sparkles" size={14} /> {refStyle ? "Montage appris sur ta référence" : "Référence prête à être analysée"}
            </b>
            {refStyle?.notes?.length ? (
              <ul>
                {refStyle.notes.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
            ) : (
              <p>Le rythme, la palette et le mouvement seront mesurés au lancement de la création, puis réutilisés.</p>
            )}
            <div className="cf-ref-links">
              {refUrls.map((u) => (
                <a key={u} href={u} target="_blank" rel="noreferrer noopener" className="link-inline">
                  {u.replace(/^https:\/\/(www\.)?/, "").slice(0, 52)}
                </a>
              ))}
            </div>
          </div>
        )}

        <div className="cf-badges">
          <span className="cf-badge">
            <Icon name="sparkles" size={13} /> {styleSummary}
          </span>
          <span className="cf-badge">
            <Icon name="bolt" size={13} /> {engName}
          </span>
          <span className={`cf-badge ${rawVideos.length ? "" : "warn"}`}>
            <Icon name="film" size={13} /> {rawVideos.length} vidéo(s)
          </span>
          <span className={`cf-badge ${hasMusic ? "" : "off"}`}>
            <Icon name="bolt" size={13} /> {hasMusic ? `Musique : ${form.music.trim()}` : "Sans musique · son tendance à ajouter dans TikTok"}
          </span>
          <span className="cf-badge">{form.sfx ? "SFX activés" : "Sans SFX"}</span>
          <span className="cf-badge">{form.cutSilences ? "Passages vides coupés" : "Coupe désactivée"}</span>
        </div>

        {/* Nouveau montage depuis un lien vidéo, sans déposer de fichier */}
        <form className="cf-link-gen" onSubmit={generateFromLink}>
          <div className="cf-link-gen-head">
            <span className="step-badge">
              <Icon name="link" size={15} />
            </span>
            <div>
              <h3>Nouveau montage depuis un lien</h3>
              <p>
                Collez un lien YouTube, TikTok ou Instagram : Clipio télécharge la vidéo et crée les clips avec le brief,
                le logo et les options de ce projet.
              </p>
            </div>
          </div>
          <div className="cf-link-row">
            <input
              type="text"
              inputMode="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="Collez le lien de la vidéo"
              aria-label="Lien YouTube, TikTok ou Instagram"
              disabled={genActive || generating || generatingLink}
              maxLength={1200}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={genActive || generating || generatingLink || !linkUrl.trim()}
            >
              {generatingLink ? <Spinner size={15} /> : <Icon name="link" size={15} />}
              {generatingLink ? "Lancement…" : "Créer depuis ce lien"}
            </button>
          </div>
          <small className="field-hint">
            {dirty
              ? "Brief modifié : enregistrez-le avant de lancer depuis un lien."
              : "Le montage apparaît dans le suivi ci-dessous. La vidéo téléchargée n'est pas ajoutée aux médias du projet."}
          </small>
        </form>

        {generation && (
          <div className="cf-gen-state">
            {generation.status === "error" ? (
              <p className="proj-error">
                <Icon name="alert" size={15} /> {generation.error || "La création a échoué."}
              </p>
            ) : generation.status === "done" ? (
              generationEmpty ? (
                <p className="proj-threshold">
                  <Icon name="alert" size={15} />{" "}
                  {/^Aucun clip au-dessus/i.test(generation.stage || "")
                    ? generation.stage
                    : "Aucun clip au-dessus du seuil qualité"}{" "}
                  — {totalCampaignClips > 0 ? "aucun clip retenu sur cette génération." : "aucun clip retenu, rien n'est publié."}
                </p>
              ) : (
                <p className="proj-done">
                  <Icon name="check" size={15} /> Clips prêts ·{" "}
                  <Link to={`/studio/session/${generation.id}`} className="link-inline">
                    ouvrir les clips
                  </Link>
                </p>
              )
            ) : (
              <>
                <div className="pipeline-head">
                  <span>{generation.stage || "En cours…"}</span>
                  <b>{generation.progress}%</b>
                </div>
                <div className="progress progress-lg">
                  <i style={{ width: `${Math.max(3, generation.progress)}%` }} />
                </div>
                <Link to={`/studio/session/${generation.id}`} className="link-inline">
                  Suivre la création →
                </Link>
              </>
            )}
          </div>
        )}

        {(() => {
          const gens = (detail?.generations || []).filter((g) => g.clips > 0);
          if (gens.length <= 1) return null;
          const total = gens.reduce((n, g) => n + g.clips, 0);
          return (
            <div className="cf-gens">
              <b>Clips déjà prêts dans cette campagne ({total})</b>
              <ul>
                {gens.map((g) => (
                  <li key={g.id}>
                    <Link to={`/studio/session/${g.id}`} className="link-inline">
                      {g.clips} clip(s) — {new Date(g.createdAt).toLocaleDateString("fr-FR")}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}

        {dirty && (
          <p className="cf-warn">
            <Icon name="alert" size={15} /> Brief modifié : enregistrez-le avant de créer les clips.
          </p>
        )}

        <div className="cf-gen-actions">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={generate}
            disabled={generating || genActive || dirty || mediaCount === 0}
          >
            <Icon name="sparkles" size={18} />
            {generating ? "Lancement…" : genActive ? "Création en cours…" : "Créer les clips"}
          </button>
          {mediaCount === 0 ? (
            <small className="field-hint">Ajoutez au moins une vidéo dans le projet pour créer les clips.</small>
          ) : (
            <small className="field-hint">
              {rawVideos.length} vidéo(s) · 10 meilleurs clips · rendu parallèle 4K 2160×3840 · CTA et B-rolls pertinents
            </small>
          )}
        </div>
      </section>

      <div className="cf-layout">
        <div className="cf-layout-main">
          {/* Médias du projet (raw/) */}
          <section className="card card-pad cf-folder">
            <div className="cf-folder-head">
              <div>
                <h2>
                  <Icon name="folder" size={17} /> Médias du projet <span className="cf-count">stockage privé</span>
                </h2>
                <p>
                  Rangez ici vos vidéos (rushes, captures de stream), votre musique et vos images. Chaque vidéo devient un
                  ou plusieurs clips sous-titrés. Une image peut servir de logo : elle ne devient pas un clip (les clips sortent sans filigrane).
                  Les briefs en fichier (.txt, .md, .pdf, .docx) vont dans « Briefs & références ».
                </p>
              </div>
              <span className="cf-count">{rawFiles.length} fichier(s)</span>
            </div>

            <input
              ref={rawInput}
              type="file"
              multiple
              accept={RAW_ACCEPT}
              className="sr-input"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <div
              className={`dropzone cf-drop ${dragOver ? "over" : ""}`}
              role="button"
              tabIndex={0}
              onClick={() => rawInput.current?.click()}
              onKeyDown={(e) => e.key === "Enter" && rawInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                handleFiles(e.dataTransfer.files);
              }}
            >
              <span className="dropzone-icon">{busy === "upload" ? <Spinner size={20} /> : <Icon name="upload" size={22} />}</span>
              <div className="dropzone-file">
                <b>{busy === "upload" ? "Envoi en cours…" : "Choisissez vos vidéos, audios, logos et briefs (ou glissez-les ici)"}</b>
                <span>{RAW_ACCEPT_LEGEND}</span>
              </div>
            </div>

            {driveUrl && (
              <div className="cf-drive-more ax-drive-linked">
                <div className="cf-drive-more-txt">
                  <b>
                    <Icon name="link" size={15} /> Dossier Drive relié
                  </b>
                  <span>
                    Les {(detail?.files || []).length} fichiers du dossier sont dans la médiathèque ci-dessous, sans copie.
                    Clipio télécharge chaque vidéo au moment de son rendu.
                  </span>
                </div>
                <a className="btn btn-outline btn-sm" href={driveUrl} target="_blank" rel="noreferrer">
                  <Icon name="external" size={14} /> Ouvrir le Drive
                </a>
              </div>
            )}

            {uploads.length > 0 && (
              <div className="cf-uploads">
                {uploads.map((u) => (
                  <div key={u.key} className={`cf-upload ${u.error ? "err" : ""}`}>
                    <span className="cf-upload-name">{u.name}</span>
                    {u.error ? (
                      <>
                        <span className="cf-upload-err">{u.error}</span>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setUploads((all) => all.filter((x) => x.key !== u.key))}>
                          Retirer
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="progress cf-upload-bar">
                          <i style={{ width: `${Math.max(3, u.pct)}%` }} />
                        </div>
                        <span className="cf-upload-pct">{u.pct}%</span>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            <MediaLibrary
              files={detail?.files || []}
              brief={detail?.campaign.brief}
              busy={busy}
              genActive={genActive}
              logoName={logoName}
              fileUrl={fileUrl}
              onRemove={removeFile}
              onDefineLogo={defineLogo}
              onClearLogo={clearLogo}
              onReadBriefs={extractRefBriefs}
              onSetCategory={setFileCategory}
            />
          </section>
        </div>

        {/* Brief éditable */}
        <aside className="cf-layout-side">
          <form id="cf-brief" className="card card-pad cf-brief" onSubmit={saveBrief}>
            <div className="card-head">
              <span className="step-badge">
                <Icon name="edit" size={15} />
              </span>
              <div>
                <h2>Brief du projet</h2>
                <p>
                  Enregistré dans le stockage privé du studio. Mis à jour {timeAgo(c.updatedAt)}. Les briefs en fichier
                  s'ajoutent dans « Briefs &amp; références ».
                </p>
              </div>
            </div>
            <BriefFields
              form={form}
              onChange={onChange}
              audioFiles={audioFiles}
              onLogoFile={handleLogoFile}
              logoBusy={busy === "logo"}
              onClearLogo={() => void clearLogo()}
            />
            {detail.campaign.brief.referenceStyle && (
              <div className="cf-ref-box">
                <b>
                  <Icon name="sparkles" size={14} /> Style appris enregistré
                </b>
                <ul>
                  {(detail.campaign.brief.referenceStyle.notes || []).map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
                <small>Relance « Créer les clips » pour l'appliquer. Modifier les liens relance l'analyse.</small>
              </div>
            )}
            <div className="cf-save">
              <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
                <Icon name="check" size={16} /> {saving ? "Enregistrement…" : "Enregistrer le brief"}
              </button>
              {dirty ? <small className="cf-warn">Modifications non enregistrées</small> : <small className="field-hint">Brief à jour</small>}
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
}
