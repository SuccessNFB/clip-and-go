import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, useToast } from "../lib/ui";
import ClipCard from "../components/ClipCard";
import ClipModal from "../components/ClipModal";
import ScheduleModal from "../components/ScheduleModal";
import type { Clip, ClipWithProject } from "../shared/types";

const FILTERS = [
  { id: "all", label: "Tous" },
  { id: "tiktok", label: "TikTok" },
  { id: "reels", label: "Reels" },
  { id: "shorts", label: "Shorts" },
];

export default function LibraryPage() {
  const toast = useToast();
  const [clips, setClips] = useState<ClipWithProject[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<"recent" | "score">("recent");
  const [selected, setSelected] = useState<ClipWithProject | null>(null);
  const [scheduling, setScheduling] = useState<ClipWithProject | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.clips.list();
      setClips(res.clips);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Impossible de charger la bibliothèque.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => {
    const list = (clips || []).filter((c) => filter === "all" || c.projectPlatform === filter);
    return [...list].sort((a, b) => (sort === "score" ? b.score - a.score : b.createdAt - a.createdAt));
  }, [clips, filter, sort]);

  function onUpdated(updated: Clip) {
    setClips((prev) => (prev ? prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)) : prev));
    setSelected((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
  }

  function onDeleted(id: string) {
    setClips((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
    setSelected(null);
  }

  const total = clips?.length ?? 0;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Bibliothèque</span>
          <h1 className="page-title">Tous vos clips</h1>
          <p className="page-sub">Retrouvez chaque clip rendu, ajustez sa légende et publiez-le sur vos réseaux.</p>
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

      <div className="lib-toolbar">
        <div className="filter-pills">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={`filter-pill ${filter === f.id ? "active" : ""}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              {f.id === "all" && total > 0 ? <span>{total}</span> : null}
            </button>
          ))}
        </div>
        <div className="seg seg-sm">
          <button className={`seg-btn ${sort === "recent" ? "active" : ""}`} onClick={() => setSort("recent")}>
            <Icon name="clock" size={14} /> Récents
          </button>
          <button className={`seg-btn ${sort === "score" ? "active" : ""}`} onClick={() => setSort("score")}>
            <Icon name="bolt" size={14} /> Meilleur score
          </button>
        </div>
      </div>

      {clips === null ? (
        <div className="clip-grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="clip-card skeleton clip-skeleton" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className="empty">
          <span className="empty-icon"><Icon name="film" size={30} /></span>
          <h2>{total === 0 ? "Votre bibliothèque est vide" : "Aucun clip pour ce filtre"}</h2>
          <p>
            {total === 0
              ? "Lancez un premier projet : dès que le rendu est terminé, chaque clip apparaît ici, prêt à être téléchargé ou programmé."
              : "Changez de filtre ou créez un nouveau projet sur une autre plateforme."}
          </p>
          <Link to="/studio" className="btn btn-primary">
            <Icon name="sparkles" size={17} /> Créer des clips
          </Link>
        </div>
      ) : (
        <div className="clip-grid">
          {shown.map((c) => (
            <ClipCard key={c.id} clip={c} onOpen={setSelected} onSchedule={setScheduling} />
          ))}
        </div>
      )}

      <ClipModal
        clip={selected}
        onClose={() => setSelected(null)}
        onUpdated={onUpdated}
        onSchedule={(c) => {
          setSelected(null);
          setScheduling(c);
        }}
        onDeleted={onDeleted}
      />
      <ScheduleModal
        clip={scheduling}
        onClose={() => setScheduling(null)}
        onScheduled={() => toast("Retrouvez la publication dans l'onglet Publier.", "info")}
      />
    </div>
  );
}
