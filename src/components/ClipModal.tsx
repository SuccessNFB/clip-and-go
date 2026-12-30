import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { engineLabel, type Clip, type ClipWithProject, type Project, type ProjectAssembly } from "../shared/types";
import { api, ApiError } from "../lib/api";
import { Icon, Modal, ScoreBadge, Spinner, copyText, formatDate, formatDuration, useToast } from "../lib/ui";
import { capitalizeCopy } from "../lib/copyText";
import VideoPlayer from "./ui/video-player";
import ClipTimeline from "./ClipTimeline";
import AgentWorkflow from "./AgentWorkflow";
import ClipioPanel from "./ClipioPanel";
import "./clip-workspace.css";

function ScoreBar({ label, value }: { label: string; value?: number }) {
  const v = Math.max(0, Math.min(100, Math.round(value ?? 0)));
  return (
    <div className="score-row">
      <span>{label}</span>
      <div className="score-track">
        <i style={{ width: `${v}%` }} />
      </div>
      <b>{v}</b>
    </div>
  );
}

function clean(value: string | null | undefined): string {
  return capitalizeCopy(value || "");
}

function hashtagLine(tags: string[] | undefined): string {
  return (tags || []).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
}

export default function ClipModal({
  clip,
  onClose,
  onUpdated,
  onDeleted,
}: {
  clip: ClipWithProject | null;
  onClose: () => void;
  onUpdated: (clip: Clip) => void;
  onDeleted: (id: string) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [hook, setHook] = useState("");
  const [caption, setCaption] = useState("");
  const [description, setDescription] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [error, setError] = useState("");
  // Dernier clip affiché : garde le contenu pendant la sortie animée de la modale.
  const [shown, setShown] = useState<ClipWithProject | null>(clip);
  // Bande de montage + workflow du projet : chargés une fois par projet, puis gardés en cache.
  const [assembly, setAssembly] = useState<ProjectAssembly | null>(null);
  const [assemblyLoaded, setAssemblyLoaded] = useState(false);
  const [projectDetail, setProjectDetail] = useState<{ project: Project | null; clips: Clip[] } | null>(null);
  const cacheRef = useRef<Map<string, { project: Project | null; clips: Clip[]; assembly: ProjectAssembly | null }>>(new Map());

  // Lecture synchronisée avec la bande de montage.
  const [playhead, setPlayhead] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ pct: number; id: number } | null>(null);
  const seekIdRef = useRef(0);
  const handleProgress = useCallback((pct: number) => {
    setPlayhead(Math.max(0, Math.min(1, (Number.isFinite(pct) ? pct : 0) / 100)));
  }, []);
  const seekFraction = useCallback((fraction: number) => {
    const f = Math.max(0, Math.min(1, fraction));
    setPlayhead(f);
    seekIdRef.current += 1;
    setSeekRequest({ pct: f * 100, id: seekIdRef.current });
  }, []);

  useEffect(() => {
    if (clip) setShown(clip);
  }, [clip]);

  useEffect(() => {
    setPlayhead(0);
    setSeekRequest(null);
  }, [clip?.id]);

  const openProjectId = clip?.projectId || "";
  useEffect(() => {
    if (!openProjectId) return;
    let dead = false;
    const cached = cacheRef.current.get(openProjectId);
    if (cached) {
      setProjectDetail({ project: cached.project, clips: cached.clips });
      setAssembly(cached.assembly);
      setAssemblyLoaded(true);
      return;
    }
    setProjectDetail(null);
    setAssembly(null);
    setAssemblyLoaded(false);
    (async () => {
      const [p, a] = await Promise.allSettled([api.projects.get(openProjectId), api.projects.assembly(openProjectId)]);
      if (dead) return;
      const pd = p.status === "fulfilled" ? { project: p.value.project, clips: p.value.clips } : null;
      const asm = a.status === "fulfilled" ? a.value.assembly : null;
      if (pd) setProjectDetail(pd);
      if (asm) setAssembly(asm);
      setAssemblyLoaded(true);
      if (pd || asm) {
        cacheRef.current.set(openProjectId, { project: pd?.project || null, clips: pd?.clips || [], assembly: asm });
      }
    })();
    return () => {
      dead = true;
    };
  }, [openProjectId]);

  useEffect(() => {
    if (!clip) return;
    setTitle(clean(clip.title));
    setHook(clean(clip.hook));
    setCaption(clean(clip.caption));
    setDescription(clean(clip.description));
    setHashtags(hashtagLine(clip.hashtags));
    setError("");
    setConfirmDel(false);
    setDeleting(false);
  }, [clip]);

  const fullCaption = useMemo(() => {
    const tags = hashtags
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith("#") ? t : `#${t}`))
      .join(" ");
    return [caption.trim(), tags].filter(Boolean).join("\n\n");
  }, [caption, hashtags]);

  const data = clip ?? shown;
  const clipAssembly = useMemo(
    () => (data && assembly ? assembly.clips.find((c) => c.idx === data.idx) || null : null),
    [assembly, data],
  );
  const workflowClips = projectDetail?.clips?.length ? projectDetail.clips : data ? [data] : [];

  // Clipio a modifié un champ, refait le copy… : on met à jour la bibliothèque et le workflow.
  function handleClipUpdated(updated: Clip) {
    if (!clip) return;
    onUpdated(updated);
    setProjectDetail((cur) => {
      if (!cur) return cur;
      const nextClips = cur.clips.map((c) => (c.id === updated.id ? { ...c, ...updated } : c));
      const cached = cacheRef.current.get(clip.projectId);
      if (cached) cacheRef.current.set(clip.projectId, { ...cached, clips: nextClips });
      return { ...cur, clips: nextClips };
    });
  }

  const dirty = clip
    ? title !== clean(clip.title) ||
      hook !== clean(clip.hook) ||
      caption !== clean(clip.caption) ||
      description !== clean(clip.description) ||
      hashtags !== hashtagLine(clip.hashtags)
    : false;

  async function save() {
    if (!clip) return;
    if (!title.trim()) {
      setError("Le titre ne peut pas être vide.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await api.clips.patch(clip.id, {
        title: clean(title.trim()),
        hook: clean(hook.trim()),
        caption: clean(caption.trim()),
        description: clean(description.trim()),
        hashtags: hashtags.split(/\s+/).filter(Boolean),
      });
      onUpdated({ ...clip, ...res.clip });
      toast("Clip enregistré.", "success");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Enregistrement impossible.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!clip) return;
    setDeleting(true);
    try {
      await api.clips.remove(clip.id);
      toast("Clip supprimé de la bibliothèque.", "success");
      onDeleted(clip.id);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Suppression impossible.");
      setDeleting(false);
    }
  }

  async function copy() {
    const ok = await copyText(fullCaption);
    toast(ok ? "Légende copiée dans le presse-papiers." : "Copie impossible sur ce navigateur.", ok ? "success" : "error");
  }

  return (
    <Modal open={!!clip} onClose={onClose} wide>
      {data && (
        <div className="ce">
          <header className="ce-head">
            <div className="ce-head-main">
              <span className="kicker">Clip #{data.idx + 1}</span>
              <h2>{clean(data.title)}</h2>
              <p className="cm-sub">
                Extrait {formatDuration(data.startSec)} → {formatDuration(data.endSec)} · créé le{" "}
                {formatDate(new Date(data.createdAt).toISOString())}
              </p>
            </div>
            <div className="ce-head-meta">
              <ScoreBadge score={data.score} />
              <span>{data.durationSec ? formatDuration(data.durationSec) : `${Math.round(data.endSec - data.startSec)} s`}</span>
              {data.width && data.height ? (
                <span>
                  {data.width}×{data.height}
                </span>
              ) : null}
            </div>
          </header>

          <div className="ce-layout">
            <aside className="ce-side" aria-label="Assistant Clipio">
              <ClipioPanel clip={data} onUpdated={handleClipUpdated} className="ce-clipio" />
            </aside>

            <div className="ce-main">
              <section className="ce-stage" aria-label="Aperçu du clip">
                <div className="ce-preview">
                  {data.videoUrl ? (
                    <VideoPlayer
                      key={data.id}
                      src={data.videoUrl}
                      poster={data.coverUrl || undefined}
                      compact
                      className="vp-clip"
                      onProgress={handleProgress}
                      seekRequest={seekRequest}
                    />
                  ) : (
                    <div className="cm-novid">
                      <Spinner size={22} />
                      <span>Ce clip est encore en cours de rendu.</span>
                    </div>
                  )}
                </div>
                <div className="ce-stage-bar">
                  <div className="cm-player-meta">
                    {data.renderEngine ? <span>Moteur : {engineLabel(data.renderEngine)}</span> : null}
                    {data.sizeBytes ? <span>{(data.sizeBytes / 1048576).toFixed(1)} Mo</span> : null}
                  </div>
                  {data.videoUrl && (
                    <a className="btn btn-primary btn-sm" href={data.videoUrl} download target="_blank" rel="noreferrer">
                      <Icon name="download" size={16} /> Télécharger le MP4
                    </a>
                  )}
                </div>
              </section>

              <ClipTimeline
                clip={data}
                assembly={clipAssembly}
                loading={!!openProjectId && !assemblyLoaded}
                compact
                playhead={data.videoUrl ? playhead : null}
                onSeek={data.videoUrl ? seekFraction : undefined}
              />

              <section className="ce-copy" aria-label="Textes du clip">
                <header className="ce-section-head">
                  <h3>Textes à publier</h3>
                  <p>Titre, accroche et légende : retouche ici puis enregistre.</p>
                </header>
                <div className="ce-fields">
                  <label className="field">
                    <span>Titre</span>
                    <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={90} />
                  </label>
                  <label className="field">
                    <span>Accroche (hook)</span>
                    <input
                      value={hook}
                      onChange={(e) => setHook(e.target.value)}
                      maxLength={90}
                      placeholder="La phrase qui arrête le scroll"
                    />
                  </label>
                  <label className="field ce-span2">
                    <span>Légende à publier</span>
                    <textarea rows={4} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={1200} />
                  </label>
                  <label className="field">
                    <span>Hashtags</span>
                    <input
                      value={hashtags}
                      onChange={(e) => setHashtags(e.target.value)}
                      placeholder="#hashtag1 #hashtag2"
                      aria-describedby="ce-hashtags-hint"
                    />
                    <small id="ce-hashtags-hint" className="field-hint">
                      Séparés par des espaces.
                    </small>
                  </label>
                  <label className="field">
                    <span>Description interne</span>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      maxLength={400}
                    />
                  </label>
                </div>

                {error && (
                  <div className="alert alert-err">
                    <Icon name="alert" size={16} /> {error}
                  </div>
                )}

                <div className="cm-footer">
                  <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || !dirty}>
                    {saving ? <Spinner size={15} /> : <Icon name="check" size={16} />} {dirty ? "Enregistrer" : "Enregistré"}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={copy}>
                    <Icon name="copy" size={16} /> Copier la légende
                  </button>
                  <div className="cm-spacer" />
                  {!confirmDel ? (
                    <button className="btn btn-danger-ghost btn-sm" onClick={() => setConfirmDel(true)}>
                      <Icon name="trash" size={16} /> Supprimer
                    </button>
                  ) : (
                    <button className="btn btn-danger btn-sm" onClick={remove} disabled={deleting}>
                      {deleting ? <Spinner size={15} /> : <Icon name="trash" size={16} />} Confirmer
                    </button>
                  )}
                </div>
              </section>

              <details className="ce-details">
                <summary>
                  <span className="ce-details-title">
                    <Icon name="sparkles" size={15} /> Analyse et workflow
                  </span>
                  <small>Score, raison du choix, étapes de Clipio</small>
                </summary>
                <div className="ce-details-body">
                  {data.scores && (
                    <div className="cm-scores">
                      <ScoreBar label="Accroche" value={data.scores.hook ?? data.score} />
                      <ScoreBar label="Clarté" value={data.scores.clarity} />
                      <ScoreBar label="Émotion" value={data.scores.emotion} />
                      <ScoreBar label="Partage" value={data.scores.share} />
                    </div>
                  )}
                  {data.reason && (
                    <div className="cm-note">
                      <Icon name="sparkles" size={15} />
                      <div>
                        <b>Pourquoi ce moment ?</b>
                        <p>{clean(data.reason)}</p>
                      </div>
                    </div>
                  )}
                  {data.quote && <blockquote className="cm-quote">« {clean(data.quote)} »</blockquote>}
                  <AgentWorkflow
                    project={projectDetail?.project || null}
                    clips={workflowClips}
                    assembly={assembly}
                    compact
                  />
                </div>
              </details>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
