import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { api } from "../lib/api";
import { probeLocalRunner, wakeLocalRunner, type LocalRunnerHealth } from "../lib/localRunner";
import { Icon, Logo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";

const NAV = [
  { to: "/studio", label: "Accueil", icon: "home", end: true },
  { to: "/studio/create", label: "Créer", icon: "sparkles" },
  { to: "/studio/campaigns", label: "Projets", icon: "layers" },
  { to: "/studio/projects", label: "Rendus", icon: "folder" },
  { to: "/studio/library", label: "Bibliothèque", icon: "film" },
  { to: "/studio/connect", label: "Connexions", icon: "plug" },
];

// Barre mobile : six entrées lisibles. L'accueil (tableau de bord) reste accessible par le logo
// en haut à gauche ; Connexions reste dans la barre latérale desktop et le tiroir du dashboard.
const MOBILE_NAV = NAV.filter((n) => n.to !== "/studio");

export default function StudioLayout({ onLogout }: { onLogout: () => void }) {
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [local, setLocal] = useState<LocalRunnerHealth | null>(null);
  const [waking, setWaking] = useState(false);
  const [wakeNote, setWakeNote] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () => api.status().then((s) => alive && setStatus(s)).catch(() => undefined);
    const probe = () => probeLocalRunner().then((h) => alive && setLocal(h));
    load();
    probe();
    const t = window.setInterval(load, 25000);
    const tLocal = window.setInterval(probe, 8000);
    return () => {
      alive = false;
      window.clearInterval(t);
      window.clearInterval(tLocal);
    };
  }, []);

  async function wakeNow() {
    if (waking) return;
    setWaking(true);
    try {
      const ok = await wakeLocalRunner();
      setWakeNote(ok ? "Rendu réveillé sur ce Mac." : "Moteur local injoignable : relancez-le sur le Mac.");
      await probeLocalRunner().then(setLocal);
    } finally {
      setWaking(false);
      window.setTimeout(() => setWakeNote(""), 5000);
    }
  }

  const online = status?.runner.online ?? false;
  const localEnabled = status?.runner.localEnabled ?? false;
  // Le Worker peut confirmer le mode local par heartbeat même si la sonde directe est bloquée.
  const remoteLocal = localEnabled && status?.runner.localOnline === true;
  const localOnline = !!local || remoteLocal;
  const localMode = localEnabled || !!local;
  // Mac arrêté (ou hors de portée) : le cloud GitHub Actions prend le relais automatiquement.
  const cloudFallback = localMode && !localOnline && status?.github.dispatchConfigured !== false;
  const cloudOnline = Boolean(status?.runner.cloudOnline);
  // Sonde locale OK mais dernier ping Worker en échec : le moteur ne peut pas prendre de projet.
  const workerUnreachable = !!local && local.workerConnected === false;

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
          {localMode && !cloudFallback ? (
            <div className="engine-card">
              <div className="engine-row">
                <span className={`dot ${localOnline && !workerUnreachable ? "on" : ""}`} />
                <b>Moteur local</b>
              </div>
              <span className="engine-state">
                {localOnline
                  ? workerUnreachable
                    ? "Serveur injoignable"
                    : local?.busy
                      ? "Rendu en cours…"
                      : "Prêt sur ce Mac"
                  : "Arrêté"}
              </span>
              <small>
                {localOnline
                  ? workerUnreachable
                    ? "Connexion au Worker impossible : vérifiez le réseau ou relancez scripts/setup-local-runner.sh."
                    : local?.activeProject
                      ? `Projet ${local.activeProject}`
                      : "Rendu sur votre Mac, sans GitHub Actions"
                  : "Lancez « CLIP & GO Moteur local » sur ce Mac"}
              </small>
              {local && !workerUnreachable && (
                <button type="button" className="engine-btn" onClick={wakeNow} disabled={waking}>
                  {waking ? "Réveil…" : "Rendre maintenant"}
                </button>
              )}
              {!local && localOnline && <small>Détail en direct indisponible depuis ce navigateur.</small>}
              {wakeNote && <small className="engine-note">{wakeNote}</small>}
            </div>
          ) : (
            <div className="engine-card">
              <div className="engine-row">
                <span className={`dot ${cloudOnline || (!localMode && online) ? "on" : ""}`} />
                <b>Moteur cloud</b>
              </div>
              <span className="engine-state">
                {cloudOnline || (!localMode && online) ? "En ligne" : "Démarrage à la demande"}
              </span>
              <small>
                {localMode
                  ? "Votre Mac est arrêté : le rendu se fait dans le cloud (GitHub Actions)."
                  : cloudOnline || online
                    ? "prêt à rendre vos clips"
                    : "réveillé dès qu'un projet est prêt"}
              </small>
            </div>
          )}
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
