import React, { useEffect, useMemo, useState } from "react";
import type { Clip, ClipWithProject } from "../shared/types";
import { api, ApiError } from "../lib/api";
import { Icon, Modal, ScoreBadge, Spinner, copyText, formatDate, formatDuration, useToast } from "../lib/ui";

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
  onSchedule,
  onDeleted,
}: {
  clip: ClipWithProject | null;
  onClose: () => void;
  onUpdated: (clip: Clip) => void;
  onSchedule: (clip: ClipWithProject) => void;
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

  if (!clip) return null;

  const dirty =
    title !== clip.title ||
    hook !== (clip.hook || "") ||
    caption !== (clip.caption || "") ||
    description !== (clip.description || "") ||
    hashtags !== (clip.hashtags || []).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");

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
      <div className="clip-modal">
        <div className="cm-player">
          {clip.videoUrl ? (
            <video className="cm-video" src={clip.videoUrl} poster={clip.coverUrl || undefined} controls playsInline preload="metadata" />
          ) : (
            <div className="cm-novid">
              <Spinner size={22} />
              <span>Ce clip est encore en cours de rendu.</span>
            </div>
          )}
          <div className="cm-player-meta">
            <ScoreBadge score={clip.score} />
            <span>{clip.durationSec ? formatDuration(clip.durationSec) : `${Math.round(clip.endSec - clip.startSec)} s`}</span>
            {clip.width && clip.height ? <span>{clip.width}×{clip.height}</span> : null}
            {clip.renderEngine ? <span>Moteur : {clip.renderEngine === "hyperframes" ? "HyperFrames" : "FFmpeg"}</span> : null}
            {clip.sizeBytes ? <span>{(clip.sizeBytes / 1048576).toFixed(1)} Mo</span> : null}
          </div>
          <div className="cm-player-actions">
            {clip.videoUrl && (
              <a className="btn btn-primary btn-sm" href={clip.videoUrl} download target="_blank" rel="noreferrer">
                <Icon name="download" size={16} /> Télécharger le MP4
              </a>
            )}
            <button className="btn btn-outline btn-sm" onClick={() => onSchedule(clip)}>
              <Icon name="calendar" size={16} /> Programmer / Publier
            </button>
          </div>
        </div>

        <div className="cm-info">
          <div className="cm-head">
            <span className="kicker">Clip #{clip.idx + 1}</span>
            <h2>{clip.title}</h2>
            <p className="cm-sub">
              Extrait {formatDuration(clip.startSec)} → {formatDuration(clip.endSec)} · créé le {formatDate(new Date(clip.createdAt).toISOString())}
            </p>
          </div>

          {clip.scores && (
            <div className="cm-scores">
              <ScoreBar label="Accroche" value={clip.scores.hook ?? clip.score} />
              <ScoreBar label="Clarté" value={clip.scores.clarity} />
              <ScoreBar label="Émotion" value={clip.scores.emotion} />
              <ScoreBar label="Partage" value={clip.scores.share} />
            </div>
          )}

          {clip.reason && (
            <div className="cm-note">
              <Icon name="sparkles" size={15} />
              <div>
                <b>Pourquoi ce moment ?</b>
                <p>{clip.reason}</p>
              </div>
            </div>
          )}
          {clip.quote && <blockquote className="cm-quote">« {clip.quote} »</blockquote>}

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
              <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#astuce #business #podcast" />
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
    </Modal>
  );
}
