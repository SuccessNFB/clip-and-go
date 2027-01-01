// Habillage motion design CLIP & GO — composition Remotion sur mesure.
//
// Rendu SEUL sur fond transparent (PNG + alpha), en 2160×3840 (scale 2, qualité
// graphique 4K) puis réduit en 1080×1920 et composé sur la vidéo par FFmpeg.
// Tout est piloté par l'image (aucun aléatoire, aucune IA) : titre cinétique mot par
// mot, sous-titres karaoké avec ressort sur le mot actif, motifs de marque par style.
// Clip propre : aucun filigrane, aucune barre de progression.

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { CaptionGroup, DaLayer as DaLayerData, LayoutId, OverlayProps, StyleId, ThemeTokens, TitleData } from "./types";

const FONT_STACKS: Record<string, string> = {
  display: "'Anton', Impact, sans-serif",
  condensed: "'Bebas Neue', 'Anton', Impact, sans-serif",
  editorial: "'Playfair Display', Georgia, serif",
  serif: "'DM Serif Display', Georgia, serif",
  script: "'Caveat', 'Segoe Script', cursive",
  sans: "'Inter', system-ui, sans-serif",
};
const FONT_WEIGHT: Record<string, number> = { display: 400, condensed: 400, editorial: 800, serif: 400, script: 700, sans: 900 };
const fontStack = (key?: string) => FONT_STACKS[String(key || "display")] || FONT_STACKS.display;
const fontTitleWeight = (key?: string) => FONT_WEIGHT[String(key || "display")] || 400;
const sans = FONT_STACKS.sans;
const display = FONT_STACKS.display;
const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const SPRING_CONFIG = { damping: 13, mass: 0.55, stiffness: 160 };

function clamp01(x: number) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function easeOutCubic(x: number) {
  const c = clamp01(x);
  return 1 - Math.pow(1 - c, 3);
}

function springAt(frame: number, startFrame: number, fps: number, config = SPRING_CONFIG) {
  const local = frame - startFrame;
  if (local <= 0) return 0;
  return spring({ frame: local, fps, config });
}

