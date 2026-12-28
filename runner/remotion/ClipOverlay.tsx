// Habillage motion design CLIP & GO — composition Remotion sur mesure.
//
// Rendu SEUL sur fond transparent (PNG + alpha), en 2160×3840 (scale 2, qualité
// graphique 4K) puis réduit en 1080×1920 et composé sur la vidéo par FFmpeg.
// Tout est piloté par l'image (aucun aléatoire, aucune IA) : titre cinétique mot par
// mot, sous-titres karaoké avec ressort sur le mot actif, motifs de marque par style,
// filigrane (logo de campagne si fourni), barre de progression.

import React, { useEffect, useState } from "react";
import {
  AbsoluteFill,
  Img,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { CaptionGroup, LayoutId, OverlayProps, StyleId, ThemeTokens, TitleData } from "./types";

const sans = "'Inter', system-ui, sans-serif";
const display = "'Anton', Impact, sans-serif";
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
    ? { titleTop: 176, captionsBottom: 430, wmTop: 64, ruleY: 116 }
    : { titleTop: 118, captionsBottom: 330, wmTop: 46, ruleY: 102 };
}

/** Charge Anton + Inter avant la première capture (sinon la 1re image est en police de secours). */
function useOverlayFonts() {
  const [handle] = useState(() => delayRender("Polices Anton et Inter"));
  useEffect(() => {
    let cancelled = false;
    const done = () => {
      if (!cancelled) continueRender(handle);
    };
    Promise.all([document.fonts.load("400 96px Anton"), document.fonts.load("800 24px Inter")])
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
@font-face{font-family:'Inter';src:url('${staticFile("inter-800.woff2")}') format('woff2');font-weight:800;font-style:normal;font-display:block;}
html,body,#remotion-root{margin:0;padding:0;background:transparent !important;}
`}</style>
);

// ---------------------------------------------------------------------------
// Filigrane de marque (logo de campagne si fourni dans raw/)
// ---------------------------------------------------------------------------

const Watermark: React.FC<{ tokens: ThemeTokens; top: number; logoSrc?: string | null; fps: number }> = ({
  tokens,
  top,
  logoSrc,
  fps,
}) => {
  const frame = useCurrentFrame();
  const t = frame / fps;
  const enter = easeOutCubic(t / 0.45);
  const dark = tokens.watermark !== "cream";
  const bg = dark ? "rgba(8,9,12,0.68)" : "rgba(21,19,15,0.88)";
  const fg = dark ? "#ffffff" : "#f4ead8";
  const markFg = dark ? "#08090c" : "#ffffff";
  return (
    <div
      style={{
        position: "absolute",
        top,
        left: 54,
        display: "flex",
        alignItems: "center",
        gap: 11,
        padding: "8px 18px 8px 8px",
        borderRadius: 999,
        background: bg,
        color: fg,
        fontFamily: sans,
        fontWeight: 800,
        fontSize: 21,
        letterSpacing: 0.6,
        lineHeight: 1,
        zIndex: 40,
        opacity: enter,
        transform: `translateX(${((1 - enter) * -84).toFixed(2)}px)`,
        boxShadow: "0 10px 30px rgba(0,0,0,.28)",
        border: "1.5px solid rgba(255,255,255,.12)",
      }}
    >
      {logoSrc ? (
        <Img
          src={logoSrc}
          style={{
            width: 36,
            height: 36,
            borderRadius: 999,
            objectFit: "contain",
            background: "#ffffff",
            padding: 2,
            display: "block",
          }}
        />
      ) : (
        <span
          style={{
            display: "inline-block",
            padding: "7px 11px",
            borderRadius: 999,
            fontSize: 18,
            letterSpacing: 0.4,
            background: tokens.accent,
            color: markFg,
          }}
        >
          C&amp;G
        </span>
      )}
      <span style={{ display: "inline-flex", alignItems: "baseline", whiteSpace: "nowrap" }}>
        CLIP &amp; GO{" "}
        <em style={{ fontStyle: "normal", fontWeight: 600, opacity: 0.74, fontSize: 17, marginLeft: 5 }}>
          by SuccessNFB
        </em>
      </span>
    </div>
  );
};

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
  const enter = easeOutCubic(t / 0.55);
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
    return (
      <>
        {/* Rail néon vertical dans la marge droite + losange lumineux qui tourne */}
        <div
          style={{
            position: "absolute",
            right: 28,
            top: 252,
            width: 8,
            height: interpolate(enter, [0, 1], [0, 430], CLAMP),
            borderRadius: 8,
            background: tokens.accent,
            boxShadow: `0 0 26px ${tokens.accent}`,
          }}
        />
        <div
          style={{
            position: "absolute",
            right: 44,
            top: 252,
            width: 3,
            height: interpolate(enter, [0, 1], [0, 270], CLAMP),
            borderRadius: 8,
            background: "rgba(255,255,255,.55)",
          }}
        />
        <div
          style={{
            position: "absolute",
            right: 22,
            top: 168,
            width: 22,
            height: 22,
            borderRadius: 6,
            background: tokens.accent,
            boxShadow: `0 0 30px ${tokens.accent}`,
            transform: `rotate(${(frame * 1.1).toFixed(1)}deg) scale(${(0.6 + 0.4 * enter).toFixed(3)})`,
            opacity: enter,
          }}
        />
        {/* Second éclat néon en bas à gauche, au-dessus de la barre de progression */}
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
          const grow = easeOutCubic((t - 0.1 - i * 0.075) / 0.55);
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
  const outStart = Math.max(1.2, Math.min(duration - 0.5, Math.min(3.6, Math.max(1.9, duration * 0.34))));
  const exit = easeOutCubic((t - outStart) / 0.4);
  if (exit >= 1 || !title.lines.length) return null;

  const m = metrics(layout);
  const isCard = Boolean(tokens.titleCard);
  const enter = springAt(frame, 1, fps, { damping: 15, mass: 0.7, stiffness: 140 });
  const float = Math.sin(frame / 16) * 2.5;
  const totalWords = title.lines.reduce((n, line) => n + line.length, 0);
  const wordDelay = 0.055;
  const barStart = 0.14 + totalWords * wordDelay;
  const barP = easeOutCubic((t - barStart) / 0.45);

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
          padding: isCard ? "26px 36px 30px" : "0 12px",
          borderRadius: 22,
          background: tokens.titleCard || "transparent",
          boxShadow: isCard ? "0 18px 0 rgba(0,0,0,.26), 0 34px 70px rgba(0,0,0,.28)" : undefined,
          transform: isCard ? "rotate(-1.2deg)" : tokens.skew ? `skewX(${tokens.skew}deg)` : undefined,
        }}
      >
        {title.lines.map((line, li) => (
          <div
            key={li}
            style={{
              display: "flex",
              justifyContent: "center",
              flexWrap: "nowrap",
              fontFamily: display,
              fontWeight: 400,
              fontSize: title.fontSize,
              lineHeight: 0.98,
              letterSpacing: 0.5,
              color: tokens.titleText,
              textShadow:
                !isCard && tokens.titleShadow ? "0 8px 0 rgba(0,0,0,.55), 0 0 38px rgba(0,0,0,.55)" : undefined,
            }}
          >
            {line.map((word, wi) => {
              const myIndex = wordIndex++;
              const startSec = 0.05 + myIndex * wordDelay;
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
                    color: word.hl ? tokens.hl : tokens.titleText,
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
              width: styleId === "street" ? 232 : 152,
              height: styleId === "street" ? 16 : 12,
              borderRadius: 8,
              background: tokens.bar,
              marginTop: 18,
              boxShadow: "0 6px 0 rgba(0,0,0,.35)",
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
  const fontSize = chars > 30 ? 60 : chars > 23 ? 68 : chars > 16 ? 76 : 84;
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
          fontFamily: display,
          fontWeight: 400,
          fontSize,
          lineHeight: 1.02,
          textAlign: "center",
          textTransform: "uppercase",
          letterSpacing: 0.5,
          maxWidth: 1000,
        }}
      >
        {g.words.map((w, k) => {
          const isOn = k === active;
          const local = frame - Math.round(w.s * fps);
          const pop = isOn && local > 0 ? spring({ frame: Math.min(local, 14), fps, config: { damping: 10, stiffness: 190, mass: 0.5 } }) : 0;
          return (
            <span
              key={k}
              style={{
                display: "inline-block",
                whiteSpace: "pre",
                color: isOn ? tokens.activeText : "#ffffff",
                WebkitTextStroke: isOn ? "0px transparent" : "10px #000000",
                paintOrder: "stroke fill",
                textShadow: isOn ? "none" : "0 10px 24px rgba(0,0,0,.55)",
                background: isOn ? tokens.activeBg : "transparent",
                padding: "4px 14px 8px",
                margin: "2px 3px",
                transformOrigin: "50% 60%",
                transform: isOn ? `scale(${(1 + 0.13 * (1 - pop)).toFixed(4)})` : "scale(1)",
                borderRadius: 14,
                boxShadow: isOn ? "0 10px 0 rgba(0,0,0,.3)" : undefined,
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
// Barre de progression (accent + tête lumineuse)
// ---------------------------------------------------------------------------

const Progress: React.FC<{ accent: string; fps: number; duration: number }> = ({ accent, fps, duration }) => {
  const frame = useCurrentFrame();
  const total = Math.max(1, Math.round(duration * fps) - 1);
  const p = Math.max(0, Math.min(1, frame / total));
  const enter = easeOutCubic(frame / 10);
  const pct = `${(p * 100).toFixed(2)}%`;
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 12,
        background: "rgba(255,255,255,.18)",
        zIndex: 60,
        opacity: enter,
        overflow: "hidden",
      }}
    >
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: pct, background: accent, boxShadow: `0 0 18px ${accent}` }}>
        <div
          style={{
            position: "absolute",
            right: 0,
            top: 0,
            bottom: 0,
            width: 5,
            background: "#ffffff",
            opacity: 0.85,
          }}
        />
      </div>
    </div>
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
  const m = metrics(layout);
  const duration = Math.max(0.2, Number(props.duration) || 1);
  const options = props.options || {};
  const groups = Array.isArray(props.groups) ? props.groups : [];
  const title: TitleData = props.title || { fontSize: 96, lines: [] };
  const showTitle = options.hook !== false && title.lines.length > 0;
  const showCaptions = options.captions !== false && groups.length > 0;
  const showProgress = options.progress !== false;
  const showWatermark = options.watermark !== false;
  // Fondu de sortie très court sur l'habillage à la toute fin (la vidéo continue, elle).
  const endFade = clamp01((duration - frame / fps) / 0.12);

  return (
    <AbsoluteFill style={{ backgroundColor: "transparent", overflow: "hidden", opacity: endFade }}>
      <FontFaces />
      {/* Voile de contraste haut/bas (même logique que les tokens de style) */}
      <AbsoluteFill
        style={{
          background: `linear-gradient(180deg, rgba(0,0,0,${tokens.shadeTop}) 0%, rgba(0,0,0,0) 26%, rgba(0,0,0,0) 56%, rgba(0,0,0,${tokens.shadeBottom}) 100%)`,
        }}
      />
      <StyleAccents styleId={styleId} tokens={tokens} fps={fps} layout={layout} />
      {showWatermark ? <Watermark tokens={tokens} top={m.wmTop} logoSrc={props.logoSrc} fps={fps} /> : null}
      {showTitle ? <Title title={title} tokens={tokens} styleId={styleId} layout={layout} fps={fps} duration={duration} /> : null}
      {showCaptions ? <Captions groups={groups} tokens={tokens} layout={layout} fps={fps} /> : null}
      {showProgress ? <Progress accent={tokens.accent} fps={fps} duration={duration} /> : null}
    </AbsoluteFill>
  );
};
