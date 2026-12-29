import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, STATUS_LABELS, formatDuration, timeAgo } from "../lib/ui";
import {
  ACTIVE_CLIP_STATUSES,
  PLATFORMS,
  STYLES,
  engineShort,
  type Campaign,
  type ClipWithProject,
  type PlatformId,
  type Project,
  type StatusInfo,
  type StyleId,
} from "../shared/types";
import "../dashboard.css";

// ---------------------------------------------------------------------------
// Tableau de bord CLIP & GO — page d'accueil du studio, dans la direction
// éditoriale de la landing page (crème, terre cuite, verre dépoli).
// Référence de structure : maquette « AI Assistant » (rail, barre haute,
// modes, composer, raccourcis, activité récente) — revisitée avec de vraies
// données du studio, des parcours réels et une mise en page fluide.
// ---------------------------------------------------------------------------

type StyleVars = React.CSSProperties & Record<`--${string}`, string | number>;
type Mode = "assistant" | "overview";
type Tone = "ok" | "run" | "err" | "muted" | "warn";

const NAV = [
  { to: "/studio", label: "Accueil", icon: "home", end: true },
  { to: "/studio/create", label: "Créer", icon: "sparkles" },
  { to: "/studio/campaigns", label: "Projets", icon: "layers" },
  { to: "/studio/projects", label: "Rendus", icon: "folder" },
  { to: "/studio/library", label: "Bibliothèque", icon: "film" },
  { to: "/studio/connect", label: "Connexions", icon: "plug" },
];

const PLATFORM_SHORT: Record<string, string> = { tiktok: "TikTok", reels: "Reels", shorts: "Shorts" };

function LogoMark() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="13" fill="#3b2116" />
      <path d="M15.8 12.3 28.6 20l-12.8 7.7V12.3Z" fill="#f6f0e7" />
      <circle cx="31.2" cy="9" r="4" fill="#d8673a" stroke="#f6f0e7" strokeWidth="1.4" />
    </svg>
  );
}

// Tuile de style aux couleurs de la landing (crème, encre brune, terre cuite) :
// remplace l'ancienne pastille noire/lime du studio.
function StyleTile({ size = 30 }: { size?: number }) {
  return (
    <span className="db-sw" style={{ width: size, height: size }} aria-hidden="true">
      <span className="db-sw-aa">Aa</span>
      <span className="db-sw-dot" />
    </span>
  );
}

function projectTone(p: Project): { tone: Tone; label: string } {
  if (p.status === "done") return { tone: "ok", label: "Prêts à publier" };
  if (p.status === "error") return { tone: "err", label: "Erreur" };
  return { tone: "run", label: p.stage || STATUS_LABELS[p.status] || "En cours" };
}

function campaignTone(c: Campaign): { tone: Tone; label: string } {
  if (c.status === "done") return { tone: "ok", label: "Terminée" };
  if (c.status === "error") return { tone: "err", label: "Erreur" };
  if (c.status === "generating") return { tone: "run", label: "Génération" };
  return { tone: "muted", label: "Brouillon" };
}

function engineInfo(status: StatusInfo | null, failed = false): { tone: Tone; label: string; detail: string } {
  if (!status) {
    return failed
      ? { tone: "muted", label: "Moteur indisponible", detail: "Impossible de lire l'état du moteur pour le moment." }
      : { tone: "muted", label: "Moteur…", detail: "" };
  }
  const online = status.runner.online;
  const isLocal = (status.runner.localEnabled ?? false) || status.runner.mode === "local";
  const localOnline = status.runner.localOnline ?? (isLocal && online && !status.runner.cloudFallback);
  if (isLocal && localOnline) {
    return { tone: "ok", label: "Moteur local prêt", detail: "Rendu sur ce Mac, sans GitHub Actions." };
  }
  if (isLocal && status.runner.cloudFallback) {
    return status.runner.cloudOnline
      ? { tone: "ok", label: "Moteur cloud en ligne", detail: "Rendu dans le cloud (GitHub Actions) : le Mac peut rester éteint." }
      : { tone: "ok", label: "Rendu cloud prêt", detail: "Mac arrêté : le rendu se fait dans le cloud (GitHub Actions)." };
  }
  if (isLocal) {
    return { tone: "warn", label: "Moteur local arrêté", detail: "Lancez « CLIP & GO Moteur local » sur ce Mac." };
  }
  return online
    ? { tone: "ok", label: "Moteur cloud en ligne", detail: "Réveillé et prêt à rendre vos clips." }
    : { tone: "muted", label: "Moteur en veille", detail: "Réveillé dès qu'un projet est prêt." };
}

