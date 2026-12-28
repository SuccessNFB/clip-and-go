import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Icon, Logo } from "../lib/ui";
import { STYLES } from "../shared/types";

function MockClip({
  variant,
  className = "",
  title,
  caption,
  score,
  platform,
}: {
  variant: "neon" | "clean" | "emerald";
  className?: string;
  title: React.ReactNode;
  caption: { text: string; on?: boolean }[];
  score: number;
  platform: string;
}) {
  return (
    <div className={`mock-clip mc-${variant} ${className}`}>
      <div className="mc-head">
        <span className="mc-mark">C&amp;G</span>
        <span className="mc-brand">CLIP &amp; GO</span>
        <span className="mc-plat">{platform}</span>
      </div>
      <div className="mc-title">{title}</div>
      <div className="mc-screen">
        <div className="mc-screen-bar" />
        <div className="mc-avatar" />
        <div className="mc-lines">
          <span />
          <span />
          <span />
        </div>
      </div>
      <div className="mc-caption">
        {caption.map((w, i) => (
          <span key={i} className={w.on ? "on" : ""}>
            {w.text}
          </span>
        ))}
      </div>
      <div className="mc-progress">
        <i />
      </div>
      <div className="mc-score">
        <b>{score}</b>
        <span>potentiel</span>
      </div>
    </div>
  );
}

const FAQS = [
  {
    q: "Comment fonctionne CLIP & GO ?",
    a: "Vous collez un lien (YouTube, TikTok, Instagram, lien .mp4) ou importez un fichier. Le moteur cloud transcrit la vidéo avec Whisper, détecte les moments à fort potentiel avec un LLM, puis rend chaque clip en 1080×1920 avec sous-titres mot-à-mot, titre d'accroche et habillage graphique. Vous téléchargez le MP4 ou vous le programmez avec Postiz.",
  },
  {
    q: "Combien de temps prend un projet ?",
    a: "Comptez 1 à 2 minutes par clip en moteur Signature (HyperFrames), parfois moins en moteur Rapide. Le temps total dépend de la durée de la vidéo source et du nombre de clips demandés.",
  },
  {
    q: "Quelles sont les limites ?",
    a: "Jusqu'à 10 clips par projet, 45 minutes de vidéo source et 400 Mo pour un fichier importé. Trois projets peuvent être en file en même temps.",
  },
  {
    q: "Où sont stockés mes clips ?",
    a: "Les vidéos sources et les transcriptions restent dans votre espace Cloudflare (KV et D1). Les clips finaux sont publiés dans les releases GitHub du projet pour être lus et téléchargés librement. Vous pouvez supprimer un projet à tout moment depuis le studio.",
  },
  {
    q: "Est-ce que je dois obligatoirement utiliser Postiz ?",
    a: "Non. Vous pouvez télécharger chaque clip et copier sa légende pour publier manuellement. Postiz sert à automatiser la publication et la programmation sur TikTok, Instagram, YouTube, X, LinkedIn et d'autres réseaux.",
  },
  {
    q: "Est-ce open-source ?",
    a: "Oui. Le studio s'appuie sur AutoClip (MIT) pour la méthode d'analyse, HyperFrames (Apache-2.0) pour le rendu vidéo et Postiz (AGPL-3.0) pour la publication. Le code du studio est dans le dépôt GitHub du projet.",
  },
];

const OFFERS = [
  {
    name: "Solo",
    price: "49",
    tag: "Pour un créateur",
    features: ["10 clips par mois", "1 compte social", "Sous-titres et titre auto", "Export 1080×1920"],
  },
  {
    name: "Créateur",
    price: "149",
    tag: "Le plus vendu",
    featured: true,
    features: ["50 clips par mois", "5 comptes sociaux", "4 styles graphiques", "Programmation Postiz incluse"],
  },
  {
    name: "Agence",
    price: "499",
    tag: "Pour les studios",
    features: ["Clips illimités", "20 comptes sociaux", "Projets illimités", "Accompagnement prioritaire"],
  },
];