function withAlpha(hex: string, alpha: number) {
  const raw = String(hex || "#ffffff").replace("#", "");
  const h = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw.padEnd(6, "f");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function metrics(layout: LayoutId) {
  return layout === "cover"
    ? { titleTop: 176, captionsBottom: 430, ruleY: 116 }
    : { titleTop: 118, captionsBottom: 330, ruleY: 102 };
}

/** Charge Anton + Inter avant la première capture (sinon la 1re image est en police de secours). */
function useOverlayFonts() {
  const [handle] = useState(() => delayRender("Polices Anton et Inter"));
  useEffect(() => {
    let cancelled = false;
    const done = () => {
      if (!cancelled) continueRender(handle);
    };
    Promise.all([
      document.fonts.load("400 96px Anton"),
      document.fonts.load("400 96px 'Bebas Neue'"),
      document.fonts.load("800 96px 'Playfair Display'"),
      document.fonts.load("400 96px 'DM Serif Display'"),
      document.fonts.load("700 96px Caveat"),
      document.fonts.load("600 24px Inter"),
      document.fonts.load("800 24px Inter"),
      document.fonts.load("900 24px Inter"),
    ])
      .then(() => document.fonts.ready)
      .then(done)
      .catch(done);
    return () => {
      cancelled = true;
    };
  }, [handle]);
}

const FontFaces: React.FC = () => (
  <style>{`
@font-face{font-family:'Anton';src:url('${staticFile("anton.woff2")}') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Bebas Neue';src:url('${staticFile("bebas.woff2")}') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Playfair Display';src:url('${staticFile("playfair-800.woff2")}') format('woff2');font-weight:800;font-style:normal;font-display:block;}
@font-face{font-family:'DM Serif Display';src:url('${staticFile("dmserif.woff2")}') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Caveat';src:url('${staticFile("caveat-700.woff2")}') format('woff2');font-weight:700;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('${staticFile("inter-600.woff2")}') format('woff2');font-weight:600;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('${staticFile("inter-800.woff2")}') format('woff2');font-weight:800;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('${staticFile("inter-900.woff2")}') format('woff2');font-weight:900;font-style:normal;font-display:block;}
html,body,#remotion-root{margin:0;padding:0;background:transparent !important;}
`}</style>
);

// ---------------------------------------------------------------------------
// Motifs de marque animés, propres à chaque style (rien de générique)
// ---------------------------------------------------------------------------

const StyleAccents: React.FC<{
  styleId: StyleId;
  tokens: ThemeTokens;
  fps: number;
  layout: LayoutId;
}> = ({ styleId, tokens, fps, layout }) => {
  const frame = useCurrentFrame();
  const t = frame / fps;
  // Rythme appris : le décor entre plus ou moins vite selon la cadence des coupes de la référence.
  const decorDur = Math.max(0.22, 0.55 * (tokens.decorFactor ?? 1));
  const enter = easeOutCubic(t / decorDur);
  const m = metrics(layout);

  // Balayage lumineux d'ouverture, teinté de la couleur d'accent (0,08 s → 0,68 s).
  const sweepT = clamp01((t - 0.08) / 0.6);
  const sweepOpacity = Math.sin(Math.PI * sweepT) * 0.5;
  const sweep = sweepOpacity > 0.01 && (
    <div
      style={{
        position: "absolute",
        top: 40,
        left: 0,
        width: 210,
        height: 760,
        background: `linear-gradient(90deg, rgba(255,255,255,0), ${withAlpha(tokens.accent, 0.75)}, rgba(255,255,255,0))`,
        transform: `translateX(${interpolate(sweepT, [0, 1], [-520, 1480], CLAMP).toFixed(1)}px) skewX(-18deg)`,
        opacity: sweepOpacity,
        zIndex: 12,
      }}
    />
  );

  if (styleId === "neon") {
    // Style épuré : aucun décor latéral ni barre verte (le clip reste propre).
    return null;
  }

  if (styleId === "clean") {
    return (
      <>
        {/* Filets éditoriaux + carré accent, façon mise en page papier */}
        <div
          style={{
            position: "absolute",
            left: 54,
            right: 54,
            top: m.ruleY,
            height: 2,
            background: "rgba(21,19,15,.42)",
            transformOrigin: "right center",
            transform: `scaleX(${enter.toFixed(4)})`,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 54,
            top: m.ruleY - 6,
            width: 14,
            height: 14,
            background: tokens.accent,
            transform: `rotate(${45 * enter}deg) scale(${enter.toFixed(3)})`,
          }}
        />
        <div
          style={{
            position: "absolute",
            right: 54,
            top: m.ruleY - 5,
            width: 12,
            height: 12,
            borderRadius: 999,
            border: "2px solid rgba(21,19,15,.5)",
            opacity: enter,
          }}
        />
        {sweep}
      </>
    );
  }

  if (styleId === "emerald") {
    // Quatre barres qui montent (motif croissance / finance), dans la marge droite.
    return (
      <>
        {[0, 1, 2, 3].map((i) => {
          const grow = easeOutCubic((t - 0.1 - i * 0.075) / decorDur);
          const baseH = [30, 48, 70, 96][i];
          const h = baseH * grow;
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                right: 16 + (3 - i) * 13,
                top: 318 - h,
                width: 7,
                height: h,
                borderRadius: 6,
                background: tokens.accent,
                opacity: 0.5 + i * 0.16,
                boxShadow: `0 0 16px ${withAlpha(tokens.accent, 0.55)}`,
              }}
            />
          );
        })}
        <div
          style={{
            position: "absolute",
            left: 28,
            bottom: 128,
            width: 8,
            height: interpolate(enter, [0, 1], [0, 150], CLAMP),
            borderRadius: 8,
            background: tokens.accent,
            opacity: 0.75,
            boxShadow: `0 0 22px ${tokens.accent}`,
          }}
        />
        {sweep}
      </>
    );
  }

  if (styleId === "terracotta") {
    return (
      <>
        {/* Soleil terre cuite, anneau crème et pastille ciel, façon composition LP */}
        <div style={{ position: "absolute", right: -80, top: 520, width: 300, height: 300, borderRadius: "50%", background: "#d8673a", opacity: enter, transform: `translateX(${((1 - enter) * 150).toFixed(1)}px)` }} />
        <div style={{ position: "absolute", right: 36, top: 602, width: 140, height: 140, borderRadius: "50%", border: "16px solid rgba(246,240,231,.92)", opacity: enter, transform: `translateX(${((1 - enter) * 150).toFixed(1)}px)` }} />
        <div style={{ position: "absolute", left: -70, bottom: 540, width: 220, height: 220, borderRadius: "50%", background: "#a9c6e6", opacity: enter, transform: `translateX(${((1 - enter) * -150).toFixed(1)}px)` }} />
        <div style={{ position: "absolute", left: 54, bottom: 158, width: 132, height: 10, borderRadius: 999, background: "#f6f0e7", opacity: enter, transform: `translateY(${((1 - enter) * 30).toFixed(1)}px)` }} />
        {sweep}
      </>
    );
  }

  if (styleId === "affiche") {
    const r1 = easeOutCubic((t - 0.1) / decorDur);
    const r2 = easeOutCubic((t - 0.18) / decorDur);
    return (
      <>
        {/* Cadre imprimé, filets terre cuite et carrés d'angle */}
        <div style={{ position: "absolute", inset: 26, border: "8px solid #f6f0e7", outline: "3px solid #2a1a12", outlineOffset: -11, borderRadius: 4 }} />
        <div style={{ position: "absolute", left: 26, right: 26, top: 26, height: 10, background: "#d8673a", transformOrigin: "left center", transform: `scaleX(${r1.toFixed(4)})` }} />
        <div style={{ position: "absolute", left: 26, right: 26, bottom: 26, height: 10, background: "#d8673a", transformOrigin: "right center", transform: `scaleX(${r2.toFixed(4)})` }} />
        <div style={{ position: "absolute", left: -11, top: -11, width: 74, height: 74, background: "#d8673a", transform: `scale(${enter.toFixed(3)})` }} />
        <div style={{ position: "absolute", right: -11, bottom: -11, width: 74, height: 74, background: "#d8673a", transform: `scale(${enter.toFixed(3)})` }} />
      </>
    );
  }

  if (styleId === "sky") {
    return (
      <>
        {/* Soleil crème et nuages doux */}
        <div style={{ position: "absolute", right: 44, top: 250, width: 150, height: 150, borderRadius: "50%", background: "#f6f0e7", boxShadow: "0 0 0 22px rgba(246,240,231,.28), 0 18px 40px rgba(42,26,18,.18)", opacity: enter, transform: `translateY(${((1 - enter) * -40).toFixed(1)}px) scale(${(0.6 + 0.4 * enter).toFixed(3)})` }} />
        <div style={{ position: "absolute", left: 40, bottom: 470, width: 150, height: 46, borderRadius: 999, background: "#a9c6e6", boxShadow: "38px -24px 0 6px #a9c6e6, 84px -8px 0 -4px #a9c6e6", opacity: enter, transform: `translateX(${((1 - enter) * -120).toFixed(1)}px)` }} />
        <div style={{ position: "absolute", right: 60, bottom: 610, width: 110, height: 36, borderRadius: 999, background: "rgba(246,240,231,.92)", boxShadow: "30px -18px 0 4px rgba(246,240,231,.92)", opacity: enter, transform: `translateX(${((1 - enter) * 120).toFixed(1)}px)` }} />
        {sweep}
      </>
    );
  }

  if (styleId === "cinema") {
    return (
      <>
        {/* Bandes letterbox et filets dorés */}
        <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 42, background: "linear-gradient(180deg,#0c0705,#0c0705 78%,rgba(12,7,5,0))", zIndex: 8 }}>
          <div style={{ position: "absolute", left: 54, right: 54, bottom: 6, height: 2, background: "#e7c48d", opacity: 0.8 }} />
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 56, background: "linear-gradient(0deg,#0c0705,#0c0705 62%,rgba(12,7,5,0))", zIndex: 8 }}>
          <div style={{ position: "absolute", left: 54, right: 54, top: 10, height: 2, background: "#e7c48d", opacity: 0.8 }} />
        </div>
      </>
    );
  }

  if (styleId === "violet") {
    const g = easeOutCubic(t / 0.6);
    return (
      <>
        {/* Halos violets et roses + anneaux orbitaux */}
        <div style={{ position: "absolute", left: -160, top: -140, width: 620, height: 620, borderRadius: "50%", background: "radial-gradient(circle at 50% 50%, rgba(185,163,255,.85), rgba(185,163,255,0) 68%)", opacity: g * 0.8, transform: `scale(${(0.7 + 0.3 * g).toFixed(3)})` }} />
        <div style={{ position: "absolute", right: -180, bottom: 320, width: 560, height: 560, borderRadius: "50%", background: "radial-gradient(circle at 50% 50%, rgba(240,166,255,.7), rgba(240,166,255,0) 68%)", opacity: g * 0.8, transform: `scale(${(0.7 + 0.3 * g).toFixed(3)})` }} />
        <div style={{ position: "absolute", right: 56, top: 290, width: 92, height: 92, borderRadius: "50%", border: "6px solid #b9a3ff", boxShadow: "0 0 26px rgba(185,163,255,.65)", opacity: enter, transform: `scale(${(0.5 + 0.5 * enter).toFixed(3)})` }} />
        <div style={{ position: "absolute", right: 118, top: 412, width: 38, height: 38, borderRadius: "50%", border: "4px solid #f0a6ff", opacity: enter }} />
        {sweep}
      </>
    );
  }

  if (styleId === "comic") {
    // Trame demi-teinte, cadre noir épais et éclat « ! » façon BD.
    const burstP = springAt(frame, Math.round(0.14 * fps), fps);
    return (
      <>
        <div style={{ position: "absolute", inset: 0, border: "14px solid #111111" }} />
        <div
          style={{
            position: "absolute",
            right: 0,
            top: 0,
            width: 300,
            height: 420,
            backgroundImage: "radial-gradient(#ffd23f 36%, transparent 38%)",
            backgroundSize: "26px 26px",
            opacity: enter * 0.9,
            WebkitMaskImage: "linear-gradient(215deg,#000 0%, transparent 72%)",
            maskImage: "linear-gradient(215deg,#000 0%, transparent 72%)",
            transform: `translate(${((1 - enter) * 80).toFixed(1)}px, ${((1 - enter) * -80).toFixed(1)}px)`,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 46,
            bottom: 480,
            width: 136,
            height: 136,
            background: "#ffd23f",
            clipPath: "polygon(50% 0%,61% 21%,83% 12%,80% 36%,100% 50%,80% 64%,83% 88%,61% 79%,50% 100%,39% 79%,17% 88%,20% 64%,0% 50%,20% 36%,17% 12%,39% 21%)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transform: `rotate(${(-40 * (1 - burstP) + 8).toFixed(1)}deg) scale(${(0.4 + 0.6 * burstP).toFixed(3)})`,
          }}
        >
          <b style={{ fontFamily: sans, fontWeight: 900, fontSize: 64, color: "#111111", lineHeight: 1, transform: "rotate(8deg)" }}>!</b>
        </div>
        {sweep}
      </>
    );
  }

  if (styleId === "ref") {
    // Style appris sur une vidéo de référence : décor sobre, varié d'un clip à l'autre
    // (cadre et lignes, lignes seules, angles) pour que deux clips ne se ressemblent pas.
    const lw = interpolate(enter, [0, 1], [0, 148], CLAMP);
    const variant = Number(tokens.decorVariant) || 0;
    if (variant === 1) {
      return (
        <>
          <div style={{ position: "absolute", right: 48, top: 58, width: lw, height: 10, borderRadius: 10, background: tokens.accent, opacity: 0.95 }} />
          <div style={{ position: "absolute", left: 48, bottom: 116, width: 10, height: lw, borderRadius: 10, background: tokens.accent, opacity: 0.9 }} />
          <div style={{ position: "absolute", right: 54, bottom: 118, width: 14, height: 14, borderRadius: 999, background: tokens.accent, opacity: enter * 0.9 }} />
          {sweep}
        </>
      );
    }
    if (variant === 2) {
      const bar = Math.max(18, Math.round(lw * 0.55));
      const opacity = enter * 0.9;
      return (
        <>
          <div style={{ position: "absolute", left: 40, top: 44, width: bar, height: bar, borderLeft: `6px solid ${tokens.accent}`, borderTop: `6px solid ${tokens.accent}`, borderRadius: "8px 0 0 0", opacity }} />
          <div style={{ position: "absolute", right: 40, top: 44, width: bar, height: bar, borderRight: `6px solid ${tokens.accent}`, borderTop: `6px solid ${tokens.accent}`, borderRadius: "0 8px 0 0", opacity }} />
          <div style={{ position: "absolute", left: 40, bottom: 44, width: bar, height: bar, borderLeft: `6px solid ${tokens.accent}`, borderBottom: `6px solid ${tokens.accent}`, borderRadius: "0 0 0 8px", opacity }} />
          <div style={{ position: "absolute", right: 40, bottom: 44, width: bar, height: bar, borderRight: `6px solid ${tokens.accent}`, borderBottom: `6px solid ${tokens.accent}`, borderRadius: "0 0 8px 0", opacity }} />
          {sweep}
        </>
      );
    }
    return (
      <>
        <div style={{ position: "absolute", inset: 34, border: `2px solid ${withAlpha(tokens.accent, 0.5)}`, borderRadius: 26, opacity: enter * 0.9 }} />
        <div style={{ position: "absolute", right: 48, top: 58, width: lw, height: 6, borderRadius: 6, background: tokens.accent, opacity: 0.95 }} />
        <div style={{ position: "absolute", left: 48, bottom: 116, width: 8, height: lw, borderRadius: 8, background: tokens.accent, opacity: 0.9 }} />
        {sweep}
      </>
    );
  }

  // street : ruban de bandes obliques dans la marge droite + éclat d'accent.
  return (
    <>
      <div
        style={{
          position: "absolute",
          right: -34,
          top: 486,
          width: 112,
          height: 292,
          borderRadius: 10,
          background: `repeating-linear-gradient(135deg, ${tokens.accent} 0 16px, rgba(18,11,6,.86) 16px 32px)`,
          boxShadow: "0 16px 40px rgba(0,0,0,.35)",
          transform: `translateX(${((1 - enter) * 190).toFixed(1)}px) skewY(-12deg)`,
          opacity: 0.95,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 28,
          bottom: 128,
          width: 8,
          height: interpolate(enter, [0, 1], [0, 150], CLAMP),
          borderRadius: 8,
          background: tokens.accent,
          opacity: 0.75,
          boxShadow: `0 0 22px ${tokens.accent}`,
        }}
      />
      {sweep}
    </>
  );
};