function todayLabel(): string {
  const now = new Date();
  const raw = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(now);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function greetingLabel(): string {
  const h = new Date().getHours();
  return h >= 18 || h < 5 ? "Bonsoir" : "Bonjour";
}

function SkeletonRows({ n = 3 }: { n?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="db-skel" />
      ))}
    </div>
  );
}

function NoResult({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <div className="db-empty">
      <span className="db-empty-ico"><Icon name="search" size={20} /></span>
      <b>Aucun résultat pour « {query.trim()} »</b>
      <p>Essayez un autre mot-clé ou effacez la recherche.</p>
      <button type="button" className="db-empty-btn" onClick={onClear}>Effacer la recherche</button>
    </div>
  );
}

function EmptyBlock({
  icon,
  title,
  text,
  to,
  cta,
}: {
  icon: string;
  title: string;
  text: string;
  to: string;
  cta: string;
}) {
  return (
    <div className="db-empty">
      <span className="db-empty-ico"><Icon name={icon} size={20} /></span>
      <b>{title}</b>
      <p>{text}</p>
      <Link to={to} className="db-empty-link">
        <Icon name="plus" size={14} /> {cta}
      </Link>
    </div>
  );
}

function ErrorBlock({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <div className="db-empty">
      <span className="db-empty-ico"><Icon name="alert" size={20} /></span>
      <b>{label}</b>
      <p>Vérifiez votre connexion puis réessayez.</p>
      <button type="button" className="db-empty-btn" onClick={onRetry}>Réessayer</button>
    </div>
  );
}

