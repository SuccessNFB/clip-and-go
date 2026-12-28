import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, timeAgo } from "../lib/ui";
import type { Campaign } from "../shared/types";

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "pill-muted" },
  generating: { label: "Génération…", cls: "pill-run" },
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
          <span className="kicker">Studio · Campagnes</span>
          <h1 className="page-title">Campagnes</h1>
          <p className="page-sub">
            Chaque campagne est stockée dans l'espace <strong>privé</strong> du studio : son brief, ses dossiers{" "}
            <code>raw/</code>, <code>refs/</code>, <code>proofs/</code> et ses rendus. La génération ne lit que le brief et
            le dossier <code>raw/</code> de la campagne. Rien n'est publié dans le dépôt GitHub.
          </p>
        </div>
        <Link to="/studio/campaigns/new" className="btn btn-primary">
          <Icon name="plus" size={16} /> Nouvelle campagne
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
          <h2>Créez votre première campagne</h2>
          <p>
            Un nom, un brief (CPM, géo, tags, logo, interdictions, comptes, lien Drive, preuve J+3, option « Sans voix-off »)
            et l'espace privé de la campagne est créé avec son brief pré-rempli. Vous déposez ensuite vos images et vidéos
            dans <code>raw/</code>, <code>refs/</code> et <code>proofs/</code>, conservés hors du dépôt public.
          </p>
          <Link to="/studio/campaigns/new" className="btn btn-primary">
            <Icon name="plus" size={16} /> Nouvelle campagne
          </Link>
        </div>
      )}

      {campaigns && campaigns.length > 0 && (
        <div className="proj-grid">
          {campaigns.map((c) => {
            const st = STATUS[c.status] || STATUS.draft;
            const brief = c.brief;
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
                <code className="cf-path">privé · {c.slug}/</code>
                <div className="cf-badges">
                  {brief && (brief.strict === true || (brief.strict === undefined && brief.voiceover === false)) && (
                    <span className="cf-badge off">
                      <Icon name="shield" size={13} /> Campagne stricte
                    </span>
                  )}
                  {brief && (
                    <span className={`cf-badge ${brief.voiceover === false ? "off" : "on"}`}>
                      <Icon name={brief.voiceover === false ? "shield" : "zap"} size={13} />
                      {brief.voiceover === false ? "Sans voix-off" : "Voix-off IA"}
                    </span>
                  )}
                  {brief?.cpm != null && <span className="cf-badge">CPM {brief.cpm} €</span>}
                  {brief?.platform && <span className="cf-badge">{brief.platform}</span>}
                </div>
                <div className="proj-meta">
                  <span>{c.filesCount ?? 0} fichier(s)</span>
                  <span>{c.rawVideos ?? 0} rush(es) raw/</span>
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
