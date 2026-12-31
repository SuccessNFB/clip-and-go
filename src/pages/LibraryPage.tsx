import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, StyleSwatch, formatDuration, timeAgo } from "../lib/ui";
import ClipCard from "../components/ClipCard";
import ClipModal from "../components/ClipModal";
import {
  STYLES,
  type Campaign,
  type Clip,
  type ClipWithProject,
  type PlatformId,
  type Project,
  type StyleId,
} from "../shared/types";
import "../library-projects.css";

const PLATFORM_FILTERS: { id: "all" | PlatformId; label: string }[] = [
  { id: "all", label: "Tous" },
  { id: "tiktok", label: "TikTok" },
  { id: "reels", label: "Reels" },
  { id: "shorts", label: "Shorts" },
];

interface ClipGroup {
  key: string;
  name: string;
  campaign: Campaign | null;
  styleId?: StyleId;
  platform?: PlatformId;
  createdAt: number;
  clips: ClipWithProject[];
}

function clipDuration(c: ClipWithProject): number {
  if (c.durationSec && c.durationSec > 0) return c.durationSec;
  return Math.max(0, (c.endSec || 0) - (c.startSec || 0));
}

export default function LibraryPage() {
  const [clips, setClips] = useState<ClipWithProject[] | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<"all" | PlatformId>("all");
  const [campaignFilter, setCampaignFilter] = useState("all");
  const [sort, setSort] = useState<"recent" | "score">("recent");
  const [selected, setSelected] = useState<ClipWithProject | null>(null);

  const load = useCallback(async () => {
    try {
      const [clipsRes, campaignsRes, projectsRes] = await Promise.all([
        api.clips.list(),
        api.campaigns.list(),
        api.projects.list(),
      ]);
      setClips(clipsRes.clips);
      setCampaigns(campaignsRes.campaigns);
      setProjects(projectsRes.projects);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Impossible de charger la bibliothèque.");
      setClips((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const { projectCampaign, campaignById, campaignByName } = useMemo(() => {
    const byId = new Map(campaigns.map((c) => [c.id, c]));
    const byName = new Map(campaigns.map((c) => [c.name, c]));
    const projCamp = new Map<string, string>();
    for (const p of projects) {
      if (p.campaignId) projCamp.set(p.id, p.campaignId);
    }
    return { projectCampaign: projCamp, campaignById: byId, campaignByName: byName };
  }, [campaigns, projects]);

  const groupInfo = useCallback(
    (clip: ClipWithProject): { key: string; campaign: Campaign | null } => {
      const cid = projectCampaign.get(clip.projectId);
      const campaign = (cid ? campaignById.get(cid) : undefined) || campaignByName.get(clip.projectTitle || "");
      if (campaign) return { key: campaign.id, campaign };
      return { key: "__other__", campaign: null };
    },
    [projectCampaign, campaignById, campaignByName],
  );

  const campaignOptions = useMemo(() => {
    const seen = new Map<string, string>();
    let hasOther = false;
    for (const c of clips || []) {
      const info = groupInfo(c);
      if (info.campaign) seen.set(info.key, info.campaign.name);
      else hasOther = true;
    }
    const list = [...seen.entries()].map(([id, name]) => ({ id, name }));
    return { list, hasOther };
  }, [clips, groupInfo]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (clips || []).filter((c) => {
      if (platform !== "all" && c.projectPlatform !== platform) return false;
      const info = groupInfo(c);
      if (campaignFilter === "other" && info.campaign) return false;
      if (campaignFilter !== "all" && campaignFilter !== "other" && info.key !== campaignFilter) return false;
      if (campaignFilter !== "all" && campaignFilter !== "other" && !info.campaign) return false;
      if (!q) return true;
      const haystack = [c.title, c.hook, c.projectTitle, info.campaign?.name || ""].join(" ").toLowerCase();
      return haystack.includes(q);
    });
    return [...list].sort((a, b) => (sort === "score" ? b.score - a.score : b.createdAt - a.createdAt));
  }, [clips, platform, campaignFilter, query, sort, groupInfo]);

  const groups = useMemo<ClipGroup[]>(() => {
    const map = new Map<string, ClipGroup>();
    for (const c of filtered) {
      const info = groupInfo(c);
      let g = map.get(info.key);
      if (!g) {
        g = {
          key: info.key,
          name: info.campaign ? info.campaign.name : "Projets hors campagne",
          campaign: info.campaign,
          styleId: info.campaign?.brief?.style,
          platform: info.campaign?.brief?.platform,
          createdAt: c.createdAt,
          clips: [],
        };
        map.set(info.key, g);
      }
      g.clips.push(c);
      if (c.createdAt > g.createdAt) g.createdAt = c.createdAt;
    }
    const list = [...map.values()];
    list.sort((a, b) => {
      if (!!a.campaign !== !!b.campaign) return a.campaign ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
    for (const g of list) {
      g.clips.sort((a, b) => (sort === "score" ? b.score - a.score : b.createdAt - a.createdAt));
    }
    return list;
  }, [filtered, groupInfo, sort]);

  function resetFilters() {
    setQuery("");
    setPlatform("all");
    setCampaignFilter("all");
    setSort("recent");
  }

  function onUpdated(updated: Clip) {
    setClips((prev) => (prev ? prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) : prev));
    setSelected((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
  }

  function onDeleted(id: string) {
    setClips((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
    setSelected(null);
  }

  const total = clips?.length ?? 0;
  const shown = filtered.length;
  const hasFilters = platform !== "all" || campaignFilter !== "all" || query.trim() !== "";
  const loading = clips === null;
  const totalDuration = (clips || []).reduce((sum, c) => sum + clipDuration(c), 0);
  const bestScore = (clips || []).reduce((best, c) => Math.max(best, c.score || 0), 0);

  return (
    <div className="page ax-page ax-library">
      <header className="ax-hero">
        <div className="ax-hero-copy">
          <span className="ax-kicker">Studio / Bibliothèque</span>
          <h1 className="ax-title">Vos clips, prêts à publier</h1>
          <p className="ax-sub">
            Chaque clip est rangé dans sa campagne. Ouvrez-en un pour corriger son titre ou sa légende, ou téléchargez
            directement le MP4 en 4K 2160×3840.
          </p>
        </div>
        <div className="ax-hero-actions">
          <Link to="/studio/campaigns/new" className="btn btn-soft">
            <Icon name="folder" size={16} /> Nouveau projet
          </Link>
          <Link to="/studio" className="btn btn-primary">
            <Icon name="sparkles" size={16} /> Créer des clips
          </Link>
        </div>
      </header>

      {!loading && total > 0 ? (
        <dl className="ax-stats" aria-label="Résumé de la bibliothèque">
          <div className="ax-stat">
            <dt>Clips</dt>
            <dd>{total}</dd>
          </div>
          <div className="ax-stat">
            <dt>Campagnes</dt>
            <dd>{campaignOptions.list.length + (campaignOptions.hasOther ? 1 : 0)}</dd>
          </div>
          <div className="ax-stat">
            <dt>Durée cumulée</dt>
            <dd>{formatDuration(totalDuration)}</dd>
          </div>
          <div className="ax-stat">
            <dt>Meilleur score</dt>
            <dd>{bestScore ? `${bestScore}/100` : "-"}</dd>
          </div>
        </dl>
      ) : null}

      {error ? (
        <div className="alert alert-err" role="alert">
          <Icon name="alert" size={16} /> {error}
        </div>
      ) : null}

      {!loading && total > 0 ? (
        <section className="ax-toolbar" aria-label="Filtres de la bibliothèque">
          <div className="ax-search">
            <Icon name="search" size={17} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un titre, une accroche, une campagne"
              aria-label="Rechercher dans la bibliothèque"
            />
          </div>
          <div className="ax-toolbar-row">
            <select
              className="ax-select"
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              aria-label="Filtrer par campagne"
            >
              <option value="all">Toutes les campagnes</option>
              {campaignOptions.list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {campaignOptions.hasOther ? <option value="other">Projets hors campagne</option> : null}
            </select>

            <div className="ax-seg" role="group" aria-label="Plateforme">
              {PLATFORM_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`ax-seg-btn ${platform === f.id ? "is-active" : ""}`}
                  aria-pressed={platform === f.id}
                  onClick={() => setPlatform(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="ax-seg ax-seg-end" role="group" aria-label="Tri">
              <button
                type="button"
                className={`ax-seg-btn ${sort === "recent" ? "is-active" : ""}`}
                aria-pressed={sort === "recent"}
                onClick={() => setSort("recent")}
              >
                <Icon name="clock" size={14} /> Récents
              </button>
              <button
                type="button"
                className={`ax-seg-btn ${sort === "score" ? "is-active" : ""}`}
                aria-pressed={sort === "score"}
                onClick={() => setSort("score")}
              >
                <Icon name="bolt" size={14} /> Meilleur score
              </button>
            </div>
          </div>
          <p className="ax-toolbar-count" aria-live="polite">
            {shown} clip{shown > 1 ? "s" : ""} affiché{shown > 1 ? "s" : ""} sur {total}, dans {groups.length} groupe
            {groups.length > 1 ? "s" : ""}
          </p>
        </section>
      ) : null}

      {loading ? (
        <div className="ax-clip-grid" aria-label="Chargement de la bibliothèque">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="ax-clip ax-clip-skeleton" />
          ))}
        </div>
      ) : total === 0 ? (
        <section className="ax-empty">
          <span className="ax-empty-ico">
            <Icon name="clips" size={32} />
          </span>
          <h2>La bibliothèque est vide</h2>
          <p>Lancez un projet : chaque clip rendu arrive ici, classé par campagne, avec son MP4 en 4K 2160×3840.</p>
          <div className="ax-hero-actions">
            <Link to="/studio" className="btn btn-primary">
              <Icon name="sparkles" size={17} /> Créer des clips
            </Link>
            <Link to="/studio/campaigns/new" className="btn btn-soft">
              <Icon name="folder" size={16} /> Nouveau projet
            </Link>
          </div>
        </section>
      ) : shown === 0 ? (
        <section className="ax-empty">
          <span className="ax-empty-ico">
            <Icon name="search" size={30} />
          </span>
          <h2>Aucun clip avec ces filtres</h2>
          <p>Changez la recherche, la campagne ou la plateforme pour retrouver vos clips.</p>
          <button type="button" className="btn btn-soft" onClick={resetFilters}>
            <Icon name="refresh" size={16} /> Réinitialiser les filtres
          </button>
        </section>
      ) : (
        <div className="ax-shelves">
          {groups.map((g) => {
            const style = g.styleId ? STYLES.find((s) => s.id === g.styleId) : undefined;
            const totalDur = g.clips.reduce((sum, c) => sum + clipDuration(c), 0);
            const platformForTag = g.platform || g.clips[0]?.projectPlatform;
            const avg = g.clips.length ? Math.round(g.clips.reduce((s, c) => s + (c.score || 0), 0) / g.clips.length) : 0;
            return (
              <section key={g.key} className="ax-shelf" aria-label={g.name}>
                <div className="ax-shelf-head">
                  <span className="ax-shelf-mark">
                    {style ? (
                      <StyleSwatch styleId={style.id} size={40} />
                    ) : (
                      <span className="ax-shelf-ico">
                        <Icon name={g.campaign ? "projects" : "folder"} size={19} />
                      </span>
                    )}
                  </span>
                  <div className="ax-shelf-title">
                    <h2>{g.name}</h2>
                    <p>
                      {g.clips.length} clip{g.clips.length > 1 ? "s" : ""} · {formatDuration(totalDur)} · score moyen{" "}
                      {avg || "-"}
                      {platformForTag ? ` · ${platformForTag === "reels" ? "Reels" : platformForTag === "shorts" ? "Shorts" : "TikTok"}` : ""}{" "}
                      · {timeAgo(g.createdAt)}
                    </p>
                  </div>
                  {g.campaign ? (
                    <Link to={`/studio/campaigns/${g.campaign.id}`} className="ax-shelf-link">
                      Ouvrir le projet <Icon name="arrow" size={15} />
                    </Link>
                  ) : null}
                </div>
                <div className="ax-clip-grid">
                  {g.clips.map((c) => (
                    <ClipCard key={c.id} clip={c} onOpen={setSelected} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {!loading && total > 0 && shown > 0 && hasFilters ? (
        <p className="ax-filter-note">
          Filtres actifs.{" "}
          <button type="button" className="btn btn-ghost btn-xs" onClick={resetFilters}>
            Tout afficher
          </button>
        </p>
      ) : null}

      {selected ? <ClipModal clip={selected} onClose={() => setSelected(null)} onUpdated={onUpdated} onDeleted={onDeleted} /> : null}
    </div>
  );
}
