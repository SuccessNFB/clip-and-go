import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import MediaLibrary from "../components/MediaLibrary";
import type { MediaCategoryId } from "../shared/mediaLibrary";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { Icon, Spinner, useToast } from "../lib/ui";
import {
  addBriefFilesToNotes,
  BRIEF_EXT_RE,
  isBriefTextExtractable,
  LOGO_EXT_RE,
  prepareLogoFile,
  removeBriefTextBlock,
  sanitizeFileName,
} from "../lib/files";
import { ACTIVE_CLIP_STATUSES, type CampaignBrief, type CampaignDetail, type CampaignFile } from "../shared/types";

const RAW_ACCEPT =
  ".mp4,.mov,.m4v,.mkv,.webm,.avi,.mp3,.wav,.m4a,.aac,.ogg,.flac,.jpg,.jpeg,.png,.webp,.gif,.txt,.md,.markdown,.pdf,.doc,.docx,.rtf,.odt";

const RAW_ACCEPT_LEGEND =
  "MP4, MOV, MKV, WEBM · MP3, M4A, WAV · vidéos sans limite de taille (plusieurs Go) · logos PNG, JPG, WEBP · briefs .txt, .md, .pdf, .docx";

interface UploadRow {
  key: string;
  name: string;
  pct: number;
  error?: string;
}

