import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, type ProjectDetail } from "../lib/api";
import { wakeLocalRunner } from "../lib/localRunner";
import { Icon, PlatformTag, StatusPill, StyleSwatch, formatBytes, formatDuration, timeAgo, useToast } from "../lib/ui";
import ClipCard from "../components/ClipCard";
import ClipModal from "../components/ClipModal";
import ScheduleModal from "../components/ScheduleModal";
import { ACTIVE_CLIP_STATUSES, engineShort, type Clip, type ClipWithProject } from "../shared/types";

const STEPS: { key: string; label: string; statuses: string[]; icon: string }[] = [
  { key: "prep", label: "Préparation", statuses: ["uploading", "queued", "claimed"], icon: "upload" },
  { key: "download", label: "Source", statuses: ["downloading"], icon: "download" },
  { key: "transcribe", label: "Transcription", statuses: ["transcribing"], icon: "sparkles" },
  { key: "analyze", label: "Analyse IA", statuses: ["analyzing"], icon: "bolt" },
  { key: "render", label: "Rendu vidéo", statuses: ["rendering"], icon: "film" },
  { key: "done", label: "Clips prêts", statuses: ["done"], icon: "check" },
];

export default function ProjectPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState("");
  const [selected, setSelected] = useState<ClipWithProject | null>(null);
  const [scheduling, setScheduling] = useState<ClipWithProject | null>(null);
  const [showAllTranscript, setShowAllTranscript] = useState(false);
  const reqSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++reqSeq.current;
    try {
      const res = await api.projects.get(id);
      if (seq !== reqSeq.current) return;
      setDetail(res);
      setError("");
    } catch (e) {
      if (seq !== reqSeq.current) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) {
        setNotFound(true);
      } else {
        setError(e instanceof ApiError ? e.message : "Impossible de charger le projet.");
      }
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setNotFound(false);
    load();
  }, [load]);

  const status = detail?.project.status;
  useEffect(() => {
    if (!status || !ACTIVE_CLIP_STATUSES.includes(status)) return;
    const t = window.setInterval(load, 3000);
    return () => window.clearInterval(t);
  }, [status, load]);

  const rawClips = detail?.clips || [];
  const clips = useMemo(
    () =>
      rawClips.map((c) => ({
        ...c,
        projectTitle: detail?.project.title,
        projectPlatform: detail?.project.platform,
      })) as ClipWithProject[],
    [rawClips, detail?.project.title, detail?.project.platform],
  );
  const readyClips = clips.filter((c) => !!c.videoUrl);
  const pendingCount = clips.length - readyClips.length;

  async function wakeEngine() {
    setBusy("wake");
    try {
      // Moteur local (Mac) d'abord : réveil immédiat via 127.0.0.1. Sinon, dispatch Worker.
      if (await wakeLocalRunner()) {
        toast("Moteur local réveillé : le rendu démarre sur ce Mac.", "success");
        load();
        return;
      }
      const res = await api.dispatch();
      toast(
        res.ok
          ? res.detail || "Moteur réveillé. Il démarre dans quelques secondes."
          : res.detail || "Le moteur démarrera au prochain passage du watchdog (toutes les 5 min).",
        res.ok ? "success" : "info",
      );
      load();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Impossible de réveiller le moteur.";
      toast(msg, "info");
    } finally {
      setBusy("");
    }
  }

  async function retry() {
    if (!detail) return;
    setBusy("retry");
    try {
      await api.projects.retry(detail.project.id);
      toast("Projet relancé.", "success");
      load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Relance impossible.", "error");
    } finally {
      setBusy("");
    }
  }

  async function removeProject() {
    if (!detail) return;
    if (!window.confirm(`Supprimer le projet « ${detail.project.title} » et ses clips ?`)) return;
    setBusy("delete");
    try {
      await api.projects.remove(detail.project.id);
      toast("Projet supprimé.", "success");
      navigate("/studio/projects");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Suppression impossible.", "error");
      setBusy("");
    }
  }

  function onClipUpdated(updated: Clip) {
    setDetail((prev) =>
      prev ? { ...prev, clips: prev.clips.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) } : prev,
    );
    setSelected((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
  }

  function onClipDeleted(clipId: string) {
    setDetail((prev) => (prev ? { ...prev, clips: prev.clips.filter((c) => c.id !== clipId) } : prev));
  }

  if (notFound) {
    return (
      <div className="page">
        <div className="empty">
          <span className="empty-icon"><Icon name="alert" size={30} /></span>
          <h2>Projet introuvable</h2>
          <p>Ce projet a peut-être été supprimé.</p>
          <Link to="/studio/projects" className="btn btn-primary">Retour aux projets</Link>
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="page">
        {error ? (
          <div className="alert alert-err"><Icon name="alert" size={16} /> {error}</div>
        ) : (
          <div className="card card-pad skeleton-card" />
        )}
      </div>
    );
  }

  const p = detail.project;
  const isActive = ACTIVE_CLIP_STATUSES.includes(p.status);
  const currentStep = Math.max(0, STEPS.findIndex((s) => s.statuses.includes(p.status)));
  const transcript = p.transcript || [];
  const transcriptShown = showAllTranscript ? transcript : transcript.slice(0, 120);

  return (
    <div className="page">
      <Link to="/studio/projects" className="back-link">
        <Icon name="arrow" size={15} className="flip-x" /> Tous les projets
      </Link>

      <div className="proj-detail-head card card-pad">
        <div className="proj-detail-main">
          <StyleSwatch styleId={p.style} size={54} />
          <div className="proj-detail-text">
            <div className="proj-detail-pills">
              <StatusPill status={p.status} />
              <PlatformTag platform={p.platform} />
              <span className="mini-tag">{engineShort(p.engine)}</span>
              <span className="mini-tag">{p.clipCount} clips · {p.minDur}–{p.maxDur} s</span>
            </div>
            <h1>{p.title}</h1>
            <p className="proj-detail-sub">
              {p.sourceType === "upload" ? (
                <><Icon name="upload" size={14} /> {p.fileName} ({formatBytes(p.fileSize)})</>
              ) : (
                <><Icon name="link" size={14} /> <span className="truncate">{p.sourceUrl}</span></>
              )}
              <span>· créé {timeAgo(p.createdAt)}</span>
            </p>
          </div>
        </div>
        <div className="proj-detail-actions">
          {p.status === "error" && (
            <button className="btn btn-primary btn-sm" onClick={retry} disabled={!!busy}>
              <Icon name="refresh" size={16} /> Réessayer
            </button>
          )}
          {isActive && (
            <button className="btn btn-outline btn-sm" onClick={wakeEngine} disabled={!!busy}>
              <Icon name="zap" size={16} /> Réveiller le moteur
            </button>
          )}
          <button className="btn btn-danger-ghost btn-sm" onClick={removeProject} disabled={!!busy}>
            <Icon name="trash" size={16} /> Supprimer
          </button>
        </div>
      </div>

      {p.status === "error" && (
        <div className="error-card card card-pad">
          <span className="error-icon"><Icon name="alert" size={22} /></span>
          <div>
            <h2>Le traitement s'est arrêté</h2>
            <p>{p.error || "Le moteur cloud a rencontré une erreur pendant le rendu."}</p>
            <div className="error-actions">
              <button className="btn btn-primary btn-sm" onClick={retry} disabled={!!busy}>
                <Icon name="refresh" size={16} /> Relancer le traitement
              </button>
              <Link to="/studio" className="btn btn-ghost btn-sm">Créer un nouveau projet</Link>
            </div>
          </div>
        </div>
      )}

      {isActive && (
        <section className="card card-pad pipeline-card">
          <div className="pipeline-top">
            <div>
              <span className="kicker">Traitement en cours</span>
              <h2>{p.stage || "Préparation…"}</h2>
            </div>
            <span className="pipeline-pct">{p.progress}%</span>
          </div>
          <div className="progress progress-lg">
            <i style={{ width: `${Math.max(3, p.progress)}%` }} />
          </div>
          <div className="stage-list">
            {STEPS.slice(0, 5).map((s, i) => {
              const state = i < currentStep ? "done" : i === currentStep ? "current" : "todo";
              return (
                <div key={s.key} className={`stage-item ${state}`}>
                  <span className="stage-icon">
                    <Icon name={state === "done" ? "check" : s.icon} size={17} />
                  </span>
                  <span className="stage-label">{s.label}</span>
                </div>
              );
            })}
          </div>
          <p className="pipeline-note">
            <Icon name="clock" size={14} />{" "}
            {p.status === "uploading"
              ? "Envoi de votre vidéo vers le cloud. Gardez cette page ouverte."
              : p.status === "queued"
                ? "Le moteur cloud se réveille automatiquement (watchdog toutes les 5 min, puis 2 à 4 min de démarrage GitHub). Le bouton « Réveiller le moteur » accélère le démarrage."
                : p.status === "rendering"
                  ? "Chaque clip est rendu en 1080×1920. Comptez environ 2 à 4 minutes par clip avec Remotion Motion 4K. Vous pouvez quitter la page : le traitement continue."
                  : "Le moteur cloud travaille. Vous pouvez quitter cette page : le traitement continue en arrière-plan."}
          </p>
        </section>
      )}

      {p.status === "done" && readyClips.length > 0 && (
        <div className="result-banner card card-pad">
          <span className="result-icon"><Icon name="check" size={20} /></span>
          <div>
            <h2>{readyClips.length} clip{readyClips.length > 1 ? "s" : ""} prêt{readyClips.length > 1 ? "s" : ""} à publier</h2>
            <p>Ouvrez un clip pour ajuster le titre et la légende, téléchargez le MP4 ou programmez la publication avec Postiz.</p>
          </div>
          <Link to="/studio/library" className="btn btn-outline btn-sm">Voir la bibliothèque</Link>
        </div>
      )}

      {(readyClips.length > 0 || pendingCount > 0) && (
        <section className="proj-clips">
          <div className="proj-clips-head">
            <h2>Clips du projet</h2>
            <span>{readyClips.length} prêt{readyClips.length > 1 ? "s" : ""}{pendingCount > 0 ? ` · ${pendingCount} en cours de rendu` : ""}</span>
          </div>
          {readyClips.length > 0 && (
            <div className="clip-grid">
              {readyClips.map((c) => (
                <ClipCard key={c.id} clip={c} onOpen={setSelected} onSchedule={setScheduling} />
              ))}
            </div>
          )}
          {pendingCount > 0 && p.status !== "done" && (
            <p className="pending-note">
              <Icon name="clock" size={15} /> {pendingCount} clip{pendingCount > 1 ? "s" : ""} en attente de rendu — la liste se met à jour automatiquement.
            </p>
          )}
        </section>
      )}

      {transcript.length > 0 && (
        <details className="card card-pad transcript-box">
          <summary>
            <span><Icon name="edit" size={16} /> Transcription complète</span>
            <small>{transcript.length} segments · {p.language === "auto" ? "langue détectée" : p.language}</small>
          </summary>
          <div className="transcript-list">
            {transcriptShown.map((u, i) => (
              <p key={i} className="transcript-line">
                <span className="ts">{formatDuration(u.s)}</span> {u.text}
              </p>
            ))}
          </div>
          {transcript.length > 120 && !showAllTranscript && (
            <button className="btn btn-ghost btn-sm" onClick={() => setShowAllTranscript(true)}>
              Afficher les {transcript.length - 120} segments suivants
            </button>
          )}
        </details>
      )}

      <ClipModal
        clip={selected}
        onClose={() => setSelected(null)}
        onUpdated={onClipUpdated}
        onSchedule={(c) => {
          setSelected(null);
          setScheduling(c);
        }}
        onDeleted={onClipDeleted}
      />
      <ScheduleModal
        clip={scheduling}
        onClose={() => setScheduling(null)}
        onScheduled={load}
      />
    </div>
  );
}