// ---------------------------------------------------------------------------
// Titre cinétique : apparition ressort, mot par mot, surlignage tracé au pinceau
// ---------------------------------------------------------------------------

const Title: React.FC<{
  title: TitleData;
  tokens: ThemeTokens;
  styleId: StyleId;
  layout: LayoutId;
  fps: number;
  duration: number;
}> = ({ title, tokens, styleId, layout, fps, duration }) => {
  const frame = useCurrentFrame();
  const t = frame / fps;
  // Le titre est un hook : il sort vers 3,8 s max (avant : il restait parfois tout le clip).
  const cap = styleId === "ref" ? 3.8 : 3.4;
  const outStart = Math.max(1.2, Math.min(duration - 0.5, Math.min(cap, Math.max(1.9, duration * 0.3))));
  const exit = easeOutCubic((t - outStart) / 0.4);
  if (exit >= 1 || !title.lines.length) return null;

  const m = metrics(layout);
  const isCard = Boolean(tokens.titleCard);
  // Rythme appris : le titre entre à la première coupe de la référence (firstCutSec).
  const titleIn = Math.max(0.1, Math.min(0.3, Number(tokens.titleInSec) || 0.28));
  const enter = springAt(frame, Math.round(titleIn * fps), fps, { damping: 9, mass: 0.55, stiffness: 190 });
  const keyStack = fontStack(tokens.keyFont || "editorial");
  const keyWeight = tokens.keyWeight ?? fontTitleWeight(tokens.keyFont || "editorial");
  const keyScale = tokens.keyScale ?? 1.14;
  const float = Math.sin(frame / 16) * 2.5;
  const totalWords = title.lines.reduce((n, line) => n + line.length, 0);
  const wordDelay = 0.055;
  const barStart = titleIn + 0.14 + totalWords * wordDelay;
  const barP = easeOutCubic((t - barStart) / 0.45);
  const titleKey = tokens.titleFamily || "display";
  const titleFont = fontStack(titleKey);
  const titleWeight = tokens.titleWeight ?? fontTitleWeight(titleKey);
  const titleTracking = tokens.titleTracking ?? 0.5;
  const cardRotate = tokens.titleRotate ?? (isCard ? -1.2 : 0);
  const barH = tokens.barH ?? (styleId === "street" ? 16 : 12);

  let wordIndex = 0;
  return (
    <div
      style={{
        position: "absolute",
        top: m.titleTop,
        left: 54,
        right: 54,
        display: "flex",
        justifyContent: "center",
        zIndex: 30,
        opacity: (1 - exit) * clamp01(enter * 1.4),
        transform: `translateY(${(interpolate(enter, [0, 1], [-34, 0], CLAMP) + float - exit * 26).toFixed(2)}px) scale(${(
          (1.06 - 0.06 * enter) * (1 - 0.035 * exit)
        ).toFixed(4)})`,
        transformOrigin: "50% 40%",
      }}
    >
      <div
        style={{
          display: "inline-flex",
          flexDirection: "column",
          alignItems: "center",
          padding: isCard ? tokens.titleCardPad || "26px 36px 30px" : "0 12px",
          borderRadius: isCard ? tokens.titleRadius ?? 22 : 0,
          background: tokens.titleCard || "transparent",
          border: isCard && tokens.titleCardBorder ? tokens.titleCardBorder : undefined,
          boxSizing: "border-box",
          maxWidth: 972,
          boxShadow: isCard ? tokens.titleCardShadow || "0 18px 0 rgba(0,0,0,.26), 0 34px 70px rgba(0,0,0,.28)" : undefined,
          transform: isCard
            ? `rotate(${cardRotate}deg)`
            : tokens.skew
              ? `skewX(${tokens.skew}deg)`
              : cardRotate
                ? `rotate(${cardRotate}deg)`
                : undefined,
        }}
      >
        {title.lines.map((line, li) => (
          <div
            key={li}
            style={{
              display: "flex",
              justifyContent: "center",
              flexWrap: "nowrap",
              fontFamily: titleFont,
              fontWeight: titleWeight,
              fontSize: title.fontSize,
              lineHeight: 0.98,
              letterSpacing: titleTracking,
              textTransform: tokens.titleUppercase ? "uppercase" : undefined,
              color: tokens.titleText,
              textShadow:
                !isCard && tokens.titleShadow ? "0 8px 0 rgba(0,0,0,.55), 0 0 38px rgba(0,0,0,.55)" : undefined,
            }}
          >
            {line.map((word, wi) => {
              const myIndex = wordIndex++;
              const startSec = titleIn + 0.05 + myIndex * wordDelay;
              const p = springAt(frame, Math.round(startSec * fps), fps);
              const hlP = word.hl ? easeOutCubic((t - startSec - 0.16) / 0.5) : 0;
              return (
                <span
                  key={wi}
                  style={{
                    display: "inline-block",
                    position: "relative",
                    marginLeft: wi > 0 ? `${(title.fontSize * 0.23).toFixed(1)}px` : 0,
                    opacity: clamp01(p * 1.2),
                    transform: `translateY(${((1 - p) * 40).toFixed(2)}px)`,
                    color: word.hl ? tokens.titleHl || tokens.hl : tokens.titleText,
                    fontFamily: word.hl ? keyStack : undefined,
                    fontWeight: word.hl ? keyWeight : undefined,
                    fontSize: word.hl ? title.fontSize * keyScale : undefined,
                    lineHeight: word.hl ? 0.86 : undefined,
                  }}
                >
                  {word.text}
                  {word.hl ? (
                    <svg
                      viewBox="0 0 200 18"
                      preserveAspectRatio="none"
                      style={{
                        position: "absolute",
                        left: "-3%",
                        bottom: "-0.09em",
                        width: "106%",
                        height: "0.17em",
                        overflow: "visible",
                        pointerEvents: "none",
                      }}
                    >
                      <path
                        d="M3 12 C 40 4, 92 16, 197 7"
                        pathLength={1}
                        stroke={tokens.accent}
                        strokeWidth={9}
                        strokeLinecap="round"
                        fill="none"
                        strokeDasharray={1}
                        strokeDashoffset={1 - hlP}
                      />
                    </svg>
                  ) : null}
                </span>
              );
            })}
          </div>
        ))}
        {tokens.bar ? (
          <div
            style={{
              width: tokens.barW ?? (styleId === "street" ? 232 : 152),
              height: barH,
              borderRadius: Math.min(8, Math.round(barH / 2)),
              background: tokens.bar,
              marginTop: 18,
              boxShadow: tokens.barShadow === "none" ? undefined : tokens.barShadow || "0 6px 0 rgba(0,0,0,.35)",
              transform: `scaleX(${barP.toFixed(4)})`,
              transformOrigin: "center",
            }}
          />
        ) : null}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Sous-titres karaoké : mot actif en pastille accent avec ressort
// ---------------------------------------------------------------------------

const Captions: React.FC<{
  groups: CaptionGroup[];
  tokens: ThemeTokens;
  layout: LayoutId;
  fps: number;
}> = ({ groups, tokens, layout, fps }) => {
  const frame = useCurrentFrame();
  const t = frame / fps;
  let gi = -1;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (t >= g.start - 0.03 && t <= g.end + 0.02) {
      gi = i;
      break;
    }
  }
  if (gi < 0) return null;
  const g = groups[gi];
  const localSec = t - g.start;
  const groupIn = easeOutCubic((localSec + 0.03) / 0.1);
  const chars = g.words.reduce((n, w) => n + w.t.length, 0);
  const baseFont = chars > 30 ? 60 : chars > 23 ? 68 : chars > 16 ? 76 : 84;
  const fontSize = Math.round(baseFont * (tokens.capScale ?? 1));
  const capKey = tokens.capFont || "display";
  const capFont = fontStack(capKey);
  const capWeight = tokens.capWeight ?? (capKey === "sans" ? 800 : fontTitleWeight(capKey));
  const keyFont = fontStack(tokens.keyFont || "editorial");
  const keyWeight = tokens.keyWeight ?? fontTitleWeight(tokens.keyFont || "editorial");
  const KEY_RE = /[0-9]|^(?:jamais|toujours|secret|argent|erreur|peur|r[eê]ve|libert[eé]|million|milliard|gratuit|rapide|facile|meilleur|pire|vrai|v[eé]rit[eé]|stop|maintenant|aujourd'hui|why|how|never|always|money|secret|free|best|worst)$/i;
  const capUpper = ["editorial", "serif", "script"].includes(capKey) ? "none" : "uppercase";
  const capInk = tokens.capInk || "#ffffff";
  const capCard = Boolean(tokens.capCard);
  const activeShadow = tokens.capActiveShadow === "none" ? undefined : tokens.capActiveShadow || "0 10px 0 rgba(0,0,0,.3)";
  let active = -1;
  for (let j = 0; j < g.words.length; j++) {
    if (t >= g.words[j].s - 0.02) active = j;
  }
  const m = metrics(layout);
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: m.captionsBottom,
        display: "flex",
        justifyContent: "center",
        padding: "0 40px",
        zIndex: 35,
        opacity: groupIn,
        transform: `translateY(${((1 - groupIn) * 18).toFixed(2)}px)`,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          fontFamily: capFont,
          fontWeight: capWeight,
          fontSize,
          lineHeight: 1.02,
          textAlign: "center",
          textTransform: capUpper,
          letterSpacing: tokens.capTracking ?? 0.5,
          maxWidth: 1000,
          boxSizing: "border-box",
          background: tokens.capCard || undefined,
          padding: capCard ? tokens.capPadding || "16px 22px 20px" : undefined,
          borderRadius: capCard ? tokens.capCardRadius ?? 24 : undefined,
          border: capCard && tokens.capBorder ? tokens.capBorder : undefined,
          boxShadow: capCard && tokens.capCardShadow ? tokens.capCardShadow : undefined,
          transform: capCard && tokens.capRotate ? `rotate(${tokens.capRotate}deg)` : undefined,
        }}
      >
        {g.words.map((w, k) => {
          const isOn = k === active;
          const cleanWord = String(w.t || "").replace(/^[^0-9A-Za-zÀ-ÿ]+|[^0-9A-Za-zÀ-ÿ]+$/g, "");
          const isKey = KEY_RE.test(cleanWord) || cleanWord.length >= 9;
          const local = frame - Math.round(w.s * fps);
          const pop = isOn && local > 0 ? spring({ frame: Math.min(local, 14), fps, config: { damping: 10, stiffness: 190, mass: 0.5 } }) : 0;
          const stroke = tokens.capStroke ? `10px ${tokens.capStroke}` : undefined;
          return (
            <span
              key={k}
              style={{
                display: "inline-block",
                whiteSpace: "pre",
                color: isOn ? tokens.activeText : isKey ? tokens.capHl || tokens.hl : capInk,
                fontFamily: isKey ? keyFont : undefined,
                fontWeight: isKey ? keyWeight : undefined,
                fontSize: isKey ? "1.07em" : undefined,
                WebkitTextStroke: isOn ? "0px transparent" : stroke,
                paintOrder: "stroke fill",
                textShadow: isOn || tokens.capShadow === false ? "none" : "0 10px 24px rgba(0,0,0,.55)",
                background: isOn ? tokens.activeBg : "transparent",
                padding: "4px 14px 8px",
                margin: "2px 3px",
                transformOrigin: "50% 60%",
                transform: isOn ? `scale(${(1 + 0.13 * (1 - pop)).toFixed(4)})` : "scale(1)",
                borderRadius: tokens.capRadius ?? 14,
                boxShadow: isOn ? activeShadow : undefined,
              }}
            >
              {w.t}
            </span>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Direction artistique Lemo-Opuscar (banque Opuscar) : décor CSS/HTML animé
// ---------------------------------------------------------------------------

const DaLayer: React.FC<{ da?: DaLayerData | null; fps: number }> = ({ da, fps }) => {
  const frame = useCurrentFrame();
  const t = frame / fps;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const els = root.querySelectorAll<HTMLElement>("[data-in]");
    els.forEach((el) => {
      const at = Number(el.getAttribute("data-in")) || 0;
      el.style.setProperty("--e", easeOutCubic((t - at) / 0.5).toFixed(3));
    });
  }, [t, da?.slug, da?.html]);
  if (!da || !da.html) return null;
  // L'étalonnage (#bgvideo) est posé directement sur la vidéo de base dans ClipFull.
  const css = String(da.css || "").replace(/#bgvideo\s*\{[^}]*\}/g, "");
  return (
    <>
      <style>{css}</style>
      <div
        ref={ref}
        style={{ position: "absolute", inset: 0, zIndex: 7, pointerEvents: "none", overflow: "hidden" }}
        dangerouslySetInnerHTML={{ __html: da.html }}
      />
    </>
  );
};

// ---------------------------------------------------------------------------
// Composition complète
// ---------------------------------------------------------------------------

export const ClipOverlay: React.FC<OverlayProps> = (props) => {
  useOverlayFonts();
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const tokens = props.tokens;
  const styleId: StyleId = props.styleId || "neon";
  const layout: LayoutId = props.layout === "cover" ? "cover" : "blur";
  const duration = Math.max(0.2, Number(props.duration) || 1);
  const options = props.options || {};
  const groups = Array.isArray(props.groups) ? props.groups : [];
  const title: TitleData = props.title || { fontSize: 96, lines: [] };
  const showTitle = options.hook !== false && title.lines.length > 0;
  const showCaptions = options.captions !== false && groups.length > 0;
  // Fondu de sortie très court sur l'habillage à la toute fin (la vidéo continue, elle).
  const endFade = clamp01((duration - frame / fps) / 0.12);
  const t = frame / fps;
  const flashGrow = clamp01(t / 0.16);
  const flashOut = 1 - easeOutCubic(clamp01(t / 0.46));

  return (
    <AbsoluteFill style={{ backgroundColor: "transparent", overflow: "hidden", opacity: endFade }}>
      <FontFaces />
      {/* Hook visuel : barre d'accent qui balaie le haut de l'image dès la première image. */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 16,
          background: tokens.accent,
          transformOrigin: "left center",
          transform: `scaleX(${Math.min(flashGrow, flashOut).toFixed(3)})`,
          opacity: flashOut > 0 ? 0.95 : 0,
          zIndex: 50,
          boxShadow: `0 0 40px ${tokens.accent}`,
        }}
      />
      {/* Voile de contraste haut/bas (même logique que les tokens de style) */}
      <AbsoluteFill
        style={{
          background: `linear-gradient(180deg, rgba(0,0,0,${tokens.shadeTop}) 0%, rgba(0,0,0,0) 26%, rgba(0,0,0,0) 56%, rgba(0,0,0,${tokens.shadeBottom}) 100%)`,
        }}
      />
      <DaLayer da={props.da} fps={fps} />
      <StyleAccents styleId={styleId} tokens={tokens} fps={fps} layout={layout} />
      {showTitle ? (
        <Title
          title={title}
          tokens={tokens}
          styleId={styleId}
          layout={layout}
          fps={fps}
          duration={Math.max(0.6, Number(props.contentDuration) || duration)}
        />
      ) : null}
      {showCaptions ? <Captions groups={groups} tokens={tokens} layout={layout} fps={fps} /> : null}
    </AbsoluteFill>
  );
};