export default function CampaignMediaPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const rawInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.campaigns.get(id);
      setDetail(res);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Projet introuvable.");
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    void load();
  }, [load]);

  const generation = detail?.generation ?? null;
  const genActive = Boolean(
    detail && (detail.campaign.status === "generating" || (generation && ACTIVE_CLIP_STATUSES.includes(generation.status))),
  );

  useEffect(() => {
    if (!genActive) return;
    const t = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(t);
  }, [genActive, load]);

  const files = useMemo(() => detail?.files || [], [detail]);
  const rawFiles = useMemo(() => files.filter((f) => f.folder === "raw"), [files]);
  const refFiles = useMemo(() => files.filter((f) => f.folder === "refs"), [files]);
  const logoName = ((detail?.campaign.brief.logo as string) || "").trim().replace(/^raw\//, "").replace(/^\/+/, "");
  const favorites = useMemo(() => (Array.isArray(detail?.campaign.brief.favorites) ? detail!.campaign.brief.favorites! : []), [detail]);
  const driveUrl = useMemo(() => {
    const b = detail?.campaign.brief;
    const u = (b?.driveUrl || "").trim();
    if (u) return u;
    const fid = (b?.driveFolderId || "").trim();
    return fid ? `https://drive.google.com/drive/folders/${fid}` : "";
  }, [detail]);

  const fileUrl = (f: CampaignFile) => `/api/campaigns/${encodeURIComponent(f.campaignId)}/files/${encodeURIComponent(f.id)}/content`;

  async function handleFiles(fileList: FileList | File[] | null) {
    const list = Array.from(fileList || []);
    if (!list.length) return;
    setBusy("upload");
    const baseNotes = detail?.campaign.brief.notes || "";
    const briefSources: { file: File; label: string }[] = [];
    for (const file of list) {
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
        try {
          await api.campaigns.update(id, { notes });
          toast("Brief lu pour l'analyse et enregistré.", "success");
        } catch {
          toast("Brief lu, mais l'enregistrement a échoué.", "error");
        }
      }
    }
    setBusy("");
    await load();
  }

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
      const { notes, added } = await addBriefFilesToNotes(detail?.campaign.brief.notes || "", sources, (label, err) =>
        toast(`Texte de ${label} non extrait : ${err.message}.`, "error"),
      );
      if (!added) {
        toast("Le texte de ces briefs est déjà pris en compte.", "info");
        return;
      }
      await api.campaigns.update(id, { notes });
      toast(`Texte de ${added} brief(s) ajouté à l'analyse et enregistré.`, "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Lecture des briefs impossible.", "error");
    } finally {
      setBusy("");
    }
  }

  async function toggleFavorite(f: CampaignFile) {
    if (!detail) return;
    const current = Array.isArray(detail.campaign.brief.favorites) ? detail.campaign.brief.favorites : [];
    const has = current.includes(f.name);
    const next = has ? current.filter((n) => n !== f.name) : [...current, f.name];
    setDetail((d) =>
      d
        ? { ...d, campaign: { ...d.campaign, brief: { ...(d.campaign.brief as CampaignBrief), favorites: next } } }
        : d,
    );
    try {
      await api.campaigns.update(id, { favorites: next });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Favori non enregistré.", "error");
      await load();
    }
  }

  async function defineLogo(f: CampaignFile) {
    if (genActive || busy) return;
    setBusy(`logo-${f.id}`);
    try {
      if (!LOGO_EXT_RE.test(f.name)) throw new Error("Logo : déposez une image PNG, JPG ou WEBP.");
      const res = await fetch(fileUrl(f), { credentials: "same-origin" });
      if (!res.ok) throw new Error("Image introuvable dans le projet.");
      const blob = await res.blob();
      const src = new File([blob], f.name, { type: blob.type || "image/png", lastModified: Date.now() });
      const logo = await prepareLogoFile(src);
      const uploaded = await uploadCampaignFile(id, "raw", logo, () => undefined);
      await api.campaigns.update(id, { logo: uploaded.name });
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
      const wasLogo = Boolean(logoName) && logoName === sanitizeFileName(f.name);
      const cleanedNotes =
        f.folder === "refs" && f.kind === "file"
          ? removeBriefTextBlock(detail?.campaign.brief.notes || "", f.name)
          : { notes: detail?.campaign.brief.notes || "", removed: false };
      await api.campaigns.removeFile(id, f.id);
      if (wasLogo) await api.campaigns.update(id, { logo: "" });
      if (cleanedNotes.removed) await api.campaigns.update(id, { notes: cleanedNotes.notes });
      toast(
        cleanedNotes.removed ? `${f.name} supprimé. Son texte a été retiré des consignes.` : `${f.name} supprimé.`,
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
      ...(detail.campaign.brief.fileCategories || {}),
      [f.name]: category,
    };
    const optimistic: Record<string, MediaCategoryId> = { ...(detail.campaign.brief.fileCategories || {}) };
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

  if (!detail && !error) {
    return (
      <div className="full-loader">
        <Spinner size={26} />
      </div>
    );
  }

  if (!detail) {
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

  return (
    <div className="page cf-page cf-media-page">
      <header className="ax-hero cf-hero">
        <div className="ax-hero-copy">
          <Link to={`/studio/campaigns/${id}`} className="kicker kicker-link ax-hero-kicker">
            ← Projet {c.name}
          </Link>
          <h1 className="ax-title">Médiathèque</h1>
          <p className="ax-sub">
            Vidéos, musiques, images et briefs de « {c.name} ». Cliquez sur l'étoile pour marquer les médias à utiliser
            en favoris, puis retrouvez-les dans l'onglet Favoris.
          </p>
        </div>
        <div className="ax-hero-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => navigate(`/studio/campaigns/${id}`)}
          >
            <Icon name="arrow" size={15} /> Retour au brief
          </button>
        </div>
      </header>

      <section className="card card-pad cf-folder">
        <div className="cf-folder-head">
          <div>
            <h2>
              <Icon name="folderOpen" size={17} /> Médias du projet <span className="cf-count">stockage privé</span>
            </h2>
            <p>
              Rangez ici vos vidéos, votre musique et vos images. Une image peut servir de logo, les clips sortent sans
              filigrane. Les briefs en fichier (.txt, .md, .pdf, .docx) sont lus pour l'analyse.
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
            void handleFiles(e.target.files);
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
            void handleFiles(e.dataTransfer.files);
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
                Les {files.length} fichiers du dossier sont dans la médiathèque ci-dessous, sans copie. Clipio télécharge
                chaque vidéo au moment de son rendu.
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
          files={files}
          brief={c.brief}
          busy={busy}
          genActive={genActive}
          logoName={logoName}
          fileUrl={fileUrl}
          onRemove={removeFile}
          onDefineLogo={defineLogo}
          onClearLogo={clearLogo}
          onReadBriefs={extractRefBriefs}
          onSetCategory={setFileCategory}
          favorites={favorites}
          onToggleFavorite={toggleFavorite}
        />
      </section>
    </div>
  );
}
