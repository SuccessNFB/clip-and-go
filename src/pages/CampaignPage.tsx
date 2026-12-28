import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, uploadCampaignFile } from "../lib/api";
import { wakeLocalRunner } from "../lib/localRunner";
import { Icon, Spinner, formatBytes, timeAgo, useToast } from "../lib/ui";
import BriefFields, { briefToForm, formToBriefInput, type BriefForm } from "../components/BriefFields";
import { ACTIVE_CLIP_STATUSES, engineLabel, type CampaignDetail, type CampaignFile } from "../shared/types";

type UploadFolder = "raw" | "refs" | "proofs";

const FOLDERS: { id: UploadFolder; desc: string; hint: string; accept: string; icon: string }[] = [
  {
    id: "raw",
    desc: "Rushes : vidéos (transformées en clips), images, musique d'ambiance. Avec brief.json, c'est le seul dossier lu par la génération.",
    hint: "MP4, MOV, MKV, WEBM, images, MP3/WAV · vidéos jusqu'à 400 Mo",
    accept: "video/*,image/*,audio/*,.mp4,.mov,.m4v,.mkv,.webm,.avi,.mp3,.wav,.m4a,.ogg,.flac,.jpg,.jpeg,.png,.webp",
    icon: "film",
  },
  {
    id: "refs",
    desc: "Références visuelles : exemples de clips, moodboard, logos.",
    hint: "Images (max 10 Mo) et vidéos",
    accept: "image/*,video/*",
    icon: "image",
  },
  {
    id: "proofs",
    desc: "Preuves J+3 : captures de statistiques et résultats de la campagne.",
    hint: "Images (JPG, PNG, WEBP · max 10 Mo)",
    accept: "image/*",
    icon: "shield",
  },
];

