import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { wakeLocalRunner } from "../lib/localRunner";
import { Icon, Spinner, formatBytes, timeAgo, useToast } from "../lib/ui";
import BriefFields, { briefToForm, formToBriefInput, type BriefForm } from "../components/BriefFields";
import { ACTIVE_CLIP_STATUSES, STYLES, engineLabel, type CampaignDetail, type CampaignFile } from "../shared/types";

const RAW_ACCEPT =
  ".mp4,.mov,.m4v,.mkv,.webm,.avi,.jpg,.jpeg,.png,.webp,.gif,.mp3,.wav,.m4a,.aac,.ogg,.flac";

const MEDIA_GROUPS: { kind: string; label: string; icon: string }[] = [
  { kind: "video", label: "Vidéos", icon: "film" },
  { kind: "image", label: "Photos", icon: "image" },
  { kind: "audio", label: "Musique / audio", icon: "bolt" },
];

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

export default function CampaignPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<BriefForm | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [busy, setBusy] = useState("");
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [dragOver, setDragOver] = useState(false);

  const rawInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.campaigns.get(id);
      setDetail(res);
      setForm((prev) => prev ?? briefToForm(res.campaign.brief));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Projet introuvable.");
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setForm(null);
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
  const audioFiles = useMemo(() => rawFiles.filter((f) => f.kind === "audio").map((f) => f.name), [rawFiles]);
  const rawVideos = useMemo(() => rawFiles.filter((f) => f.kind === "video"), [rawFiles]);
  const logoName = (form?.logo || "").trim().replace(/^raw\//, "").replace(/^\/+/, "");
  const rawPhotos = useMemo(() => rawFiles.filter((f) => f.kind === "image" && f.name !== logoName), [rawFiles, logoName]);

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
    for (const file of files) {
      const key = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const name = `raw/${file.name}`;
      setUploads((u) => [...u, { key, name, pct: 0 }]);
      try {
        await uploadCampaignFile(id, "raw", file, (pct) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x))));
        setUploads((u) => u.filter((x) => x.key !== key));
        toast(`${name} ajouté au projet`, "success");
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "Envoi impossible.";
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: msg } : x)));
        toast(msg, "error");
      }
    }
    setBusy("");
    await load();
  }

  async function removeFile(f: CampaignFile) {
    if (!window.confirm(`Supprimer ${f.name} du projet ?`)) return;
    setBusy(f.id);
    try {
      await api.campaigns.removeFile(id, f.id);
      toast(`${f.name} supprimé.`, "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Suppression impossible.", "error");
    }
    setBusy("");
  }

  async function generate() {
    if (!detail || generating) return;
    if (dirty) {
      toast("Enregistrez d'abord le brief avant de créer les clips.", "error");
      return;
    }
    setGenerating(true);
    try {
      const res = await api.campaigns.generate(id);
      const detailMsg = res.dispatch?.detail || "";
      const local = res.dispatch?.mode === "local" || (!res.dispatch?.mode && /local|Mac/i.test(detailMsg));
      if (res.dispatch?.ok) void wakeLocalRunner();
      toast(
        res.dispatch?.ok
          ? local
            ? "Création lancée ! Le rendu démarre sur votre Mac."
            : "Création lancée ! Le moteur démarre le rendu."
          : detailMsg
            ? `Création en file : ${detailMsg}`
            : "Création en file : le moteur démarre au prochain passage du watchdog (toutes les 5 min).",
        res.dispatch?.ok ? "success" : "info",
      );
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Lancement impossible.", "error");
    }
    setGenerating(false);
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
  const st = STATUS_LABEL[c.status] || STATUS_LABEL.draft;
  const styleName = STYLES.find((s) => s.id === form.style)?.name || form.style;
  const mediaCount = rawVideos.length + rawPhotos.length;
  const hasMusic = form.music.trim().length > 0;

  return (
    <div className="page cf-page">
      <div className="page-head">
        <div>
          <Link to="/studio/campaigns" className="kicker kicker-link">
            ← Projets
          </Link>
          <h1 className="page-title">
            {c.name}{" "}
            <span className={`pill ${st.cls}`}>
              <i className="pill-dot" /> {st.label}
            </span>
          </h1>
          <p className="page-sub">
            Vidéos, photos et brief réunis dans ce projet privé. Un clic sur « Créer les clips » lance le montage,
            l'habillage, les motion captions et le design.
          </p>
        </div>
        <button type="button" className="btn btn-danger-ghost" onClick={removeCampaign} disabled={busy === "delete-campaign" || genActive}>
          <Icon name="trash" size={15} /> Supprimer le projet
        </button>
      </div>

      {/* Création des clips */}
      <section className="card card-pad cf-gen">
        <div className="card-head">
          <span className="step-badge ok">
            <Icon name="sparkles" size={16} />
          </span>
          <div>
            <h2>Créer les clips</h2>
            <p>
              Montage automatique (coupe des silences, montages photos) • Habillage et design « {styleName} » • Motion
              captions • {hasMusic ? `musique du projet (${form.music.trim()})` : "sans musique, pour ajouter le son tendance dans TikTok"}.
            </p>
          </div>
        </div>

        <div className="cf-badges">
          <span className="cf-badge">
            <Icon name="sparkles" size={13} /> {styleName}
          </span>
          <span className="cf-badge">
            <Icon name="bolt" size={13} /> {engineLabel(form.engine)}
          </span>
          <span className={`cf-badge ${rawVideos.length ? "" : "warn"}`}>
            <Icon name="film" size={13} /> {rawVideos.length} vidéo(s)
          </span>
          <span className={`cf-badge ${rawPhotos.length ? "" : "warn"}`}>
            <Icon name="image" size={13} /> {rawPhotos.length} photo(s)
          </span>
          <span className={`cf-badge ${hasMusic ? "" : "off"}`}>
            <Icon name="bolt" size={13} /> {hasMusic ? `Musique : ${form.music.trim()}` : "Sans musique · son tendance à ajouter dans TikTok"}
          </span>
          <span className="cf-badge">{form.sfx ? "SFX activés" : "Sans SFX"}</span>
          <span className="cf-badge">{form.cutSilences ? "Passages vides coupés" : "Coupe désactivée"}</span>
        </div>

        {generation && (
          <div className="cf-gen-state">
            {generation.status === "error" ? (
              <p className="proj-error">
                <Icon name="alert" size={15} /> {generation.error || "La création a échoué."}
              </p>
            ) : generation.status === "done" ? (
              <p className="proj-done">
                <Icon name="check" size={15} /> Clips prêts ·{" "}
                <Link to={`/studio/projects/${generation.id}`} className="link-inline">
                  ouvrir les clips
                </Link>
              </p>
            ) : (
              <>
                <div className="pipeline-head">
                  <span>{generation.stage || "En cours…"}</span>
                  <b>{generation.progress}%</b>
                </div>
                <div className="progress progress-lg">
                  <i style={{ width: `${Math.max(3, generation.progress)}%` }} />
                </div>
                <Link to={`/studio/projects/${generation.id}`} className="link-inline">
                  Suivre la création →
                </Link>
              </>
            )}
          </div>
        )}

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
            <small className="field-hint">Déposez au moins une vidéo ou une photo dans le projet pour créer les clips.</small>
          ) : (
            <small className="field-hint">
              {form.clipCount} clip(s) max · {rawVideos.length} vidéo(s) · {rawPhotos.length} photo(s) · {engineLabel(form.engine)}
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
                  Rangez ici vos vidéos, vos photos et votre musique. Les vidéos deviennent des clips sous-titrés, les
                  photos des montages animés avec le texte du brief. Seuls ces médias et le brief sont lus par la création.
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
                <b>{busy === "upload" ? "Envoi en cours…" : "Glissez vos vidéos, photos et musiques ici ou cliquez pour choisir"}</b>
                <span>MP4, MOV, MKV, WEBM · JPG, PNG, WEBP, GIF · MP3, M4A, WAV · vidéos jusqu'à 400 Mo</span>
              </div>
            </div>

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

            {MEDIA_GROUPS.map((group) => {
              const files = rawFiles.filter((f) => f.kind === group.kind);
              if (!files.length) return null;
              return (
                <div key={group.kind} className="cf-media-group">
                  <h3 className="cf-media-title">
                    <Icon name={group.icon} size={15} /> {group.label} <span className="cf-count">{files.length}</span>
                  </h3>
                  <ul className="cf-files">
                    {files.map((f) => {
                      const isLogo = group.kind === "image" && f.name === logoName;
                      return (
                        <li key={f.id} className="cf-file">
                          {f.kind === "image" ? (
                            <a href={fileUrl(f)} target="_blank" rel="noreferrer" className="cf-thumb">
                              <img src={fileUrl(f)} alt={f.name} loading="lazy" />
                            </a>
                          ) : (
                            <span className="cf-file-ico">
                              <Icon name={f.kind === "video" ? "film" : "bolt"} size={17} />
                            </span>
                          )}
                          <div className="cf-file-main">
                            <b title={f.name}>
                              {f.name}
                              {isLogo ? " · logo (filigrane)" : ""}
                            </b>
                            <span>
                              {formatBytes(f.size)} ·{" "}
                              {f.kind === "video" ? "vidéo" : f.kind === "image" ? "photo" : "audio"} · stockage privé
                            </span>
                          </div>
                          <div className="cf-file-actions">
                            <a href={fileUrl(f)} target="_blank" rel="noreferrer" className="btn btn-ghost btn-xs" title="Ouvrir le fichier">
                              <Icon name="external" size={14} />
                            </a>
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-xs"
                              onClick={() => removeFile(f)}
                              disabled={busy === f.id || genActive}
                              title="Supprimer le fichier"
                            >
                              {busy === f.id ? <Spinner size={13} /> : <Icon name="trash" size={14} />}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </section>
        </div>

        {/* Brief éditable */}
        <aside className="cf-layout-side">
          <form className="card card-pad cf-brief" onSubmit={saveBrief}>
            <div className="card-head">
              <span className="step-badge">
                <Icon name="edit" size={15} />
              </span>
              <div>
                <h2>Brief du projet</h2>
                <p>Enregistré dans le stockage privé du studio. Mis à jour {timeAgo(c.updatedAt)}.</p>
              </div>
            </div>
            <BriefFields form={form} onChange={onChange} audioFiles={audioFiles} />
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
