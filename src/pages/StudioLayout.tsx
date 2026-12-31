import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, Logo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";
import { ClipioMascot } from "../components/ClipioMascot";

const NAV = [
  { to: "/studio", label: "Accueil", icon: "home", end: true },
  { to: "/studio/chat", label: "Chat", icon: "chat" },
  { to: "/studio/library", label: "Bibliothèque", icon: "library" },
  { to: "/studio/campaigns", label: "Projets", icon: "projects" },
];

export default function StudioLayout({ onLogout }: { onLogout: () => void }) {
  const { pathname } = useLocation();
  const [status, setStatus] = useState<StatusInfo | null>(null);
  // Une seule entrée Clipio par page : ces pages ont déjà leur propre bulle ou espace de chat.
  const hasOwnClipio =
    pathname === "/studio" ||
    pathname === "/studio/" ||
    pathname.startsWith("/studio/chat") ||
    pathname.startsWith("/studio/session") ||
    pathname.startsWith("/studio/projects/") ||
    pathname === "/studio/campaigns/new" ||
    /^\/studio\/campaigns\/[^/]+\/?$/.test(pathname);

  useEffect(() => {
    let alive = true;
    const load = () => api.status().then((s) => alive && setStatus(s)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 25000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  const cloudOnline = status?.runner.online ?? false;

  return (
    <div className="studio ax-studio">
      <aside className="side ax-side">
        <Link to="/studio" className="side-logo ax-brand" aria-label="Accueil du studio">
          <Logo />
        </Link>
        <p className="ax-side-label">Espace de travail</p>
        <nav className="side-nav ax-nav" aria-label="Navigation du studio">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) => `side-link ax-nav-link ${isActive ? "active" : ""}`}
            >
              <span className="ax-nav-ico">
                <Icon name={n.icon} size={18} />
              </span>
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="side-foot ax-side-foot">
          {!hasOwnClipio && (
            <Link to="/studio/chat" className="side-clipio ax-clipio-card" aria-label="Ouvrir le chat avec Clipio">
              <ClipioMascot size="default" awake={cloudOnline} mood={cloudOnline ? "working" : "idle"} talking={cloudOnline} />
              <span className="side-clipio-text">
                <b>Parler à Clipio</b>
                <small>Tendances, sons et idées</small>
              </span>
              <Icon name="arrow" size={16} />
            </Link>
          )}

          <button className="side-logout ax-logout" onClick={onLogout}>
            <Icon name="logout" size={17} /> Déconnexion
          </button>
        </div>
      </aside>

      <div className="studio-main ax-main">
        <header className="studio-top ax-top">
          <Link to="/studio" className="studio-top-logo ax-top-brand" aria-label="Accueil du studio">
            <Logo compact />
            <span className="ax-top-name">CLIP&amp;GO</span>
          </Link>
          <Link to="/studio" className="btn btn-primary btn-sm ax-top-cta">
            <Icon name="sparkles" size={15} /> Créer des clips
          </Link>
        </header>
        <main className="studio-content ax-content">
          <Outlet />
        </main>
      </div>

      <nav className="mobile-nav ax-mobile-nav" aria-label="Navigation mobile">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `mob-link ax-mob-link ${isActive ? "active" : ""}`}>
            <Icon name={n.icon} size={21} />
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
