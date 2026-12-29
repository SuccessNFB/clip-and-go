import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, timeAgo } from "../lib/ui";
import { STYLES, type Campaign } from "../shared/types";

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "pill-muted" },
  generating: { label: "Création…", cls: "pill-run" },
  done: { label: "Clips prêts", cls: "pill-ok" },
  error: { label: "Erreur", cls: "pill-err" },
};

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api.campaigns
      .list()
      .then((res) => setCampaigns(res.campaigns))
      .catch((e) => setError(e instanceof ApiError ? e.message : "Chargement impossible."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const hasActive = Boolean(campaigns?.some((c) => c.status === "generating"));
  useEffect(() => {
    if (!hasActive) return;
    const t = window.setInterval(load, 6000);
    return () => window.clearInterval(t);
  }, [hasActive, load]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Projets</span>
          <h1 className="page-title">Projets</h1>
          <p className="page-sub">
            Rangez vos vidéos, vos photos et votre brief dans un projet. Un clic sur « Créer les clips » génère le
            montage, l'habillage, les motion captions et le design, en un seul geste.
          </p>
        </div>
        <Link to="/studio/campaigns/new" className="btn btn-primary">
          <Icon name="plus" size={16} /> Nouveau projet
        </Link>
      </div>

      {error && (
        <div className="card card-pad cf-error">
          <Icon name="alert" size={18} /> {error}
        </div>
      )}

      {!campaigns && !error && (
        <div className="proj-grid">
          {[0, 1, 2].map((i) => (
            <div key={i} className="proj-card skeleton" />
          ))}
        </div>
      )}

      {campaigns && campaigns.length === 0 && (
        <div className="card card-pad cf-empty">
          <span className="dropzone-icon">
            <Icon name="layers" size={24} />
          </span>
          <h2>Créez votre premier projet</h2>
          <p>
            Un projet regroupe vos vidéos, vos photos et votre brief dans un espace privé. Déposez vos fichiers, puis
            cliquez sur « Créer les clips » : montage, habillage, motion captions et design sont générés automatiquement.
          </p>
          <Link to="/studio/campaigns/new" className="btn btn-primary">
            <Icon name="plus" size={16} /> Nouveau projet
          </Link>
        </div>
      )}

      {campaigns && campaigns.length > 0 && (
        <div className="proj-grid">
          {campaigns.map((c) => {
            const st = STATUS[c.status] || STATUS.draft;
            const brief = c.brief;
            const styleName = brief ? STYLES.find((s) => s.id === brief.style)?.name || brief.style : "";
            return (
              <Link key={c.id} to={`/studio/campaigns/${c.id}`} className="proj-card cf-card">
                <div className="proj-top">
                  <span className="proj-ico">
                    <Icon name="layers" size={18} />
                  </span>
                  <div className="proj-top-right">
                    <span className={`pill ${st.cls}`}>
                      <i className="pill-dot" /> {st.label}
                    </span>
                  </div>
                </div>
                <h2 className="proj-title">{c.name}</h2>
                {brief?.notes && <p className="cf-card-brief">{brief.notes.slice(0, 110)}{brief.notes.length > 110 ? "…" : ""}</p>}
                <div className="cf-badges">
                  {styleName && (
                    <span className="cf-badge">
                      <Icon name="sparkles" size={13} /> {styleName}
                    </span>
                  )}
                  {brief && <span className="cf-badge">{brief.clipCount} clip(s) max</span>}
                  {c.rawVideos ? (
                    <span className="cf-badge">
                      <Icon name="film" size={13} /> {c.rawVideos} vidéo(s)
                    </span>
                  ) : null}
                  {c.rawPhotos ? (
                    <span className="cf-badge">
                      <Icon name="image" size={13} /> {c.rawPhotos} photo(s)
                    </span>
                  ) : null}
                  {brief && !brief.music && <span className="cf-badge off">Sans musique · son TikTok</span>}
                </div>
                <div className="proj-meta">
                  <span>{c.filesCount ?? 0} fichier(s)</span>
                  {brief?.platform && <span>{brief.platform}</span>}
                </div>
                {c.status === "error" && c.error && <p className="proj-error">{c.error}</p>}
                <div className="proj-foot">
                  <span className="proj-date">{timeAgo(c.createdAt)}</span>
                  <span className="btn btn-soft btn-xs">
                    Ouvrir <Icon name="chevron" size={13} />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
