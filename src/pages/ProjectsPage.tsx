import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, PlatformTag, STATUS_LABELS, StatusPill, StyleSwatch, formatDuration, timeAgo, useToast } from "../lib/ui";
import type { Project } from "../shared/types";

const ACTIVE = ["uploading", "queued", "claimed", "downloading", "transcribing", "analyzing", "rendering"];

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const navigate = useNavigate();
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const res = await api.projects.list();
      setProjects(res.projects);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Impossible de charger les projets.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!projects || !projects.some((p) => ACTIVE.includes(p.status))) return;
    const t = window.setInterval(load, 4000);
    return () => window.clearInterval(t);
  }, [projects, load]);

  async function remove(p: Project) {
    if (busyId) return;
    if (!window.confirm(`Supprimer le projet « ${p.title} » et ses clips ? Cette action est définitive.`)) return;
    setBusyId(p.id);
    try {
      await api.projects.remove(p.id);
      setProjects((prev) => (prev || []).filter((x) => x.id !== p.id));
      toast("Projet supprimé.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Suppression impossible.", "error");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Projets</span>
          <h1 className="page-title">Vos projets</h1>
          <p className="page-sub">Suivez le traitement, ouvrez vos clips et relancez un rendu en un clic.</p>
        </div>
        <Link to="/studio" className="btn btn-primary">
          <Icon name="plus" size={17} /> Nouveau projet
        </Link>
      </div>

      {error && (
        <div className="alert alert-err">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      {projects === null ? (
        <div className="proj-grid">
          {[0, 1, 2].map((i) => (
            <div key={i} className="proj-card skeleton" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="folder" size={30} />
          </span>
          <h2>Aucun projet pour le moment</h2>
          <p>Collez un lien vidéo ou importez un fichier pour générer vos premiers clips.</p>
          <Link to="/studio" className="btn btn-primary">
            <Icon name="sparkles" size={17} /> Créer mon premier clip
          </Link>
        </div>
      ) : (
        <div className="proj-grid">
          {projects.map((p) => {
            const isActive = ACTIVE.includes(p.status);
            return (
              <article
                key={p.id}
                className={`proj-card ${isActive ? "is-active" : ""}`}
                onClick={() => navigate(`/studio/projects/${p.id}`)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && navigate(`/studio/projects/${p.id}`)}
              >
                <div className="proj-top">
                  <StyleSwatch styleId={p.style} size={42} />
                  <div className="proj-top-right">
                    <StatusPill status={p.status} />
                    <PlatformTag platform={p.platform} />
                  </div>
                </div>
                <h2 className="proj-title">{p.title}</h2>
                <div className="proj-meta">
                  <span>
                    <Icon name="film" size={14} /> {p.clipsCount ?? 0}/{p.clipCount} clips
                  </span>
                  <span>
                    <Icon name="clock" size={14} /> {p.durationSec ? formatDuration(p.durationSec) : "—"}
                  </span>
                  <span>
                    <Icon name="layers" size={14} /> {p.engine === "hyperframes" ? "HyperFrames" : "FFmpeg"}
                  </span>
                </div>
                {isActive ? (
                  <div className="proj-progress">
                    <div className="progress">
                      <i style={{ width: `${Math.max(3, p.progress)}%` }} />
                    </div>
                    <div className="proj-progress-row">
                      <span>{p.stage || STATUS_LABELS[p.status]}</span>
                      <b>{p.progress}%</b>
                    </div>
                  </div>
                ) : p.status === "error" ? (
                  <p className="proj-error">
                    <Icon name="alert" size={14} /> {p.error || "Le rendu a échoué."}
                  </p>
                ) : (
                  <p className="proj-done">
                    <Icon name="check" size={15} /> {p.clipsCount ?? 0} clip(s) prêt(s) à publier
                  </p>
                )}
                <div className="proj-foot">
                  <span className="proj-date">{timeAgo(p.createdAt)}</span>
                  <div className="proj-foot-actions">
                    <Link to={`/studio/projects/${p.id}`} className="btn btn-soft btn-xs" onClick={(e) => e.stopPropagation()}>
                      Ouvrir <Icon name="arrow" size={14} />
                    </Link>
                    <button
                      className="btn btn-danger-ghost btn-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        remove(p);
                      }}
                      disabled={busyId === p.id}
                      aria-label="Supprimer le projet"
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
