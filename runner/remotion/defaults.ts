import type { OverlayProps } from "./types";

// Valeurs par défaut : utiles pour `remotion studio` et `selectComposition` sans props.
export const DEFAULT_PROPS: OverlayProps = {
  fps: 30,
  duration: 6,
  styleId: "neon",
  tokens: {
    accent: "#d4ff3f",
    titleText: "#ffffff",
    titleCard: null,
    hl: "#d4ff3f",
    activeBg: "#d4ff3f",
    activeText: "#08090c",
    bar: "#d4ff3f",
    skew: 0,
    shadeTop: 0.45,
    shadeBottom: 0.72,
    titleShadow: true,
    watermark: "dark",
  },
  layout: "cover",
  title: {
    fontSize: 114,
    lines: [[{ text: "3", hl: true }, { text: "CLIENTS", hl: false }], [{ text: "EN", hl: false }, { text: "1", hl: true }, { text: "SEMAINE", hl: false }]],
  },
  hook: "3 clients en 1 semaine",
  groups: [
    {
      start: 0.6,
      end: 2.4,
      words: [
        { t: "3", s: 0.6, e: 0.9 },
        { t: "clients", s: 0.9, e: 1.5 },
        { t: "en", s: 1.5, e: 1.7 },
        { t: "1", s: 1.7, e: 1.9 },
        { t: "semaine", s: 1.9, e: 2.4 },
      ],
    },
  ],
  options: { captions: true, hook: true, progress: true, watermark: true },
  logoSrc: null,
};
