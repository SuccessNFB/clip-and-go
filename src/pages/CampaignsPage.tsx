import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, PlatformTag, formatDuration, timeAgo, useToast } from "../lib/ui";
import AutomationPanel from "../components/AutomationPanel";
import {
  PLATFORMS,
  STYLES,
  engineShort,
  type AutomationState,
  type Campaign,
  type CampaignGeneration,
  type ClipWithProject,
  type Project,
  type StatusInfo,
} from "../shared/types";
import "../library-projects.css";

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "pill-muted" },
  generating: { label: "Génération…", cls: "pill-run" },
  done: { label: "Clips prêts", cls: "pill-ok" },
  error: { label: "Erreur", cls: "pill-err" },
};

const STATUS_EMPTY = { label: "Aucun clip retenu", cls: "pill-warn" };

function clipDuration(c: ClipWithProject): number {
  if (c.durationSec && c.durationSec > 0) return c.durationSec;
  return Math.max(0, (c.endSec || 0) - (c.startSec || 0));
}

function platformLabel(id?: string | null): string {
  return PLATFORMS.find((p) => p.id === id)?.label || "—";
}

export default function CampaignsPage() {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [clips, setClips] = useState<ClipWithProject[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [generations, setGenerations] = useState<Record<string, CampaignGeneration | null>>({});
  const [autoState, setAutoState] = useState<AutomationState | null>(null);
  const [error, setError] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    try {
      const [cRes, clRes, pRes, st, auto] = await Promise.all([
        api.campaigns.list(),
        api.clips.list(),
        api.projects.list(),
        api.status().catch(() => null),
        api.automation.get().catch(() => null),
      ]);
      setCampaigns(cRes.campaigns);
      setClips(clRes.clips);
      setProjects(pRes.projects);
      setStatus(st);
      if (auto) setAutoState(auto);
      setError("");

      const active = cRes.campaigns.filter((c) => c.status === "generating" && c.generationId);
      if (active.length) {
        const entries = await Promise.all(
          active.map(async (c) => {
            try {
              const detail = await api.campaigns.get(c.id);
              return [c.id, detail.generation] as const;
            } catch {
              return [c.id, null] as const;
            }
          }),
        );
        setGenerations((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      }
    } catch (e) {
      if (!silent) setError(e instanceof ApiError ? e.message : "Chargement impossible.");
      setCampaigns((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const hasActive = Boolean(campaigns?.some((c) => c.status === "generating"));
  useEffect(() => {
    if (!hasActive) return;
    const t = window.setInterval(() => load(true), 6000);
    return () => window.clearInterval(t);
  }, [hasActive, load]);

  // Index : projets de chaque campagne et clips par projet.
  const { projectsByCampaign, clipsByProject } = useMemo(() => {
    const pbc = new Map<string, Project[]>();
    for (const p of projects) {
      if (!p.campaignId) continue;
      const list = pbc.get(p.campaignId) || [];
      list.push(p);
      pbc.set(p.campaignId, list);
    }
    const cbp = new Map<string, ClipWithProject[]>();
    for (const c of clips) {
      const list = cbp.get(c.projectId) || [];
      list.push(c);
      cbp.set(c.projectId, list);
    }
    return { projectsByCampaign: pbc, clipsByProject: cbp };
  }, [projects, clips]);

  const rows = useMemo(() => {
    const list = campaigns || [];
    return list.map((campaign) => {
      const projIds = new Set((projectsByCampaign.get(campaign.id) || []).map((p) => p.id));
      if (campaign.generationId) projIds.add(campaign.generationId);
      const cClips: ClipWithProject[] = [];
      for (const pid of projIds) {
        const arr = clipsByProject.get(pid);
        if (arr) cClips.push(...arr);
      }
      cClips.sort((a, b) => b.createdAt - a.createdAt);
      const duration = cClips.reduce((sum, c) => sum + clipDuration(c), 0);
      const avgScore = cClips.length ? cClips.reduce((sum, c) => sum + (c.score || 0), 0) / cClips.length : null;
      // Dernière génération terminée sans aucun clip : ne pas renvoyer vers une session vide.
      const emptyRetained = campaign.status === "done" && cClips.length === 0;
      let sessionId: string | null = campaign.generationId || null;
      const latestClips = campaign.generationId ? clipsByProject.get(campaign.generationId) || [] : [];
      if (campaign.generationId && !latestClips.length && cClips.length > 0) {
        const withClips = (projectsByCampaign.get(campaign.id) || [])
          .filter((p) => (clipsByProject.get(p.id) || []).length > 0)
          .sort((a, b) => b.createdAt - a.createdAt);
        sessionId = withClips[0]?.id || sessionId;
      }
      return { campaign, clips: cClips, duration, avgScore, emptyRetained, sessionId };
    });
  }, [campaigns, projectsByCampaign, clipsByProject]);

  const kpis = useMemo(() => {
    const totalClips = clips.length;
    const totalDuration = clips.reduce((sum, c) => sum + clipDuration(c), 0);
    const active = (campaigns || []).filter((c) => c.status === "generating").length;
    const avgScore = totalClips ? clips.reduce((sum, c) => sum + (c.score || 0), 0) / totalClips : null;
    const platformCounts = new Map<string, number>();
    for (const c of campaigns || []) {
      const p = c.brief?.platform;
      if (p) platformCounts.set(p, (platformCounts.get(p) || 0) + 1);
    }
    let topPlatform: string | null = null;
    let topCount = 0;
    for (const [p, n] of platformCounts) {
      if (n > topCount) {
        topPlatform = p;
        topCount = n;
      }
    }
    return [
      {
        icon: "layers",
        value: String((campaigns || []).length),
        label: "Campagnes",
        hint: `${projects.length} projet${projects.length > 1 ? "s" : ""} au total`,
      },
      {
        icon: "film",
        value: String(totalClips),
        label: "Clips produits",
        hint: totalClips ? "prêts à publier" : "aucun clip pour l'instant",
      },
      {
        icon: "clock",
        value: totalDuration > 0 ? formatDuration(totalDuration) : "—",
        label: "Durée de clips",
        hint: "contenu vertical cumulé",
      },
      {
        icon: "zap",
        value: String(active),
        label: "En cours",
        hint: active ? "rendu 4K en cours" : "file vide",
      },
      {
        icon: "bolt",
        value: avgScore != null ? `${Math.round(avgScore)}` : "—",
        label: "Score moyen",
        hint: avgScore != null ? "potentiel viral /100" : "en attente de clips",
      },
      {
        icon: "globe",
        value: topPlatform ? platformLabel(topPlatform).replace("Instagram ", "") : "—",
        label: "Plateforme n°1",
        hint: topPlatform ? `${topCount} campagne${topCount > 1 ? "s" : ""}` : "aucune campagne",
      },
    ];
  }, [campaigns, clips, projects.length]);

  async function toggleAuto(id: string, active: boolean) {
    setBusyId(`auto:${id}`);
    try {
      const res = await api.automation.setCampaign(id, active);
      setAutoState(res.state);
      toast(active ? "Campagne ajoutée à l'agent automatique." : "Campagne retirée de l'agent automatique.", "success");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Modification impossible.", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function removeCampaign(id: string) {
    setBusyId(id);
    try {
      await api.campaigns.remove(id);
      toast("Campagne supprimée.", "success");
      setConfirmId(null);
      await load(true);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Suppression impossible.", "error");
    } finally {
      setBusyId(null);
    }
  }

  const loading = campaigns === null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Projets</span>
          <h1 className="page-title">Projets</h1>
          <p className="page-sub">
            Le tableau de bord de vos campagnes : clips produits, durée, score moyen et avancement du rendu, projet par
            projet.
          </p>
        </div>
        <div className="libx-empty-actions">
          {status?.runner.online && (
            <span className="dashx-runner on">
              <i className="pill-dot" /> Rendu cloud actif
            </span>
          )}
          <Link to="/studio/campaigns/new" className="btn btn-primary">
            <Icon name="plus" size={16} /> Nouvelle campagne
          </Link>
        </div>
      </div>

      {error && (
        <div className="alert alert-err">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      <AutomationPanel state={autoState} onState={setAutoState} />

      <div className="dashx-kpis">
        {kpis.map((k) => (
          <div key={k.label} className="dashx-kpi">
            <span className="dashx-kpi-ico">
              <Icon name={k.icon} size={17} />
            </span>
            <span className="dashx-kpi-val">{loading ? "…" : k.value}</span>
            <span className="dashx-kpi-lbl">{k.label}</span>
            <span className="dashx-kpi-hint" title={k.hint}>
              {loading ? "Chargement" : k.hint}
            </span>
          </div>
        ))}
      </div>

      {loading && (
        <div className="dashx-list">
          {[0, 1, 2].map((i) => (
            <div key={i} className="dashx-row skeleton" style={{ minHeight: 128 }} />
          ))}
        </div>
      )}

      {!loading && rows.length === 0 && (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="layers" size={28} />
          </span>
          <h2>Créez votre première campagne</h2>
          <p>
            Une campagne regroupe vos vidéos, vos photos, vos références et votre brief dans un espace privé. Clipio lit
            le brief, regarde les rushs et produit les clips en 4K.
          </p>
          <div className="libx-empty-actions">
            <Link to="/studio/campaigns/new" className="btn btn-primary">
              <Icon name="plus" size={16} /> Nouvelle campagne
            </Link>
            <Link to="/studio" className="btn btn-soft">
              <Icon name="sparkles" size={16} /> Créer des clips depuis l'Accueil
            </Link>
          </div>
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div className="dashx-list">
          {rows.map(({ campaign: c, clips: cClips, duration, avgScore, emptyRetained, sessionId }) => {
            const st = emptyRetained ? STATUS_EMPTY : STATUS[c.status] || STATUS.draft;
            const brief = c.brief;
            const style = brief ? STYLES.find((s) => s.id === brief.style) : undefined;
            const gen = generations[c.id] || null;
            const generating = c.status === "generating";
            const progress = Math.max(0, Math.min(100, Math.round(gen?.progress ?? (generating ? 0 : 100))));
            const stage = gen?.stage || (generating ? "Préparation du rendu…" : "");
            return (
              <article key={c.id} className={`dashx-row ${generating ? "is-active" : ""}`}>
                <div className="dashx-main">
                  <div className="dashx-top">
                    <span className={`pill ${st.cls}`}>
                      <i className="pill-dot" /> {st.label}
                    </span>
                    <Link to={`/studio/campaigns/${c.id}`} className="dashx-name">
                      {c.name}
                    </Link>
                  </div>
                  {brief?.notes && <p className="dashx-notes">{brief.notes}</p>}
                  <div className="dashx-tags">
                    {style && (
                      <span className="dashx-tag">
                        <i className="dashx-tag-dot" style={{ background: style.accent }} /> {style.name}
                      </span>
                    )}
                    {brief?.platform && (
                      <span className="dashx-tag">
                        <PlatformTag platform={brief.platform} />
                      </span>
                    )}
                    {brief?.engine && (
                      <span className="dashx-tag">
                        <Icon name="sparkles" size={12} /> {engineShort(brief.engine)}
                      </span>
                    )}
                    <span className="dashx-tag">
                      <Icon name="calendar" size={12} /> {timeAgo(c.createdAt)}
                    </span>
                  </div>
                </div>

                <div className="dashx-metrics">
                  <div className="dashx-metric">
                    <b>{cClips.length}</b>
                    <span>Clip{cClips.length > 1 ? "s" : ""} produit{cClips.length > 1 ? "s" : ""}</span>
                  </div>
                  <div className="dashx-metric">
                    <b>{duration > 0 ? formatDuration(duration) : "—"}</b>
                    <span>Durée totale</span>
                  </div>
                  <div className="dashx-metric">
                    <b>{avgScore != null ? `${Math.round(avgScore)}/100` : "—"}</b>
                    <span>Score moyen</span>
                  </div>
                  <div className="dashx-metric">
                    <b>
                      {c.rawVideos ?? 0} vidéo{(c.rawVideos ?? 0) > 1 ? "s" : ""} · {c.filesCount ?? 0} fichier
                      {(c.filesCount ?? 0) > 1 ? "s" : ""}
                    </b>
                    <span>Médias du brief</span>
                  </div>

                  {generating && (
                    <div className="dashx-progress">
                      <div className="dashx-progress-row">
                        <span>{stage}</span>
                        <b>{progress} %</b>
                      </div>
                      <div className="progress">
                        <i style={{ width: `${Math.max(3, progress)}%` }} />
                      </div>
                    </div>
                  )}

                  {emptyRetained && (
                    <p className="dashx-error dashx-threshold" style={{ gridColumn: "1 / -1" }}>
                      <Icon name="alert" size={14} /> Aucun clip au-dessus du seuil qualité — rien n'est publié.
                    </p>
                  )}

                  {c.status === "error" && c.error && (
                    <p className="dashx-error" style={{ gridColumn: "1 / -1" }}>
                      <Icon name="alert" size={14} /> {c.error}
                    </p>
                  )}
                </div>

                <div className="dashx-actions">
                  {(() => {
                    const active = Boolean(autoState?.campaigns.find((x) => x.id === c.id)?.active);
                    return (
                      <button
                        type="button"
                        className={`btn btn-xs ${active ? "btn-primary" : "btn-soft"}`}
                        disabled={busyId === `auto:${c.id}`}
                        title="Inclure cette campagne dans l'agent automatique quotidien"
                        onClick={() => toggleAuto(c.id, !active)}
                      >
                        <Icon name="clock" size={14} /> {active ? "Auto activé" : "Auto quotidien"}
                      </button>
                    );
                  })()}
                  <Link to={`/studio/campaigns/${c.id}`} className="btn btn-soft btn-xs">
                    <Icon name="edit" size={14} /> Ouvrir
                  </Link>
                  {sessionId && !emptyRetained && (
                    <Link to={`/studio/session/${sessionId}`} className="btn btn-primary btn-xs">
                      <Icon name="play" size={14} /> Session
                    </Link>
                  )}
                  {confirmId === c.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-danger btn-xs"
                        disabled={busyId === c.id}
                        onClick={() => removeCampaign(c.id)}
                      >
                        <Icon name="trash" size={14} /> {busyId === c.id ? "Suppression…" : "Confirmer"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={busyId === c.id}
                        onClick={() => setConfirmId(null)}
                      >
                        Annuler
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-xs"
                      onClick={() => setConfirmId(c.id)}
                    >
                      <Icon name="trash" size={14} /> Supprimer
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