export default function Landing({ authed }: { authed: boolean | null }) {
  const [status, setStatus] = useState<{ runnerOnline: boolean; stats: { projects: number; clips: number } } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    api.publicStatus().then(setStatus).catch(() => undefined);
  }, []);

  const studioHref = authed ? "/studio" : "/login";

  return (
    <div className="landing">
      <header className="nav">
        <Link to="/" className="nav-logo" aria-label="CLIP & GO by SuccessNFB">
          <Logo />
        </Link>
        <nav className={`nav-links ${menuOpen ? "open" : ""}`}>
          <a href="#pipeline" onClick={() => setMenuOpen(false)}>Comment ça marche</a>
          <a href="#styles" onClick={() => setMenuOpen(false)}>Styles</a>
          <a href="#tools" onClick={() => setMenuOpen(false)}>Open-source</a>
          <a href="#money" onClick={() => setMenuOpen(false)}>Tarifs</a>
          <a href="#faq" onClick={() => setMenuOpen(false)}>FAQ</a>
        </nav>
        <div className="nav-actions">
          <Link to={studioHref} className="btn btn-primary btn-sm">
            Ouvrir le studio <Icon name="arrow" size={16} />
          </Link>
          <button className="nav-burger" onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
            <Icon name={menuOpen ? "x" : "menu"} size={22} />
          </button>
        </div>
      </header>

      <section className="hero">
        <div className="hero-glow g1" />
        <div className="hero-glow g2" />
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="live-dot" /> Studio de clipping open-source · Cloudflare
          </div>
          <h1>
            Une longue vidéo.
            <br />
            Des clips qui <span className="hl">arrêtent le scroll.</span>
          </h1>
          <p className="hero-sub">
            CLIP &amp; GO analyse votre vidéo, trouve les moments à fort potentiel, taille des clips 9:16 sous-titrés
            mot-à-mot et vous aide à les publier. Sans studio de montage. Sans logiciel à installer.
          </p>
          <div className="hero-cta">
            <Link to={studioHref} className="btn btn-primary btn-lg">
              <Icon name="sparkles" size={18} /> Créer mes premiers clips
            </Link>
            <a href="#pipeline" className="btn btn-ghost btn-lg">
              Voir comment ça marche
            </a>
          </div>
          <div className="hero-proof">
            <div className="proof-item">
              <b>{status ? status.stats.clips : "—"}</b>
              <span>clips générés</span>
            </div>
            <div className="proof-item">
              <b>{status?.runnerOnline ? "En ligne" : "Prêt"}</b>
              <span>moteur cloud</span>
            </div>
            <div className="proof-item">
              <b>3</b>
              <span>outils open-source</span>
            </div>
            <div className="proof-item">
              <b>9:16</b>
              <span>Full HD 1080p</span>
            </div>
          </div>
        </div>

        <div className="hero-stage" aria-hidden="true">
          <MockClip
            variant="neon"
            className="mc-a"
            platform="TikTok"
            score={92}
            title={
              <>
                ARRÊTEZ DE <em>TOUT</em> FILMER
              </>
            }
            caption={[{ text: "LE MEILLEUR" }, { text: "CONTENU", on: true }, { text: "EXISTE DÉJÀ" }]}
          />
          <MockClip
            variant="clean"
            className="mc-b"
            platform="Reels"
            score={88}
            title={
              <>
                3 CLIENTS EN <em>UNE</em> SEMAINE
              </>
            }
            caption={[{ text: "VOICI LA" }, { text: "MÉTHODE", on: true }, { text: "EXACTE" }]}
          />
          <MockClip
            variant="emerald"
            className="mc-c"
            platform="Shorts"
            score={84}
            title={
              <>
                LA PREMIÈRE <em>SECONDE</em> DÉCIDE DE TOUT
              </>
            }
            caption={[{ text: "80 %" }, { text: "REGARDENT" }, { text: "SANS LE SON", on: true }]}
          />
          <div className="float-chip chip-1">
            <Icon name="bolt" size={16} /> Score viral <b>92</b>
          </div>
          <div className="float-chip chip-2">
            <Icon name="layers" size={16} /> HyperFrames · 1080×1920
          </div>
          <div className="float-chip chip-3">
            <span className="live-dot" /> Sous-titres mot-à-mot
          </div>
        </div>
      </section>

      <div className="marquee" aria-hidden="true">
        <div className="marquee-track">
          {[0, 1].map((k) => (
            <div className="marquee-group" key={k}>
              <span>TikTok</span><i>✦</i>
              <span>Instagram Reels</span><i>✦</i>
              <span>YouTube Shorts</span><i>✦</i>
              <span>Sous-titres mot-à-mot</span><i>✦</i>
              <span>4 styles signature</span><i>✦</i>
              <span>Score de potentiel viral</span><i>✦</i>
              <span>Programmation Postiz</span><i>✦</i>
              <span>Open-source</span><i>✦</i>
            </div>
          ))}
        </div>
      </div>

      <section className="section" id="pipeline">
        <div className="section-head">
          <span className="kicker">Le pipeline</span>
          <h2>
            De la vidéo brute au clip prêt à poster, <span className="hl">en 4 étapes.</span>
          </h2>
          <p>Chaque étape tourne dans le cloud. Vous gardez le contrôle : titre, légende, score et publication.</p>
        </div>
        <div className="steps">
          {[
            {
              n: "01",
              icon: "link",
              title: "Importez la source",
              text: "Collez un lien YouTube, TikTok, Instagram ou un lien .mp4. Ou importez directement votre fichier vidéo (jusqu'à 400 Mo).",
            },
            {
              n: "02",
              icon: "sparkles",
              title: "L'IA trouve les moments forts",
              text: "Whisper transcrit chaque mot avec son horodatage. Le LLM repère les accroches, histoires et punchlines qui méritent un clip, et les note.",
            },
            {
              n: "03",
              icon: "layers",
              title: "HyperFrames rend le clip",
              text: "Recadrage 9:16 intelligent, sous-titres mot-à-mot en gros caractères, titre d'accroche, barre de progression et votre signature. En 1080×1920.",
            },
            {
              n: "04",
              icon: "calendar",
              title: "Publiez ou téléchargez",
              text: "Téléchargez le MP4, copiez la légende et les hashtags préparés par l'IA, ou programmez la publication avec Postiz.",
            },
          ].map((s) => (
            <article className="step-card" key={s.n}>
              <div className="step-top">
                <span className="step-n">{s.n}</span>
                <span className="step-icon"><Icon name={s.icon} size={20} /></span>
              </div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section section-alt" id="styles">
        <div className="section-head">
          <span className="kicker">Styles signature</span>
          <h2>
            Quatre habillages pensés pour <span className="hl">retenir l'attention.</span>
          </h2>
          <p>Changez de style en un clic. Les polices, couleurs et animations s'adaptent automatiquement à chaque clip.</p>
        </div>
        <div className="styles-grid">
          {STYLES.map((st) => (
            <article key={st.id} className={`style-card style-card-${st.id}`}>
              <div className="style-preview" style={{ background: st.bg, color: st.ink }}>
                <div className="sp-bar" style={{ background: st.accent }} />
                <div className="sp-title" style={{ color: st.id === "clean" ? st.ink : st.ink }}>
                  {st.preview.split(" ")[0]} <span style={{ color: st.id === "clean" ? st.accent : st.accent }}>{st.preview.split(" ").slice(1).join(" ")}</span>
                </div>
                <div className="sp-cap">
                  <span style={{ background: st.accent, color: st.id === "street" ? "#120b06" : st.id === "emerald" ? "#04140f" : st.id === "clean" ? "#15130f" : "#08090c" }}>
                    VOTRE
                  </span>
                  <span>ACCROCHE</span>
                </div>
                <div className="sp-progress" style={{ background: "rgba(128,128,128,.3)" }}>
                  <i style={{ background: st.accent }} />
                </div>
              </div>
              <div className="style-body">
                <div className="style-title-row">
                  <h3>{st.name}</h3>
                  <span className="swatch-dot" style={{ background: st.accent }} />
                </div>
                <p>{st.description}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="section" id="tools">
        <div className="section-head">
          <span className="kicker">100 % open-source</span>
          <h2>
            Trois outils éprouvés. <span className="hl">Un seul studio.</span>
          </h2>
          <p>
            CLIP &amp; GO assemble les meilleurs briques open-source du clipping et les fait tourner dans le cloud
            Cloudflare, sans rien installer sur votre ordinateur.
          </p>
        </div>
        <div className="tools-grid">
          <article className="tool-card">
            <div className="tool-head">
              <span className="tool-badge tb-lime">AutoClip</span>
              <span className="tool-lic">MIT</span>
            </div>
            <h3>Le cerveau éditorial</h3>
            <p>
              La méthode « hook-first » d'AutoClip guide la sélection : accroche dans les 3 premières secondes, bonus
              pour les chiffres et les questions, pénalité pour les ouvertures plates.
            </p>
            <ul>
              <li>Découpage sur les débuts et fins de phrase</li>
              <li>Score détaillé : accroche, clarté, émotion, partage</li>
              <li>Titre, légende et hashtags prêts à poster</li>
            </ul>
            <a href="https://github.com/zhouxiaoka/autoclip" target="_blank" rel="noreferrer" className="tool-link">
              github.com/zhouxiaoka/autoclip <Icon name="external" size={14} />
            </a>
          </article>
          <article className="tool-card tool-card-featured">
            <div className="tool-head">
              <span className="tool-badge tb-coral">HyperFrames</span>
              <span className="tool-lic">Apache-2.0</span>
            </div>
            <h3>Le moteur de rendu</h3>
            <p>
              Chaque clip est une composition HTML/CSS/JS animée avec GSAP, rendue image par image dans Chromium puis
              encodée en MP4 H.264 par FFmpeg. Déterministe et net.
            </p>
            <ul>
              <li>Sous-titres mot-à-mot animés</li>
              <li>Titres d'accroche et barre de progression</li>
              <li>Sortie 1080×1920 à 30 i/s</li>
            </ul>
            <a href="https://github.com/heygen-com/hyperframes" target="_blank" rel="noreferrer" className="tool-link">
              github.com/heygen-com/hyperframes <Icon name="external" size={14} />
            </a>
          </article>
          <article className="tool-card">
            <div className="tool-head">
              <span className="tool-badge tb-violet">Postiz</span>
              <span className="tool-lic">AGPL-3.0</span>
            </div>
            <h3>Le facteur multi-réseaux</h3>
            <p>
              Postiz publie et programme vos clips sur TikTok, Instagram, YouTube, X, LinkedIn, Threads, Facebook,
              Pinterest et plus. CLIP &amp; GO s'y connecte par son API publique.
            </p>
            <ul>
              <li>Connexion par clé API (Postiz Cloud ou self-hosted)</li>
              <li>Choix de la chaîne, légende éditable, date de publication</li>
              <li>File de publication suivie dans le studio</li>
            </ul>
            <a href="https://github.com/gitroomhq/postiz-app" target="_blank" rel="noreferrer" className="tool-link">
              github.com/gitroomhq/postiz-app <Icon name="external" size={14} />
            </a>
          </article>
        </div>
        <div className="stack-strip">
          <div><Icon name="shield" size={18} /> <b>Cloudflare Workers</b><span>API &amp; interface</span></div>
          <div><Icon name="sparkles" size={18} /> <b>Workers AI</b><span>Whisper + LLM</span></div>
          <div><Icon name="layers" size={18} /> <b>D1 + KV</b><span>Projets &amp; imports</span></div>
          <div><Icon name="globe" size={18} /> <b>GitHub Releases</b><span>Stockage des clips</span></div>
        </div>
      </section>

      <section className="section section-alt" id="money">
        <div className="section-head">
          <span className="kicker">Monétisation</span>
          <h2>
            Vos clips travaillent pour vous. <span className="hl">Voici comment en vivre.</span>
          </h2>
          <p>Trois modèles simples pour transformer CLIP &amp; GO en revenus, dès cette semaine.</p>
        </div>
        <div className="money-grid">
          <article className="money-card">
            <span className="money-icon"><Icon name="users" size={20} /></span>
            <h3>Vendez des clips clé en main</h3>
            <p>
              Podcasteurs, coachs, agences : proposez un pack de 10 clips par mois. Vous produisez en quelques minutes
              ce qui leur prend des heures.
            </p>
            <span className="money-hint">Ex. : 300 à 800 € / mois par client</span>
          </article>
          <article className="money-card">
            <span className="money-icon"><Icon name="wallet" size={20} /></span>
            <h3>Développez vos propres chaînes</h3>
            <p>
              Publiez chaque jour sur TikTok, Reels et Shorts. Programmez vos clips avec Postiz et suivez les programmes
              de rémunération des créateurs.
            </p>
            <span className="money-hint">1 clip viral = des semaines de visibilité</span>
          </article>
          <article className="money-card">
            <span className="money-icon"><Icon name="rocket" size={20} /></span>
            <h3>Revendez l'accès au studio</h3>
            <p>
              Ouvrez CLIP &amp; GO à votre communauté ou à vos clients avec les offres ci-dessous. Vous gardez la main
              sur les coûts Cloudflare.
            </p>
            <span className="money-hint">Marge élevée, coûts à l'usage</span>
          </article>
        </div>
        <div className="offers-head">
          <h3>Vos offres prêtes à vendre</h3>
          <p>Exemple de grille tarifaire mensuelle à adapter à votre marché.</p>
        </div>
        <div className="offers-grid">
          {OFFERS.map((o) => (
            <article key={o.name} className={`offer-card ${o.featured ? "featured" : ""}`}>
              {o.featured && <span className="offer-flag">Recommandé</span>}
              <span className="offer-tag">{o.tag}</span>
              <h3>{o.name}</h3>
              <div className="offer-price">
                <b>{o.price}</b>
                <span>€ / mois</span>
              </div>
              <ul>
                {o.features.map((f) => (
                  <li key={f}>
                    <Icon name="check" size={15} /> {f}
                  </li>
                ))}
              </ul>
              <Link to={studioHref} className={`btn ${o.featured ? "btn-primary" : "btn-outline"} btn-block`}>
                Ouvrir le studio
              </Link>
            </article>
          ))}
        </div>
      </section>

      <section className="section" id="faq">
        <div className="section-head">
          <span className="kicker">Questions fréquentes</span>
          <h2>
            Tout ce qu'il faut savoir <span className="hl">avant de clipper.</span>
          </h2>
        </div>
        <div className="faq">
          {FAQS.map((f) => (
            <details key={f.q} className="faq-item">
              <summary>
                {f.q}
                <span className="faq-plus"><Icon name="plus" size={18} /></span>
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="final-cta">
        <div className="final-cta-inner">
          <span className="kicker">Prêt à clipper ?</span>
          <h2>
            Votre prochaine vidéo vaut <span className="hl">dix clips.</span>
          </h2>
          <p>Collez un lien, choisissez un style, laissez le moteur cloud faire le reste.</p>
          <Link to={studioHref} className="btn btn-primary btn-lg">
            <Icon name="sparkles" size={18} /> Lancer le studio
          </Link>
        </div>
      </section>

      <footer className="footer">
        <div className="footer-grid">
          <div>
            <Logo />
            <p className="footer-tag">
              Le studio de clipping open-source qui transforme les longues vidéos en clips courts à fort potentiel.
            </p>
          </div>
          <div>
            <h4>Studio</h4>
            <Link to={studioHref}>Créer un clip</Link>
            <Link to={authed ? "/studio/library" : "/login"}>Bibliothèque</Link>
            <Link to={authed ? "/studio/publish" : "/login"}>Publier avec Postiz</Link>
            <Link to={authed ? "/studio/connect" : "/login"}>Guide des connexions</Link>
          </div>
          <div>
            <h4>Open-source</h4>
            <a href="https://github.com/zhouxiaoka/autoclip" target="_blank" rel="noreferrer">AutoClip (MIT)</a>
            <a href="https://github.com/heygen-com/hyperframes" target="_blank" rel="noreferrer">HyperFrames (Apache-2.0)</a>
            <a href="https://github.com/gitroomhq/postiz-app" target="_blank" rel="noreferrer">Postiz (AGPL-3.0)</a>
            <a href="https://github.com/SuccessNFB/clip-and-go" target="_blank" rel="noreferrer">Code du studio</a>
          </div>
          <div>
            <h4>Technologie</h4>
            <span>Cloudflare Workers</span>
            <span>Workers AI (Whisper + LLM)</span>
            <span>D1 · KV · GitHub Releases</span>
            <span>Rendu Chromium + FFmpeg</span>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} CLIP &amp; GO by SuccessNFB. Tous droits réservés.</span>
          <span>Fait avec des outils open-source · Déployé sur Cloudflare</span>
        </div>
      </footer>
    </div>
  );
}
