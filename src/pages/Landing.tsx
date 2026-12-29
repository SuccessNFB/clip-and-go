import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../landing.css";

// ---------------------------------------------------------------------------
// Landing page CLIP & GO — direction artistique « éditoriale » (crème, terre
// cuite, cartes de verre). Contenu et parcours adaptés au studio :
// ouvertures de session via /studio (redirige vers /login si besoin).
// ---------------------------------------------------------------------------

const REPO = "https://github.com/SuccessNFB/clip-and-go";

type StyleVars = React.CSSProperties & Record<`--${string}`, string | number>;

function LogoMark() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="13" fill="#3b2116" />
      <path d="M15.8 12.3 28.6 20l-12.8 7.7V12.3Z" fill="#f6f0e7" />
      <circle cx="31.2" cy="9" r="4" fill="#d8673a" stroke="#f6f0e7" strokeWidth="1.4" />
    </svg>
  );
}

function W({
  children,
  i,
  soft,
  lt,
}: {
  children: React.ReactNode;
  i: number;
  soft?: boolean;
  lt?: boolean;
}) {
  return (
    <span className="lp-w" style={{ "--i": i } as StyleVars}>
      <span className={soft ? "lp-soft" : lt ? "lp-lt" : undefined}>{children}</span>
    </span>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function FlagFr() {
  return (
    <svg className="lp-flag" viewBox="0 0 30 20" aria-hidden="true">
      <rect width="10" height="20" fill="#26418f" />
      <rect x="10" width="10" height="20" fill="#f6f0e7" />
      <rect x="20" width="10" height="20" fill="#c8372d" />
    </svg>
  );
}

const SLOGANS = ["DEVIENT VIRAL", "FAIT DES VUES", "ATTIRE DES CLIENTS", "TOURNE À FOND"];

function RotatingWords() {
  const [idx, setIdx] = useState(0);
  const [len, setLen] = useState(0);
  const [phase, setPhase] = useState<"typing" | "hold" | "deleting">("typing");
  const word = SLOGANS[idx];

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (len !== word.length) setLen(word.length);
      return;
    }
    let t: number;
    if (phase === "typing") {
      if (len < word.length) {
        t = window.setTimeout(() => setLen(len + 1), len === 0 ? 240 : 68);
      } else {
        t = window.setTimeout(() => setPhase("hold"), 1500);
      }
    } else if (phase === "hold") {
      t = window.setTimeout(() => setPhase("deleting"), 1700);
    } else if (len > 0) {
      t = window.setTimeout(() => setLen(len - 1), 36);
    } else {
      t = window.setTimeout(() => {
        setIdx((i) => (i + 1) % SLOGANS.length);
        setPhase("typing");
      }, 260);
    }
    return () => window.clearTimeout(t);
  }, [idx, len, phase, word.length]);

  return (
    <span className="lp-type">
      <span className="lp-sr">{SLOGANS.join(", ")}</span>
      <span className="lp-type-word" aria-hidden="true">
        {word.slice(0, len)}
      </span>
      <span className="lp-caret" aria-hidden="true" />
    </span>
  );
}

const Check = () => (
  <svg viewBox="0 0 10 8" aria-hidden="true">
    <path d="M1 4l3 3 5-6" fill="none" stroke="#fff" strokeWidth="1.6" />
  </svg>
);

const Arrow = () => (
  <svg viewBox="0 0 14 10" aria-hidden="true">
    <path d="M1 5h12M9 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </svg>
);

