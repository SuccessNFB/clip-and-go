import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../landing.css";

// ---------------------------------------------------------------------------
// Navigation (mêmes entrées que le studio ; /studio redirige vers /login si
// la session n'est pas ouverte).
// ---------------------------------------------------------------------------

const NAV_LINKS = [
  { to: "/studio", label: "Studio" },
  { to: "/studio/campaigns", label: "Campagnes" },
  { to: "/studio/library", label: "Bibliothèque" },
  { to: "/studio/publish", label: "Publier" },
  { to: "/studio/connect", label: "Connexions" },
];

// ---------------------------------------------------------------------------
// Carrousel : cartes verticales façon clips CLIP & GO (100 % CSS, sans photo)
// ---------------------------------------------------------------------------

type ShotKind = "hook" | "clean" | "style" | "brand" | "format" | "power" | "free" | "plain";
type Shot = { v: ShotKind; t?: string };

const SHOTS: Shot[] = [
  { v: "hook" },
  { v: "clean" },
  { v: "style" },
  { v: "brand" },
  { v: "format" },
  { v: "plain", t: "BOLD FINANCE" },
  { v: "power" },
  { v: "plain", t: "NEON PUNCH" },
  { v: "free" },
  { v: "plain", t: "STREET ENERGY" },
];

const PLAIN_THEMES: Record<
  string,
  { bg: string; ink: string; accent: string; title: React.ReactNode; meta: string }
> = {
  "NEON PUNCH": {
    bg: "radial-gradient(120% 80% at 80% 0%, rgba(212,255,63,.3), transparent 55%), linear-gradient(170deg,#161923,#08090c 70%)",
    ink: "#fff",
    accent: "#d4ff3f",
    title: (
      <>
        Arrêtez de <em>tout</em> filmer
      </>
    ),
    meta: "TikTok · 0:42",
  },
  "BOLD FINANCE": {
    bg: "radial-gradient(120% 80% at 20% 0%, rgba(52,227,160,.28), transparent 55%), linear-gradient(170deg,#0c2c24,#05110e 72%)",
    ink: "#ecfff8",
    accent: "#34e3a0",
    title: (
      <>
        La 1re seconde <em>décide</em> de tout
      </>
    ),
    meta: "Shorts · 0:31",
  },
  "STREET ENERGY": {
    bg: "radial-gradient(120% 80% at 80% 0%, rgba(255,138,42,.28), transparent 55%), linear-gradient(170deg,#24130a,#0c0603 72%)",
    ink: "#fff5ec",
    accent: "#ff8a2a",
    title: (
      <>
        Le hook qui <em>arrête</em> le scroll
      </>
    ),
    meta: "TikTok · 0:47",
  },
};

