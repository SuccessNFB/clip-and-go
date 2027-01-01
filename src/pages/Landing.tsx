import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../landing.css";

// ---------------------------------------------------------------------------
// Landing page CLIP & GO — direction artistique « éditoriale » (crème, terre
// cuite, cartes de verre). Contenu et parcours adaptés au studio :
// ouvertures de session via /studio (redirige vers /login si besoin).
// ---------------------------------------------------------------------------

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
      {/* Réserve la largeur du mot complet : le texte tapé reste ancré à gauche
          au lieu de glisser vers la gauche à chaque caractère. */}
      <span className="lp-type-ghost" aria-hidden="true">
        {word}
      </span>
      <span className="lp-type-live" aria-hidden="true">
        <span className="lp-type-word">{word.slice(0, len)}</span>
        <span className="lp-caret" />
      </span>
    </span>
  );
}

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

    const runColumn = async (items: HTMLElement[]) => {
      await wait(reduce ? 0 : 1400);
      if (!alive.v) return;
      for (const m of items) {
        if (!alive.v) return;
        m.classList.add("is-show");
        const t = m.querySelector<HTMLElement>(".lp-ai-t");
        if (t) await typeInto(t, t.dataset.text || "");
        else await wait(reduce ? 0 : 360);
      }
    };
    void runColumn(chatMsgs);

    /* --------------------------- état de la nav -------------------------- */
    const nav = q(".lp-nav");
    let ticking = false;
    const onScroll = () => {
      nav?.classList.toggle("lp-scrolled", window.scrollY > 20);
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
                Une longue vidéo. Des clips courts, sous-titrés, prêts à publier.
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
                    Studio · Clipio en direct
                    <svg viewBox="0 0 10 6" aria-hidden="true">
                      <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  </div>
                  <div className="lp-bubble lp-msg">
                    Transforme ce rush en 3 clips verticaux pour TikTok, sans voix-off IA.
                  </div>
                  <div className="lp-ai lp-msg">
                    <div className="lp-ai-ic"><LogoMark /></div>
                    <div
                      className="lp-ai-t"
                      data-text="Meilleur passage à 0:12 : accroche immédiate, sous-titres mot-à-mot, format 9:16. Score 92/100."
                    />
                  </div>
                  <div className="lp-bubble lp-msg lp-chat-extra">
                    Ajoute la musique d'ambiance et coupe les silences.
                  </div>
                  <div className="lp-ai lp-msg lp-chat-extra">
                    <div className="lp-ai-ic"><LogoMark /></div>
                    <div
                      className="lp-ai-t"
                      data-text="C'est fait : silences coupés, musique mixée, 3 clips prêts à publier."
                    />
                  </div>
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
                  Whisper transcrit, les données virales 2026 classent les moments, HyperFrames HD habille chaque clip.
                </p>
              </div>

              <div className="lp-bento">
                <article className="lp-card lp-c-big lp-rv" style={{ "--d": 1 } as StyleVars}>
                  <div>
                    <h3>Chaque rush cache<br /><span>ses meilleurs moments.</span></h3>
                    <p className="lp-desc">
                      Whisper transcrit chaque mot et garde votre ton, sans réécrire vos propos.
                    </p>
                  </div>
                  <div>
                    <div className="lp-big-note">Open-source · Rendu 100 % dans le cloud</div>
                    <Link to={studioHref} className="lp-btn-white">Créer mes clips</Link>
                  </div>
                </article>

                <article className="lp-card lp-c-pad lp-rv" style={{ "--d": 2 } as StyleVars}>
                  <div className="lp-collage">
                    <img
                      src="/landing/mic-studio.jpg"
                      alt="Micro de studio doré sur un bureau clair, lumière chaude"
                    />
                  </div>
                  <div className="lp-txt">
                    <h3>Sous-titres mot-à-mot</h3>
                    <p>Chaque mot est aligné sur l'audio : un karaoké lisible et synchronisé.</p>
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
                    <p>Accroche, clarté, rythme : gardez les passages qui retiennent.</p>
                  </div>
                </article>

                <article className="lp-card lp-c-pad lp-rv" style={{ "--d": 4 } as StyleVars}>
                  <div className="lp-styles" aria-label="Vidéos de référence analysées">
                    <span className="lp-style-tile" style={{ background: "#2a1811", color: "#f7efe2", borderColor: "#b8491e" }}>
                      YouTube
                    </span>
                    <span className="lp-style-tile" style={{ background: "#b8491e", color: "#fffaf2", borderColor: "#2a1811" }}>
                      TikTok
                    </span>
                    <span className="lp-style-tile" style={{ background: "#f4ddcf", color: "#231710", borderColor: "#b8491e" }}>
                      Shorts
                    </span>
                  </div>
                  <div className="lp-txt">
                    <h3>Ton style, appris sur tes références</h3>
                    <p>Envoie une vidéo YouTube ou TikTok : Clipio mesure ses coupes, sa palette et son rythme, puis l'applique.</p>
                  </div>
                </article>

                <article className="lp-card lp-c-pad lp-rv" style={{ "--d": 5 } as StyleVars}>
                  <ul className="lp-checks lp-insight-checks">
                    <li><i />Export MP4 HD 1080×1920 prêt à publier</li>
                    <li><i />Musique et SFX du projet</li>
                    <li><i />Sous-titres mot-à-mot</li>
                  </ul>
                  <div className="lp-txt">
                    <h3>Du brief au fichier final</h3>
                    <p>Projets, musique, SFX et export MP4 prêt à publier.</p>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* ================= 3. RENDU ================= */}
        <section className="lp-s-prod" id="render">
          <div className="lp-wrap">
            <div className="lp-prod-panel lp-rv lp-rv-scale">
              <span className="lp-eyebrow">Le rendu</span>
              <h2 className="lp-h2 lp-split">
                <W i={0}>Du</W> <W i={1}>brief</W> <W i={2}>créatif</W>
                <br />
                <W i={3} lt>aux clips prêts à publier</W>
              </h2>
              <p className="lp-lead">
                Chaque clip sort en HD (1080×1920), rendu dans le cloud Vercel.
              </p>
              <div className="lp-prod-facts">
                <span>Format 9:16 · HD 1080×1920</span>
                <span>Sous-titres mot-à-mot</span>
                <span>Moteur HyperFrames HD</span>
                <span>Export MP4 prêt à publier</span>
              </div>
              <Link to={studioHref} className="lp-btn-dark lp-prod-btn">Créer mes clips</Link>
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
                Déposez votre rush ou créez un projet : vos clips arrivent prêts à publier.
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
                    CLIP &amp; GO transforme vos longues vidéos en clips verticaux prêts à publier.
                  </p>
                </div>

                <div className="lp-rv" style={{ "--d": 1 } as StyleVars}>
                  <h3>Produit</h3>
                  <ul>
                    <li><Link to="/studio">Le studio</Link></li>
                    <li><Link to="/studio/campaigns">Campagnes</Link></li>
                    <li><Link to="/studio/library">Bibliothèque</Link></li>
                  </ul>
                </div>
                <div className="lp-mark lp-rv" style={{ "--d": 2 } as StyleVars}>
                  <LogoMark />
                </div>
              </div>
              <div className="lp-legal">
                <span>© CLIP &amp; GO by SuccessNFB 2026</span>
                <a href="#product">Retour en haut</a>
              </div>
        </div>
      </footer>
    </div>
  );
}