export default function Landing({ authed }: { authed: boolean | null }) {
  const studioHref = authed ? "/studio" : "/login";
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Fond clair de la page (le studio est sombre) : on bascule le fond global
  // uniquement pendant l'affichage de la landing.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("lp-html");
    document.body.classList.add("lp-body");
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const prevTheme = theme?.content;
    if (theme) theme.content = "#f6f0e7";
    return () => {
      html.classList.remove("lp-html");
      document.body.classList.remove("lp-body");
      if (theme && prevTheme !== undefined) theme.content = prevTheme;
    };
  }, []);

  // Menu mobile : Échap, verrou de défilement, contenu de fond inerte, focus
  // dans le menu et fermeture automatique quand la fenêtre repasse en desktop.
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const root = rootRef.current;
    if (!root) return;
    const menu = root.querySelector<HTMLElement>(".lp-mmenu");
    const burger = root.querySelector<HTMLButtonElement>(".lp-burger");
    const inertEls = Array.from(root.querySelectorAll<HTMLElement>("main, .lp-foot"));
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inertEls.forEach((el) => {
      (el as HTMLElement & { inert: boolean }).inert = true;
    });
    // Focus différé d'une frame : la visibilité du voile est appliquée au rendu.
    const raf = requestAnimationFrame(() => {
      menu?.querySelector<HTMLElement>("a")?.focus();
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const desktop = window.matchMedia("(min-width: 861px)");
    const onDesktop = () => {
      if (desktop.matches) setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onDesktop);
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      inertEls.forEach((el) => {
        (el as HTMLElement & { inert: boolean }).inert = false;
      });
      if (menu && menu.contains(document.activeElement)) burger?.focus();
      window.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onDesktop);
    };
  }, [menuOpen]);

  // Animations : révélations au scroll, compteurs, séquence du studio héro,
  // défilement fluide vers les ancres, état de la nav et parallaxe du téléphone.
  useEffect(() => {
    const rootMaybe = rootRef.current;
    if (!rootMaybe) return;
    const root: HTMLDivElement = rootMaybe;
    const alive = { v: true };
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timers = new Set<number>();

    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        if (alive.v) fn();
      }, ms);
      timers.add(id);
    };
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (ms <= 0) {
          resolve();
          return;
        }
        later(() => resolve(), ms);
      });
    const q = (sel: string) => root.querySelector(sel) as HTMLElement | null;
    const qa = (sel: string) => Array.from(root.querySelectorAll(sel)) as HTMLElement[];

    /* ----------------------- révélations au scroll ----------------------- */
    const countUp = (el: HTMLElement) => {
      const end = Number(el.dataset.count || 0);
      if (!end) return;
      if (reduce) {
        el.textContent = String(end);
        return;
      }
      const t0 = performance.now();
      const dur = 1800;
      const tick = (t: number) => {
        if (!alive.v) return;
        const p = Math.min(1, (t - t0) / dur);
        el.textContent = String(Math.round(end * (1 - Math.pow(1 - p, 4))));
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    const reveal = (el: HTMLElement) => {
      if (el.classList.contains("is-in")) return;
      el.classList.add("is-in");
      el.querySelectorAll<HTMLElement>("[data-count]").forEach(countUp);
    };
    const targets = qa(".lp-rv, .lp-split");
    let io: IntersectionObserver | null = null;
    if ("IntersectionObserver" in window) {
      io = new IntersectionObserver(
        (entries) =>
          entries.forEach((e) => {
            if (e.isIntersecting) {
              reveal(e.target as HTMLElement);
              io?.unobserve(e.target);
            }
          }),
        { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
      );
      targets.forEach((el) => io?.observe(el));
    } else {
      targets.forEach(reveal);
    }
    // Filet de sécurité : révèle ce qui est déjà visible même si l'observer tarde.
    const sweep = () =>
      targets.forEach((el) => {
        if (el.classList.contains("is-in")) return;
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.94 && r.bottom > 0) reveal(el);
      });
    const rafSweep = requestAnimationFrame(() => requestAnimationFrame(sweep));
    window.addEventListener("load", sweep);

    /* ------------------------- séquence du studio ------------------------ */
    const chatMsgs = qa("#lp-studio .lp-chat .lp-msg");
    const prodMsgs = qa("#lp-studio .lp-prod .lp-msg");
    const aiBlocks = qa("#lp-studio .lp-ai-t");
    aiBlocks.forEach((el) => {
      const text = el.dataset.text || "";
      const ghost = document.createElement("span");
      ghost.className = "lp-ghost";
      ghost.textContent = text;
      const live = document.createElement("span");
      live.className = "lp-live";
      el.replaceChildren(ghost, live);
    });
    // Réinitialise l'état (utile en StrictMode : l'effet est rejoué).
    chatMsgs.forEach((m) => m.classList.remove("is-show"));
    prodMsgs.forEach((m) => {
      m.classList.remove("is-show");
      if (m.id === "lp-hero-fig") m.classList.remove("is-in");
    });
    const track = document.getElementById("lp-hero-track");
    if (track) track.style.width = "0";

    const typeInto = (el: HTMLElement, text: string, speed = 14) =>
      new Promise<void>((resolve) => {
        const live = el.querySelector<HTMLElement>(".lp-live");
        if (!live) {
          resolve();
          return;
        }
        if (reduce) {
          live.textContent = text;
          resolve();
          return;
        }
        const dots = document.createElement("span");
        dots.className = "lp-typing";
        for (let d = 0; d < 3; d++) dots.appendChild(document.createElement("i"));
        live.replaceChildren(dots);
        later(() => {
          live.textContent = "";
          let k = 0;
          const step = () => {
            if (!alive.v) {
              resolve();
              return;
            }
            k += 2;
            live.textContent = text.slice(0, k);
            if (k < text.length) later(step, speed);
            else resolve();
          };
          step();
        }, 650);
      });

    const runColumn = async (items: HTMLElement[], done?: () => void) => {
      await wait(reduce ? 0 : 1400);
      if (!alive.v) return;
      for (const m of items) {
        if (!alive.v) return;
        m.classList.add("is-show");
        if (m.id === "lp-hero-fig") m.classList.add("is-in");
        const t = m.querySelector<HTMLElement>(".lp-ai-t");
        if (t) await typeInto(t, t.dataset.text || "");
        else await wait(reduce ? 0 : 360);
      }
      if (alive.v && done) done();
    };
    void runColumn(chatMsgs, () => {
      const tr = document.getElementById("lp-hero-track");
      if (tr) tr.style.width = "92%";
    });
    void runColumn(prodMsgs);

    /* --------------------------- état de la nav -------------------------- */
    const nav = q(".lp-nav");
    const stage = q(".lp-stage");
    const handMove = q(".lp-hand-move");
    let ticking = false;
    const onScroll = () => {
      nav?.classList.toggle("lp-scrolled", window.scrollY > 20);
      if (!reduce && stage && handMove) {
        const r = stage.getBoundingClientRect();
        const p = (window.innerHeight - r.top) / (window.innerHeight + r.height);
        handMove.style.transform = `translate3d(0, ${(-p * 46).toFixed(1)}px, 0)`;
      }
      ticking = false;
    };
    const requestScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(onScroll);
      }
    };
    window.addEventListener("scroll", requestScroll, { passive: true });
    onScroll();

    return () => {
      alive.v = false;
      timers.forEach((id) => window.clearTimeout(id));
      io?.disconnect();
      cancelAnimationFrame(rafSweep);
      window.removeEventListener("load", sweep);
      window.removeEventListener("scroll", requestScroll);
    };
  }, []);

  const closeMenu = () => setMenuOpen(false);

  return (
    <div ref={rootRef} className={`lp${menuOpen ? " lp-menu-open" : ""}`}>
      {/* ================= NAV ================= */}
      <header className="lp-nav" id="lp-nav">
        <div className="lp-wrap">
          <nav className="lp-nav-l" aria-label="Sections de la page">
            <a href="#product" className="lp-pill">Découvrir</a>
            <a href="#features" className="lp-pill">Fonctions</a>
            <a href="#render" className="lp-pill">Rendu</a>
          </nav>
          <Link
            to="/"
            className="lp-brand"
            aria-label="CLIP & GO — accueil"
            onClick={() => {
              if (window.location.pathname === "/") {
                const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
              }
            }}
          >
            <span className="lp-logo"><LogoMark /></span>
            <span className="lp-logo-word">CLIP &amp; GO</span>
          </Link>
          <div className="lp-nav-r">
            <div className="lp-lang"><span>FR</span><FlagFr /></div>
            <Link to={studioHref} className="lp-btn-dark">Ouvrir le studio</Link>
            <button
              type="button"
              className="lp-burger"
              aria-label={menuOpen ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={menuOpen}
              aria-controls="lp-mmenu"
              onClick={() => setMenuOpen((v) => !v)}
            >
              <i /><i />
            </button>
          </div>
        </div>
      </header>
      <div className="lp-mmenu" id="lp-mmenu" aria-hidden={!menuOpen}>
        <a href="#product" onClick={closeMenu}>Découvrir</a>
        <a href="#features" onClick={closeMenu}>Fonctions</a>
        <a href="#render" onClick={closeMenu}>Rendu</a>
        <Link to={studioHref} onClick={closeMenu}>Ouvrir le studio</Link>
      </div>

      <main>
        {/* ================= 1. HERO ================= */}
        <section className="lp-hero" id="product">
          <div className="lp-wrap">
            <div className="lp-hero-head">
              <h1 className="lp-h-display lp-split">
                <W i={0} soft>Arrête</W> <W i={1} soft>de</W> <W i={2} soft>monter.</W>
                <br />
                <W i={3} soft>Poste</W> <W i={4} soft>tes</W> <W i={5} soft>clips.</W>
                <br />
                <W i={6} lt>ET ENCAISSE</W>
              </h1>
              <div className="lp-type-line lp-rv" style={{ "--base": "540ms" } as StyleVars} aria-hidden="false">
                <RotatingWords />
              </div>
              <p className="lp-hero-sub lp-rv" style={{ "--base": "650ms" } as StyleVars}>
                Transformez une longue vidéo en clips courts, sous-titrés et prêts à publier.
              </p>
            </div>

            <div className="lp-hero-card lp-rv lp-rv-scale" style={{ "--base": "750ms" } as StyleVars}>
              <img
                className="lp-media lp-kb"
                src="/landing/hero-bg.jpg"
                alt="Terrasse méditerranéenne ensoleillée avec oliviers devant une baie calme"
                fetchPriority="high"
              />
              <div className="lp-shade" />
              <div className="lp-grain" aria-hidden="true" />

              <div className="lp-studio" id="lp-studio">
                <div className="lp-chat">
                  <div className="lp-chat-top lp-msg">
                    Studio · Aperçu d'un clip
                    <svg viewBox="0 0 10 6" aria-hidden="true">
                      <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  </div>
                  <div className="lp-bubble lp-msg">
                    Transforme ce rush en 3 clips verticaux pour TikTok, ton éditorial, sans voix-off IA.
                  </div>
                  <div className="lp-ai lp-msg">
                    <div className="lp-ai-ic"><LogoMark /></div>
                    <div
                      className="lp-ai-t"
                      data-text="J'ai repéré le meilleur passage à 0:12 : accroche immédiate, sous-titres mot-à-mot, cadrage 9:16 et style Neon Punch. Score 92/100."
                    />
                  </div>
                  <div className="lp-bubble lp-msg">
                    Ajoute la musique d'ambiance et coupe les silences.
                  </div>
                  <div className="lp-ai lp-msg">
                    <div className="lp-ai-ic"><LogoMark /></div>
                    <div
                      className="lp-ai-t"
                      data-text="C'est fait : silences coupés, musique mixée, 3 clips prêts à publier en 1080×1920."
                    />
                  </div>
                  <div className="lp-cd lp-msg">
                    <div>
                      <small>Clip généré</small>
                      <strong>3 clients en une semaine</strong>
                    </div>
                    <div className="lp-slider">
                      <small>Score hook-first 92/100</small>
                      <div className="lp-track"><b id="lp-hero-track" /></div>
                    </div>
                  </div>
                </div>

                <div className="lp-prod">
                  <span className="lp-prod-title lp-msg">Clip final · Podcast Clean</span>
                  <figure className="lp-hero-fig lp-msg" id="lp-hero-fig">
                    <img
                      src="/landing/clip-podcast.jpg"
                      alt="Cliente podcast souriante devant son micro dans un studio lumineux"
                    />
                    <div className="lp-clip-shade" />
                    <div className="lp-clip-ui">
                      <div className="lp-clip-top">
                        <span className="lp-clip-badge">C&amp;G</span>
                        <span>TikTok · 0:38</span>
                      </div>
                      <div className="lp-clip-bottom">
                        <div className="lp-clip-title">3 clients en <em>une</em> semaine</div>
                        <span className="lp-clip-cap">La méthode exacte</span>
                        <div className="lp-clip-progress"><i /></div>
                      </div>
                    </div>
                  </figure>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================= 2. BENTO ================= */}
        <section className="lp-s-bento" id="features">
          <div className="lp-wrap">
            <div className="lp-bento-shell">
              <img
                className="lp-media lp-kb lp-bento-bg"
                src="/landing/hero-bg.jpg"
                alt=""
                aria-hidden="true"
                loading="lazy"
              />
              <div className="lp-bento-veil" aria-hidden="true" />

              <div className="lp-sec-head">
                <span className="lp-eyebrow lp-rv">De la vidéo brute aux clips</span>
                <h2 className="lp-h2 lp-split">
                  <W i={0}>Des</W> <W i={1}>clips</W> <W i={2}>plus</W> <W i={3}>justes,</W>
                  <br />
                  <W i={4} lt>avec une vraie direction</W>
                </h2>
                <p className="lp-lead lp-rv" style={{ "--d": 3 } as StyleVars}>
                  Whisper transcrit chaque mot, le score hook-first choisit les meilleurs moments et Remotion 4K
                  habille chaque clip — sans publier votre brief dans le dépôt public.
                </p>
              </div>

              <div className="lp-bento">
                <article className="lp-card lp-c-big lp-rv" style={{ "--d": 1 } as StyleVars}>
                  <img
                    src="/landing/clip-creator.jpg"
                    alt="Créateur filmant avec son smartphone sur un toit, au coucher du soleil"
                  />
                  <div>
                    <h3>Chaque rush cache<br /><span>ses meilleurs moments.</span></h3>
                    <p className="lp-desc">
                      CLIP &amp; GO transcrit chaque mot avec Whisper, détecte les accroches et garde votre ton — sans
                      réécrire vos propos.
                    </p>
                  </div>
                  <div>
                    <div className="lp-avatars">
                      <div className="lp-st">
                        <img src="/landing/clip-podcast.jpg" alt="" />
                        <img src="/landing/clip-creator.jpg" alt="" />
                        <img src="/landing/clip-street.jpg" alt="" />
                      </div>
                      Open-source · Rendu 100 % dans le cloud
                    </div>
                    <Link to={studioHref} className="lp-btn-white">Créer mes clips</Link>
                  </div>
                </article>

                <article className="lp-card lp-c-pad lp-rv" style={{ "--d": 2 } as StyleVars}>
                  <div className="lp-collage">
                    <img
                      src="/landing/mic-studio.jpg"
                      alt="Micro de studio doré sur un bureau clair, lumière chaude"
                    />
                    <img
                      src="/landing/clip-podcast.jpg"
                      alt="Animatrice podcast devant son micro"
                    />
                  </div>
                  <div className="lp-txt">
                    <h3>Sous-titres mot-à-mot</h3>
                    <p>Whisper aligne chaque mot sur l'audio source : un karaoké lisible, synchronisé, sans dérive.</p>
                  </div>
                </article>

                <article
                  className="lp-card lp-c-pad lp-rv lp-gauge-card"
                  id="lp-gauge-card"
                  style={{ "--d": 3 } as StyleVars}
                >
                  <div className="lp-gauge">
                    <svg viewBox="0 0 180 100" aria-hidden="true">
                      <path
                        d="M10 95 A80 80 0 0 1 170 95"
                        fill="none"
                        stroke="rgba(42,26,18,.1)"
                        strokeWidth="12"
                        strokeLinecap="round"
                      />
                      <path
                        id="lp-g-arc"
                        className="lp-gauge-arc"
                        d="M10 95 A80 80 0 0 1 170 95"
                        fill="none"
                        stroke="url(#lp-gg)"
                        strokeWidth="12"
                        strokeLinecap="round"
                        strokeDasharray="252"
                        strokeDashoffset="252"
                      />
                      <defs>
                        <linearGradient id="lp-gg" x1="0" x2="1">
                          <stop offset="0" stopColor="#a9c6e6" />
                          <stop offset="1" stopColor="#e9a77d" />
                        </linearGradient>
                      </defs>
                    </svg>
                    <div className="lp-gauge-val"><span data-count="92">0</span>%</div>
                    <div className="lp-gauge-ends"><span>Moyen</span><span>Marquant</span></div>
                  </div>
                  <div className="lp-txt">
                    <h3>Score hook-first</h3>
                    <p>Chaque passage est noté : accroche, clarté, rythme. Vous gardez les clips qui retiennent.</p>
                  </div>
                </article>

                <article className="lp-card lp-c-pad lp-rv" style={{ "--d": 4 } as StyleVars}>
                  <div className="lp-rows">
                    <div className="lp-row" style={{ "--i": 0 } as StyleVars}>
                      <img src="/landing/clip-podcast.jpg" alt="" />
                      <div><b>Clip 1 · Podcast Clean</b><em>Accroche · 0:38</em></div>
                      <span className="lp-ok"><Check /></span>
                    </div>
                    <div className="lp-row" style={{ "--i": 1 } as StyleVars}>
                      <img src="/landing/clip-street.jpg" alt="" />
                      <div><b>Clip 2 · Street Energy</b><em>Rythme · 0:24</em></div>
                      <span className="lp-ok"><Check /></span>
                    </div>
                    <div className="lp-row" style={{ "--i": 2 } as StyleVars}>
                      <img src="/landing/clip-creator.jpg" alt="" />
                      <div><b>Clip 3 · Coulisses</b><em>Récit · 0:31</em></div>
                      <span className="lp-ok"><Check /></span>
                    </div>
                  </div>
                  <div className="lp-txt">
                    <h3>Un style cohérent, à chaque clip</h3>
                    <p>Dix styles signature et votre logo : un seul univers, du premier au dernier mot.</p>
                  </div>
                </article>

                <article className="lp-card lp-c-pad lp-rv" style={{ "--d": 5 } as StyleVars}>
                  <div className="lp-insight">
                    <img
                      src="/landing/clip-street.jpg"
                      alt="Danseur en tenue orange en plein soleil devant un mur clair"
                    />
                    <div className="lp-chip"><i />Prêt à publier</div>
                  </div>
                  <div className="lp-txt">
                    <h3>Du brief au fichier final</h3>
                    <p>
                      Projets organisés (vidéos, musique, brief), musique du projet ou son tendance TikTok, SFX libres
                      et export MP4 prêt à publier : le studio va jusqu'au bout.
                    </p>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* ================= 3. RENDU ================= */}
        <section className="lp-s-prod" id="render">
          <div className="lp-wrap">
            <div className="lp-stage-shell">
              <div className="lp-sec-head lp-sec-head-rel">
                <span className="lp-eyebrow lp-rv">Le rendu</span>
                <h2 className="lp-h2 lp-split">
                  <W i={0}>Du</W> <W i={1}>brief</W> <W i={2}>créatif</W>
                  <br />
                  <W i={3} lt>aux clips prêts à publier</W>
                </h2>
                <p className="lp-lead lp-rv" style={{ "--d": 3 } as StyleVars}>
                  Chaque clip sort en 2160×3840 (4K vertical) : Remotion Motion 4K, HyperFrames ou FFmpeg, rendu
                  automatiquement dans le cloud Vercel.
                </p>
              </div>

              <div className="lp-stage" id="lp-stage">
                <div className="lp-col">
                  <div className="lp-g-card lp-rv" style={{ "--d": 1 } as StyleVars}>
                    <div className="lp-lbl">Créer des variantes</div>
                    <div className="lp-thumbs">
                      <img src="/landing/clip-podcast.jpg" alt="Exemple de clip podcast" />
                      <img src="/landing/clip-creator.jpg" alt="Exemple de clip créateur" />
                      <img src="/landing/clip-street.jpg" alt="Exemple de clip street" />
                    </div>
                    <div className="lp-g-foot">
                      <span>10 styles signature</span>
                      <span className="lp-dot-btn"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5h6M5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></span>
                    </div>
                  </div>

                  <div className="lp-g-card lp-build lp-rv" style={{ "--d": 2 } as StyleVars}>
                    <div className="lp-lbl">Rendu en cours</div>
                    <h3>Composition du clip</h3>
                    <ul>
                      <li>
                        <span>
                          <svg viewBox="0 0 14 14" aria-hidden="true"><rect x="1.5" y="1.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" /><path d="M5.5 1.5v11M1.5 5.5h11" stroke="currentColor" /></svg>
                          Format
                        </span>
                        <span>9:16 · 1080×1920</span>
                      </li>
                      <li>
                        <span>
                          <svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" /><path d="M7 1.5v11" stroke="currentColor" /></svg>
                          Sous-titres
                        </span>
                        <span>Mot-à-mot</span>
                      </li>
                      <li>
                        <span>
                          <svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="3" fill="none" stroke="currentColor" /><path d="M7 1v2M7 11v2M1 7h2M11 7h2" stroke="currentColor" /></svg>
                          Moteur
                        </span>
                        <span>Remotion 4K</span>
                      </li>
                    </ul>
                    <div className="lp-bar">
                      <div className="lp-t"><b /></div>
                      <span>Rendu en cours…</span>
                    </div>
                  </div>
                </div>

                <div className="lp-hand lp-rv" style={{ "--d": 2 } as StyleVars}>
                  <div className="lp-hand-move" id="lp-hand-move">
                    <span className="lp-hand-tag lp-tag-1">9:16 · 1080×1920</span>
                    <div className="lp-phone">
                      <div className="lp-phone-screen">
                        <img
                          src="/landing/clip-street.jpg"
                          alt="Aperçu d'un clip vertical : danseur en tenue orange en plein soleil"
                        />
                        <div className="lp-clip-shade" />
                        <div className="lp-phone-ui">
                          <div className="lp-pc-top">
                            <span className="lp-pc-badge">C&amp;G</span>
                            <span>Neon Punch</span>
                          </div>
                          <div>
                            <div className="lp-pc-title">Arrêtez de <em>tout</em> filmer</div>
                            <div className="lp-pc-cap">Le meilleur contenu existe déjà</div>
                            <div className="lp-pc-progress"><i /></div>
                          </div>
                        </div>
                      </div>
                      <div className="lp-phone-notch" />
                    </div>
                    <span className="lp-hand-tag lp-tag-2">Remotion 4K</span>
                  </div>
                </div>

                <div className="lp-col">
                  <div className="lp-g-card lp-rv" style={{ "--d": 3 } as StyleVars}>
                    <div className="lp-lbl">Prêt à publier</div>
                    <div className="lp-hero-vis">
                      <img src="/landing/clip-podcast.jpg" alt="Vignette du clip final" />
                      <div>
                        <h3>La méthode exacte</h3>
                        <em>Clip final · Podcast Clean</em>
                        <ul className="lp-checks">
                          <li><i />Rendu 1080×1920</li>
                          <li><i />Sous-titres alignés</li>
                          <li><i />Prêt pour TikTok</li>
                        </ul>
                      </div>
                    </div>
                    <Link to={studioHref} className="lp-view">Ouvrir le studio <Arrow /></Link>
                  </div>

                  <div
                    className="lp-g-card lp-rv lp-match-card"
                    id="lp-match-card"
                    style={{ "--d": 4 } as StyleVars}
                  >
                    <div className="lp-lbl">Score hook-first</div>
                    <div className="lp-match">
                      <div>
                        <h3>La méthode exacte</h3>
                        <em>Accroche · Clarté · Rythme</em>
                      </div>
                    </div>
                    <div className="lp-match-row">
                      <div className="lp-ring">
                        <svg viewBox="0 0 62 62" aria-hidden="true">
                          <circle cx="31" cy="31" r="26" fill="none" stroke="rgba(42,26,18,.08)" strokeWidth="6" />
                          <circle
                            id="lp-ring-arc"
                            className="lp-ring-arc"
                            cx="31"
                            cy="31"
                            r="26"
                            fill="none"
                            stroke="#f2c94c"
                            strokeWidth="6"
                            strokeLinecap="round"
                            strokeDasharray="163.4"
                            strokeDashoffset="163.4"
                          />
                        </svg>
                        <span><b data-count="92">0</b>%</span>
                      </div>
                      <img
                        src="/landing/clip-creator.jpg"
                        alt="Créateur filmant sur un toit au coucher du soleil"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================= 4. CTA + FOOTER ================= */}
        <section className="lp-s-foot" id="start">
          <div className="lp-wrap">
            <div className="lp-cta lp-rv lp-rv-scale">
              <img
                className="lp-media lp-kb"
                src="/landing/cta-bg.jpg"
                alt="Bureau créatif ensoleillé avec ordinateur portable, café et carnet"
                loading="lazy"
              />
              <div className="lp-cta-shade" aria-hidden="true" />
              <div className="lp-grain" aria-hidden="true" />
              <h2 className="lp-h-cta lp-split">
                <W i={0}>Passez</W>
                <br />
                <W i={1}>au clip.</W>
              </h2>
              <p className="lp-rv" style={{ "--d": 2 } as StyleVars}>
                Ouvrez le studio, déposez votre rush ou créez un projet : vos clips arrivent prêts à publier.
              </p>
              <div className="lp-cta-bar lp-rv" style={{ "--d": 3 } as StyleVars}>
                <span>Studio privé · accès par code · 0 €</span>
                <Link to={studioHref} className="lp-btn-dark">Ouvrir le studio</Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-wrap">
              <div className="lp-foot-grid">
                <div className="lp-about lp-rv">
                  <div className="lp-foot-brand"><LogoMark /> <b>CLIP &amp; GO</b></div>
                  <h3>À propos</h3>
                  <p>
                    CLIP &amp; GO transforme les longues vidéos des créateurs et des studios en clips verticaux prêts à
                    publier — open-source, propulsé par Vercel Sandbox et Neon.
                  </p>
                  <div className="lp-socials">
                    <a
                      href={REPO}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="GitHub — CLIP & GO"
                    >
                      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
                      </svg>
                    </a>
                    <a
                      href="https://github.com/SuccessNFB"
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="SuccessNFB sur GitHub"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <circle cx="12" cy="8" r="4" />
                        <path d="M4.5 21c0-4.2 3.4-6.6 7.5-6.6s7.5 2.4 7.5 6.6" />
                      </svg>
                    </a>
                  </div>
                </div>

                <div className="lp-rv" style={{ "--d": 1 } as StyleVars}>
                  <h3>Produit</h3>
                  <ul>
                    <li><Link to="/studio">Le studio</Link></li>
                    <li><Link to="/studio/campaigns">Campagnes</Link></li>
                    <li><Link to="/studio/library">Bibliothèque</Link></li>
                  </ul>
                </div>
                <div className="lp-rv" style={{ "--d": 2 } as StyleVars}>
                  <h3>Ressources</h3>
                  <ul>
                    <li><Ext href={`${REPO}/blob/main/docs/CAMPAGNES.md`}>Guide projets</Ext></li>
                    <li><Ext href={`${REPO}/blob/main/docs/CONFORMITE-IA.md`}>Conformité IA</Ext></li>
                    <li><Ext href={`${REPO}/blob/main/README.md`}>Documentation</Ext></li>
                  </ul>
                </div>
                <div className="lp-rv" style={{ "--d": 3 } as StyleVars}>
                  <h3>Projet</h3>
                  <ul>
                    <li><Ext href="https://github.com/SuccessNFB">SuccessNFB</Ext></li>
                    <li><Ext href={`${REPO}/blob/main/LICENSE`}>Licence open-source</Ext></li>
                    <li><Ext href={`${REPO}/blob/main/README.md`}>Documentation</Ext></li>
                    <li><Ext href={`${REPO}/issues`}>Signaler un problème</Ext></li>
                  </ul>
                </div>
                <div className="lp-mark lp-rv" style={{ "--d": 4 } as StyleVars}>
                  <LogoMark />
                </div>
              </div>
              <div className="lp-legal">
                <Ext href={`${REPO}/blob/main/LICENSE`}>Licence open-source</Ext>
                <span>© CLIP &amp; GO by SuccessNFB 2026</span>
                <a href="#product">Retour en haut</a>
              </div>
        </div>
      </footer>
    </div>
  );
}
