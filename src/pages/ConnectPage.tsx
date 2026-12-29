import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, timeAgo } from "../lib/ui";
import type { StatusInfo } from "../shared/types";

export default function ConnectPage() {
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .status()
      .then(setStatus)
      .catch(() => setError("Impossible de charger l'état du studio."));
  }, []);

  const localOnline = !!status?.runner.localOnline;
  const cloudFallback = !!status?.runner.cloudFallback;
  const cloudOnline = !!status?.runner.cloudOnline;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">Studio · Connexions</span>
          <h1 className="page-title">État du studio</h1>
          <p className="page-sub">
            Tout ce qui fait tourner CLIP &amp; GO, et comment récupérer vos clips pour les publier vous-même sur TikTok,
            Instagram, YouTube ou ailleurs.
          </p>
        </div>
        <Link to="/studio/library" className="btn btn-primary">
          <Icon name="film" size={17} /> Ouvrir la bibliothèque
        </Link>
      </div>

      {error && (
        <div className="alert alert-err">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      {/* Vue d'ensemble */}
      <div className="conn-status-grid">
        <div className="conn-card">
          <span className="conn-icon ci-lime"><Icon name="sparkles" size={20} /></span>
          <span className="conn-label">Workers AI</span>
          <b className="conn-value">Actif</b>
          <p>Whisper large-v3-turbo (transcription) + LLM (analyse virale). Rien à brancher.</p>
        </div>
        <div className="conn-card">
          <span className="conn-icon ci-violet"><Icon name="layers" size={20} /></span>
          <span className="conn-label">Moteur de rendu</span>
          <b className={`conn-value ${localOnline || cloudFallback || cloudOnline ? "ok" : ""}`}>
            {status
              ? localOnline
                ? "Prêt (Mac)"
                : cloudFallback
                  ? cloudOnline
                    ? "Cloud en ligne"
                    : "Cloud prêt (Mac arrêté)"
                  : cloudOnline
                    ? "En ligne"
                    : "En veille"
              : "…"}
          </b>
          <p>
            {localOnline
              ? "Moteur local sur votre Mac."
              : cloudFallback
                ? "Votre Mac est arrêté : le rendu se fait dans le cloud (GitHub Actions)."
                : `GitHub Actions · ${status?.github.repo || "SuccessNFB/clip-and-go"}.`}
            {status?.runner.lastSeen ? ` Dernier signe ${timeAgo(status.runner.lastSeen)}.` : " Démarre à la demande."}
          </p>
        </div>
        <div className="conn-card">
          <span className="conn-icon ci-coral"><Icon name="globe" size={20} /></span>
          <span className="conn-label">Stockage des clips</span>
          <b className="conn-value ok">GitHub Releases</b>
          <p>Les MP4 et couvertures sont publiés dans les releases du dépôt. Lecture et téléchargement directs.</p>
        </div>
        <div className="conn-card">
          <span className="conn-icon ci-blue"><Icon name="download" size={20} /></span>
          <span className="conn-label">Publication</span>
          <b className="conn-value ok">Manuelle</b>
          <p>
            Aucun réseau n'est branché au studio : vous téléchargez le MP4 et la légende, puis publiez sur vos comptes.
          </p>
        </div>
      </div>

      {/* Checklist */}
      <section className="card card-pad">
        <div className="card-head">
          <span className="step-badge"><Icon name="check" size={16} /></span>
          <div>
            <h2>Votre checklist</h2>
            <p>Tout est déjà prêt côté studio : il ne reste qu'à publier vos clips.</p>
          </div>
        </div>
        <ul className="checklist">
          <li className="done">
            <span className="chk"><Icon name="check" size={14} /></span>
            <div>
              <b>Studio CLIP &amp; GO — prêt</b>
              <p>Worker Cloudflare, base et stockage Neon (projet « CLIP & GO »), Workers AI et dépôt GitHub du moteur de rendu sont branchés.</p>
            </div>
            <span className="pill pill-ok"><span className="pill-dot" /> Actif</span>
          </li>
          <li className="done">
            <span className="chk"><Icon name="check" size={14} /></span>
            <div>
              <b>Rendu des clips — prêt</b>
              <p>Chaque projet rend ses clips en 1080×1920 avec le style choisi, puis les range dans la bibliothèque.</p>
            </div>
            <span className="pill pill-ok"><span className="pill-dot" /> Actif</span>
          </li>
          <li>
            <span className="chk"><span>3</span></span>
            <div>
              <b>Publication — à vous de jouer</b>
              <p>
                Ouvrez un clip dans la bibliothèque, téléchargez le MP4 et copiez la légende préparée par le studio, puis
                publiez-le manuellement sur le réseau de votre choix.
              </p>
            </div>
            <Link to="/studio/library" className="btn btn-soft btn-xs">
              Bibliothèque <Icon name="arrow" size={13} />
            </Link>
          </li>
        </ul>
      </section>

      {/* Guide publication manuelle */}
      <section className="conn-section">
        <div className="section-head-sm">
          <h2><span className="num">A</span> Publier un clip à la main</h2>
          <p>Trois étapes, depuis la bibliothèque jusqu'à votre réseau social.</p>
        </div>
        <div className="conn-two-col">
          <article className="card card-pad option-card recommended">
            <span className="option-flag">Le plus simple</span>
            <h3><Icon name="download" size={18} /> Depuis la bibliothèque</h3>
            <ol className="steps-mini">
              <li>Ouvrez <Link to="/studio/library" className="inline-link">la bibliothèque</Link> et repérez le clip rendu.</li>
              <li>Cliquez sur « MP4 » pour télécharger la vidéo 1080×1920 (ou ouvrez le clip pour vérifier le titre et la légende).</li>
              <li>Cliquez sur « Copier la légende » : le texte et les hashtags sont prêts pour la description.</li>
              <li>Publiez le fichier sur TikTok, Instagram Reels, YouTube Shorts, LinkedIn ou X depuis votre téléphone ou votre ordinateur.</li>
            </ol>
            <div className="option-foot">
              <code>MP4 1080×1920 · H.264 · audio conservé</code>
            </div>
          </article>
          <article className="card card-pad option-card">
            <h3><Icon name="edit" size={18} /> Depuis la page du projet</h3>
            <ol className="steps-mini">
              <li>Ouvrez un projet dans <Link to="/studio/projects" className="inline-link">Projets</Link> : chaque clip prêt apparaît avec sa vignette.</li>
              <li>Survolez la vignette pour lire l'extrait, ou ouvrez le clip pour régler le titre, l'accroche et les hashtags.</li>
              <li>Enregistrez vos retouches : la légende copiée dans la modale reprend le texte à jour.</li>
              <li>Rangez vos fichiers par réseau (TikTok, Reels, Shorts) avant de les importer dans l'application.</li>
            </ol>
            <div className="option-foot">
              <code>Aucune connexion de compte requise</code>
            </div>
          </article>
        </div>
        <div className="alert alert-info">
          <Icon name="alert" size={16} />
          <div>
            <b>Formats conseillés</b>
            <p>
              Les clips sont verticaux 9:16. Sur TikTok et Reels, ajoutez la légende copiée puis les hashtags ; sur
              Shorts, gardez la même légende et le même titre. La musique du clip est déjà intégrée au fichier.
            </p>
          </div>
        </div>
      </section>

      {/* Cloudflare */}
      <div className="conn-two-col">
        <section className="card card-pad">
          <div className="card-head">
            <span className="step-badge"><Icon name="bolt" size={16} /></span>
            <div>
              <h2>Rien à payer, aucune offre payante</h2>
              <p>Le studio fonctionne avec les offres gratuites (Cloudflare Free et moteur local sur votre Mac).</p>
            </div>
          </div>
          <p className="conn-text">
            Le rendu vidéo tourne sur votre Mac via le moteur local, sans GitHub Actions : chaque génération démarre
            automatiquement en quelques secondes. Si le moteur local est désactivé, GitHub Actions prend le relais
            gratuitement sur le dépôt public. Les clips sont stockés dans les releases GitHub du dépôt. Aucun abonnement
            Cloudflare n'est nécessaire.
          </p>
          <Link to="/studio/create" className="btn btn-primary btn-sm">
            <Icon name="plus" size={15} /> Commencer un projet
          </Link>
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <span className="step-badge"><Icon name="film" size={16} /></span>
            <div>
              <h2>Ce que le studio prépare pour vous</h2>
              <p>Le plus long est fait : il ne reste que le geste de publication.</p>
            </div>
          </div>
          <p className="conn-text">
            Pour chaque clip, le studio choisit le meilleur moment, écrit le titre et l'accroche, habille la vidéo avec le
            style de votre choix (10 styles disponibles) et prépare la légende avec ses hashtags. Vous récupérez un MP4
            prêt à poster, sans retouche obligatoire.
          </p>
          <Link to="/studio/library" className="btn btn-soft btn-sm">
            <Icon name="film" size={15} /> Voir mes clips
          </Link>
        </section>
      </div>

      <section className="card card-pad conn-tech">
        <h2>Rappel technique — secrets et variables</h2>
        <div className="tech-grid">
          <div>
            <h3>Cloudflare Worker (secrets)</h3>
            <ul className="kv-list">
              <li><code>STUDIO_PASSWORD</code><span>Code d'accès au studio</span></li>
              <li><code>SESSION_SECRET</code><span>Signature des cookies de session</span></li>
              <li><code>RUNNER_SECRET</code><span>Jeton du moteur cloud (secours GitHub Actions)</span></li>
              <li><code>LOCAL_RUNNER_SECRET</code><span>Jeton dédié au moteur local sur votre Mac</span></li>
              <li><code>GITHUB_DISPATCH_TOKEN</code><span>Secours : réveille le workflow GitHub Actions</span></li>
            </ul>
          </div>
          <div>
            <h3>Dépôt GitHub (secours Actions)</h3>
            <ul className="kv-list">
              <li><code>RUNNER_SECRET</code><span>Secret Actions identique à celui du Worker</span></li>
              <li><code>APP_URL</code><span>Variable Actions : adresse du Worker</span></li>
            </ul>
          </div>
          <div>
            <h3>Moteur local (Mac)</h3>
            <ul className="kv-list">
              <li><code>LOCAL_RUNNER_SECRET</code><span>Même jeton que celui du Worker</span></li>
              <li><code>APP_URL</code><span>Adresse du Worker pour recevoir les projets</span></li>
            </ul>
          </div>
        </div>
        {status && (
          <p className="conn-text small">
            État actuel : moteur {status.runner.online ? "en ligne" : "en veille"} · {status.stats.projects} projet(s),{" "}
            {status.stats.clips} clip(s).
            {status.runner.lastSeen ? ` Dernier ping du moteur : ${timeAgo(status.runner.lastSeen)}.` : ""}
          </p>
        )}
      </section>
    </div>
  );
}