function CardCreative({ d }: { d: Shot }) {
  switch (d.v) {
    case "hook":
      return (
        <>
          <div className="lp-fill" style={{ background: "#efedea" }} />
          <div
            className="lp-cv"
            style={{ top: 18, textAlign: "right", fontSize: 3.4, letterSpacing: ".15em", color: "#8d9298", fontWeight: 600 }}
          >
            MÉTHODE HOOK-FIRST
          </div>
          <div className="lp-cv lp-t-big" style={{ top: 31, fontSize: 14, color: "#16171b" }}>
            Accroche
          </div>
          <div className="lp-cv lp-t-big" style={{ top: 46, fontSize: 14, color: "#e5202f" }}>
            en 3 s
          </div>
          <div className="lp-cv" style={{ top: 76, fontSize: 5.2, fontWeight: 700, color: "#16171b", lineHeight: 1.7 }}>
            <div>
              <b className="lp-dot" />
              SCORE VIRAL 92/100
            </div>
            <div style={{ marginTop: 8 }}>
              <b className="lp-dot lp-sq" />
              SOUS-TITRES MOT-À-MOT
              <br />
              <span style={{ marginLeft: 11, fontWeight: 600 }}>ALIGNÉS À L'IMAGE</span>
            </div>
          </div>
          <div
            className="lp-cc"
            style={{
              top: 118,
              padding: "10px 10px 0",
              background:
                "radial-gradient(120% 80% at 80% 0%, rgba(212,255,63,.28), transparent 55%), linear-gradient(170deg,#161923,#08090c 70%)",
            }}
          >
            <div className="lp-cc-top">
              <span className="lp-minimark">C&amp;G</span> TIKTOK · 0:42
            </div>
            <div className="lp-cc-title" style={{ fontSize: 15, color: "#fff" }}>
              Arrêtez de <em style={{ color: "#d4ff3f" }}>tout</em> filmer
            </div>
            <div className="lp-cc-cap" style={{ background: "#d4ff3f", color: "#0a0c05" }}>
              LE MEILLEUR CONTENU
            </div>
            <div className="lp-cc-sub">EXISTE DÉJÀ</div>
          </div>
        </>
      );

    case "clean":
      return (
        <>
          <div className="lp-fill" style={{ background: "linear-gradient(168deg,#fbe9d6,#f6d9c0 55%,#f0c9a8)" }} />
          <div className="lp-cv lp-t-serif" style={{ top: 34, fontSize: 17, color: "#c9491f" }}>
            PODCAST
          </div>
          <div className="lp-cv lp-t-serif" style={{ top: 53, fontSize: 17, color: "#c9491f" }}>
            CLEAN
          </div>
          <div
            className="lp-cv"
            style={{ top: 84, fontSize: 4.4, fontWeight: 600, letterSpacing: ".14em", color: "#9a6a55" }}
          >
            STYLE SIGNATURE
          </div>
          <div
            className="lp-cc"
            style={{
              top: 112,
              padding: "24px 10px 0",
              color: "#fbf3e4",
              background:
                "linear-gradient(180deg,#f0c9a8 0%, rgba(240,201,168,0) 26%), linear-gradient(170deg,#2a251c,#46392a)",
            }}
          >
            <div style={{ fontSize: 3.8, fontWeight: 700, letterSpacing: ".12em", color: "#c8b8a4" }}>
              3 CLIENTS EN UNE SEMAINE
            </div>
            <div className="lp-t-big" style={{ marginTop: 7, fontSize: 16, color: "#fbf3e4" }}>
              La méthode
              <br />
              <span style={{ color: "#ff8b6a" }}>exacte</span>
            </div>
            <div className="lp-cc-bar">
              <i style={{ background: "#ff5a36" }} />
            </div>
          </div>
        </>
      );

    case "style":
      return (
        <>
          <div className="lp-fill" style={{ background: "#fff" }} />
          <div
            className="lp-cc"
            style={{
              top: 0,
              height: 148,
              bottom: "auto",
              padding: "14px 10px 0",
              background:
                "radial-gradient(120% 80% at 80% 0%, rgba(212,255,63,.3), transparent 55%), linear-gradient(170deg,#161923,#08090c 70%)",
            }}
          >
            <div className="lp-cc-top">
              <span className="lp-minimark">C&amp;G</span> TIKTOK
            </div>
            <div className="lp-cc-title" style={{ fontSize: 19, color: "#fff" }}>
              Neon
              <br />
              <em style={{ color: "#d4ff3f" }}>Punch</em>
            </div>
            <div className="lp-cc-cap" style={{ background: "#d4ff3f", color: "#0a0c05" }}>
              ARRÊTEZ DE TOUT FILMER
            </div>
          </div>
          <div className="lp-cv" style={{ top: 158 }}>
            <div style={{ fontSize: 5.6, fontWeight: 700, letterSpacing: ".09em", color: "#16171b" }}>
              NEON PUNCH
            </div>
            <div style={{ marginTop: 4, fontSize: 4.4, color: "#7b8087" }}>
              Fond noir · accents lime · gros titres
            </div>
            <span className="lp-pill" style={{ background: "#16171b", color: "#fff" }}>
              Créer un clip
            </span>
          </div>
        </>
      );

    case "brand":
      return (
        <>
          <div className="lp-fill" style={{ background: "linear-gradient(180deg,#0a2a4a,#0d3a63 50%,#08192b)" }} />
          <div
            className="lp-cv"
            style={{ top: 16, fontSize: 4.2, lineHeight: 1.7, color: "rgba(255,255,255,.82)", width: 74, fontWeight: 500 }}
          >
            Découpage auto, sous-titres alignés mot-à-mot et rendu 1080×1920 — pensé pour le vertical.
          </div>
          <div
            style={{
              position: "absolute",
              right: 10,
              top: 16,
              fontSize: 5.4,
              fontWeight: 600,
              color: "#fff",
              opacity: 0.92,
            }}
          >
            ✳ CLIP&amp;GO
          </div>
          <div
            className="lp-cc"
            style={{
              top: 92,
              padding: "26px 10px 0",
              color: "#ecfff8",
              background:
                "linear-gradient(180deg,#08192b 0%, rgba(8,25,43,0) 30%), radial-gradient(120% 80% at 20% 0%, rgba(52,227,160,.28), transparent 55%), linear-gradient(170deg,#0c2c24,#05110e 72%)",
            }}
          >
            <div style={{ fontSize: 3.6, fontWeight: 600, letterSpacing: ".12em", color: "rgba(236,255,248,.75)" }}>
              SHORTS · 0:31
            </div>
            <div className="lp-cc-title" style={{ fontSize: 15, color: "#fff" }}>
              La 1re seconde <em style={{ color: "#34e3a0" }}>décide</em> de tout
            </div>
            <div className="lp-cc-sub" style={{ color: "rgba(236,255,248,.8)" }}>
              80 % REGARDENT SANS LE SON
            </div>
          </div>
        </>
      );

    case "format":
      return (
        <>
          <div
            className="lp-fill"
            style={{ background: "linear-gradient(158deg,#4a0c80 0%,#7a16a6 40%,#a81fc6 66%,#5c0e90 100%)" }}
          />
          <div
            className="lp-fill"
            style={{ background: "radial-gradient(44% 16% at 50% 62%, rgba(255,255,255,.6), rgba(255,255,255,0) 72%)" }}
          />
          <div className="lp-ribbon">
            <span>EN VERTICAL, SANS RECADRER</span>
          </div>
          <div
            className="lp-cv lp-t-big"
            style={{ top: 64, fontSize: 24, color: "#fff", textShadow: "0 3px 0 rgba(84,9,124,.6)" }}
          >
            9:16
          </div>
          <div
            className="lp-cv lp-t-big"
            style={{ top: 87, fontSize: 24, color: "#fff", textShadow: "0 3px 0 rgba(84,9,124,.6)" }}
          >
            1080p
          </div>
          <div className="lp-cv lp-t-big" style={{ top: 113, fontSize: 19, color: "#fff" }}>
            +
          </div>
        </>
      );

    case "power":
      return (
        <>
          <div
            className="lp-fill"
            style={{
              background:
                "radial-gradient(80% 50% at 50% 20%, rgba(255,138,42,.24), transparent 60%), linear-gradient(170deg,#1d1209,#0a0503 72%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              right: -8,
              bottom: -14,
              fontFamily: "Poppins, sans-serif",
              fontWeight: 900,
              fontSize: 120,
              lineHeight: 0.8,
              color: "rgba(255,255,255,.04)",
              letterSpacing: "-.04em",
            }}
          >
            GO
          </div>
          <div className="lp-cv lp-t-serif" style={{ top: 56, fontSize: 17, color: "#fff" }}>
            UN HOOK
          </div>
          <div className="lp-cv lp-t-serif" style={{ top: 75, fontSize: 17, color: "#fff" }}>
            QUI RETIENT
          </div>
          <div className="lp-cv" style={{ top: 99, fontSize: 4.4, letterSpacing: ".07em", color: "rgba(255,255,255,.85)" }}>
            dès la première seconde
          </div>
          <div className="lp-cv lp-t-big" style={{ top: 146, fontSize: 9, color: "#ff8a2a", opacity: 0.9 }}>
            Chaque mot compte
          </div>
        </>
      );

    case "free":
      return (
        <>
          <div
            className="lp-fill"
            style={{
              background:
                "radial-gradient(90% 60% at 50% 40%, rgba(63,227,255,.2), transparent 62%), linear-gradient(170deg,#071018,#03070d 72%)",
            }}
          />
          <div className="lp-cv lp-t-big" style={{ top: 56, fontSize: 8.8, color: "#fff", opacity: 0.85 }}>
            Sans carte bancaire
          </div>
          <div
            className="lp-cv lp-t-big"
            style={{ top: 76, fontSize: 30, color: "#3fe3ff", textShadow: "0 0 20px rgba(63,227,255,.55)" }}
          >
            0 €
          </div>
          <div
            className="lp-cv"
            style={{ top: 118, fontSize: 4.2, letterSpacing: ".18em", color: "rgba(255,255,255,.72)", fontWeight: 600 }}
          >
            RENDU CLOUD INCLUS
          </div>
          <div
            style={{
              position: "absolute",
              left: 10,
              right: 10,
              bottom: 78,
              height: 1,
              background: "linear-gradient(90deg, rgba(63,227,255,.6), rgba(63,227,255,0))",
            }}
          />
        </>
      );

    default: {
      const th = PLAIN_THEMES[d.t || "NEON PUNCH"] || PLAIN_THEMES["NEON PUNCH"];
      return (
        <>
          <div className="lp-fill" style={{ background: th.bg }} />
          <div className="lp-cc-top" style={{ position: "absolute", left: 10, top: 18, right: 10 }}>
            <span className="lp-minimark">C&amp;G</span> {th.meta}
          </div>
          <div
            className="lp-cv lp-t-big"
            style={{ top: 40, fontSize: 15, color: th.ink, whiteSpace: "normal", lineHeight: 0.98 }}
          >
            {th.title}
          </div>
          <div
            className="lp-cv"
            style={{
              top: 150,
              fontSize: 5.4,
              fontWeight: 600,
              letterSpacing: ".2em",
              color: "rgba(255,255,255,.92)",
            }}
          >
            {d.t}
          </div>
          <div
            className="lp-cc-bar"
            style={{ position: "absolute", left: 10, right: 10, bottom: 86 }}
          >
            <i style={{ background: th.accent }} />
          </div>
        </>
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Maquette navigateur : la bibliothèque CLIP & GO
// ---------------------------------------------------------------------------

const MOCK_CLIPS = [
  {
    style: "neon",
    tag: "NEON PUNCH",
    platform: "TikTok",
    title: (
      <>
        Arrêtez de <em>tout</em> filmer
      </>
    ),
    cap: (
      <>
        Le meilleur <i>contenu</i> existe déjà
      </>
    ),
    name: "Arrêtez de tout filmer",
    meta: "TikTok · 0:42",
    score: 92,
  },
  {
    style: "clean",
    tag: "PODCAST CLEAN",
    platform: "Reels",
    title: (
      <>
        3 clients en <em>une</em> semaine
      </>
    ),
    cap: (
      <>
        Voici la <i>méthode</i> exacte
      </>
    ),
    name: "3 clients en une semaine",
    meta: "Reels · 0:38",
    score: 88,
  },
  {
    style: "emerald",
    tag: "BOLD FINANCE",
    platform: "Shorts",
    title: (
      <>
        La 1re seconde <em>décide</em> de tout
      </>
    ),
    cap: (
      <>
        80 % regardent <i>sans le son</i>
      </>
    ),
    name: "La première seconde décide",
    meta: "Shorts · 0:31",
    score: 84,
  },
  {
    style: "street",
    tag: "STREET ENERGY",
    platform: "TikTok",
    title: (
      <>
        Le hook qui <em>arrête</em> le scroll
      </>
    ),
    cap: (
      <>
        Attrape <i>dès la 1re image</i>
      </>
    ),
    name: "Le hook qui arrête le scroll",
    meta: "TikTok · 0:47",
    score: 91,
  },
];

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const ARC = { R: 891, step: 360 / 37, n: 37, cut: 42, speed: 1.9 };

export default function Landing({ authed }: { authed: boolean | null }) {
  const studioHref = authed ? "/studio" : "/login";
  const [menuOpen, setMenuOpen] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Filet de sécurité : si l'animation d'entrée ne se termine pas, on montre
  // le contenu au bout de 4 s (jamais de page bloquée invisible).
  useEffect(() => {
    const t = window.setTimeout(() => setIntroDone(true), 4200);
    return () => window.clearTimeout(t);
  }, []);

  // Fermeture du menu mobile (clic à l'extérieur, Échap).
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      const nav = rootRef.current?.querySelector(".lp-nav");
      if (nav && !nav.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        (rootRef.current?.querySelector(".lp-burger") as HTMLElement | null)?.focus();
      }
    };
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    const rootMaybe = rootRef.current;
    if (!rootMaybe) return;
    const root: HTMLDivElement = rootMaybe;
    const alive = { v: true };
    const $ = (id: string) => document.getElementById(id) as HTMLElement;
    const canvas = $("lpCanvas");
    const ring = $("lpRing");
    const links = $("lpLinks");
    const mctx = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;

    /* ----------------------------- étoiles ----------------------------- */
    const starField = (el: HTMLElement, n: number, blur: number, lo: number, hi: number) => {
      const o: string[] = [];
      for (let i = 0; i < n; i++) {
        o.push(
          (Math.random() * 100).toFixed(2) +
            "vw " +
            (Math.random() * 100).toFixed(2) +
            "vh " +
            blur +
            "px 0 rgba(255,255,255," +
            (lo + Math.random() * (hi - lo)).toFixed(2) +
            ")",
        );
      }
      el.style.boxShadow = o.join(",");
    };
    starField($("lpStA"), 150, 0, 0.05, 0.3);
    starField($("lpStB"), 18, 1.2, 0.35, 0.7);

    /* ------------------------- échelle & responsive --------------------- */
    const CW = 1172;
    const CH = 657;
    let k = 1;
    let mobile = false;
    let tablet = false;
    let tboost = 1;
    const TAB_MAX = 1080;
    const TAB_MIN = 701;
    const DW_MIN = 920;
    const RM = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    /* ----------------------- ajustement typographique ------------------- */
    function fontOf(el: HTMLElement) {
      const c = getComputedStyle(el);
      return { css: c.fontWeight + " " + c.fontSize + " " + c.fontFamily, size: parseFloat(c.fontSize) };
    }
    function inkWidth(el: HTMLElement) {
      return el.getBoundingClientRect().width / (mobile ? 1 : k);
    }
    function capRatio(el: HTMLElement) {
      const f = fontOf(el);
      mctx.font = f.css.replace(/[\d.]+px/, "100px");
      const m = mctx.measureText("H");
      return (m.actualBoundingBoxAscent || 70) / 100;
    }
    function fitBox(el: HTMLElement, tw: number, tc: number, pre?: string) {
      el.style.transform = pre || "";
      const cr = capRatio(el);
      el.style.fontSize = (tc / cr).toFixed(3) + "px";
      const w = inkWidth(el);
      if (w > 0) el.style.transform = (pre || "") + " scaleX(" + (tw / w).toFixed(4) + ")";
    }
    const BIAS = 1.1;
    function centreLabel(btn: HTMLElement, el: HTMLElement, capPx: number) {
      el.style.top = "0px";
      const probe = document.createElement("i");
      probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      el.appendChild(probe);
      const s = mobile ? 1 : k;
      const br = btn.getBoundingClientRect();
      const base = (probe.getBoundingClientRect().top - br.top) / s;
      el.removeChild(probe);
      el.style.top = (br.height / s / 2 - (base - capPx / 2) + BIAS).toFixed(2) + "px";
    }
    function baseline(el: HTMLElement, y: number) {
      const f = fontOf(el);
      mctx.font = f.css;
      const m = mctx.measureText(el.textContent || "M");
      const A = m.fontBoundingBoxAscent || f.size * 0.8;
      const D = m.fontBoundingBoxDescent || f.size * 0.2;
      el.style.top = (y - ((f.size - (A + D)) / 2 + A)).toFixed(2) + "px";
    }

    function layout() {
      if (!alive.v) return;
      if (mobile) {
        [
          "lpH1a",
          "lpH1b",
          "lpSub1",
          "lpSub2",
          "lpBadgeTxt",
          "lpWmName",
          "lpCtaLabel",
          "lpVpLabel",
        ].forEach((id) => {
          const e = $(id);
          e.style.fontSize = "";
          e.style.top = "";
          e.style.transform = "";
        });
        links.style.fontSize = "";
        links.style.transform = "";
        for (let q = 0; q < links.children.length; q++) {
          (links.children[q] as HTMLElement).style.fontSize = "";
        }
        placeCards();
        return;
      }

      const T = tablet ? tboost : 1;
      fitBox($("lpH1a"), 548 * T, 37.2 * T, "translateX(-50%)");
      baseline($("lpH1a"), 204.5);
      fitBox($("lpH1b"), 256 * T, 37.2 * T, "translateX(-50%)");
      baseline($("lpH1b"), 258.5);
      fitBox($("lpSub1"), 348 * T, 8.4 * T, "translateX(-50%)");
      baseline($("lpSub1"), 300.5);
      fitBox($("lpSub2"), 358 * T, 8.4 * T, "translateX(-50%)");
      baseline($("lpSub2"), 316.5);
      fitBox($("lpBadgeTxt"), 184 * T, 9.4 * T, "translate(2px,-1px)");
      fitBox($("lpWmName"), 74 * T, 11.4 * T);
      baseline($("lpWmName"), 38.5);
      fitBox($("lpCtaLabel"), 94 * T, 8.9 * T);
      centreLabel($("lpCtaLabel").parentNode as HTMLElement, $("lpCtaLabel"), 8.9 * T);
      fitBox($("lpVpLabel"), 104 * T, 9.5 * T);
      centreLabel($("lpVpLabel").parentNode as HTMLElement, $("lpVpLabel"), 9.5 * T);

      links.style.transform = "";
      const kids = links.children as HTMLCollectionOf<HTMLElement>;
      if (tablet) {
        for (let j = 0; j < kids.length; j++) kids[j].style.fontSize = "";
      } else {
        const cr = capRatio(kids[0]);
        const fs = 7.9 / cr;
        for (let i = 0; i < kids.length; i++) kids[i].style.fontSize = fs.toFixed(3) + "px";
        const rw = links.getBoundingClientRect().width / k;
        if (rw > 0) links.style.transform = "scaleX(" + (347 / rw).toFixed(4) + ")";
      }
      placeCards();
    }

    /* ----------------------------- carrousel --------------------------- */
    const cards = Array.from(ring.querySelectorAll(".lp-card")) as HTMLElement[];
    let phase = -2;
    function placeCards() {
      const R = ARC.R;
      for (let i = 0; i < cards.length; i++) {
        const a = (((i * ARC.step + phase) % 360) + 540) % 360 - 180;
        const el = cards[i];
        if (Math.abs(a) > ARC.cut) {
          if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
          continue;
        }
        if (el.style.visibility === "hidden") el.style.visibility = "visible";
        const r = (a * Math.PI) / 180;
        const c = Math.cos(r);
        el.style.transform =
          "translate3d(" +
          (R * Math.sin(r)).toFixed(2) +
          "px,0," +
          (R * (1 - c)).toFixed(2) +
          "px) rotateY(" +
          (-a).toFixed(3) +
          "deg)";
        el.style.filter = "brightness(" + (0.84 + 0.5 * (1 / c - 1)).toFixed(3) + ")";
      }
    }

    let raf = 0;
    let last = 0;
    function tick(t: number) {
      if (!alive.v) return;
      if (!last) last = t;
      const dt = Math.min((t - last) / 1000, 0.1);
      last = t;
      phase -= ARC.speed * dt;
      placeCards();
      raf = requestAnimationFrame(tick);
    }

    /* ------------------------------ resize ----------------------------- */
    function resize() {
      if (!alive.v) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      mobile = vw <= 700;
      tablet = !mobile && vw <= TAB_MAX;
      if (!tablet) setMenuOpen(false);
      if (mobile) {
        k = 1;
        canvas.style.removeProperty("--k");
        canvas.style.setProperty("--fill", "0px");
        canvas.style.removeProperty("--stshift");
        canvas.style.removeProperty("--sshift");
        canvas.style.removeProperty("--rs");
      } else {
        let W = CW;
        if (tablet) {
          W = DW_MIN + ((vw - TAB_MIN) * (CW - DW_MIN)) / (TAB_MAX - TAB_MIN);
          if (vh > vw * 1.15) W = Math.min(W, 900);
        }
        k = Math.min(vw / W, vh / 560);
        canvas.style.setProperty("--k", String(k));
        const ramp = tablet ? Math.min(1, (TAB_MAX - vw) / 120) : 0;
        tboost = 1 + 0.14 * ramp;
        let fill = Math.max(0, vh / k - CH);
        let st = 0;
        let ss = 0;
        let rs = 1;
        if (tablet && fill > 0) {
          ss = Math.min(fill * 0.55, 420) * ramp;
          rs = 1 + Math.min(fill / 1100, 0.75) * ramp;
          const slack = 219.5 - 125 * rs + ss;
          st = Math.max(0, slack / 2 - 28) * ramp;
          fill -= ss;
        }
        canvas.style.setProperty("--fill", fill + "px");
        canvas.style.setProperty("--stshift", st + "px");
        canvas.style.setProperty("--sshift", ss + "px");
        canvas.style.setProperty("--rs", String(rs));
      }
      layout();
    }

    /* ------------------------------ entrée ----------------------------- */
    let introAnim: Animation | null = null;
    let introEnd = 0;
    let nAnim = 0;
    function settle() {
      if (!alive.v) return;
      document.getAnimations().forEach((a) => {
        if (a.id && a.id.indexOf("intro:") === 0) a.cancel();
      });
      root.classList.remove("lp-intro");
      setIntroDone(true);
    }
    const q = (s: string) => root.querySelector(s) as HTMLElement | null;
    const qa = (s: string) => Array.from(root.querySelectorAll(s)) as HTMLElement[];
    function play(
      el: HTMLElement | null,
      from: Record<string, string>,
      dur: number,
      delay: number,
      ease?: string,
    ) {
      if (!el || typeof el.animate !== "function") return;
      const to: Record<string, string> = { opacity: "1" };
      if ("translate" in from) to.translate = "0 0";
      if ("scale" in from) to.scale = "1";
      if ("clipPath" in from) to.clipPath = "inset(-30% 0 -30% 0)";
      const a = el.animate([from as Keyframe, to as Keyframe], {
        duration: dur,
        delay: delay,
        easing: ease || "cubic-bezier(.22,.61,.36,1)",
        fill: "both",
      });
      a.id = "intro:" + nAnim++;
      if (!introAnim || delay + dur > introEnd) {
        introAnim = a;
        introEnd = delay + dur;
      }
    }
    function runEntrance() {
      if (RM || typeof document.body.animate !== "function") {
        settle();
        return;
      }
      const D = window.innerWidth <= 700 ? 0.66 : 1;
      const EXPO = "cubic-bezier(.16,1,.3,1)";
      const Y = (px: number) => "0 " + (px * D).toFixed(1) + "px";

      play(q(".lp-nav"), { opacity: "0", translate: Y(-9) }, 620, 60, EXPO);
      play(q(".lp-mark"), { opacity: "0", translate: Y(6) }, 520, 150);
      play(q(".lp-wm"), { opacity: "0", translate: Y(6) }, 520, 185);
      qa(".lp-links a").forEach((a, i) => {
        play(a, { opacity: "0", translate: Y(6) }, 460, 215 + i * 45);
      });
      play(q(".lp-nav .lp-btn"), { opacity: "0", translate: Y(6) }, 500, 400);
      play(q(".lp-burger"), { opacity: "0", translate: Y(6) }, 460, 300);
      play(q(".lp-badge"), { opacity: "0", translate: Y(11), scale: ".985" }, 560, 270, EXPO);
      play(q("#lpH1a"), { opacity: "0", translate: Y(15), clipPath: "inset(100% 0 -30% 0)" }, 900, 380, EXPO);
      play(q("#lpH1b"), { opacity: "0", translate: Y(15), clipPath: "inset(100% 0 -30% 0)" }, 900, 470, EXPO);
      play(q("#lpSub1"), { opacity: "0", translate: Y(10) }, 620, 690, EXPO);
      play(q("#lpSub2"), { opacity: "0", translate: Y(10) }, 620, 745, EXPO);
      play(q(".lp-cta2"), { opacity: "0", translate: Y(13), scale: ".985" }, 620, 830, EXPO);
      play(q(".lp-ring"), { opacity: "0", translate: Y(18), scale: ".99" }, 950, 700, EXPO);
      play(q(".lp-browser"), { opacity: "0", translate: Y(26) }, 900, 900, EXPO);
      play(q(".lp-fab"), { opacity: "0", scale: ".88" }, 500, 1260, EXPO);

      if (introAnim) introAnim.finished.then(settle).catch(() => undefined);
      else settle();
    }

    /* ----------------------------- démarrage --------------------------- */
    const onVis = () => {
      last = 0;
    };
    window.addEventListener("resize", resize);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVis);
    resize();
    if (!RM) raf = requestAnimationFrame(tick);
    runEntrance();
    const timers: number[] = [];
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (alive.v) layout();
      });
    }
    timers.push(window.setTimeout(() => alive.v && layout(), 400));
    timers.push(window.setTimeout(() => alive.v && layout(), 1400));

    return () => {
      alive.v = false;
      window.removeEventListener("resize", resize);
      if (window.visualViewport) window.visualViewport.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
      cancelAnimationFrame(raf);
      timers.forEach((t) => window.clearTimeout(t));
      document.getAnimations().forEach((a) => {
        if (a.id && a.id.indexOf("intro:") === 0) a.cancel();
      });
    };
  }, []);

  return (
    <div ref={rootRef} className={`lp-root${introDone ? "" : " lp-intro"}`}>
      <div className="lp-stage">
        <div className="lp-bg">
          <div className="lp-stars" id="lpStA" />
          <div className="lp-stars" id="lpStB" />
        </div>

        <div className="lp-canvas" id="lpCanvas">
          {/* ================= NAV ================= */}
          <nav className={`lp-nav${menuOpen ? " open" : ""}`} aria-label="Navigation principale">
            <span className="lp-mark" aria-hidden="true">
              <svg viewBox="0 0 48 48" fill="none">
                <defs>
                  <linearGradient id="lpSw" x1="8" y1="8" x2="40" y2="44" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#a8f7ff" />
                    <stop offset=".5" stopColor="#35d8ff" />
                    <stop offset="1" stopColor="#0a86d8" />
                  </linearGradient>
                </defs>
                <rect x="5" y="5" width="38" height="38" rx="12" fill="url(#lpSw)" />
                <path d="M19.5 15.6 33 24 19.5 32.4V15.6Z" fill="#04121e" />
              </svg>
            </span>
            <span className="lp-wm">
              <span className="lp-kick">STUDIO</span>
              <span className="lp-name" id="lpWmName">
                CLIP&amp;GO
              </span>
            </span>

            <button
              className="lp-burger"
              type="button"
              aria-label={menuOpen ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={menuOpen}
              aria-controls="lpNavmenu"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((v) => !v);
              }}
            >
              <span />
              <span />
              <span />
            </button>

            <div className="lp-navmenu" id="lpNavmenu" onClick={() => setMenuOpen(false)}>
              <div className="lp-links" id="lpLinks">
                {NAV_LINKS.map((l) => (
                  <Link key={l.to} to={l.to}>
                    {l.label}
                  </Link>
                ))}
              </div>
              <Link className="lp-btn" to={studioHref}>
                <span id="lpCtaLabel">Ouvrir le studio</span>
              </Link>
            </div>
          </nav>

          <main className="lp-stack">
            <div className="lp-badge">
              <i aria-hidden="true">
                <svg
                  viewBox="5 1 14 22"
                  preserveAspectRatio="none"
                  fill="rgba(16,112,152,.72)"
                  stroke="rgba(190,236,255,.6)"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                >
                  <path d="M13.9 1.6 5.5 13.6a.7.7 0 0 0 .6 1.1h4.2l-1 7.7a.7.7 0 0 0 1.25.55l8.3-12.1a.7.7 0 0 0-.6-1.1h-4.2l1-7.7a.7.7 0 0 0-1.25-.55Z" />
                </svg>
              </i>
              <b id="lpBadgeTxt">Studio de clipping open-source</b>
            </div>

            <h1 className="lp-h1wrap">
              <span className="lp-h1 lp-l1" id="lpH1a">
                Une longue vidéo.
              </span>
              <span className="lp-h1 lp-l2" id="lpH1b">
                Dix clips.
              </span>
            </h1>

            <div className="lp-sub lp-s1" id="lpSub1">
              <b>
                Studio de clipping vidéo / <span className="lp-nb">open-source</span>
              </b>{" "}
              <span className="lp-nb">orchestré avec</span>
            </div>
            <div className="lp-sub lp-s2" id="lpSub2">
              la transcription Whisper, des accroches, un score et un rendu 9:16.
            </div>

            <Link className="lp-btn lp-cta2" to={studioHref}>
              <span id="lpVpLabel">Créer mes clips</span>
            </Link>
          </main>

          {/* ================= CARROUSEL + MAQUETTE ================= */}
          <div className="lp-showcase">
            <div className="lp-ring" id="lpRing" aria-hidden="true">
              {Array.from({ length: ARC.n }, (_, i) => (
                <div className="lp-card" key={i}>
                  <CardCreative d={SHOTS[i % SHOTS.length]} />
                  <div className="lp-edge" />
                </div>
              ))}
            </div>

            <div className="lp-browser" aria-hidden="true">
              <div className="lp-bar">
                <div className="lp-dots">
                  <i style={{ background: "#ee5c62" }} />
                  <i style={{ background: "#f6b719" }} />
                  <i style={{ background: "#12c02f" }} />
                </div>
                <div className="lp-omni">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.8-3.8" strokeLinecap="round" />
                  </svg>
                  <span>CLIP &amp; GO — Studio de clipping</span>
                </div>
                <div className="lp-tools">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2">
                    <path d="M12 16V4m0 0L8 8m4-4 4 4" strokeLinecap="round" />
                    <path d="M4 15v5h16v-5" />
                  </svg>
                  <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2">
                    <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                  </svg>
                  <svg viewBox="0 0 24 24" fill="#fff">
                    <path d="M12 3 3 8l9 5 9-5-9-5Z" opacity=".95" />
                    <path d="M3 13l9 5 9-5" opacity=".55" fill="none" stroke="#fff" strokeWidth="2" />
                  </svg>
                </div>
              </div>

              <div className="lp-page">
                <div className="lp-ann">
                  <u style={{ left: 20 }}>&#8249;</u>
                  <span>Nouveau : campagnes et voix-off automatiques</span>
                  <u style={{ right: 20 }}>&#8250;</u>
                </div>
                <div className="lp-shoplogo">
                  <em>
                    <span className="lp-lgmark" />
                    CLIP&amp;GO
                  </em>
                  <i>STUDIO DE CLIPPING</i>
                </div>
                <div className="lp-shopicons">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#222" strokeWidth="2">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M20 20l-3.8-3.8" strokeLinecap="round" />
                  </svg>
                  <svg viewBox="0 0 24 24" fill="none" stroke="#222" strokeWidth="2">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4.5 21c0-4.2 3.4-6.6 7.5-6.6s7.5 2.4 7.5 6.6" />
                  </svg>
                  <svg viewBox="0 0 24 24" fill="none" stroke="#222" strokeWidth="2">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M10 9.5v5l4.5-2.5L10 9.5Z" fill="#222" />
                  </svg>
                </div>

                <div className="lp-pagebody">
                  <div className="lp-pghero">
                    <div className="lp-pgdeco">
                      <i />
                      <i />
                      <i />
                    </div>
                    <div className="lp-scrim" />
                    <div className="lp-copy">
                      <u>Dernier clip</u>
                      <em>
                        Votre prochaine vidéo
                        <br />
                        vaut dix clips.
                      </em>
                      <i>OUVRIR LE STUDIO</i>
                    </div>
                  </div>

                  <div className="lp-pgsec">
                    <b>Clips du jour</b>
                    <u>voir tout</u>
                  </div>

                  <div className="lp-pggrid">
                    {MOCK_CLIPS.map((c) => (
                      <div className="lp-pgcard" key={c.name}>
                        <div className="lp-ph">
                          <div className={`lp-thumb lp-tb-${c.style}`}>
                            <div className="lp-tb-head">
                              <b>C&amp;G</b>
                              <span>{c.platform}</span>
                            </div>
                            <div className="lp-tb-title">{c.title}</div>
                            <div className="lp-tb-cap">{c.cap}</div>
                            <div className="lp-tb-prog">
                              <i />
                            </div>
                          </div>
                          <span className="lp-tag">{c.tag}</span>
                        </div>
                        <b>{c.name}</b>
                        <i>{c.meta}</i>
                        <s>
                          {c.score}
                          <span>/100</span>
                        </s>
                      </div>
                    ))}
                  </div>

                  <div className="lp-pgstrip">
                    <span>Sous-titres mot-à-mot</span>
                    <span>Rendu 1080×1920</span>
                    <span>4 styles signature</span>
                    <span>Publication Postiz</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <Link className="lp-fab" to={studioHref} aria-label="Ouvrir le studio">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5.2v13.6L19 12 8 5.2Z" />
          </svg>
        </Link>
      </div>
    </div>
  );
}
