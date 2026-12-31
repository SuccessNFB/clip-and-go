import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, formatDuration, timeAgo, useToast } from "../lib/ui";
import AutomationPanel from "../components/AutomationPanel";
import { campaignEmptyThreshold, pickCampaignSessionId } from "../lib/campaignState";
import {
  PLATFORMS,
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
  return PLATFORMS.find((p) => p.id === id)?.label || "-";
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
      // Campagne terminée sans aucun clip : ne pas renvoyer vers une session vide.
      const emptyRetained = campaignEmptyThreshold({ status: campaign.status, totalClips: cClips.length });
      const sessionId = pickCampaignSessionId(
        campaign.generationId,
        projectsByCampaign.get(campaign.id) || [],
        (pid) => (clipsByProject.get(pid) || []).length,
        cClips.length,
      );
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
        value: totalDuration > 0 ? formatDuration(totalDuration) : "-",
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
        value: avgScore != null ? `${Math.round(avgScore)}` : "-",
        label: "Score moyen",
        hint: avgScore != null ? "potentiel viral /100" : "en attente de clips",
      },
      {
        icon: "globe",
        value: topPlatform ? platformLabel(topPlatform).replace("Instagram ", "") : "-",
        label: "Plateforme n°1",
        hint: topPlatform ? `${topCount} campagne${topCount > 1 ? "s" : ""}` : "aucune campagne",
      },
    ];
  }, [campaigns, clips, projects.length]);

  async function togglePause(id: string, paused: boolean) {
    setBusyId(`pause:${id}`);
    try {
      await api.campaigns.setPaused(id, paused);
      toast(paused ? "Campagne mise en pause." : "Campagne reprise.", "success");
      await load(true);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Pause impossible.", "error");
    } finally {
      setBusyId(null);
    }
  }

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

  const mainKpis = kpis.filter((k) => ["Campagnes", "Clips produits", "En cours", "Score moyen"].includes(k.label));

  return (
    <div className="page ax-page ax-projects">
      <header className="ax-hero">
        <div className="ax-hero-copy">
          <span className="ax-kicker">Studio / Projets</span>
          <h1 className="ax-title">Vos projets de clips</h1>
          <p className="ax-sub">
            Un projet garde ses vidéos, son brief et ses clips. Suivez le rendu, ouvrez la session pour voir les clips,
            ou relancez un montage avec un autre style.
          </p>
        </div>
        <div className="ax-hero-actions">
          <span className={`ax-live ${status?.runner.online ? "is-on" : "is-off"}`}>
            <i aria-hidden="true" /> {status?.runner.online ? "Rendu cloud actif" : "Moteur au repos"}
          </span>
          <Link to="/studio/campaigns/new" className="btn btn-primary">
            <Icon name="plus" size={16} /> Nouveau projet
          </Link>
        </div>
      </header>

      {error ? (
        <div className="alert alert-err" role="alert">
          <Icon name="alert" size={16} /> {error}
        </div>
      ) : null}

      <AutomationPanel state={autoState} onState={setAutoState} />

      <dl className="ax-stats" aria-label="Résumé des projets">
        {mainKpis.map((k) => (
          <div key={k.label} className="ax-stat">
            <dt>{k.label}</dt>
            <dd>{loading ? "…" : k.value}</dd>
            <small>{loading ? "Chargement" : k.hint}</small>
          </div>
        ))}
      </dl>

      {loading ? (
        <div className="ax-proj-list" aria-label="Chargement des projets">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ax-proj ax-proj-skeleton" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <section className="ax-empty">
          <span className="ax-empty-ico">
            <Icon name="projects" size={32} />
          </span>
          <h2>Pas encore de projet</h2>
          <p>Créez un projet, ajoutez vos vidéos et votre brief. Clipio sort les clips verticaux en 4K 2160×3840.</p>
          <div className="ax-hero-actions">
            <Link to="/studio/campaigns/new" className="btn btn-primary">
              <Icon name="plus" size={16} /> Nouveau projet
            </Link>
            <Link to="/studio" className="btn btn-soft">
              <Icon name="sparkles" size={16} /> Créer des clips depuis l'Accueil
            </Link>
          </div>
        </section>
      ) : (
        <div className="ax-proj-list">
          {rows.map(({ campaign: c, clips: cClips, duration, avgScore, emptyRetained, sessionId }) => {
            const brief = c.brief;
            const paused = brief?.paused === true;
            const st = paused ? { label: "En pause", cls: "pill-warn" } : emptyRetained ? STATUS_EMPTY : STATUS[c.status] || STATUS.draft;
            const gen = generations[c.id] || null;
            const generating = c.status === "generating" && !paused;
            const progress = Math.max(0, Math.min(100, Math.round(gen?.progress ?? (generating ? 0 : 100))));
            const stage = gen?.stage || (generating ? "Préparation du rendu…" : "");
            const statusTone = st.cls.includes("err")
              ? "is-err"
              : st.cls.includes("ok")
                ? "is-done"
                : st.cls.includes("run")
                  ? "is-run"
                  : st.cls.includes("warn")
                    ? "is-warn"
                    : "is-idle";
            return (
              <article key={c.id} className={`ax-proj ${generating ? "is-active" : ""}`}>
                <div className="ax-proj-head">
                  <span className={`ax-status ${statusTone}`}>
                    <i aria-hidden="true" /> {st.label}
                  </span>
                  <Link to={`/studio/campaigns/${c.id}`} className="ax-proj-title">
                    {c.name}
                  </Link>
                  <span className="ax-proj-time">
                    <Icon name="clock" size={13} /> {timeAgo(c.createdAt)}
                  </span>
                </div>

                {brief?.notes ? <p className="ax-proj-notes">{brief.notes}</p> : null}

                <div className="ax-proj-tags">
                  <span className="ax-tag">
                    <Icon name="calendar" size={12} /> {timeAgo(c.createdAt)}
                  </span>
                  {paused ? (
                    <span className="ax-tag">
                      <Icon name="pause" size={12} /> En pause
                    </span>
                  ) : null}
                </div>

                <div className="ax-proj-stats">
                  <div className="ax-proj-stat">
                    <b>{cClips.length}</b>
                    <span>clip{cClips.length > 1 ? "s" : ""}</span>
                  </div>
                  <div className="ax-proj-stat">
                    <b>{duration > 0 ? formatDuration(duration) : "-"}</b>
                    <span>durée</span>
                  </div>
                  <div className="ax-proj-stat">
                    <b>{avgScore != null ? Math.round(avgScore) : "-"}</b>
                    <span>score moyen</span>
                  </div>
                  <div className="ax-proj-stat">
                    <b>
                      {c.rawVideos ?? 0} / {c.filesCount ?? 0}
                    </b>
                    <span>vidéos / fichiers</span>
                  </div>
                </div>

                {generating ? (
                  <div className="ax-progress">
                    <div className="ax-progress-row">
                      <span>{stage}</span>
                      <b>{progress} %</b>
                    </div>
                    <div className="ax-progress-track">
                      <i style={{ width: `${Math.max(3, progress)}%` }} />
                    </div>
                  </div>
                ) : null}

                {emptyRetained ? (
                  <p className="ax-proj-alert">
                    <Icon name="alert" size={14} /> Aucun clip au-dessus du seuil qualité. Rien n'a été publié.
                  </p>
                ) : null}
                {c.status === "error" && c.error ? (
                  <p className="ax-proj-alert">
                    <Icon name="alert" size={14} /> {c.error}
                  </p>
                ) : null}

                <div className="ax-proj-actions">
                  <button
                    type="button"
                    className={`btn btn-xs ${paused ? "btn-primary" : "btn-soft"}`}
                    disabled={busyId === `pause:${c.id}`}
                    title={paused ? "Reprendre cette campagne" : "Mettre cette campagne en pause"}
                    onClick={() => void togglePause(c.id, !paused)}
                  >
                    <Icon name={paused ? "play" : "pause"} size={14} /> {paused ? "Reprendre" : "Pause"}
                  </button>
                  {(() => {
                    const active = Boolean(autoState?.campaigns.find((x) => x.id === c.id)?.active);
                    return (
                      <button
                        type="button"
                        className={`btn btn-xs ${active ? "btn-primary" : "btn-soft"}`}
                        disabled={busyId === `auto:${c.id}` || paused}
                        title={paused ? "Campagne en pause : reprenez-la pour l'agent automatique" : "Inclure ce projet dans l'agent automatique quotidien"}
                        onClick={() => toggleAuto(c.id, !active)}
                      >
                        <Icon name="clock" size={14} /> {active ? "Auto activé" : "Auto quotidien"}
                      </button>
                    );
                  })()}
                  <Link to={`/studio/campaigns/${c.id}/media`} className="btn btn-soft btn-xs">
                    <Icon name="folderOpen" size={14} /> Médiathèque
                  </Link>
                  <Link to={`/studio/campaigns/${c.id}`} className="btn btn-soft btn-xs">
                    <Icon name="edit" size={14} /> Ouvrir le projet
                  </Link>
                  {sessionId && !emptyRetained ? (
                    <Link to={`/studio/session/${sessionId}`} className="btn btn-primary btn-xs">
                      <Icon name="play" size={14} /> Voir la session
                    </Link>
                  ) : null}
                  {confirmId === c.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-danger btn-xs"
                        disabled={busyId === c.id}
                        onClick={() => removeCampaign(c.id)}
                      >
                        <Icon name="trash" size={14} /> {busyId === c.id ? "Suppression…" : "Confirmer la suppression"}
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
                    <button type="button" className="btn btn-danger-ghost btn-xs" onClick={() => setConfirmId(c.id)}>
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
