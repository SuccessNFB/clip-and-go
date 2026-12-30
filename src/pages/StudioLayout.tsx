import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, Logo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";
import { ClipioMascot } from "../components/ClipioMascot";

const NAV = [
  { to: "/studio", label: "Accueil", icon: "home", end: true },
  { to: "/studio/chat", label: "Chat", icon: "sparkles" },
  { to: "/studio/library", label: "Bibliothèque", icon: "film" },
  { to: "/studio/campaigns", label: "Projets", icon: "layers" },
];

export default function StudioLayout({ onLogout }: { onLogout: () => void }) {
  const [status, setStatus] = useState<StatusInfo | null>(null);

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
    <div className="studio">
      <aside className="side">
        <Link to="/studio" className="side-logo" title="Accueil du studio">
          <Logo />
        </Link>
        <nav className="side-nav" aria-label="Navigation du studio">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) => `side-link ${isActive ? "active" : ""}`}
            >
              <Icon name={n.icon} size={19} />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div className="side-engine" title="Le rendu se fait dans le cloud Vercel, à la demande.">
            <span className={`dot ${cloudOnline ? "on" : ""}`} />
            <span>{cloudOnline ? "Rendu cloud actif" : "Rendu cloud prêt"}</span>
          </div>
          <Link to="/studio/chat" className="side-clipio" title="Espace chat Clipio, votre cerveau clipping">
            <ClipioMascot size="compact" awake={cloudOnline} mood={cloudOnline ? "working" : "idle"} />
            <span className="side-clipio-text">
              <b>Clipio · Chat</b>
              <small>Marque, tendances & sons</small>
            </span>
          </Link>
          <button className="side-logout" onClick={onLogout}>
            <Icon name="logout" size={17} /> Déconnexion
          </button>
        </div>
      </aside>

      <div className="studio-main">
        <header className="studio-top">
          <Link to="/studio" className="studio-top-logo" aria-label="Accueil du studio">
            <Logo />
          </Link>
          <Link to="/studio" className="btn btn-primary btn-sm">
            <Icon name="plus" size={15} /> Nouveau clip
          </Link>
        </header>
        <main className="studio-content">
          <Outlet />
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Navigation mobile">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `mob-link ${isActive ? "active" : ""}`}>
            <Icon name={n.icon} size={20} />
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
