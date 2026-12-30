import React, { useEffect, useMemo, useState } from "react";
import { engineLabel, type Clip, type ClipWithProject } from "../shared/types";
import { api, ApiError } from "../lib/api";
import { Icon, Modal, ScoreBadge, Spinner, copyText, formatDate, formatDuration, useToast } from "../lib/ui";
import VideoPlayer from "./ui/video-player";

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

  useEffect(() => {
    if (clip) setShown(clip);
  }, [clip]);

  useEffect(() => {
    if (!clip) return;
    setTitle(clip.title);
    setHook(clip.hook || "");
    setCaption(clip.caption || "");
    setDescription(clip.description || "");
    setHashtags((clip.hashtags || []).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" "));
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
  const dirty = clip
    ? title !== clip.title ||
      hook !== (clip.hook || "") ||
      caption !== (clip.caption || "") ||
      description !== (clip.description || "") ||
      hashtags !== (clip.hashtags || []).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")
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
        title,
        hook,
        caption,
        description,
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
        <div className="clip-modal">
        <div className="cm-player">
          {data.videoUrl ? (
            <VideoPlayer src={data.videoUrl} poster={data.coverUrl || undefined} compact className="vp-clip" />
          ) : (
            <div className="cm-novid">
              <Spinner size={22} />
              <span>Ce clip est encore en cours de rendu.</span>
            </div>
          )}
          <div className="cm-player-meta">
            <ScoreBadge score={data.score} />
            <span>{data.durationSec ? formatDuration(data.durationSec) : `${Math.round(data.endSec - data.startSec)} s`}</span>
            {data.width && data.height ? <span>{data.width}×{data.height}</span> : null}
            {data.renderEngine ? <span>Moteur : {engineLabel(data.renderEngine)}</span> : null}
            {data.sizeBytes ? <span>{(data.sizeBytes / 1048576).toFixed(1)} Mo</span> : null}
          </div>
          <div className="cm-player-actions">
            {data.videoUrl && (
              <a className="btn btn-primary btn-sm" href={data.videoUrl} download target="_blank" rel="noreferrer">
                <Icon name="download" size={16} /> Télécharger le MP4
              </a>
            )}
          </div>
        </div>

        <div className="cm-info">
          <div className="cm-head">
            <span className="kicker">Clip #{data.idx + 1}</span>
            <h2>{data.title}</h2>
            <p className="cm-sub">
              Extrait {formatDuration(data.startSec)} → {formatDuration(data.endSec)} · créé le {formatDate(new Date(data.createdAt).toISOString())}
            </p>
          </div>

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
                <p>{data.reason}</p>
              </div>
            </div>
          )}
          {data.quote && <blockquote className="cm-quote">« {data.quote} »</blockquote>}

          <div className="cm-fields">
            <label className="field">
              <span>Titre / accroche</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={90} />
            </label>
            <label className="field">
              <span>Phrase d'accroche (hook)</span>
              <input value={hook} onChange={(e) => setHook(e.target.value)} maxLength={90} placeholder="La phrase qui arrête le scroll" />
            </label>
            <label className="field">
              <span>Légende à publier</span>
              <textarea rows={3} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={1200} />
            </label>
            <label className="field">
              <span>Hashtags (séparés par des espaces)</span>
              <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="Ajoute des hashtags" />
            </label>
            <label className="field">
              <span>Description interne</span>
              <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} />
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
        </div>
        </div>
      )}
    </Modal>
  );
}
