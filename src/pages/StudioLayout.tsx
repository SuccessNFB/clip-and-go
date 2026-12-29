import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, Logo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";

const NAV = [
  { to: "/studio", label: "Accueil", icon: "home", end: true },
  { to: "/studio/create", label: "Créer", icon: "sparkles" },
  { to: "/studio/campaigns", label: "Projets", icon: "layers" },
  { to: "/studio/projects", label: "Rendus", icon: "folder" },
  { to: "/studio/library", label: "Bibliothèque", icon: "film" },
];

// Barre mobile : cinq entrées lisibles. L'accueil (tableau de bord) reste accessible par le logo
// en haut à gauche.
const MOBILE_NAV = NAV.filter((n) => n.to !== "/studio");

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
              <span className={`dot ${cloudOnline ? "on" : ""}`} />
              <b>Moteur cloud</b>
            </div>
            <span className="engine-state">{cloudOnline ? "En ligne" : "Démarrage à la demande"}</span>
            <small>
              {cloudOnline
                ? "Rendu dans le cloud (GitHub Actions), prêt à créer vos clips."
                : "Réveillé automatiquement dès qu'un projet est prêt (2 à 4 min)."}
            </small>
          </div>
          <button className="side-logout" onClick={onLogout}>
            <Icon name="logout" size={17} /> Déconnexion
          </button>
        </div>
      </aside>

      <div className="studio-main">
        <header className="studio-top">
          <Link to="/studio" className="studio-top-logo" aria-label="Tableau de bord">
            <Logo />
          </Link>
          <Link to="/studio/create" className="btn btn-primary btn-sm">
            <Icon name="plus" size={15} /> Nouveau
          </Link>
        </header>
        <main className="studio-content">
          <Outlet />
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Navigation mobile">
        {MOBILE_NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `mob-link ${isActive ? "active" : ""}`}>
            <Icon name={n.icon} size={20} />
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
