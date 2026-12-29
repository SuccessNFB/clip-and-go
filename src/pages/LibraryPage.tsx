import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, PlatformTag, StyleSwatch, formatDuration, timeAgo } from "../lib/ui";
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

  // Index projets / campagnes pour regrouper chaque clip par campagne (ou « hors campagne »).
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

  // Option de filtre « campagne » : seules les campagnes qui ont réellement des clips.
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
    // Les campagnes d'abord (par clip le plus récent), puis les projets hors campagne.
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

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Bibliothèque</span>
          <h1 className="page-title">Bibliothèque</h1>
          <p className="page-sub">
            Tous vos clips, rangés par campagne et par projet. Ouvrez un clip pour ajuster son titre, sa légende, puis
            téléchargez le MP4 en 4K.
          </p>
        </div>
        <div className="libx-empty-actions">
          <Link to="/studio/campaigns/new" className="btn btn-soft">
            <Icon name="folder" size={16} /> Nouveau projet
          </Link>
          <Link to="/studio" className="btn btn-primary">
            <Icon name="sparkles" size={16} /> Créer des clips
          </Link>
        </div>
      </div>

      {error && (
        <div className="alert alert-err">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      {!loading && total > 0 && (
        <div className="libx-toolbar">
          <div className="libx-toolbar-row">
            <div className="libx-search">
              <Icon name="search" size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher un clip, un titre, une campagne…"
                aria-label="Rechercher dans la bibliothèque"
              />
            </div>
            <select
              className="libx-select"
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
              {campaignOptions.hasOther && <option value="other">Projets hors campagne</option>}
            </select>
            <span className="libx-count">
              <b>{shown}</b> clip{shown > 1 ? "s" : ""} · <b>{groups.length}</b> groupe{groups.length > 1 ? "s" : ""}
            </span>
          </div>
          <div className="libx-toolbar-row">
            <div className="filter-pills">
              {PLATFORM_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`filter-pill ${platform === f.id ? "active" : ""}`}
                  onClick={() => setPlatform(f.id)}
                >
                  {f.label}
                  {f.id === "all" && total > 0 ? <span>{total}</span> : null}
                </button>
              ))}
            </div>
            <div className="seg seg-sm" style={{ marginLeft: "auto" }}>
              <button
                type="button"
                className={`seg-btn ${sort === "recent" ? "active" : ""}`}
                onClick={() => setSort("recent")}
              >
                <Icon name="clock" size={14} /> Récents
              </button>
              <button
                type="button"
                className={`seg-btn ${sort === "score" ? "active" : ""}`}
                onClick={() => setSort("score")}
              >
                <Icon name="bolt" size={14} /> Meilleur score
              </button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="clip-grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="clip-card skeleton clip-skeleton" />
          ))}
        </div>
      ) : total === 0 ? (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="film" size={30} />
          </span>
          <h2>Votre bibliothèque est vide</h2>
          <p>
            Déposez vos vidéos sur l'Accueil et demandez à Clipio de créer vos clips : chaque clip apparaîtra ici,
            rangé par campagne, prêt à être téléchargé en 4K.
          </p>
          <div className="libx-empty-actions">
            <Link to="/studio" className="btn btn-primary">
              <Icon name="sparkles" size={17} /> Créer des clips
            </Link>
            <Link to="/studio/campaigns/new" className="btn btn-soft">
              <Icon name="folder" size={16} /> Nouveau projet
            </Link>
          </div>
        </div>
      ) : shown === 0 ? (
        <div className="empty">
          <span className="empty-icon">
            <Icon name="search" size={28} />
          </span>
          <h2>Aucun clip pour ces filtres</h2>
          <p>Changez de recherche, de campagne ou de plateforme pour retrouver vos clips.</p>
          <div className="libx-empty-actions">
            <button type="button" className="btn btn-soft" onClick={resetFilters}>
              <Icon name="refresh" size={16} /> Réinitialiser les filtres
            </button>
          </div>
        </div>
      ) : (
        groups.map((g) => {
          const style = g.styleId ? STYLES.find((s) => s.id === g.styleId) : undefined;
          const totalDur = g.clips.reduce((sum, c) => sum + clipDuration(c), 0);
          const platformForTag = g.platform || g.clips[0]?.projectPlatform;
          return (
            <section key={g.key} className="libx-group" aria-label={g.name}>
              <div className="libx-group-head">
                {style ? (
                  <StyleSwatch styleId={style.id} size={36} />
                ) : (
                  <span className="libx-group-ico">
                    <Icon name={g.campaign ? "layers" : "folder"} size={18} />
                  </span>
                )}
                <div style={{ minWidth: 0 }}>
                  <h2 className="libx-group-title">{g.name}</h2>
                  <div className="libx-group-sub">
                    <span>
                      {g.clips.length} clip{g.clips.length > 1 ? "s" : ""}
                    </span>
                    <i className="dot-sep" />
                    <span>{formatDuration(totalDur)}</span>
                    {style && (
                      <>
                        <i className="dot-sep" />
                        <span>{style.name}</span>
                      </>
                    )}
                    {platformForTag && (
                      <>
                        <i className="dot-sep" />
                        <PlatformTag platform={platformForTag} />
                      </>
                    )}
                    <i className="dot-sep" />
                    <span>{timeAgo(g.createdAt)}</span>
                    {g.campaign?.brief?.notes ? (
                      <>
                        <i className="dot-sep" />
                        <span className="libx-badge">
                          <Icon name="edit" size={12} /> Brief inclus
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
                {g.campaign && (
                  <Link to={`/studio/campaigns/${g.campaign.id}`} className="libx-group-link">
                    Ouvrir le projet <Icon name="chevron" size={14} />
                  </Link>
                )}
              </div>
              <div className="clip-grid">
                {g.clips.map((c) => (
                  <ClipCard key={c.id} clip={c} onOpen={setSelected} />
                ))}
              </div>
            </section>
          );
        })
      )}

      {!loading && total > 0 && shown > 0 && hasFilters && (
        <div className="libx-count" style={{ textAlign: "center", marginTop: 4 }}>
          Filtres actifs ·{" "}
          <button type="button" className="btn btn-ghost btn-xs" onClick={resetFilters}>
            Tout afficher
          </button>
        </div>
      )}

      <ClipModal clip={selected} onClose={() => setSelected(null)} onUpdated={onUpdated} onDeleted={onDeleted} />
    </div>
  );
}