function ProjectRows({ items, loading, failed, query, onClear, onRetry }: { items: Project[]; loading: boolean; failed: boolean; query: string; onClear: () => void; onRetry: () => void }) {
  if (loading) return <SkeletonRows n={3} />;
  if (failed && items.length === 0) return <ErrorBlock label="Impossible de charger les projets" onRetry={onRetry} />;
  if (items.length === 0) {
    if (query.trim()) return <NoResult query={query} onClear={onClear} />;
    return (
      <EmptyBlock
        icon="folder"
        title="Aucun projet pour le moment"
        text="Collez un lien vidéo pour générer vos premiers clips."
        to="/studio/create"
        cta="Créer mon premier clip"
      />
    );
  }
  return (
    <ul className="db-list">
      {items.map((p) => {
        const st = projectTone(p);
        const active = ACTIVE_CLIP_STATUSES.includes(p.status);
        return (
          <li key={p.id}>
            <Link to={`/studio/projects/${p.id}`} className="db-row">
              <StyleTile size={38} />
              <span className="db-row-main">
                <span className="db-row-title">{p.title}</span>
                <span className="db-row-meta">
                  {PLATFORM_SHORT[p.platform] || p.platform} · {p.clipsCount ?? 0}/{p.clipCount} clips · {engineShort(p.engine)} · {timeAgo(p.createdAt)}
                </span>
                {active && (
                  <span className="db-row-progress" aria-hidden="true">
                    <i style={{ width: `${Math.max(4, Math.min(100, p.progress))}%` }} />
                  </span>
                )}
              </span>
              <span className="db-row-side">
                <span className={`db-status db-status-${st.tone}`}><i aria-hidden="true" />{st.label}</span>
                {active && <b className="db-row-pct">{p.progress}%</b>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function ClipRows({ items, loading, failed, query, onClear, onRetry }: { items: ClipWithProject[]; loading: boolean; failed: boolean; query: string; onClear: () => void; onRetry: () => void }) {
  if (loading) return <SkeletonRows n={3} />;
  if (failed && items.length === 0) return <ErrorBlock label="Impossible de charger les clips" onRetry={onRetry} />;
  if (items.length === 0) {
    if (query.trim()) return <NoResult query={query} onClear={onClear} />;
    return (
      <EmptyBlock
        icon="film"
        title="Aucun clip rendu pour l'instant"
        text="Vos clips apparaîtront ici dès la fin d'un rendu."
        to="/studio/create"
        cta="Lancer un clip"
      />
    );
  }
  return (
    <ul className="db-list">
      {items.map((c) => {
        const sec = c.durationSec || Math.max(0, Math.round(c.endSec - c.startSec));
        return (
          <li key={c.id}>
            <Link to="/studio/library" className="db-row">
              <span className="db-thumb db-thumb-ph" aria-hidden="true"><Icon name="play" size={14} /></span>
              <span className="db-row-main">
                <span className="db-row-title">{c.title}</span>
                <span className="db-row-meta">
                  {c.projectTitle || "Clip"} · {formatDuration(sec)} · {timeAgo(c.createdAt)}
                </span>
              </span>
              <span className="db-row-side">
                <span className="db-score" title="Score hook-first">
                  <Icon name="bolt" size={12} /> {c.score}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function CampaignRows({ items, loading, failed, query, onClear, onRetry }: { items: Campaign[]; loading: boolean; failed: boolean; query: string; onClear: () => void; onRetry: () => void }) {
  if (loading) return <SkeletonRows n={3} />;
  if (failed && items.length === 0) return <ErrorBlock label="Impossible de charger les projets" onRetry={onRetry} />;
  if (items.length === 0) {
    if (query.trim()) return <NoResult query={query} onClear={onClear} />;
    return (
      <EmptyBlock
        icon="layers"
        title="Aucun projet pour le moment"
        text="Rangez vos vidéos et votre brief dans un projet : un clic crée les clips."
        to="/studio/campaigns/new"
        cta="Créer un projet"
      />
    );
  }
  return (
    <ul className="db-list">
      {items.map((c) => {
        const st = campaignTone(c);
        return (
          <li key={c.id}>
            <Link to={`/studio/campaigns/${c.id}`} className="db-row">
              <span className="db-thumb db-thumb-ph" aria-hidden="true"><Icon name="layers" size={15} /></span>
              <span className="db-row-main">
                <span className="db-row-title">{c.name}</span>
                <span className="db-row-meta">
                  {typeof c.rawVideos === "number" ? `${c.rawVideos} rush${c.rawVideos > 1 ? "s" : ""} · ` : ""}
                  {timeAgo(c.updatedAt)}
                </span>
              </span>
              <span className="db-row-side">
                <span className={`db-status db-status-${st.tone}`}><i aria-hidden="true" />{st.label}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function DashboardPage({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [clips, setClips] = useState<ClipWithProject[] | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [failed, setFailed] = useState({ status: false, projects: false, clips: false, campaigns: false });
  const [reloadKey, setReloadKey] = useState(0);

  const [mode, setMode] = useState<Mode>("assistant");
  const [query, setQuery] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [narrow, setNarrow] = useState<boolean>(() => typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches);
  const [accountOpen, setAccountOpen] = useState(false);

  // Composer : lien + réglages transmis à la page de création.
  const [url, setUrl] = useState("");
  const [style, setStyle] = useState<StyleId>("neon");
  const [platform, setPlatform] = useState<PlatformId>("tiktok");
  const [captions, setCaptions] = useState(true);
  const [formError, setFormError] = useState("");

  // Fond clair de la landing : on bascule le thème global pendant l'affichage.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("db-html");
    document.body.classList.add("db-body");
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const prevTheme = theme?.content;
    if (theme) theme.content = "#f6f0e7";
    const prevTitle = document.title;
    document.title = "Tableau de bord — CLIP & GO by SuccessNFB";
    return () => {
      html.classList.remove("db-html");
      document.body.classList.remove("db-body");
      if (theme && prevTheme !== undefined) theme.content = prevTheme;
      document.title = prevTitle;
    };
  }, []);

  // Placeholder adapté au mobile, y compris après rotation ou redimensionnement.
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Données réelles du studio : statut du moteur, rendus, clips, projets.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [st, pj, cl, cp] = await Promise.allSettled([
        api.status(),
        api.projects.list(),
        api.clips.list(),
        api.campaigns.list(),
      ]);
      if (!alive) return;
      const nextFailed = {
        status: st.status !== "fulfilled",
        projects: pj.status !== "fulfilled",
        clips: cl.status !== "fulfilled",
        campaigns: cp.status !== "fulfilled",
      };
      if (st.status === "fulfilled") setStatus(st.value);
      if (pj.status === "fulfilled") setProjects(pj.value.projects);
      else setProjects((prev) => prev ?? []);
      if (cl.status === "fulfilled") setClips(cl.value.clips);
      else setClips((prev) => prev ?? []);
      if (cp.status === "fulfilled") setCampaigns(cp.value.campaigns);
      else setCampaigns((prev) => prev ?? []);
      setFailed(nextFailed);
      const failures = Object.values(nextFailed).filter(Boolean).length;
      setLoadError(
        failures === 0
          ? ""
          : failures === 4
            ? "Impossible de charger vos données pour le moment. Vérifiez votre connexion puis réessayez."
            : "Une partie de vos données n'a pas pu être rechargée. Le reste du tableau de bord reste à jour.",
      );
    };
    void load();
    const t = window.setInterval(() => void load(), 12000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [reloadKey]);

  const retry = useCallback(() => {
    setStatus(null);
    setProjects(null);
    setClips(null);
    setCampaigns(null);
    setFailed({ status: false, projects: false, clips: false, campaigns: false });
    setLoadError("");
    setReloadKey((k) => k + 1);
  }, []);

  // Menu mobile : Échap, verrou de défilement, contenu de fond inerte, focus
  // dans le tiroir et fermeture automatique au retour en desktop.
  useLayoutEffect(() => {
    if (!drawerOpen) return;
    const root = rootRef.current;
    if (!root) return;
    const drawer = root.querySelector<HTMLElement>(".db-drawer");
    const burger = root.querySelector<HTMLButtonElement>(".db-burger");
    const stage = root.querySelector<HTMLElement>(".db-stage");
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (stage) (stage as HTMLElement & { inert: boolean }).inert = true;
    // React restaure le focus d'avant le commit à la fin de celui-ci : on diffère
    // donc le focus d'une microtâche pour qu'il soit bien appliqué au tiroir.
    let active = true;
    queueMicrotask(() => {
      if (active) drawer?.querySelector<HTMLElement>("a, button")?.focus();
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    const desktop = window.matchMedia("(min-width: 861px)");
    const onDesktop = () => {
      if (desktop.matches) setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onDesktop);
    return () => {
      active = false;
      document.body.style.overflow = prevOverflow;
      if (stage) (stage as HTMLElement & { inert: boolean }).inert = false;
      // Même raison : le focus revient au bouton menu après la restauration de React.
      queueMicrotask(() => burger?.focus());
      window.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onDesktop);
    };
  }, [drawerOpen]);

  // Menu du compte : fermeture au clic extérieur et avec Échap.
  useEffect(() => {
    if (!accountOpen) return;
    const onDown = (e: MouseEvent) => {
      const wrap = rootRef.current?.querySelector(".db-account-wrap");
      if (wrap && !wrap.contains(e.target as Node)) setAccountOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAccountOpen(false);
        rootRef.current?.querySelector<HTMLButtonElement>(".db-account")?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

  const sortedProjects = useMemo(
    () => [...(projects ?? [])].sort((a, b) => b.createdAt - a.createdAt),
    [projects],
  );
  const sortedClips = useMemo(() => [...(clips ?? [])].sort((a, b) => b.createdAt - a.createdAt), [clips]);
  const sortedCampaigns = useMemo(
    () => [...(campaigns ?? [])].sort((a, b) => b.updatedAt - a.updatedAt),
    [campaigns],
  );

  const q = query.trim().toLowerCase();
  const match = useCallback(
    (...fields: (string | null | undefined)[]) => !q || fields.some((f) => (f || "").toLowerCase().includes(q)),
    [q],
  );
  const fProjects = useMemo(
    () => sortedProjects.filter((p) => match(p.title, p.style, PLATFORM_SHORT[p.platform])),
    [sortedProjects, match],
  );
  const fClips = useMemo(() => sortedClips.filter((c) => match(c.title, c.projectTitle)), [sortedClips, match]);
  const fCampaigns = useMemo(() => sortedCampaigns.filter((c) => match(c.name)), [sortedCampaigns, match]);

  const dist = useMemo(() => {
    const list = projects ?? [];
    return {
      total: list.length,
      done: list.filter((p) => p.status === "done").length,
      active: list.filter((p) => ACTIVE_CLIP_STATUSES.includes(p.status)).length,
      error: list.filter((p) => p.status === "error").length,
    };
  }, [projects]);

  const styleCounts = useMemo(
    () => STYLES.map((s) => ({ ...s, n: (projects ?? []).filter((p) => p.style === s.id).length })),
    [projects],
  );
  const styleMax = Math.max(1, ...styleCounts.map((s) => s.n));

  const engine = engineInfo(status, failed.status);
  const isLoading = projects === null || clips === null || campaigns === null;

  function launch(e: React.FormEvent) {
    e.preventDefault();
    const value = url.trim();
    if (value && !/^https?:\/\/\S+$/i.test(value)) {
      setFormError("Collez un lien vidéo complet, qui commence par https://");
      inputRef.current?.focus();
      return;
    }
    setFormError("");
    const params = new URLSearchParams();
    if (value) params.set("url", value);
    params.set("style", style);
    params.set("platform", platform);
    if (!captions) params.set("captions", "0");
    navigate(`/studio/create?${params.toString()}`);
  }

  function onTabKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next: Mode = e.key === "Home" ? "assistant" : e.key === "End" ? "overview" : mode === "assistant" ? "overview" : "assistant";
    setMode(next);
    tabRefs.current[next]?.focus();
  }

  const tabBtn = (id: Mode, label: string) => (
    <button
      ref={(el) => {
        tabRefs.current[id] = el;
      }}
      type="button"
      role="tab"
      id={`db-tab-${id}`}
      aria-selected={mode === id}
      aria-controls={mode === id ? `db-panel-${id}` : undefined}
      tabIndex={mode === id ? 0 : -1}
      className={`db-mode${mode === id ? " is-on" : ""}`}
      onClick={() => setMode(id)}
    >
      {label}
    </button>
  );

  return (
    <div ref={rootRef} className={`db${drawerOpen ? " db-drawer-open" : ""}`}>
      <div className="db-glow" aria-hidden="true" />

      {/* ================= Rail (desktop) ================= */}
      <aside className="db-rail">
        <Link to="/" className="db-rail-logo" aria-label="CLIP & GO — retour au site" title="Retour au site">
          <LogoMark />
        </Link>
        <nav className="db-rail-nav" aria-label="Navigation du studio">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) => `db-rtile${isActive ? " is-active" : ""}`}
              aria-label={n.label}
            >
              <Icon name={n.icon} size={19} />
              <span className="db-tip" aria-hidden="true">{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="db-rail-foot">
          <button type="button" className="db-rtile db-rtile-out" onClick={onLogout} aria-label="Se déconnecter">
            <Icon name="logout" size={19} />
            <span className="db-tip" aria-hidden="true">Se déconnecter</span>
          </button>
        </div>
      </aside>

      <div className="db-stage">
        {/* ================= Barre haute ================= */}
        <header className="db-top">
          <div className="db-top-row">
            <Link to="/studio" className="db-top-logo" aria-label="CLIP & GO — tableau de bord">
              <LogoMark />
            </Link>
            <nav className="db-crumbs" aria-label="Fil d'Ariane">
              <span className="db-crumb db-crumb-first">Studio</span>
              <span className="db-crumb-sep" aria-hidden="true"><Icon name="chevron" size={12} /></span>
              <span className="db-crumb-cur" aria-current="page">Tableau de bord</span>
            </nav>
            <div className="db-top-tools">
              <label className="db-search">
                <Icon name="search" size={15} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Rechercher un projet, un clip…"
                  aria-label="Rechercher un rendu, un clip ou un projet"
                />
              </label>
              <div className="db-account-wrap">
                <button
                  type="button"
                  className="db-account"
                  aria-label="Compte et options"
                  aria-haspopup="menu"
                  aria-expanded={accountOpen}
                  aria-controls="db-account-menu"
                  onClick={() => setAccountOpen((v) => !v)}
                >
                  <span className="db-avatar" aria-hidden="true">CG</span>
                  <Icon name="chevron" size={13} />
                </button>
                {accountOpen && (
                  <div className="db-account-menu" id="db-account-menu">
                    <Link to="/" className="db-account-item" onClick={() => setAccountOpen(false)}>
                      <Icon name="globe" size={16} /> Retour au site
                    </Link>
                    <button
                      type="button"
                      className="db-account-item db-account-out"
                      onClick={() => {
                        setAccountOpen(false);
                        onLogout();
                      }}
                    >
                      <Icon name="logout" size={16} /> Se déconnecter
                    </button>
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              className="db-burger"
              aria-label={drawerOpen ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={drawerOpen}
              aria-controls="db-drawer"
              onClick={() => setDrawerOpen((v) => !v)}
            >
              <i /><i /><i />
            </button>
          </div>
        </header>

        <main className="db-main">
          {/* ================= Modes + état du moteur ================= */}
          <div className="db-bar db-anim" style={{ "--i": 0 } as StyleVars}>
            <div className="db-modes" role="tablist" aria-label="Mode d'affichage" onKeyDown={onTabKey}>
              {tabBtn("assistant", "Assistant")}
              {tabBtn("overview", "Vue d'ensemble")}
            </div>
            <div className={`db-engine db-engine-${engine.tone}`} role="status" aria-live="polite">
              <i className="db-dot" aria-hidden="true" />
              {engine.label}
            </div>
          </div>

          {loadError && (
            <div className="db-alert" role="alert">
              <Icon name="alert" size={16} />
              <span>{loadError}</span>
              <button type="button" className="db-alert-btn" onClick={retry}>Réessayer</button>
            </div>
          )}

          {mode === "assistant" ? (
            <div key="assistant" id="db-panel-assistant" role="tabpanel" aria-labelledby="db-tab-assistant" className="db-assistant">
              <section className="db-hero" aria-label="Assistant de clipping">
                <div className="db-orb-wrap db-anim-orb" aria-hidden="true">
                  <span className="db-orbit" />
                  <div className="db-orb">
                    <span className="db-orb-logo"><LogoMark /></span>
                  </div>
                </div>

                <p className="db-greet db-anim" style={{ "--base": "120ms" } as StyleVars}>
                  {greetingLabel()} · {todayLabel()}
                </p>

                <h1 className="db-title">
                  <span className="db-line">
                    <span className="db-w" style={{ "--i": 0 } as StyleVars}>Le</span>{" "}
                    <span className="db-w" style={{ "--i": 1 } as StyleVars}>clipping,</span>
                  </span>
                  <span className="db-line">
                    <span className="db-w" style={{ "--i": 2 } as StyleVars}>redessiné.</span>
                  </span>
                </h1>

                <p className="db-sub db-anim" style={{ "--base": "480ms" } as StyleVars}>
                  Collez une vidéo, choisissez un style : vos clips courts, sous-titrés et prêts à publier arrivent ici.
                </p>

                <form className="db-composer db-anim" style={{ "--base": "560ms" } as StyleVars} onSubmit={launch} noValidate>
                  <div className="db-composer-top">
                    <span className="db-composer-badge" aria-hidden="true"><LogoMark /></span>
                    <input
                      ref={inputRef}
                      className="db-input"
                      type="text"
                      inputMode="url"
                      value={url}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        if (formError) setFormError("");
                      }}
                      placeholder={narrow ? "Collez un lien vidéo…" : "Collez un lien vidéo — YouTube, TikTok, Instagram…"}
                      aria-label="Lien de la vidéo à clipper"
                      aria-invalid={!!formError}
                      aria-describedby={formError ? "db-form-err" : undefined}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                  {formError && (
                    <p className="db-form-err" id="db-form-err" role="alert">{formError}</p>
                  )}
                  <div className="db-composer-row">
                    <Link
                      to="/studio/create?tab=upload"
                      className="db-chip db-chip-sq"
                      aria-label="Importer un fichier vidéo"
                      title="Importer un fichier vidéo"
                    >
                      <Icon name="plus" size={16} />
                    </Link>

                    <label className="db-chip db-chip-select">
                      <span className="db-chip-label">Style</span>
                      <select value={style} onChange={(e) => setStyle(e.target.value as StyleId)} aria-label="Style des clips">
                        {STYLES.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                      <Icon name="chevron" size={12} className="db-chip-chev" />
                    </label>

                    <label className="db-chip db-chip-select">
                      <span className="db-chip-label">Plateforme</span>
                      <select
                        value={platform}
                        onChange={(e) => setPlatform(e.target.value as PlatformId)}
                        aria-label="Plateforme cible"
                      >
                        {PLATFORMS.map((p) => (
                          <option key={p.id} value={p.id}>{p.label}</option>
                        ))}
                      </select>
                      <Icon name="chevron" size={12} className="db-chip-chev" />
                    </label>

                    <button
                      type="button"
                      className={`db-chip db-chip-toggle${captions ? " is-on" : ""}`}
                      aria-pressed={captions}
                      onClick={() => setCaptions((v) => !v)}
                    >
                      <span className="db-chip-check" aria-hidden="true">
                        {captions ? <Icon name="check" size={11} /> : null}
                      </span>
                      Sous-titres mot-à-mot
                    </button>

                    <span className="db-grow" />

                    <button type="submit" className="db-send">
                      <Icon name="zap" size={16} /> Lancer le clipping
                    </button>
                  </div>
                </form>

                <section className="db-quick" aria-label="Raccourcis">
                  <Link to="/studio/create" className="db-card db-anim" style={{ "--i": 3 } as StyleVars}>
                    <div className="db-card-head">
                      <span className="db-card-ico db-ico-terra"><Icon name="sparkles" size={19} /></span>
                      <span className="db-card-title">Créer des clips</span>
                    </div>
                    <div className="db-card-foot">
                      <span>Un lien, un style, c'est parti</span>
                      <span className="db-card-arrow" aria-hidden="true"><Icon name="arrow" size={14} /></span>
                    </div>
                  </Link>
                  <Link to="/studio/campaigns/new" className="db-card db-anim" style={{ "--i": 4 } as StyleVars}>
                    <div className="db-card-head">
                      <span className="db-card-ico db-ico-brown"><Icon name="layers" size={19} /></span>
                      <span className="db-card-title">Créer un projet</span>
                    </div>
                    <div className="db-card-foot">
                      <span>Vidéos, brief → clips</span>
                      <span className="db-card-arrow" aria-hidden="true"><Icon name="arrow" size={14} /></span>
                    </div>
                  </Link>
                  <Link to="/studio/library" className="db-card db-anim" style={{ "--i": 5 } as StyleVars}>
                    <div className="db-card-head">
                      <span className="db-card-ico db-ico-sky"><Icon name="film" size={19} /></span>
                      <span className="db-card-title">Bibliothèque</span>
                    </div>
                    <div className="db-card-foot">
                      <span>Téléchargez vos clips MP4</span>
                      <span className="db-card-arrow" aria-hidden="true"><Icon name="arrow" size={14} /></span>
                    </div>
                  </Link>
                </section>
              </section>

              <div className="db-recent">
                <section className="db-panel db-anim" style={{ "--i": 6 } as StyleVars} aria-labelledby="db-h-projects">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="folder" size={16} /></span>
                    <h2 id="db-h-projects">Derniers rendus</h2>
                    {q && <span className="db-count">{fProjects.length}</span>}
                    <Link to="/studio/projects" className="db-more">Tout voir <Icon name="arrow" size={13} /></Link>
                  </div>
                  <ProjectRows items={fProjects.slice(0, 4)} loading={isLoading} failed={failed.projects} query={query} onClear={() => setQuery("")} onRetry={retry} />
                </section>

                <section className="db-panel db-anim" style={{ "--i": 7 } as StyleVars} aria-labelledby="db-h-clips">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="film" size={16} /></span>
                    <h2 id="db-h-clips">Derniers clips</h2>
                    {q && <span className="db-count">{fClips.length}</span>}
                    <Link to="/studio/library" className="db-more">Bibliothèque <Icon name="arrow" size={13} /></Link>
                  </div>
                  <ClipRows items={fClips.slice(0, 4)} loading={isLoading} failed={failed.clips} query={query} onClear={() => setQuery("")} onRetry={retry} />
                </section>
              </div>
            </div>
          ) : (
            <div key="overview" id="db-panel-overview" role="tabpanel" aria-labelledby="db-tab-overview" className="db-overview">
              <h1 className="db-sr">Vue d'ensemble du studio</h1>
              <div className="db-stats">
                {[
                  {
                    label: "Rendus",
                    value: projects === null || failed.projects ? "—" : (status?.stats.projects ?? projects.length),
                    link: "/studio/projects",
                    foot: "Tous les rendus",
                  },
                  {
                    label: "Clips",
                    value: clips === null || failed.clips ? "—" : (status?.stats.clips ?? clips.length),
                    link: "/studio/library",
                    foot: "Bibliothèque",
                  },
                  {
                    label: "Projets",
                    value: campaigns === null || failed.campaigns ? "—" : campaigns.length,
                    link: "/studio/campaigns",
                    foot: "Vidéos, brief",
                  },
                ].map((s, i) => (
                  <Link key={s.label} to={s.link} className="db-stat db-anim" style={{ "--i": i } as StyleVars}>
                    <span className="db-stat-label">{s.label}</span>
                    <span className="db-stat-value">{s.value}</span>
                    <span className="db-stat-foot">{s.foot} <Icon name="arrow" size={12} /></span>
                  </Link>
                ))}
              </div>

              <div className="db-ov-grid">
                <section className="db-panel db-panel-pad db-anim" style={{ "--i": 4 } as StyleVars} aria-labelledby="db-h-dist">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="layers" size={16} /></span>
                    <h2 id="db-h-dist">Répartition des projets</h2>
                  </div>
                  {failed.projects ? (
                    <p className="db-panel-empty">Répartition indisponible : les projets n'ont pas pu être chargés.</p>
                  ) : dist.total === 0 ? (
                    <p className="db-panel-empty">
                      Lancez un premier projet : sa répartition par statut s'affichera ici.
                    </p>
                  ) : (
                    <>
                      <div
                        className="db-dist-bar"
                        role="img"
                        aria-label={`${dist.done} prêts, ${dist.active} en cours, ${dist.error} en erreur`}
                      >
                        {dist.done > 0 && <i className="db-dist-done" style={{ width: `${(dist.done / dist.total) * 100}%` }} />}
                        {dist.active > 0 && <i className="db-dist-run" style={{ width: `${(dist.active / dist.total) * 100}%` }} />}
                        {dist.error > 0 && <i className="db-dist-err" style={{ width: `${(dist.error / dist.total) * 100}%` }} />}
                      </div>
                      <ul className="db-legend">
                        <li><i className="db-dot db-dot-ok" aria-hidden="true" />Prêts à publier<b>{dist.done}</b></li>
                        <li><i className="db-dot db-dot-run" aria-hidden="true" />En cours<b>{dist.active}</b></li>
                        <li><i className="db-dot db-dot-err" aria-hidden="true" />En erreur<b>{dist.error}</b></li>
                      </ul>
                    </>
                  )}
                </section>

                <section className="db-panel db-panel-pad db-anim" style={{ "--i": 5 } as StyleVars} aria-labelledby="db-h-styles">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="sparkles" size={16} /></span>
                    <h2 id="db-h-styles">Styles signature</h2>
                  </div>
                  {failed.projects ? (
                    <p className="db-panel-empty">Styles indisponibles : les projets n'ont pas pu être chargés.</p>
                  ) : (
                    <ul className="db-style-list">
                      {styleCounts.map((s) => (
                        <li key={s.id}>
                          <StyleTile size={30} />
                          <span className="db-style-name">{s.name}</span>
                          <span className="db-style-bar" aria-hidden="true">
                            <i style={{ width: `${(s.n / styleMax) * 100}%` }} />
                          </span>
                          <b>{s.n}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="db-panel db-panel-pad db-anim" style={{ "--i": 6 } as StyleVars} aria-labelledby="db-h-engine">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="zap" size={16} /></span>
                    <h2 id="db-h-engine">Moteur de rendu</h2>
                  </div>
                  <div className={`db-engine-card db-engine-${engine.tone}`}>
                    <span className="db-engine-dot" aria-hidden="true" />
                    <div>
                      <b>{engine.label}</b>
                      <p>{engine.detail || "État du moteur en cours de chargement."}</p>
                    </div>
                  </div>
                  {status && (
                    <ul className="db-facts">
                      <li>
                        <span>Mode</span>
                        <b>{status.runner.localOnline ? "Local, sur ce Mac" : "Cloud (GitHub Actions)"}</b>
                      </li>
                      <li>
                        <span>Source acceptée</span>
                        <b>{status.limits.maxUploadMb} Mo · {status.limits.maxSourceMin} min</b>
                      </li>
                      <li>
                        <span>Dernière veille</span>
                        <b>{status.watchdog?.lastRun ? timeAgo(status.watchdog.lastRun) : "—"}</b>
                      </li>
                    </ul>
                  )}
                  <Link to="/studio/connect" className="db-more db-more-block">
                    Connexions et réglages <Icon name="arrow" size={13} />
                  </Link>
                </section>
              </div>

              <div className="db-recent">
                <section className="db-panel db-anim" style={{ "--i": 7 } as StyleVars} aria-labelledby="db-h-recent-projects">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="folder" size={16} /></span>
                    <h2 id="db-h-recent-projects">Rendus récents</h2>
                    {q && <span className="db-count">{fProjects.length}</span>}
                    <Link to="/studio/projects" className="db-more">Tout voir <Icon name="arrow" size={13} /></Link>
                  </div>
                  <ProjectRows items={fProjects.slice(0, 5)} loading={isLoading} failed={failed.projects} query={query} onClear={() => setQuery("")} onRetry={retry} />
                </section>

                <section className="db-panel db-anim" style={{ "--i": 8 } as StyleVars} aria-labelledby="db-h-recent-campaigns">
                  <div className="db-panel-head">
                    <span className="db-panel-ico"><Icon name="layers" size={16} /></span>
                    <h2 id="db-h-recent-campaigns">Projets récents</h2>
                    {q && <span className="db-count">{fCampaigns.length}</span>}
                    <Link to="/studio/campaigns" className="db-more">Tout voir <Icon name="arrow" size={13} /></Link>
                  </div>
                  <CampaignRows items={fCampaigns.slice(0, 5)} loading={isLoading} failed={failed.campaigns} query={query} onClear={() => setQuery("")} onRetry={retry} />
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ================= Tiroir mobile ================= */}
      <div className={`db-scrim${drawerOpen ? " is-on" : ""}`} aria-hidden="true" onClick={() => setDrawerOpen(false)} />
      <aside
        className="db-drawer"
        id="db-drawer"
        role="dialog"
        aria-modal={drawerOpen ? true : undefined}
        aria-label="Menu du studio"
        aria-hidden={!drawerOpen}
      >
        <div className="db-drawer-head">
          <Link to="/" className="db-drawer-brand" onClick={() => setDrawerOpen(false)}>
            <LogoMark />
            <span>
              <b>CLIP &amp; GO</b>
              <small>by SuccessNFB</small>
            </span>
          </Link>
          <button type="button" className="db-drawer-close" aria-label="Fermer le menu" onClick={() => setDrawerOpen(false)}>
            <Icon name="x" size={20} />
          </button>
        </div>
        <nav className="db-drawer-nav" aria-label="Navigation du studio (menu)">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              onClick={() => setDrawerOpen(false)}
              className={({ isActive }) => `db-drawer-link${isActive ? " is-active" : ""}`}
            >
              <Icon name={n.icon} size={19} />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="db-drawer-foot">
          <div className={`db-engine db-engine-${engine.tone}`}>
            <i className="db-dot" aria-hidden="true" />
            {engine.label}
          </div>
          <Link to="/" className="db-drawer-link" onClick={() => setDrawerOpen(false)}>
            <Icon name="globe" size={19} />
            <span>Retour au site</span>
          </Link>
          <button
            type="button"
            className="db-drawer-link db-drawer-out"
            onClick={() => {
              setDrawerOpen(false);
              onLogout();
            }}
          >
            <Icon name="logout" size={19} />
            <span>Se déconnecter</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
