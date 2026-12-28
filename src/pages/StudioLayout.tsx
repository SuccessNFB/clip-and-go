import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, Logo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";

const NAV = [
  { to: "/studio", label: "Créer", icon: "sparkles", end: true },
  { to: "/studio/campaigns", label: "Campagnes", icon: "layers" },
  { to: "/studio/projects", label: "Projets", icon: "folder" },
  { to: "/studio/library", label: "Bibliothèque", icon: "film" },
  { to: "/studio/publish", label: "Publier", icon: "calendar" },
  { to: "/studio/connect", label: "Connexions", icon: "plug" },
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

  const online = status?.runner.online ?? false;

  return (
    <div className="studio">
      <aside className="side">
        <Link to="/" className="side-logo" title="Retour à l'accueil">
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
          <div className="engine-card">
            <div className="engine-row">
              <span className={`dot ${online ? "on" : ""}`} />
              <b>Moteur cloud</b>
            </div>
            <span className="engine-state">{online ? "En ligne" : "Démarrage à la demande"}</span>
            <small>{online ? "prêt à rendre vos clips" : "réveillé dès qu'un projet est prêt"}</small>
          </div>
          <button className="side-logout" onClick={onLogout}>
            <Icon name="logout" size={17} /> Déconnexion
          </button>
        </div>
      </aside>

      <div className="studio-main">
        <header className="studio-top">
          <Link to="/" className="studio-top-logo">
            <Logo />
          </Link>
          <Link to="/studio" className="btn btn-primary btn-sm">
            <Icon name="plus" size={15} /> Nouveau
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