const VO_LABEL: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "pill-muted" },
  generating: { label: "Génération…", cls: "pill-run" },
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
  const [dragFolder, setDragFolder] = useState<UploadFolder | "">("");

  const rawInput = useRef<HTMLInputElement>(null);
  const refsInput = useRef<HTMLInputElement>(null);
  const proofsInput = useRef<HTMLInputElement>(null);
  const inputRefs: Record<UploadFolder, React.RefObject<HTMLInputElement | null>> = { raw: rawInput, refs: refsInput, proofs: proofsInput };

  const load = useCallback(async () => {
    try {
      const res = await api.campaigns.get(id);
      setDetail(res);
      setForm((prev) => prev ?? briefToForm(res.campaign.brief));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Campagne introuvable.");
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

  const audioFiles = useMemo(
    () => (detail?.files || []).filter((f) => f.folder === "raw" && f.kind === "audio").map((f) => f.name),
    [detail],
  );
  const rawVideos = useMemo(() => (detail?.files || []).filter((f) => f.folder === "raw" && f.kind === "video"), [detail]);

  const onChange = (patch: Partial<BriefForm>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setDirty(true);
  };

  async function saveBrief(e?: React.FormEvent) {
    e?.preventDefault();
    if (!form || saving || !detail) return;
    if (form.name.trim().length < 2) {
      toast("Le nom de la campagne est trop court.", "error");
      return;
    }
    setSaving(true);
    try {
      await api.campaigns.update(id, formToBriefInput(form));
      toast("Brief enregistré dans le stockage privé.", "success");
      setDirty(false);
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Enregistrement impossible.", "error");
    }
    setSaving(false);
  }

  async function handleFiles(folder: UploadFolder, fileList: FileList | File[] | null) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setBusy(`upload-${folder}`);
    for (const file of files) {
      const key = `${folder}/${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const name = `${folder}/${file.name}`;
      setUploads((u) => [...u, { key, name, pct: 0 }]);
      try {
        await uploadCampaignFile(id, folder, file, (pct) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x))));
        setUploads((u) => u.filter((x) => x.key !== key));
        toast(`${name} ajouté à ${folder}/`, "success");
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
    if (!window.confirm(`Supprimer ${f.folder}/${f.name} de la campagne ?`)) return;
    setBusy(f.id);
    try {
      await api.campaigns.removeFile(id, f.id);
      toast(`${f.folder}/${f.name} supprimé.`, "success");
      await load();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Suppression impossible.", "error");
    }
    setBusy("");
  }

  async function generate() {
    if (!detail || generating) return;
    if (dirty) {
      toast("Enregistrez d'abord le brief avant de générer.", "error");
      return;
    }
    setGenerating(true);
    try {
      const res = await api.campaigns.generate(id);
      const detail = res.dispatch?.detail || "";
      const local = res.dispatch?.mode === "local" || (!res.dispatch?.mode && /local|Mac/i.test(detail));
      if (res.dispatch?.ok) void wakeLocalRunner();
      toast(
        res.dispatch?.ok
          ? local
            ? "Génération lancée ! Le rendu démarre sur votre Mac."
            : "Génération lancée ! Le moteur démarre le rendu."
          : detail
            ? `Génération en file : ${detail}`
            : "Génération en file : le moteur démarre au prochain passage du watchdog (toutes les 5 min).",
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
        `Supprimer la campagne « ${detail.campaign.name} », ses fichiers (stockage privé) et ses clips déjà générés ?`,
      )
    )
      return;
    setBusy("delete-campaign");
    try {
      await api.campaigns.remove(id);
      toast("Campagne supprimée (fichiers compris).", "success");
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
          <Icon name="alert" size={18} /> {error || "Campagne introuvable."}
          <Link to="/studio/campaigns" className="btn btn-soft btn-sm">
            Retour aux campagnes
          </Link>
        </div>
      </div>
    );
  }

  const c = detail.campaign;
  const st = VO_LABEL[c.status] || VO_LABEL.draft;
  const strict = form.strict;
  const noVo = form.strict || form.noVoiceover;

  return (
    <div className="page cf-page">
      <div className="page-head">
        <div>
          <Link to="/studio/campaigns" className="kicker kicker-link">
            ← Campagnes
          </Link>
          <h1 className="page-title">
            {c.name}{" "}
            <span className={`pill ${st.cls}`}>
              <i className="pill-dot" /> {st.label}
            </span>
          </h1>
          <p className="page-sub">
            Stockage privé du studio · La génération lit uniquement le brief et <code>raw/</code> de cette campagne
            (rien n'est publié dans le dépôt GitHub).
          </p>
        </div>
        <button type="button" className="btn btn-danger-ghost" onClick={removeCampaign} disabled={busy === "delete-campaign" || genActive}>
          <Icon name="trash" size={15} /> Supprimer la campagne
        </button>
      </div>

      {/* Génération */}
      <section className="card card-pad cf-gen">
        <div className="card-head">
          <span className={`step-badge ${noVo ? "ok" : ""}`}>
            <Icon name={noVo ? "shield" : "zap"} size={16} />
          </span>
          <div>
            <h2>Génération</h2>
            <p>
              {strict
                ? "Campagne stricte : aucun texte réécrit par IA (titres, accroches et légendes tirés mot pour mot de la transcription), aucune voix-off IA, aucun recadrage IA. Audio original du rush (ou musique d'ambiance si définie), sous-titres synchronisés sur l'audio source."
                : noVo
                  ? "Sans voix-off : aucun TTS ni voix-off IA. Audio original du rush (ou musique d'ambiance si définie), sous-titres synchronisés sur l'audio source."
                  : "Voix-off IA autorisée : elle lit l'accroche au début du clip quand la langue est prise en charge, sinon l'audio original est conservé."}
            </p>
          </div>
        </div>

        <div className="cf-badges">
          {strict && (
            <span className="cf-badge off">
              <Icon name="shield" size={13} /> Campagne stricte
            </span>
          )}
          <span className={`cf-badge ${noVo ? "off" : "on"}`}>
            <Icon name={noVo ? "shield" : "zap"} size={13} /> {noVo ? "Sans voix-off" : "Voix-off IA"}
          </span>
          <span className="cf-badge">
            <Icon name="sparkles" size={13} /> {engineLabel(form.engine)}
          </span>
          <span className={`cf-badge ${rawVideos.length ? "" : "warn"}`}>
            <Icon name="film" size={13} /> {rawVideos.length} rush(es) dans raw/
          </span>
          <span className="cf-badge">
            <Icon name="clock" size={13} /> Preuve J+3 : {c.brief.proofJ3.dueDate}
            {c.brief.proofJ3.done ? " ✓" : ""}
          </span>
          <span className="cf-badge">{form.sfx ? "SFX activés" : "Sans SFX"}</span>
          <span className="cf-badge">{form.cutSilences ? "Passages vides coupés" : "Coupe désactivée"}</span>
          {form.music.trim() && <span className="cf-badge">Musique : {form.music.trim()}</span>}
        </div>

        {generation && (
          <div className="cf-gen-state">
            {generation.status === "error" ? (
              <p className="proj-error">
                <Icon name="alert" size={15} /> {generation.error || "La génération a échoué."}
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
                  Suivre le projet de rendu →
                </Link>
              </>
            )}
          </div>
        )}

        {dirty && (
          <p className="cf-warn">
            <Icon name="alert" size={15} /> Brief modifié : enregistrez-le avant de lancer une génération.
          </p>
        )}

        <div className="cf-gen-actions">
          <button type="button" className="btn btn-primary" onClick={generate} disabled={generating || genActive || dirty || rawVideos.length === 0}>
            <Icon name="sparkles" size={16} />
            {generating ? "Lancement…" : genActive ? "Génération en cours…" : "Générer les clips"}
          </button>
          {rawVideos.length === 0 ? (
            <small className="field-hint">Déposez au moins une vidéo dans raw/ pour pouvoir générer.</small>
          ) : (
            <small className="field-hint">
              {form.clipCount} clip(s) max · {rawVideos.length} vidéo(s) dans raw/ · moteur {engineLabel(form.engine)}
            </small>
          )}
        </div>
      </section>

      <div className="cf-layout">
        <div className="cf-layout-main">
          {/* Fichiers : raw/, refs/, proofs/ */}
          {FOLDERS.map((folder) => {
            const files = detail.files.filter((f) => f.folder === folder.id);
            const folderUploads = uploads.filter((u) => u.name.startsWith(`${folder.id}/`));
            const uploading = busy === `upload-${folder.id}`;
            return (
              <section key={folder.id} className="card card-pad cf-folder">
                <div className="cf-folder-head">
                  <div>
                    <h2>
                      <Icon name={folder.icon} size={17} /> <code>{folder.id}/</code>{" "}
                      <span className="cf-count">stockage privé</span>
                    </h2>
                    <p>{folder.desc}</p>
                  </div>
                  <span className="cf-count">{files.length} fichier(s)</span>
                </div>

                <input
                  ref={inputRefs[folder.id]}
                  type="file"
                  multiple
                  accept={folder.accept}
                  className="sr-input"
                  onChange={(e) => {
                    handleFiles(folder.id, e.target.files);
                    e.target.value = "";
                  }}
                />
                <div
                  className={`dropzone cf-drop ${dragFolder === folder.id ? "over" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => inputRefs[folder.id].current?.click()}
                  onKeyDown={(e) => e.key === "Enter" && inputRefs[folder.id].current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragFolder(folder.id);
                  }}
                  onDragLeave={() => setDragFolder((f) => (f === folder.id ? "" : f))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragFolder("");
                    handleFiles(folder.id, e.dataTransfer.files);
                  }}
                >
                  <span className="dropzone-icon">
                    {uploading ? <Spinner size={20} /> : <Icon name="upload" size={22} />}
                  </span>
                  <div className="dropzone-file">
                    <b>{uploading ? "Envoi en cours…" : `Glissez vos fichiers dans ${folder.id}/ ou cliquez pour choisir`}</b>
                    <span>{folder.hint}</span>
                  </div>
                </div>

                {folderUploads.length > 0 && (
                  <div className="cf-uploads">
                    {folderUploads.map((u) => (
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

                {files.length > 0 && (
                  <ul className="cf-files">
                    {files.map((f) => (
                      <li key={f.id} className="cf-file">
                        {f.kind === "image" ? (
                          <a href={fileUrl(f)} target="_blank" rel="noreferrer" className="cf-thumb">
                            <img src={fileUrl(f)} alt={f.name} loading="lazy" />
                          </a>
                        ) : (
                          <span className="cf-file-ico">
                            <Icon name={f.kind === "video" ? "film" : f.kind === "audio" ? "bolt" : "folder"} size={17} />
                          </span>
                        )}
                        <div className="cf-file-main">
                          <b title={f.name}>{f.folder}/{f.name}</b>
                          <span>{formatBytes(f.size)} · {f.kind} · stockage privé (Cloudflare)</span>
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
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>

        {/* Brief.json éditable */}
        <aside className="cf-layout-side">
          <form className="card card-pad cf-brief" onSubmit={saveBrief}>
            <div className="card-head">
              <span className="step-badge">
                <Icon name="edit" size={15} />
              </span>
              <div>
                <h2>Brief de la campagne</h2>
                <p>
                  Enregistré dans le stockage privé du studio (base Cloudflare). Dernière mise à jour :{" "}
                  {timeAgo(c.updatedAt)}.
                </p>
              </div>
            </div>
            <BriefFields form={form} onChange={onChange} audioFiles={audioFiles} />
            <div className="cf-save">
              <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
                <Icon name="check" size={16} /> {saving ? "Enregistrement…" : "Enregistrer le brief"}
              </button>
              {dirty ? <small className="cf-warn">Modifications non enregistrées</small> : <small className="field-hint">brief.json à jour</small>}
            </div>
          </form>
        </aside>
      </div>
    </div>
  );
}
