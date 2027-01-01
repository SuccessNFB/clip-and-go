// Rendu d'un clip vertical (1080×1920 par défaut, 2160×3840 si REMOTION_SCALE=2) :
// base FFmpeg (CTA inclus avant l'habillage) + habillage :
// - Remotion (motion design sur mesure, images PNG composées sur la base) — moteur recommandé ;
// - HyperFrames (HTML/CSS/GSAP) ;
// - secours FFmpeg/ASS. Utilisé par runner/worker.mjs et test-local.mjs.

import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./proc.mjs";
import { outputSize, remotionScale, renderOverlayWithRemotion } from "./remotion.mjs";
import { buildOpuscarLayer } from "./opuscar.mjs";

export { run };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RUNNER_DIR = path.resolve(__dirname, "..");
const HF_BIN = path.join(RUNNER_DIR, "node_modules", ".bin", "hyperframes");

/** Format de sortie par défaut (1080×1920) ; voir outputSize() pour le 4K optionnel. */
export const OUT_W = 1080;
export const OUT_H = 1920;
const OUT_FPS = 30;

export const STYLE_TOKENS = {
  neon: {
    accent: "#d4ff3f",
    titleText: "#ffffff",
    titleCard: null,
    hl: "#d4ff3f",
    activeBg: "#d4ff3f",
    activeText: "#08090c",
    // Clip propre : pas de barre sous le titre (le mot-clé reste surligné).
    bar: null,
    skew: 0,
    shadeTop: 0.45,
    shadeBottom: 0.72,
    titleShadow: true,
  },
  clean: {
    accent: "#ff5a36",
    titleText: "#15130f",
    titleCard: "#f4ead8",
    hl: "#ff5a36",
    activeBg: "#f4ead8",
    activeText: "#15130f",
    bar: null,
    skew: 0,
    shadeTop: 0.22,
    shadeBottom: 0.58,
    titleShadow: false,
  },
  emerald: {
    accent: "#34e3a0",
    titleText: "#ffffff",
    titleCard: null,
    hl: "#34e3a0",
    activeBg: "#34e3a0",
    activeText: "#04140f",
    bar: "#34e3a0",
    skew: 0,
    shadeTop: 0.48,
    shadeBottom: 0.72,
    titleShadow: true,
  },
  street: {
    accent: "#ff8a1f",
    titleText: "#fff6ea",
    titleCard: null,
    hl: "#ff8a1f",
    activeBg: "#ff8a1f",
    activeText: "#120b06",
    bar: "#ff8a1f",
    skew: -3,
    shadeTop: 0.5,
    shadeBottom: 0.74,
    titleShadow: true,
    barW: 232,
    barH: 16,
  },
  // ---- Nouveaux habillages : carte papier, affiche, ciel, cinéma, violet, BD ----
  terracotta: {
    accent: "#d8673a",
    titleText: "#2a1a12",
    titleCard: "#f6f0e7",
    hl: "#d8673a",
    activeBg: "#d8673a",
    activeText: "#f6f0e7",
    bar: "#2a1a12",
    skew: 0,
    shadeTop: 0.2,
    shadeBottom: 0.55,
    titleShadow: false,
    capFont: "display",
    capCard: "#f6f0e7",
    capCardRadius: 26,
    capRadius: 12,
    capInk: "#2a1a12",
    capStroke: null,
    capShadow: false,
    capActiveShadow: "0 8px 0 rgba(42,26,18,.22)",
    titleRadius: 28,
    titleRotate: -1.2,
    titleCardShadow: "0 16px 0 rgba(42,26,18,.24), 0 34px 60px rgba(42,26,18,.22)",
    barW: 150,
    barH: 10,
  },
  affiche: {
    accent: "#d8673a",
    titleText: "#2a1a12",
    titleCard: "#f6f0e7",
    hl: "#d8673a",
    activeBg: "#d8673a",
    activeText: "#f6f0e7",
    bar: "#2a1a12",
    skew: 0,
    shadeTop: 0.16,
    shadeBottom: 0.5,
    titleShadow: false,
    capFont: "sans",
    capWeight: 900,
    capScale: 0.78,
    capCard: "#f6f0e7",
    capCardRadius: 10,
    capRadius: 6,
    capInk: "#2a1a12",
    capStroke: null,
    capShadow: false,
    capBorder: "4px solid #2a1a12",
    capCardShadow: "8px 8px 0 #2a1a12",
    capRotate: -0.6,
    capPadding: "16px 24px 20px",
    capActiveShadow: "none",
    capTracking: -0.5,
    titleFamily: "sans",
    titleWeight: 900,
    titleUppercase: true,
    titleTracking: -1.5,
    titleScale: 0.8,
    titleRadius: 8,
    titleRotate: 0,
    titleCardBorder: "5px solid #2a1a12",
    titleCardShadow: "12px 12px 0 #2a1a12",
    titleCardPad: "22px 32px 26px",
    barW: 240,
    barH: 14,
    barShadow: "none",
  },
  sky: {
    accent: "#7fa9cf",
    titleText: "#2a1a12",
    titleCard: "#a9c6e6",
    hl: "#b5461f",
    activeBg: "#2a1a12",
    activeText: "#f6f0e7",
    bar: "#f6f0e7",
    skew: 0,
    shadeTop: 0.16,
    shadeBottom: 0.5,
    titleShadow: false,
    capFont: "display",
    capCard: "#f6f0e7",
    capCardRadius: 30,
    capRadius: 99,
    capInk: "#2a1a12",
    capStroke: null,
    capShadow: false,
    capActiveShadow: "0 8px 0 rgba(42,26,18,.2)",
    titleRadius: 34,
    titleRotate: 1.1,
    titleCardShadow: "0 18px 0 rgba(42,26,18,.16), 0 34px 60px rgba(42,26,18,.2)",
    barW: 120,
    barH: 10,
  },
  cinema: {
    accent: "#e7c48d",
    titleText: "#f7efe2",
    titleCard: null,
    hl: "#e7c48d",
    activeBg: "#e7c48d",
    activeText: "#20130c",
    bar: null,
    skew: 0,
    shadeTop: 0.52,
    shadeBottom: 0.82,
    titleShadow: true,
    capFont: "sans",
    capWeight: 600,
    capScale: 0.8,
    capInk: "#f7efe2",
    capStroke: null,
    capShadow: true,
    capActiveShadow: "none",
    capTracking: 1.5,
    titleTracking: 4,
  },
  violet: {
    accent: "#b9a3ff",
    titleText: "#ffffff",
    titleCard: null,
    hl: "#b9a3ff",
    activeBg: "#b9a3ff",
    activeText: "#170f2e",
    bar: "#b9a3ff",
    skew: 0,
    shadeTop: 0.5,
    shadeBottom: 0.78,
    titleShadow: true,
    capFont: "display",
    capInk: "#ffffff",
    capStroke: "#140b2c",
    capShadow: true,
    capRadius: 16,
    capActiveShadow: "0 10px 0 rgba(10,4,26,.45)",
  },
  comic: {
    accent: "#ffd23f",
    titleText: "#111111",
    titleCard: "#ffd23f",
    hl: "#e8482a",
    activeBg: "#111111",
    activeText: "#ffd23f",
    bar: null,
    skew: 0,
    shadeTop: 0.12,
    shadeBottom: 0.42,
    titleShadow: false,
    capFont: "sans",
    capWeight: 900,
    capScale: 0.76,
    capInk: "#ffffff",
    capStroke: "#111111",
    capShadow: true,
    capRadius: 10,
    capActiveShadow: "8px 8px 0 #111111",
    capTracking: -0.5,
    titleFamily: "sans",
    titleWeight: 900,
    titleUppercase: true,
    titleTracking: -1,
    titleScale: 0.78,
    titleRadius: 12,
    titleRotate: -2,
    titleCardBorder: "8px solid #111111",
    titleCardShadow: "14px 14px 0 #111111",
    titleCardPad: "20px 30px 24px",
  },
};

// Polices d'écriture disponibles pour l'habillage (fichiers locaux @fontsource, aucun réseau).
export const FONT_KEYS = ["display", "sans", "condensed", "editorial", "serif", "script"];
export const FONT_META = {
  display: { stack: "'Anton',sans-serif", weight: 400, capWeight: 400, uppercase: true, tracking: -0.5, scale: 0.78 },
  sans: { stack: "'Inter',sans-serif", weight: 900, capWeight: 800, uppercase: true, tracking: 0.2, scale: 0.82 },
  condensed: { stack: "'Bebas Neue','Anton',sans-serif", weight: 400, capWeight: 400, uppercase: true, tracking: 0.8, scale: 0.96 },
  editorial: { stack: "'Playfair Display',Georgia,serif", weight: 800, capWeight: 800, uppercase: false, tracking: 0, scale: 0.86 },
  serif: { stack: "'DM Serif Display',Georgia,serif", weight: 400, capWeight: 400, uppercase: false, tracking: 0, scale: 0.9 },
  script: { stack: "'Caveat','Segoe Script',cursive", weight: 700, capWeight: 700, uppercase: false, tracking: 0, scale: 1.06 },
};
function fontMeta(key) {
  return FONT_META[String(key || "")] || null;
}

/** Polices auto variées d'un clip à l'autre (titre, sous-titres, mots-clés). */
const AUTO_TITLE_FONTS = ["display", "condensed", "editorial", "sans", "serif", "script"];
const AUTO_CAPTION_FONTS = ["sans", "condensed", "display", "serif"];
const AUTO_KEY_FONTS = ["editorial", "serif", "display", "condensed", "sans"];

function hashText(text) {
  let h = 0;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1000003;
  return Math.abs(h);
}

/** Applique une typographie automatique variée : titre, sous-titres et mots-clés diffèrent. */
function applyVariedTypography(tokens, idx, clip) {
  const seed = (Math.abs(Math.trunc(Number(idx) || 0)) * 5 + hashText(`${clip.hook || ""} ${clip.title || ""}`)) % AUTO_TITLE_FONTS.length;
  const titleKey = AUTO_TITLE_FONTS[seed];
  const capCandidates = AUTO_CAPTION_FONTS.filter((k) => k !== titleKey);
  const capKey = capCandidates[seed % capCandidates.length];
  const keyCandidates = AUTO_KEY_FONTS.filter((k) => k !== titleKey);
  const keyKey = keyCandidates[seed % keyCandidates.length];
  const tMeta = fontMeta(titleKey) || FONT_META.display;
  const cMeta = fontMeta(capKey) || FONT_META.sans;
  const kMeta = fontMeta(keyKey) || FONT_META.editorial;
  return {
    ...tokens,
    titleFamily: titleKey,
    titleWeight: tMeta.weight,
    titleUppercase: tMeta.uppercase,
    titleTracking: tMeta.tracking,
    titleScale: tMeta.scale,
    capFont: capKey,
    capWeight: cMeta.capWeight,
    keyFont: keyKey,
    keyWeight: kMeta.weight,
    keyScale: 1.14,
  };
}

/**
 * Look d'un clip : même palette de marque, mais présentation différente d'un clip à l'autre
 * (carte de sous-titres, carte de titre, décor). Sans ça, tous les clips d'un projet sortaient
 * avec exactement le même habillage. Déterministe : un clip retouché garde son look.
 */
export function applyClipLook(tokens, idx = 0) {
  const tok = tokens && typeof tokens === "object" ? { ...tokens } : {};
  const n = Math.max(0, Math.trunc(Number(idx) || 0));
  const accent = brandHex(tok.accent) || "#ff5a36";
  const onAccent = brandHex(tok.onAccent) || readableInk(accent);
  const lightInk = "#f7f5ef";
  const darkInk = "#111111";
  const bg = brandHex(tok.titleCard) || "#141210";
  // Fond de marque clair : on garde quand même une carte sombre pour le contraste.
  const cardDark = brandLum(bg) < 0.5 ? bg : "#141210";
  const cardLight = brandLum(bg) < 0.5 ? lightInk : bg;
  const inkOnDark = readableInk(cardDark, lightInk);
  const inkOnLight = readableInk(cardLight, darkInk);

  // Titre : carte sombre (0), sans carte avec ombre (1), carte accent (2).
  const titleLook = n % 3;
  let titleBg = cardDark;
  if (titleLook === 1) {
    Object.assign(tok, {
      titleCard: null,
      titleText: inkOnDark,
      titleShadow: true,
      titleCardBorder: null,
      titleCardShadow: "none",
      titleRotate: 0,
    });
    titleBg = cardDark;
  } else if (titleLook === 2) {
    Object.assign(tok, {
      titleCard: accent,
      titleText: onAccent,
      titleShadow: false,
      titleCardBorder: null,
      titleCardShadow: "0 18px 44px rgba(0,0,0,.30)",
      titleRotate: Number(tok.titleRotate) || -0.6,
    });
    titleBg = accent;
  } else {
    Object.assign(tok, {
      titleCard: cardDark,
      titleText: inkOnDark,
      titleShadow: false,
      titleCardBorder: null,
      titleCardShadow: "0 18px 44px rgba(0,0,0,.34)",
      titleRotate: Number(tok.titleRotate) || 0,
    });
  }
  // Le mot surligné du titre est calculé contre SA carte (jamais la même couleur que le fond).
  tok.titleHl = highlightOn(titleBg, accent);

  // Sous-titres : carte sombre (0), texte net sans carte (1), carte accent (2), carte claire (3).
  const capLook = n % 4;
  let capBg = cardDark;
  if (capLook === 1) {
    Object.assign(tok, {
      capCard: null,
      capInk: inkOnDark,
      capStroke: "#0b0b0b",
      capShadow: false,
      activeBg: accent,
      activeText: onAccent,
      capBorder: null,
      capCardShadow: "none",
    });
    capBg = cardDark;
  } else if (capLook === 2) {
    Object.assign(tok, {
      capCard: accent,
      capInk: onAccent,
      capStroke: null,
      capShadow: false,
      activeBg: cardDark,
      activeText: inkOnDark,
      capBorder: null,
      capCardShadow: "0 12px 32px rgba(0,0,0,.28)",
    });
    capBg = accent;
  } else if (capLook === 3) {
    Object.assign(tok, {
      capCard: cardLight,
      capInk: inkOnLight,
      capStroke: null,
      capShadow: false,
      activeBg: accent,
      activeText: onAccent,
      capBorder: null,
      capCardShadow: "0 12px 32px rgba(0,0,0,.32)",
    });
    capBg = cardLight;
  } else {
    Object.assign(tok, {
      capCard: cardDark,
      capInk: inkOnDark,
      capStroke: null,
      capShadow: false,
      activeBg: accent,
      activeText: onAccent,
      capBorder: null,
    });
  }
  // Mot-clé des sous-titres calculé contre SA carte (lisible aussi sur carte claire ou accent).
  tok.capHl = highlightOn(capBg, accent);
  tok.decorVariant = n % 3;
  return tok;
}

/**
 * Fin de parole sûre d'un clip : inclut la fin du dernier mot et une marge de silence
 * (sans empiéter sur le mot suivant), pour qu'aucune phrase ne soit coupée avant sa fin.
 */
export function clipSpeechEnd(clip, sourceDuration = 0) {
  const start = Number(clip?.startSec) || 0;
  const baseEnd = Number(clip?.endSec) || start + 1;
  const dur = Number(sourceDuration) || 0;
  const limit = dur > 0 ? dur : Infinity;
  const words = Array.isArray(clip?.words) ? clip.words.filter((w) => w && Number.isFinite(Number(w.s))) : [];
  let lastWordEnd = baseEnd;
  for (const w of words) {
    const s = Number(w.s);
    const e = Number(w.e);
    if (s < baseEnd + 0.02 && e > start) lastWordEnd = Math.max(lastWordEnd, e);
  }
  // Cible : 0,55 s de marge après la fin, et toujours au moins 0,25 s après le dernier mot.
  let end = Math.min(limit, Math.max(baseEnd + SPEECH_TAIL_SEC, lastWordEnd + 0.25, baseEnd));
  const nextWords = words.filter((w) => Number(w.s) > baseEnd + 0.01).sort((a, b) => Number(a.s) - Number(b.s));
  if (nextWords.length) {
    const next = nextWords[0];
    const nextStart = Number(next.s);
    if (nextStart < end) {
      const before = nextStart - 0.04;
      if (before >= lastWordEnd + 0.1) {
        // Silence suffisant avant le mot suivant : on s'y arrête proprement.
        end = Math.min(limit, before);
      } else {
        // Le mot suivant colle : on l'inclut en entier s'il tient dans la marge, sinon on s'arrête avant.
        const nextEnd = Number(next.e);
        if (Number.isFinite(nextEnd) && nextEnd <= limit && nextEnd <= baseEnd + SPEECH_TAIL_SEC + 0.3) {
          end = Math.min(limit, nextEnd + 0.12);
        } else {
          end = Math.min(limit, Math.max(lastWordEnd + 0.1, before));
        }
      }
    }
  }
  end = Math.min(limit, Math.max(lastWordEnd + 0.08, baseEnd, end));
  return { start, end };
}

// Couleur de texte lisible sur chaque accent (badges, pastilles du filigrane).
const ON_ACCENT = {
  neon: "#08090c",
  clean: "#08090c",
  emerald: "#04140f",
  street: "#120b06",
  terracotta: "#f6f0e7",
  affiche: "#f6f0e7",
  sky: "#12222f",
  cinema: "#20130c",
  violet: "#170f2e",
  comic: "#111111",
};
for (const k of Object.keys(STYLE_TOKENS)) STYLE_TOKENS[k].onAccent = ON_ACCENT[k];

function brandHex(v) {
  const s = String(v || "").trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : "";
}

function brandLum(hex) {
  const c = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

/**
 * Applique la palette de marque extraite (brandKit) sur les tokens d'un layout existant :
 * le layout garde sa structure, mais les couleurs (accent, fond de carte, encre) suivent la marque.
 */
export function resolveBrandTokens(styleId, brand) {
  const sid = styleId in STYLE_TOKENS ? styleId : "neon";
  const base = STYLE_TOKENS[sid];
  if (!brand || typeof brand !== "object" || !brand.colors || typeof brand.colors !== "object") return base;
  const accent = brandHex(brand.colors.accent);
  const bg = brandHex(brand.colors.bg);
  const ink = brandHex(brand.colors.ink);
  if (!accent || !bg || !ink) return base;
  const onAccent = brandLum(accent) > 0.45 ? "#15130f" : "#ffffff";
  const out = {
    ...base,
    accent,
    onAccent,
    hl: accent,
    activeBg: accent,
    activeText: onAccent,
    bar: base.bar ? accent : null,
    // La palette complète de la marque s'applique à TOUS les layouts : carte de titre
    // (fond + encre) et cartes de sous-titres, même ceux qui n'en avaient pas par défaut.
    titleCard: bg,
    titleText: ink,
    titleShadow: false,
    capCard: bg,
    capInk: ink,
  };
  if (!base.titleCard) {
    // Layout sans carte à l'origine : on garde son inclinaison (souvent 0) et ses contours.
    out.titleRotate = base.titleRotate ?? 0;
    out.capCardRadius = base.capCardRadius ?? 22;
    out.capRadius = base.capRadius ?? 10;
    out.capCardShadow = base.capCardShadow ?? "0 10px 0 rgba(0,0,0,.22)";
    out.capActiveShadow = "none";
    if (!base.capStroke) out.capStroke = null;
  }
  if (!base.capCard) {
    // Sans carte de base, on retire le contour/ombre sombre pour que l'encre de marque reste lisible.
    out.capStroke = null;
    out.capShadow = false;
    out.capActiveShadow = "none";
    if (base.capBorder === undefined) out.capBorder = null;
  }
  const brandFont = fontMeta(brand.font);
  if (brandFont) {
    out.titleFamily = brand.font;
    out.titleWeight = brandFont.weight;
    out.titleUppercase = brandFont.uppercase;
    out.capFont = brand.font;
    out.capWeight = brandFont.capWeight;
  }
  return out;
}

function srgbLum(hex) {
  return brandLum(hex);
}

/** Choisit entre noir doux et blanc le texte le plus lisible sur un fond donné (contraste WCAG). */
/** Rapport de contraste WCAG entre deux couleurs hexadécimales. */
export function contrastRatio(a, b) {
  const ca = brandHex(a);
  const cb = brandHex(b);
  if (!ca || !cb) return 1;
  const la = srgbLum(ca);
  const lb = srgbLum(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Couleur d'un mot-clé lisible sur un fond : l'accent s'il contraste assez (≥ 3:1), sinon encre lisible. */
function highlightOn(bgHex, accent) {
  const bg = brandHex(bgHex) || "#141210";
  const acc = brandHex(accent);
  if (acc && contrastRatio(acc, bg) >= 3) return acc;
  return readableInk(bg);
}

function readableInk(bgHex, prefer = "") {
  const bg = brandHex(bgHex) || "#12100e";
  const dark = "#111111";
  const light = "#f7f5ef";
  const pref = brandHex(prefer);
  const cands = [pref, dark, light].filter(Boolean);
  return cands.sort((a, b) => contrastRatio(b, bg) - contrastRatio(a, bg))[0] || light;
}

/**
 * Rythme exploitable d'un profil de référence :
 * - cutsPerMin -> intervalle de coupe (60 / coupes par minute), cadence des B-rolls ;
 * - firstCutSec -> première coupe (première incrustation, entrée du titre et du décor) ;
 * - textDensity -> taille des groupes de sous-titres (high = groupes courts et denses,
 *   low = groupes plus longs et plus aérés).
 * Sans profil ou sans mesure, les valeurs par défaut reproduisent le montage sobre actuel.
 */
export function referencePacing(profile) {
  const p = profile && typeof profile === "object" ? profile : {};
  const hasProfile = Object.keys(p).length > 0;
  const rawCpm = Number(p.cutsPerMin);
  const cutsPerMin = Number.isFinite(rawCpm) && rawCpm > 0 ? Math.max(0.5, Math.min(240, rawCpm)) : 0;
  const cutIntervalSec = cutsPerMin > 0 ? round2(Math.max(0.75, Math.min(8, 60 / cutsPerMin))) : 0;
  const rawFirst = Number(p.firstCutSec);
  const firstCutSec = Number.isFinite(rawFirst) && rawFirst > 0.25 ? round2(Math.min(30, rawFirst)) : 0;
  const density = p.textDensity === "high" || p.textDensity === "low" || p.textDensity === "medium" ? p.textDensity : "medium";
  const hasRhythm = cutsPerMin > 0 || firstCutSec > 0;
  const maxBrolls = !hasRhythm
    ? hasProfile
      ? density === "high"
        ? 3
        : 2
      : 2
    : density === "high" || cutsPerMin >= 18
      ? 4
      : cutsPerMin > 0 && cutsPerMin < 6
        ? 1
        : cutsPerMin > 0 && cutsPerMin < 9
          ? 2
          : 3;
  const captionMaxWords = density === "high" ? 3 : density === "low" ? 5 : 4;
  const captionMaxChars = density === "high" ? 16 : density === "low" ? 28 : 22;
  const captionGap = density === "high" ? 0.45 : density === "low" ? 0.7 : 0.6;
  const titleInSec = firstCutSec ? round2(Math.max(0.25, Math.min(0.9, firstCutSec))) : 0.42;
  const decorFactor = cutIntervalSec ? round2(Math.max(0.45, Math.min(1.15, cutIntervalSec / 2.4))) : 1;
  return {
    hasRhythm,
    cutsPerMin: round2(cutsPerMin),
    cutIntervalSec,
    firstCutSec,
    textDensity: density,
    maxBrolls,
    captionMaxWords,
    captionMaxChars,
    captionGap,
    titleInSec,
    decorFactor,
  };
}

/**
 * Tokens d'habillage appris sur une vidéo de référence (profil mesuré par ffmpeg/yt-dlp) :
 * palette (accent, fond, encre) avec contrastes lisibles, typo franche, carte de titre sobre,
 * et rythme (coupes, première coupe, densité de texte) qui pilote l'entrée du titre, le décor
 * et les groupes de sous-titres.
 */
export function resolveReferenceTokens(profile, brand = null, typography = null) {
  const p = profile && typeof profile === "object" ? profile : {};
  const pacing = referencePacing(p);
  let accent = brandHex(p.accentHex) || "#ff5a36";
  let bg = brandHex(p.bgHex) || "#141210";
  let ink = brandHex(p.inkHex) || readableInk(bg);
  if (brand && typeof brand === "object" && brand.colors) {
    accent = brandHex(brand.colors.accent) || accent;
    bg = brandHex(brand.colors.bg) || bg;
    ink = brandHex(brand.colors.ink) || ink;
  }
  const onAccent = readableInk(accent);
  const titleText = readableInk(bg, ink);
  const capInk = titleText;
  const dense = pacing.textDensity === "high";
  // Typographie : choix explicite du brief, sinon police de marque, sinon accord éditorial par défaut
  // (titre Bebas Neue condensé + sous-titres Inter lisibles). Les polices plus expressives
  // (Playfair, DM Serif, Caveat) s'appliquent au titre ET aux sous-titres quand elles sont choisies.
  // Seule une typographie explicitement choisie fige la police ; l'image de marque auto-détectée
  // ne doit pas imposer la même police à tous les clips (variété par clip).
  const explicitKey = fontMeta(typography) ? typography : null;
  const titleKey = explicitKey || "condensed";
  const capKey = explicitKey || "sans";
  const tMeta = fontMeta(titleKey);
  const cMeta = fontMeta(capKey);
  return {
    accent,
    onAccent,
    titleText,
    titleCard: bg,
    hl: accent,
    activeBg: accent,
    activeText: onAccent,
    bar: null,
    skew: 0,
    shadeTop: 0.34,
    shadeBottom: 0.56,
    titleShadow: false,
    titleFamily: titleKey,
    titleWeight: tMeta.weight,
    titleUppercase: tMeta.uppercase,
    titleTracking: tMeta.tracking,
    titleScale: tMeta.scale,
    titleRadius: 18,
    titleRotate: Number(p.motion) > 0.55 ? -1.1 : 0,
    titleCardBorder: null,
    titleCardShadow: "0 18px 44px rgba(0,0,0,.34)",
    titleCardPad: "22px 30px 26px",
    capFont: capKey,
    capWeight: cMeta.capWeight,
    capScale: dense ? 0.98 : 1.06,
    capCard: bg,
    capInk,
    capStroke: null,
    capShadow: false,
    capRadius: 12,
    capCardRadius: 16,
    capBorder: null,
    capCardShadow: "0 12px 32px rgba(0,0,0,.36)",
    capRotate: 0,
    capPadding: "12px 20px 16px",
    capTracking: 0.2,
    capActiveShadow: "none",
    capActiveScale: 1,
    // Rythme appris : cadence des coupes, première coupe, densité de texte.
    cutIntervalSec: pacing.cutIntervalSec,
    firstCutSec: pacing.firstCutSec,
    textDensity: pacing.textDensity,
    titleInSec: pacing.titleInSec,
    decorFactor: pacing.decorFactor,
    captionMaxWords: pacing.captionMaxWords,
    captionMaxChars: pacing.captionMaxChars,
    capGap: pacing.captionGap,
  };
}

/** Décor propre à chaque nouvel habillage (HyperFrames : HTML + CSS injectés dans la composition). */
export const STYLE_DECOR = {
  terracotta: {
    html: `<div class="dc dc-tc-sun" data-in="0.05"></div><div class="dc dc-tc-ring" data-in="0.15"></div><div class="dc dc-tc-sky" data-in="0.1"></div><div class="dc dc-tc-strip" data-in="0.22"></div>`,
    css: `.dc{position:absolute;pointer-events:none;z-index:6;}
.dc[data-in]{opacity:var(--e,0);}
.dc.dc-tc-sun{right:-80px;top:520px;width:300px;height:300px;border-radius:50%;background:#d8673a;opacity:calc(var(--e,0) * .96);transform:translateX(calc((1 - var(--e,0)) * 150px));}
.dc.dc-tc-ring{right:36px;top:602px;width:140px;height:140px;border-radius:50%;border:16px solid rgba(246,240,231,.92);transform:translateX(calc((1 - var(--e,0)) * 150px));}
.dc.dc-tc-sky{left:-70px;bottom:540px;width:220px;height:220px;border-radius:50%;background:#a9c6e6;opacity:calc(var(--e,0) * .95);transform:translateX(calc((1 - var(--e,0)) * -150px));}
.dc.dc-tc-strip{left:54px;bottom:158px;width:132px;height:10px;border-radius:99px;background:#f6f0e7;transform:translateY(calc((1 - var(--e,0)) * 30px));}`,
  },
  affiche: {
    html: `<div class="dc dc-af-frame"></div><div class="dc dc-af-rule t" data-in="0.1"></div><div class="dc dc-af-rule b" data-in="0.18"></div><div class="dc dc-af-sq s1" data-in="0.08"></div><div class="dc dc-af-sq s2" data-in="0.16"></div>`,
    css: `.dc{position:absolute;pointer-events:none;z-index:6;}
.dc[data-in]{opacity:var(--e,0);}
.dc.dc-af-frame{inset:26px;border:8px solid #f6f0e7;outline:3px solid #2a1a12;outline-offset:-11px;border-radius:4px;}
.dc.dc-af-sq{width:74px;height:74px;background:#d8673a;}
.dc.dc-af-sq.s1{left:26px;top:26px;transform:translate(-50%,-50%) scale(var(--e,0));}
.dc.dc-af-sq.s2{right:26px;bottom:26px;transform:translate(50%,50%) scale(var(--e,0));}
.dc.dc-af-rule{left:26px;right:26px;height:10px;background:#d8673a;transform-origin:left center;transform:scaleX(var(--e,0));}
.dc.dc-af-rule.t{top:26px;}
.dc.dc-af-rule.b{bottom:26px;transform-origin:right center;}`,
  },
  sky: {
    html: `<div class="dc dc-sk-sun" data-in="0.05"></div><div class="dc dc-sk-c1" data-in="0.12"></div><div class="dc dc-sk-c2" data-in="0.2"></div>`,
    css: `.dc{position:absolute;pointer-events:none;z-index:6;}
.dc[data-in]{opacity:var(--e,0);}
.dc.dc-sk-sun{right:44px;top:250px;width:150px;height:150px;border-radius:50%;background:#f6f0e7;box-shadow:0 0 0 22px rgba(246,240,231,.28), 0 18px 40px rgba(42,26,18,.18);transform:translateY(calc((1 - var(--e,0)) * -40px)) scale(calc(.6 + .4 * var(--e,0)));}
.dc.dc-sk-c1{left:40px;bottom:470px;width:150px;height:46px;border-radius:99px;background:#a9c6e6;box-shadow:38px -24px 0 6px #a9c6e6, 84px -8px 0 -4px #a9c6e6;transform:translateX(calc((1 - var(--e,0)) * -120px));}
.dc.dc-sk-c2{right:60px;bottom:610px;width:110px;height:36px;border-radius:99px;background:rgba(246,240,231,.92);box-shadow:30px -18px 0 4px rgba(246,240,231,.92);transform:translateX(calc((1 - var(--e,0)) * 120px));}`,
  },
  cinema: {
    html: `<div class="dc dc-cn-top"><i></i></div><div class="dc dc-cn-bot"><i></i></div>`,
    css: `.dc{position:absolute;pointer-events:none;z-index:8;}
.dc.dc-cn-top{left:0;right:0;top:0;height:42px;background:linear-gradient(180deg,#0c0705,#0c0705 78%,rgba(12,7,5,0));}
.dc.dc-cn-top i{position:absolute;left:54px;right:54px;bottom:6px;height:2px;background:#e7c48d;opacity:.8;}
.dc.dc-cn-bot{left:0;right:0;bottom:0;height:56px;background:linear-gradient(0deg,#0c0705,#0c0705 62%,rgba(12,7,5,0));}
.dc.dc-cn-bot i{position:absolute;left:54px;right:54px;top:10px;height:2px;background:#e7c48d;opacity:.8;}`,
  },
  violet: {
    html: `<div class="dc dc-vi-g1" data-in="0.05"></div><div class="dc dc-vi-g2" data-in="0.15"></div><div class="dc dc-vi-ring" data-in="0.18"></div><div class="dc dc-vi-ring r2" data-in="0.26"></div>`,
    css: `.dc{position:absolute;pointer-events:none;z-index:6;}
.dc[data-in]{opacity:var(--e,0);}
.dc.dc-vi-g1{left:-160px;top:-140px;width:620px;height:620px;border-radius:50%;background:radial-gradient(circle at 50% 50%, rgba(185,163,255,.85), rgba(185,163,255,0) 68%);opacity:calc(var(--e,0) * .8);transform:scale(calc(.7 + .3 * var(--e,0)));}
.dc.dc-vi-g2{right:-180px;bottom:320px;width:560px;height:560px;border-radius:50%;background:radial-gradient(circle at 50% 50%, rgba(240,166,255,.7), rgba(240,166,255,0) 68%);opacity:calc(var(--e,0) * .8);transform:scale(calc(.7 + .3 * var(--e,0)));}
.dc.dc-vi-ring{right:56px;top:290px;width:92px;height:92px;border-radius:50%;border:6px solid #b9a3ff;box-shadow:0 0 26px rgba(185,163,255,.65);transform:scale(calc(.5 + .5 * var(--e,0)));}
.dc.dc-vi-ring.r2{right:118px;top:412px;width:38px;height:38px;border:4px solid #f0a6ff;}`,
  },
  comic: {
    html: `<div class="dc dc-co-frame"></div><div class="dc dc-co-dots" data-in="0.06"></div><div class="dc dc-co-burst" data-in="0.14"><b>!</b></div>`,
    css: `.dc{position:absolute;pointer-events:none;z-index:6;}
.dc[data-in]{opacity:var(--e,0);}
.dc.dc-co-frame{inset:0;border:14px solid #111111;}
.dc.dc-co-dots{right:0;top:0;width:300px;height:420px;background-image:radial-gradient(#ffd23f 36%, transparent 38%);background-size:26px 26px;opacity:calc(var(--e,0) * .9);-webkit-mask-image:linear-gradient(215deg,#000 0%, transparent 72%);mask-image:linear-gradient(215deg,#000 0%, transparent 72%);transform:translate(calc((1 - var(--e,0)) * 80px), calc((1 - var(--e,0)) * -80px));}
.dc.dc-co-burst{left:46px;bottom:480px;width:136px;height:136px;background:#ffd23f;clip-path:polygon(50% 0%,61% 21%,83% 12%,80% 36%,100% 50%,80% 64%,83% 88%,61% 79%,50% 100%,39% 79%,17% 88%,20% 64%,0% 50%,20% 36%,17% 12%,39% 21%);display:flex;align-items:center;justify-content:center;transform:rotate(calc((1 - var(--e,0)) * -40deg + 8deg)) scale(calc(.4 + .6 * var(--e,0)));}
.dc.dc-co-burst b{font-family:'Inter',sans-serif;font-weight:900;font-size:64px;color:#111111;line-height:1;transform:rotate(8deg);}`,
  },
};

export async function probe(file) {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  const data = JSON.parse(stdout);
  const v = (data.streams || []).find((s) => s.codec_type === "video");
  const a = (data.streams || []).find((s) => s.codec_type === "audio");
  if (!v) throw new Error("Le fichier ne contient aucune piste vidéo.");
  const duration = Number(data.format?.duration || v.duration || 0);
  return {
    duration,
    width: Number(v.width || 1080),
    height: Number(v.height || 1920),
    fps: v.avg_frame_rate || "30/1",
    hasAudio: Boolean(a),
    videoCodec: v.codec_name,
    audioCodec: a?.codec_name || null,
  };
}

// ---------------------------------------------------------------------------
// Découpage + recadrage 4K vertical (2160×3840)
// ---------------------------------------------------------------------------

/**
 * Base 4K verticale d'un clip. `broll` : fenêtres de B-roll posées PAR-DESSUS la vidéo
 * (coupes pleine image pendant que l'audio principal continue, la timeline ne change pas).
 * `ensureAudio` : ajoute une piste silencieuse si la source n'a pas de son (CTA muet).
 */
export async function prepareBaseClip({ source, meta, start, end, out, log = () => {}, broll = [], ensureAudio = false, scale = remotionScale() }) {
  const duration = Math.max(1, end - start);
  const ratio = meta.width / meta.height;
  const layout = ratio < 0.85 ? "cover" : "blur";
  const { width: W, height: H } = outputSize(scale);
  const FG_H = Math.round(H * 0.646); // hauteur du cadre source en mode fond flouté

  let baseFilter;
  if (layout === "cover") {
    baseFilter = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${OUT_FPS},setsar=1,format=yuv420p`;
  } else {
    baseFilter =
      `[0:v]split=2[bgsrc][fgsrc];` +
      `[bgsrc]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=60:2,eq=brightness=-0.2:saturation=0.92[bgt];` +
      `[fgsrc]scale=${W}:${FG_H}:force_original_aspect_ratio=decrease:force_divisible_by=2[fgt];` +
      `[bgt][fgt]overlay=x=(W-w)/2:y=(H-h)/2-120,fps=${OUT_FPS},setsar=1,format=yuv420p`;
  }

  const args = ["-y", "-hide_banner", "-loglevel", "error", "-ss", String(start), "-i", source];
  let nextInput = 1;
  let audioMap = "0:a:0?";
  if (ensureAudio && meta.hasAudio === false) {
    args.push("-f", "lavfi", "-t", String(duration), "-i", "anullsrc=r=48000:cl=stereo");
    audioMap = `${nextInput}:a:0`;
    nextInput++;
  }
  const windows = Array.isArray(broll) ? broll.filter((w) => w && w.path && Number(w.len) > 0) : [];
  for (const w of windows) {
    const off = Math.max(0, Number(w.offset) || 0);
    args.push("-ss", String(off), "-t", String(w.len), "-i", w.path);
  }

  const parts = [];
  let prev = "vbase";
  if (!windows.length) {
    parts.push(`${baseFilter}[v]`);
    prev = "v";
  } else {
    parts.push(`${baseFilter}[v0]`);
    prev = "v0";
    windows.forEach((w, k) => {
      const at = Math.max(0, Number(w.at) || 0);
      const len = Math.max(0.2, Number(w.len) || 0);
      const fd = Math.min(0.18, Math.max(0.08, Number(w.fade ?? 0.14)), len / 4);
      const fdOut = Math.max(0, len - fd);
      parts.push(
        `[${nextInput + k}:v]setpts=PTS-STARTPTS+${at.toFixed(3)}/TB,scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${OUT_FPS},setsar=1,format=yuva420p,fade=t=in:st=0:d=${fd.toFixed(3)}:alpha=1,fade=t=out:st=${fdOut.toFixed(3)}:d=${fd.toFixed(3)}:alpha=1[b${k}]`,
      );
      const outLabel = `vb${k + 1}`;
      parts.push(
        `[${prev}][b${k}]overlay=eof_action=pass:enable='between(t,${at.toFixed(3)},${(at + len).toFixed(3)})'[${outLabel}]`,
      );
      prev = outLabel;
    });
  }

  args.push(
    "-filter_complex",
    parts.join(";"),
    "-map",
    `[${prev}]`,
    "-map",
    audioMap,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-af",
    "apad",
    "-t",
    String(duration),
    "-movflags",
    "+faststart",
    out,
  );
  log(
    `base clip ${start.toFixed(2)}→${end.toFixed(2)} (${layout}, ${W}×${H}${windows.length ? `, ${windows.length} B-roll(s)` : ""})`,
  );
  await run("ffmpeg", args);
  return { layout, duration, width: W, height: H, broll: windows.length };
}

/** Choix tournant dans une liste (CTA, musiques) : un élément différent par clip. */
export function pickRotating(list, idx) {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return null;
  const n = Math.trunc(Number(idx) || 0);
  return arr[Math.abs(n) % arr.length];
}

// Groupes sémantiques resserrés : uniquement des choses qu'un plan nommé ainsi montre vraiment.
// (Avant, « vente » ou « équipe » rapprochaient un B-roll « bureau » : rapport trop vague.)
const SEMANTIC_GROUPS = [
  ["argent", "money", "finance", "banque", "bank", "cash", "billet", "euro", "dollar", "crypto", "bitcoin", "bourse", "salaire", "paye", "paie", "monnaie", "lingot", "portefeuille", "wallet"],
  ["bureau", "office", "entreprise", "startup", "reunion", "meeting", "travail", "work", "laptop", "ordi", "ordinateur", "clavier", "desk"],
  ["telephone", "phone", "smartphone", "mobile", "tablette", "tablet", "appel", "call"],
  ["sport", "gym", "muscu", "musculation", "fitness", "running", "course", "foot", "football", "basket", "boxe", "training", "entrainement", "workout", "stade", "halteres", "pompes"],
  ["voyage", "travel", "plage", "beach", "mer", "avion", "plane", "aeroport", "valise", "bagage"],
  ["ville", "city", "route", "road", "voiture", "car", "taxi", "uber", "bus", "train", "metro", "velo", "bike"],
  ["montagne", "nature", "foret", "arbre", "paysage", "parc", "jardin", "campagne"],
  ["cuisine", "food", "repas", "plat", "manger", "chef", "gastronomie", "restaurant", "resto", "recette", "cafe", "coffee"],
  ["maison", "home", "salon", "chambre", "appartement", "interieur", "deco", "canape", "lit"],
  ["motivation", "inspiration", "mindset", "discipline", "objectif", "ambition", "reussite", "success", "victoire"],
  ["coaching", "coach", "podcast", "micro", "studio", "interview", "talk", "formation", "mentor"],
  ["camera", "appareil", "photo", "shooting", "tournage", "plateau", "lumiere"],
  ["calme", "zen", "meditation", "respiration", "detente", "lofi", "chill"],
  ["fete", "soiree", "party", "club", "danse", "dance", "concert", "musique", "music", "dj", "amis", "friends"],
  ["humour", "rire", "funny", "drole", "blague", "meme", "sourire", "smile", "comedy"],
  ["famille", "family", "enfant", "child", "bebe", "couple"],
  ["sante", "medecin", "docteur", "hopital", "pharmacie", "sommeil", "sleep", "mental", "stress", "energie"],
  ["beaute", "mode", "fashion", "maquillage", "makeup", "cheveux", "skincare", "parfum", "miroir", "vetement"],
  ["technologie", "ia", "ai", "robot", "code", "coding", "internet", "application", "appli", "digital", "innovation", "data", "ecran"],
  ["shopping", "achat", "achats", "magasin", "boutique", "colis", "livraison", "carton", "commande"],
];

/** Minuscules sans accents (avant toute autre normalisation). */
function stripBrollToken(t) {
  return String(t || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}
/** Pluriel simple retiré jeton par jeton : « chantiers » et « chantier » se rejoignent. */
function singularBrollToken(t) {
  return t.length >= 5 && /[sx]$/.test(t) ? t.slice(0, -1) : t;
}
function normalizeBrollToken(t) {
  return singularBrollToken(stripBrollToken(t));
}
const SEMANTIC_GROUPS_NORM = SEMANTIC_GROUPS.map((g) => g.map(normalizeBrollToken));
const SEMANTIC_ALL_NORM = new Set(SEMANTIC_GROUPS_NORM.flat());

// Mots trop courants ou noms de fichiers opaques : jamais un indice de contenu pour un B-roll.
const BROLL_STOP = new Set([
  "video", "videos", "broll", "brolls", "roll", "clip", "clips", "final", "export", "render", "img", "image", "photo",
  "movie", "file", "fichier", "sequence", "scene", "plan", "shot", "footage", "stock", "media", "mov", "mp4",
  "avec", "pour", "dans", "les", "des", "une", "sur", "pas", "que", "qui", "quoi", "mais", "donc", "nous", "vous",
  "ils", "elles", "cette", "comme", "plus", "moins", "tres", "bien", "tout", "tous", "toute", "toutes", "faire",
  "fait", "etre", "avoir", "sans", "leur", "leurs", "mon", "mes", "ton", "tes", "son", "ses", "the", "and",
  "for", "with", "this", "that", "from", "your", "you", "are", "was", "were", "have", "has", "not", "but", "all",
  "avant", "apres", "cours", "chat", "nouveau", "nouvelle", "vieux", "vieille", "jour", "nuit", "temps", "fois",
  "chose", "truc", "gens", "monde", "part", "point", "cote", "face", "haut", "bas", "gauche", "droite", "grand",
  "grande", "petit", "petite", "bon", "bonne", "mauvais", "mauvaise", "premier", "premiere", "dernier", "derniere",
  "prochain", "prochaine", "seul", "seule", "autre", "meme", "aussi", "encore", "deja", "jamais", "toujours",
  "souvent", "parfois", "peut", "peuvent", "peux", "veux", "veut", "sais", "sait", "savent", "savoir", "vois", "voit",
  "voir", "dis", "dit", "disent", "dire", "fais", "font", "faisons", "allez", "aller", "vais", "vont", "prend",
  "prendre", "donne", "donner", "mets", "mettre", "parle", "parler", "pense", "penser", "crois", "croire", "trouve",
  "trouver", "comprends", "comprendre", "moment", "annee", "semaine", "heure", "minute", "seconde", "pourcent",
  "debut", "milieu", "voila", "oui", "salut", "bonjour", "merci",
]);

// Tokenisation unique (nom de fichier, texte du clip, parole mot par mot) : minuscules sans
// accents, mots courants écartés AVANT le pluriel (« cours » ne devient pas « cour »), puis
// pluriel simple retiré et filtres de longueur / vocabulaire.
function brollTokensFrom(text) {
  return stripBrollToken(text)
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((raw) => {
      if (raw.length < 2 || /^\d+$/.test(raw)) return false;
      if (BROLL_STOP.has(raw)) return false;
      const sing = singularBrollToken(raw);
      if (sing !== raw && BROLL_STOP.has(sing)) return false;
      return raw.length >= 4 || SEMANTIC_ALL_NORM.has(raw) || SEMANTIC_ALL_NORM.has(sing);
    })
    .map((raw) => singularBrollToken(raw));
}

function brollNameTokens(name) {
  return brollTokensFrom(String(name || "").replace(/\.[a-z0-9]{2,5}$/i, ""));
}

function clipTextTokens(text) {
  return brollTokensFrom(text);
}

function conceptOf(token) {
  const t = normalizeBrollToken(token);
  for (let i = 0; i < SEMANTIC_GROUPS_NORM.length; i++) {
    if (SEMANTIC_GROUPS_NORM[i].includes(t)) return `g:${i}`;
  }
  return `t:${t}`;
}

/** Score d'un B-roll contre un ensemble de mots : 2 par mot (ou synonyme proche) commun. */
function brollHitTokens(file, clipTokens) {
  const nameTokens = Array.from(new Set(brollNameTokens(file.name || file.path)));
  const tokenSet = new Set(clipTokens.map((t) => normalizeBrollToken(t)));
  const conceptSet = new Set(clipTokens.map(conceptOf));
  const hits = [];
  let score = 0;
  for (const nt of nameTokens) {
    if (tokenSet.has(nt)) {
      score += 2;
      hits.push(nt);
      continue;
    }
    const c = conceptOf(nt);
    if (c.startsWith("g:") && conceptSet.has(c)) {
      score += 2;
      hits.push(nt);
    }
  }
  return { score, hits, nameTokens };
}

/**
 * Classe les B-rolls candidats par pertinence avec le texte du clip (nom de fichier vs mots du clip).
 * Utilisé par le worker pour ne télécharger QUE les B-rolls utiles (aucun B-roll au hasard).
 */
export function rankBrollFiles(clipText, files) {
  const tokens = clipTextTokens(clipText || "");
  if (!tokens.length) return [];
  return (files || [])
    .map((file) => ({ file, score: brollHitTokens(file, tokens).score }))
    // Pertinence stricte : au moins un mot-clé exact (ou synonyme proche) commun.
    .filter((x) => x.score >= 2)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(Boolean(b.file.favorite)) - Number(Boolean(a.file.favorite)) ||
        String(a.file.name || "").localeCompare(String(b.file.name || "")),
    );
}

/**
 * Fenêtres de B-roll d'un clip.
 * Mode pertinent (context.relevantOnly = true, utilisé par le worker) : seuls les B-rolls dont le nom
 * partage un mot (ou un synonyme proche) avec un mot RÉELLEMENT PRONONCÉ dans le clip sont
 * retenus ; chaque plan de 2,4 à 6 s arrive 0,25 s avant ce mot, avec fondu alpha. Si le mot
 * n'est pas dit, aucun B-roll n'est posé (jamais d'image au hasard).
 * Sans contexte de pertinence, l'ancienne rotation d'index est conservée (compatibilité).
 */
/**
 * Contexte de fenêtres B-roll d'un clip, partagé par renderClip et le worker (SFX alignés).
 * Le style appris fournit la longueur des plans, la cadence des coupes, la 1re coupe et la
 * densité de texte ; sans style, on retombe sur les réglages par défaut.
 */
export function buildBrollContext({ clipText = "", words = [], styleProfile = null, maxBrollLen = null, extraBrolls = 0, brollShift = 0 } = {}) {
  const pacing = referencePacing(styleProfile);
  const shotLen = Number(styleProfile?.shotLengthSec);
  // B-rolls longs et lisibles : 2,4 à 6 s (4,2 s par défaut). Un plan court ne sert plus de B-roll.
  const len = maxBrollLen != null
    ? Math.max(2.4, Math.min(6, Number(maxBrollLen) || 4.2))
    : Number.isFinite(shotLen) && shotLen > 0
      ? Math.max(2.6, Math.min(5.6, shotLen))
      : 4.2;
  return {
    relevantOnly: true,
    clipText,
    words,
    maxBrollLen: len,
    cutsPerMin: pacing.cutsPerMin,
    cutIntervalSec: pacing.cutIntervalSec,
    firstCutSec: pacing.firstCutSec,
    textDensity: pacing.textDensity,
    // DA Lemo-Opuscar : quelques plans B-roll supplémentaires quand le pool pertinent existe.
    maxBrolls: Math.max(1, Math.min(4, (Number(pacing.maxBrolls) || 1) + Math.max(0, Number(extraBrolls) || 0))),
    // Retouche « Changer un B-roll » : écarte le choix naturel pour proposer un autre B-roll pertinent.
    brollShift: Math.max(0, Math.trunc(Number(brollShift) || 0)),
  };
}

export function buildBrollWindows(duration, clipIdx, brollFiles, context = {}) {
  const files = (brollFiles || []).filter((b) => b && b.path && Number(b.meta?.duration || 0) >= 2.4);
  if (!files.length || !Number.isFinite(duration) || duration < 10) return [];
  const base = Math.max(0, Number(clipIdx) || 0);

  if (context && context.manual) {
    // Choix manuel du créateur (fiche clip) : les B-rolls retenus sont posés tels quels,
    // sans condition de mot-clé, sur un ou deux emplacements fixes du clip.
    const picks = files.slice(0, 3);
    const maxSlots = Math.min(picks.length, duration >= 26 ? 2 : 1);
    // Le B-roll choisi arrive tôt (accroche visuelle) puis au 2e tiers pour un clip long.
    const anchors = maxSlots <= 1 ? [Math.min(5.5, duration * 0.2)] : [Math.min(4.5, duration * 0.18), duration * 0.62];
    const slotLen = Math.max(2.4, Math.min(6, Number(context.maxBrollLen) || 4.2));
    const out = [];
    for (let k = 0; k < maxSlots; k++) {
      const file = picks[k];
      const bDur = Number(file.meta?.duration || 0);
      const at = Math.round(anchors[k] * 100) / 100;
      const len = Math.min(slotLen, bDur - 0.05, duration - at - 0.6);
      if (len < 1.2) continue;
      const maxOff = Math.max(0, bDur - len - 0.05);
      const offset = maxOff > 0 ? Math.min(maxOff, (base * 1.7 + k * 2.3) % maxOff) : 0;
      out.push({
        path: file.path,
        name: file.name,
        at,
        len: Math.round(len * 100) / 100,
        offset: Math.round(offset * 100) / 100,
        duration: bDur,
        fade: 0.14,
        reason: "choix manuel",
      });
    }
    return out;
  }

  if (context && context.relevantOnly) {
    // Un B-roll doit illustrer ce qui est DIT : on ne travaille que sur les mots réellement
    // prononcés dans le clip, avec leur instant. Sans paroles datées, aucun B-roll (plutôt rien
    // qu'une image au hasard).
    const spoken = (Array.isArray(context.words) ? context.words : [])
      .map((w) => ({
        t: String(w?.w ?? w?.t ?? "").trim(),
        s: Number(w?.s),
      }))
      .filter((w) => w.t && Number.isFinite(w.s) && w.s >= 0)
      .sort((a, b) => a.s - b.s)
      .map((w) => ({ ...w, tokens: brollTokensFrom(w.t) }))
      .filter((w) => w.tokens.length);
    if (!spoken.length) return [];
    const clipTokens = Array.from(new Set(spoken.flatMap((w) => w.tokens)));
    const ranked = files
      .map((file) => {
        const hit = brollHitTokens(file, clipTokens);
        return { file, score: hit.score, nameTokens: hit.nameTokens };
      })
      // Aucun B-roll hors sujet : un mot (ou un synonyme proche) réellement dit est obligatoire.
      .filter((x) => x.score >= 2)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.file.meta?.duration || 0) - Number(a.file.meta?.duration || 0) ||
          String(a.file.name || "").localeCompare(String(b.file.name || "")),
      );
    if (!ranked.length) return [];
    // Rotation entre clips : le 2e clip commence par le 2e meilleur B-roll pertinent.
    const rot = base % ranked.length;
    let ordered = [...ranked.slice(rot), ...ranked.slice(0, rot)];
    const shift = Math.max(0, Math.trunc(Number(context.brollShift) || 0));
    if (shift > 0 && ordered.length > 1) {
      // « Changer un B-roll » : on retire le choix naturel pour qu'un autre B-roll pertinent soit posé.
      ordered = ordered.slice(Math.min(shift, ordered.length - 1));
    }
    const pacing = referencePacing({
      cutsPerMin: context.cutsPerMin,
      firstCutSec: context.firstCutSec,
      textDensity: context.textDensity,
      shotLengthSec: context.maxBrollLen,
    });
    const hasRhythm = Boolean(pacing.hasRhythm);
    const minLen = 2.4;
    const maxLen = Math.max(minLen, Math.min(6, Number(context.maxBrollLen) || 4.2));
    const maxSlots = Math.max(1, Math.min(duration >= 42 ? 3 : 2, Math.trunc(Number(context.maxBrolls) || pacing.maxBrolls || 2) || 2));
    // Ancres : les coupes se répartissent dans le clip, mais toujours sur un mot-clé dit.
    const firstAnchor = hasRhythm && pacing.firstCutSec && pacing.firstCutSec < duration - 3.2
      ? pacing.firstCutSec
      : duration * (maxSlots === 1 ? 0.35 : 0.28);
    const anchors = maxSlots === 1
      ? [firstAnchor]
      : maxSlots === 2
        ? [firstAnchor, duration * 0.68]
        : [firstAnchor, duration * 0.52, duration * 0.8];
    const slotLen = Math.min(maxLen, hasRhythm ? maxLen : duration >= 26 ? 4.0 : 3.6);
    const out = [];
    const used = new Set();
    for (const cand of ordered) {
      if (out.length >= maxSlots) break;
      const file = cand.file;
      if (used.has(file.path)) continue;
      const bDur = Number(file.meta?.duration || 0);
      if (bDur < minLen + 0.05) continue;
      // Instants où un mot qui a fait choisir ce B-roll est prononcé.
      const nameTokens = new Set(cand.nameTokens);
      const nameConcepts = new Set([...nameTokens].map(conceptOf).filter((c) => c.startsWith("g:")));
      const times = Array.from(
        new Set(
          spoken
            .filter((w) =>
              w.tokens.some(
                (t) => nameTokens.has(t) || (conceptOf(t).startsWith("g:") && nameConcepts.has(conceptOf(t))),
              ),
            )
            .map((w) => Math.round(w.s * 100) / 100),
        ),
      ).sort((a, b) => a - b);
      if (!times.length) continue;
      const anchor = anchors[Math.min(out.length, anchors.length - 1)];
      let best = null;
      for (const t of times) {
        // L'image arrive juste avant le mot (0,25 s) et ne tranche jamais la fin du clip.
        const at = Math.max(0.35, t - 0.25);
        const len = Math.min(slotLen, maxLen, bDur - 0.1, duration - at - 0.5);
        if (len < minLen || at + len > duration - 0.3) continue;
        if (out.some((w) => at < w.at + w.len + 0.6 && at + len > w.at - 0.6)) continue;
        const dist = Math.abs(at - anchor);
        if (!best || dist < best.dist) best = { at, len, dist, t };
      }
      if (!best) continue;
      const maxOff = Math.max(0, bDur - best.len - 0.05);
      const offset = maxOff > 0 ? (base * 1.7 + out.length * 3.1) % maxOff : 0;
      used.add(file.path);
      out.push({
        path: file.path,
        name: file.name,
        at: Math.round(best.at * 100) / 100,
        len: Math.round(best.len * 100) / 100,
        offset: Math.round(offset * 100) / 100,
        duration: bDur,
        fade: 0.14,
        reason: "mot-clé dit",
        keyword: best.t,
        rhythm: hasRhythm ? { cutsPerMin: pacing.cutsPerMin, firstCutSec: pacing.firstCutSec, textDensity: pacing.textDensity } : null,
      });
    }
    out.sort((a, b) => a.at - b.at);
    return out;
  }

  const slots = duration >= 26 ? [{ frac: 0.18, len: 4.2 }, { frac: 0.6, len: 3.8 }] : [{ frac: 0.18, len: 3.6 }];
  const out = [];
  // Indice de pool basé sur 2 emplacements par clip (et non sur les emplacements du clip courant),
  // pour qu'un clip court après un clip long ne reprenne pas le 2e B-roll du clip précédent.
  const poolWide = files.length >= 4;
  slots.forEach((slot, k) => {
    const file = files[poolWide ? (base * 2 + k) % files.length : (base + k) % files.length];
    const bDur = Number(file.meta?.duration || 0);
    const len = Math.max(0.8, Math.min(slot.len, duration - 2, bDur));
    if (len < 0.8) return;
    const at = Math.max(0.4, Math.min(duration - len - 0.6, duration * slot.frac));
    if (at < 0.2 || at + len > duration - 0.1) return;
    const maxOff = Math.max(0, bDur - len - 0.05);
    const offset = maxOff > 0 ? (base * 1.7 + k * 3.1) % maxOff : 0;
    out.push({
      path: file.path,
      name: file.name,
      at: Math.round(at * 100) / 100,
      len: Math.round(len * 100) / 100,
      offset: Math.round(offset * 100) / 100,
      duration: bDur,
    });
  });
  return out;
}

/**
 * Intègre le CTA à la fin de la base AVANT l'habillage : fondu court (0,25 s) vidéo et audio,
 * CTA plafonné à 6 s. L'habillage (titre, sous-titres, décor, filigrane) court ainsi jusqu'à la
 * fin du CTA au lieu de s'arrêter avant.
 */
export async function joinCtaToBase({ base, cta, ctaMeta, workDir, idx, log = () => {}, maxCta = 6 }) {
  const ctaDur = Math.min(Math.max(0.6, Number(ctaMeta?.duration || 0)), maxCta);
  if (!cta || !ctaMeta || ctaDur < 0.6) return { path: base, ctaDuration: 0, fade: 0 };
  const baseMeta = await probe(base);
  const baseDur = Number(baseMeta.duration || 0);
  if (!(baseDur > 0)) return { path: base, ctaDuration: 0, fade: 0 };
  const scale = remotionScale();
  const ctaBase = path.join(workDir, `cta-base-${idx}.mp4`);
  await prepareBaseClip({ source: cta, meta: ctaMeta, start: 0, end: ctaDur, out: ctaBase, ensureAudio: true, log, scale });
  const out = path.join(workDir, `base-cta-${idx}.mp4`);
  const fade = Math.min(0.2, Math.max(0.12, Math.round(ctaDur * 0.08 * 100) / 100));
  const offset = Math.max(0, baseDur - fade);
  const total = Math.max(baseDur + 0.1, baseDur + ctaDur - fade);
  const filter =
    `[0:v]fps=${OUT_FPS},setsar=1,format=yuv420p[v0];` +
    `[1:v]fps=${OUT_FPS},setsar=1,format=yuv420p[v1];` +
    // Audio : la base garde son volume jusqu'au bout (la fin de parole n'est jamais fondue),
    // le CTA arrive en fondu par-dessus la fin de la base.
    `[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur=${total.toFixed(3)}[a0];` +
    `[1:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:st=0:d=${fade.toFixed(3)},adelay=${Math.round(offset * 1000)}|${Math.round(offset * 1000)}[a1];` +
    `[v0][v1]xfade=transition=fade:duration=${fade.toFixed(3)}:offset=${offset.toFixed(3)}[v];` +
    `[a0][a1]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[a]`;
  await run("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", base, "-i", ctaBase,
    "-filter_complex", filter,
    "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-t", String(total),
    "-movflags", "+faststart",
    out,
  ]);
  log(`CTA intégré à la base : ${ctaDur.toFixed(2)} s (fondu ${fade.toFixed(2)} s, total ${total.toFixed(2)} s)`);
  return { path: out, ctaDuration: Math.round((total - baseDur) * 100) / 100, fade, baseDuration: baseDur, total };
}

/** Ajoute le CTA (4K vertical, son d'origine ou silence) à la fin d'un clip rendu. */
export async function appendCta({ clip, cta, ctaMeta, workDir, idx, log = () => {} }) {
  const capped = Math.min(Math.max(0.6, Number(ctaMeta?.duration || 0)), 15);
  if (!cta || !ctaMeta || capped < 0.6) return clip;
  const ctaBase = path.join(workDir, `cta-${idx}.mp4`);
  const out = path.join(workDir, `clip-cta-${idx}.mp4`);
  await prepareBaseClip({ source: cta, meta: ctaMeta, start: 0, end: capped, out: ctaBase, ensureAudio: true, log });
  await run("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    clip,
    "-i",
    ctaBase,
    "-filter_complex",
    `[0:v]fps=${OUT_FPS},setsar=1,format=yuv420p[v0];[0:a]aresample=48000,aformat=channel_layouts=stereo[a0];` +
      `[1:v]fps=${OUT_FPS},setsar=1,format=yuv420p[v1];[1:a]aresample=48000,aformat=channel_layouts=stereo[a1];` +
      `[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]`,
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    out,
  ]);
  log(`CTA ajouté à la fin du clip (${capped.toFixed(1)} s)`);
  return out;
}

export async function extractCover(clipPath, out, duration) {
  const at = Math.max(0.15, Math.min(1.4, duration * 0.28));
  await run("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    at.toFixed(2),
    "-i",
    clipPath,
    "-frames:v",
    "1",
    "-q:v",
    "3",
    out,
  ]);
}

// ---------------------------------------------------------------------------
// Mixage audio optionnel : musique d'ambiance et SFX
// ---------------------------------------------------------------------------

export function hasAudioMix(mix) {
  if (!mix) return false;
  if (mix.music?.path) return true;
  return Array.isArray(mix.sfx) && mix.sfx.some((s) => s && s.path);
}

/**
 * Mixe des pistes sur l'audio du clip de base (vidéo copiée telle quelle) :
 * - music : boucle, volume bas, fondu entrée/sortie ;
 * - sfx : effets ponctuels retardés à leur position.
 */
export async function applyAudioMix({ base, out, duration, mix, log = () => {} }) {
  if (!hasAudioMix(mix)) return base;
  const extras = [];
  if (mix.music?.path) extras.push({ type: "music", gain: mix.music.gain ?? 0.28, ...mix.music });
  for (const s of mix.sfx || []) if (s && s.path) extras.push({ type: "sfx", gain: s.gain ?? 0.25, at: s.at ?? 0, ...s });
  if (!extras.length) return base;

  const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", base];
  for (const ex of extras) {
    if (ex.type === "music") args.push("-stream_loop", "-1", "-i", ex.path);
    else args.push("-i", ex.path);
  }

  const hasMusic = extras.some((e) => e.type === "music");
  // La voix est dupliquée pour piloter le ducking de la musique (sidechaincompress).
  const parts = [hasMusic ? "[0:a]asplit=2[voice][sc]" : "[0:a]anull[a0]"];
  const labels = hasMusic ? ["[voice]"] : ["[a0]"];
  let inputIdx = 1;
  extras.forEach((ex, k) => {
    const L = `[m${k}]`;
    if (ex.type === "music") {
      const fadeOut = Math.max(0, duration - 0.7);
      const raw = `[mraw${k}]`;
      parts.push(
        `[${inputIdx}:a]atrim=0:${duration.toFixed(3)},volume=${Number(ex.gain).toFixed(3)},afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOut.toFixed(3)}:d=0.7${raw}`,
      );
      // Ducking : la musique baisse automatiquement quand la voix parle, remonte dans les blancs.
      parts.push(
        `${raw}[sc]sidechaincompress=threshold=0.035:ratio=4:attack=15:release=260:makeup=1${L}`,
      );
    } else {
      const ms = Math.max(0, Math.round(Number(ex.at) * 1000));
      parts.push(`[${inputIdx}:a]volume=${Number(ex.gain).toFixed(3)},adelay=${ms}|${ms}${L}`);
    }
    labels.push(L);
    inputIdx++;
  });
  parts.push(`${labels.join("")}amix=inputs=${labels.length}:duration=first:normalize=0,alimiter=limit=0.95:level=0[aout]`);

  args.push(
    "-filter_complex", parts.join(";"),
    "-map", "0:v:0", "-map", "[aout]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
    "-t", String(duration), "-movflags", "+faststart",
    out,
  );
  log(`mixage audio : ${extras.map((e) => e.type).join(", ")}${hasMusic ? " (ducking voix)" : ""}`);
  await run("ffmpeg", args);
  return out;
}

// ---------------------------------------------------------------------------
// Texte : titres, groupes de sous-titres
// ---------------------------------------------------------------------------

export function clock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function buildUtterances(words) {
  // Les mots passent d'abord par mergeCaptionWords : « c' » + « est », « j' » + « ai » et la
  // ponctuation isolée sont recollés. Le texte des phrases (analyse IA, transcript) n'a donc
  // plus de trous comme « C l'habitude » ou « tu n pas ».
  const clean = mergeCaptionWords(
    (Array.isArray(words) ? words : [])
      .map((w) => ({ t: String((w && (w.w ?? w.t)) ?? "").trim(), s: Number(w && w.s) || 0, e: Number(w && w.e) || 0 }))
      .filter((w) => w.t),
  ).sort((a, b) => a.s - b.s);
  const out = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur
      .map((w) => String(w.t || "").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+([,.!?;:])/g, "$1")
      .trim();
    if (text) out.push({ s: round2(cur[0].s), e: round2(cur[cur.length - 1].e), text });
    cur = [];
  };
  for (let i = 0; i < clean.length; i++) {
    const w = clean[i];
    const prev = cur[cur.length - 1];
    if (prev && w.s - prev.e > 0.75) flush();
    cur.push(w);
    const endsSentence = /[.!?…]$/.test(String(w.t || "").trim());
    const next = clean[i + 1];
    const nextGap = next ? next.s - w.e : 0;
    if (endsSentence || cur.length >= 16 || nextGap > 0.75) flush();
  }
  flush();
  return out;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Recollé les mots que Whisper a coupés : élisions (« l' » + « image », « j' » + « ai »,
 * « l » + « 'action »), ponctuation isolée (« ? », « » ») et traits d'union (« -y », « -là »).
 * Aucun mot affiché n'est ainsi coupé, et aucun groupe ne commence par une apostrophe.
 */
const ELISION_HEAD_RE = /^(?:l|d|j|n|m|t|s|c|qu|jusqu|lorsqu|puisqu|quoiqu)$/i;
const PUNCT_ONLY_RE = /^[.,!?;:…»)\]]+$/;
export function mergeCaptionWords(words) {
  const out = [];
  for (const raw of Array.isArray(words) ? words : []) {
    const t = String(raw && (raw.t ?? raw.w) != null ? raw.t ?? raw.w : "").trim();
    if (!t) continue;
    const w = { t, s: Number(raw.s) || 0, e: Number(raw.e) || 0 };
    const prev = out[out.length - 1];
    if (prev) {
      const prevT = prev.t;
      const apostrophe = /['’]$/.test(prevT) || /^['’]/.test(t);
      const hyphen = !apostrophe && (/[-–]$/.test(prevT) || /^[-–]/.test(t));
      const elision = !apostrophe && !hyphen && ELISION_HEAD_RE.test(prevT) && /^[aeiouyàâäéèêëîïôöùûüh]/i.test(t);
      const punct = !apostrophe && !hyphen && (PUNCT_ONLY_RE.test(t) || /^[»)\]]/.test(t));
      if (apostrophe || hyphen || elision || punct) {
        if (apostrophe) prev.t = `${prevT.replace(/['’]+$/, "")}'${t.replace(/^['’]+/, "")}`;
        else if (hyphen) prev.t = `${prevT.replace(/[-–]+$/, "")}-${t.replace(/^[-–]+/, "")}`;
        else if (elision) prev.t = `${prevT}'${t}`;
        else prev.t = `${prevT}${/^[»)\]]/.test(t) ? " " : ""}${t}`;
        prev.e = Math.max(prev.e, w.e);
        continue;
      }
    }
    out.push(w);
  }
  return out;
}

export function buildCaptionGroups(words, duration, options = {}) {
  const maxWords = Math.max(2, Math.min(7, Math.round(Number(options.maxWords) || 4)));
  const maxChars = Math.max(10, Math.min(40, Math.round(Number(options.maxChars) || 22)));
  const maxGap = Math.max(0.3, Math.min(1.2, Number(options.gap) || 0.6));
  const clean = mergeCaptionWords(
    words
      .map((w) => ({
        t: String(w.w || w.t || "").trim(),
        s: Math.max(0, Math.min(duration, Number(w.s) || 0)),
        e: Math.max(0.05, Math.min(duration, Number(w.e) || 0)),
      }))
      .filter((w) => w.t && w.e > 0 && w.s < duration)
      .map((w) => ({ ...w, e: Math.max(w.e, w.s + 0.08) }))
      .sort((a, b) => a.s - b.s),
  );

  const groups = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    groups.push({
      start: cur[0].s,
      end: Math.max(cur[cur.length - 1].e, cur[0].s + 0.2),
      words: cur.slice(),
    });
    cur = [];
  };
  for (const w of clean) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = w.s - prev.e;
      const chars = cur.reduce((n, x) => n + x.t.length, 0) + w.t.length;
      const sentenceEnd = /[.!?…]$/.test(prev.t) && cur.length >= 2;
      if (gap > maxGap || cur.length >= maxWords || chars > maxChars || sentenceEnd) flush();
    }
    cur.push(w);
  }
  flush();
  // Étend légèrement les groupes pour éviter les clignotements dans les micro-silences.
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    g.start = Math.max(0, g.start - 0.04);
    const next = groups[i + 1];
    if (next && next.start - g.end < 0.22) g.end = next.start;
  }
  return groups;
}

const HL_RE =
  /\b(actually|truth|secret|never|always|mistake|money|million|billion|free|fast|easy|why|how|stop|best|worst|vrai|v[eé]rit[eé]|secret|jamais|toujours|erreur|argent|million|milliard|gratuit|rapide|facile|pourquoi|comment|meilleur|pire|incroyable|personne)\b|\d/i;

export function wrapTitle(text, maxLines = 3) {
  const raw = String(text || "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  const words = raw.split(" ").filter(Boolean);
  const total = raw.length;
  let fontSize = total <= 14 ? 104 : total <= 24 ? 92 : total <= 36 ? 80 : total <= 52 ? 68 : 58;
  const maxChars = total <= 14 ? 11 : total <= 24 ? 14 : total <= 36 ? 17 : 20;
  let lines = [];
  let cur = [];
  for (const w of words) {
    const candidate = [...cur, w].join(" ");
    if (!cur.length || candidate.length <= maxChars) cur.push(w);
    else {
      lines.push(cur);
      cur = [w];
    }
  }
  if (cur.length) lines.push(cur);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines - 1).concat([lines.slice(maxLines - 1).flat()]);
    fontSize = Math.min(fontSize, 56);
  }
  // Mot mis en avant : mot-clé fort, chiffre, ou mot le plus long.
  let hl = { line: -1, word: -1 };
  const strip = (w) => w.replace(/[^\p{L}\p{N}]/gu, "");
  outer: for (let li = 0; li < lines.length; li++) {
    for (let wi = 0; wi < lines[li].length; wi++) {
      if (HL_RE.test(lines[li][wi]) && strip(lines[li][wi]).length >= 4) {
        hl = { line: li, word: wi };
        break outer;
      }
    }
  }
  if (hl.line === -1) {
    let best = 0;
    for (let li = 0; li < lines.length; li++) {
      for (let wi = 0; wi < lines[li].length; wi++) {
        const len = strip(lines[li][wi]).length;
        if (len > best && len >= 4) {
          best = len;
          hl = { line: li, word: wi };
        }
      }
    }
  }
  return { fontSize, lines, hl };
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escAttr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Titre structuré (mots + surlignage) partagé par Remotion, HyperFrames et ASS. */
export function buildTitleData(hook) {
  const wrapped = wrapTitle(hook, 3);
  return {
    fontSize: wrapped.fontSize,
    lines: wrapped.lines.map((line, li) =>
      line.map((text, wi) => ({ text, hl: li === wrapped.hl.line && wi === wrapped.hl.word })),
    ),
  };
}

export function buildTitleHtml(hook) {
  const wrapped = wrapTitle(hook, 3);
  const linesHtml = wrapped.lines
    .map((line, li) =>
      line
        .map((w, wi) =>
          li === wrapped.hl.line && wi === wrapped.hl.word
            ? `<span class="hl">${esc(w)}</span>`
            : esc(w),
        )
        .join(" "),
    )
    .map((l) => `<span class="tl">${l}</span>`)
    .join("");
  return { fontSize: wrapped.fontSize, html: linesHtml };
}

// ---------------------------------------------------------------------------
// Composition HyperFrames
// ---------------------------------------------------------------------------

export function buildCompositionHtml({ duration, hook, groups, options, styleId, layout, logoDataUrl = null, tokens = null, daLayer = null, contentDuration = null, punchAt = [], punchAmp = 0.06, introZoom = 0.07 }) {
  const sid = styleId in STYLE_TOKENS ? styleId : "neon";
  const tok = tokens || STYLE_TOKENS[sid];
  const deco = STYLE_DECOR[sid] || null;
  // Couche complémentaire Lemo-Opuscar (direction artistique) : s'ajoute sans remplacer le décor.
  const da = daLayer && typeof daLayer === "object" ? daLayer : null;
  const D = Number(duration.toFixed(3));
  const title = buildTitleHtml(hook || "");
  const showTitle = options.hook !== false && Boolean(hook);
  const showCaptions = options.captions !== false;
  const titleTop = layout === "cover" ? 176 : 118;
  const captionsBottom = layout === "cover" ? 430 : 330;

  // Typographie du titre : chaque police dispose de sa graisse et de sa casse propres.
  const titleMeta = fontMeta(tok.titleFamily) || FONT_META.display;
  const titleFamily = titleMeta.stack;
  const titleWeight = tok.titleWeight ?? titleMeta.weight;
  const titleSize = Math.max(40, Math.round(title.fontSize * (tok.titleScale ?? 1)));
  const titleTracking = tok.titleTracking ?? 0.5;
  const titleUpper = tok.titleUppercase ? "text-transform:uppercase;" : "";
  const titleShadowCss = tok.titleShadow ? "text-shadow:0 8px 0 rgba(0,0,0,.55),0 0 38px rgba(0,0,0,.55);" : "";
  const titleSkewCss = tok.skew ? `transform:skewX(${tok.skew}deg);` : "";
  const titleRadius = tok.titleRadius ?? 22;
  const titleRotate = tok.titleRotate ?? (tok.titleCard ? -1.2 : 0);
  const titlePad = tok.titleCardPad ?? "18px 28px 22px";
  const titleCardCss = tok.titleCard
    ? `#titleCard{display:inline-block;padding:${titlePad};border-radius:${titleRadius}px;background:${tok.titleCard};${tok.titleCardBorder ? `border:${tok.titleCardBorder};` : ""}box-shadow:${tok.titleCardShadow ?? "0 16px 0 rgba(0,0,0,.28)"};transform:rotate(${titleRotate}deg);}`
    : `#titleCard{display:inline-block;padding:0 12px;${titleRotate ? `transform:rotate(${titleRotate}deg);` : ""}}`;
  const keyMeta = fontMeta(tok.keyFont) || titleMeta || FONT_META.editorial;
  const keyFamily = keyMeta.stack;
  const keyWeight = tok.keyWeight ?? keyMeta.weight;
  const keyScale = tok.keyScale ?? 1.14;
  const titleHl = tok.titleHl || tok.hl;
  const capHl = tok.capHl || tok.hl;
  const titleInnerCss = `#titleInner{font-family:${titleFamily};font-weight:${titleWeight};font-size:${titleSize}px;line-height:.98;text-align:center;color:${tok.titleText};letter-spacing:${titleTracking}px;${titleUpper}${titleShadowCss}${titleSkewCss}}`;
  const hookFlashCss = `#hookFlash{position:absolute;top:0;left:0;right:0;height:18px;background:${tok.hl};z-index:40;transform-origin:left center;pointer-events:none;opacity:0;box-shadow:0 0 42px ${tok.hl};}`;
  const barW = tok.barW ?? (sid === "street" ? 232 : 152);
  const barH = tok.barH ?? (sid === "street" ? 16 : 12);
  const barCss = tok.bar
    ? `#titleBar{width:${barW}px;height:${barH}px;border-radius:${Math.min(8, Math.round(barH / 2))}px;background:${tok.bar};margin:18px auto 0;box-shadow:${tok.barShadow ?? "0 6px 0 rgba(0,0,0,.35)"};}`
    : `#titleBar{display:none;}`;

  // Sous-titres : police, carte, contour et pastille du mot actif pilotés par le style.
  const capMeta = fontMeta(tok.capFont) || FONT_META.display;
  const capFamily = capMeta.stack;
  const capWeight = tok.capWeight ?? capMeta.capWeight;
  const capInk = tok.capInk || "#ffffff";
  const capStrokeCss = tok.capStroke ? `-webkit-text-stroke:10px ${tok.capStroke};paint-order:stroke fill;` : "";
  const capTextShadowCss = tok.capShadow === false ? "" : "text-shadow:0 10px 24px rgba(0,0,0,.55);";
  const capWordRadius = tok.capRadius ?? 14;
  const capCardCss = tok.capCard
    ? `background:${tok.capCard};padding:${tok.capPadding ?? "16px 22px 20px"};border-radius:${tok.capCardRadius ?? 24}px;${tok.capBorder ? `border:${tok.capBorder};` : ""}${tok.capCardShadow ? `box-shadow:${tok.capCardShadow};` : ""}${tok.capRotate ? `transform:rotate(${tok.capRotate}deg);` : ""}`
    : "padding:0;";
  const capBoxFontCss = `font-family:${capFamily};font-weight:${capWeight};letter-spacing:${tok.capTracking ?? 0.5}px;`;

  const contentDur = Math.max(0.6, Number(contentDuration) || D);
  const titleOut = Math.max(1.2, Math.min(contentDur - 0.5, Math.min(3.8, Math.max(1.9, contentDur * 0.3))));
  const data = {
    duration: D,
    groups,
    titleOut: Math.round(titleOut * 100) / 100,
    punchAt: (Array.isArray(punchAt) ? punchAt : []).map((x) => Math.round(Number(x) * 100) / 100).filter((x) => Number.isFinite(x) && x > 0),
    punchAmp: Math.max(0, Math.min(0.25, Number(punchAmp) || 0)),
    introZoom: Math.max(0, Math.min(0.25, Number(introZoom) || 0)),
    titleFont: title.fontSize,
    capScale: tok.capScale ?? 1,
    titleIn: Math.min(0.3, tok.titleInSec ?? 0.3),
    decorFactor: tok.decorFactor ?? 1,
    textDensity: tok.textDensity ?? "medium",
    cutIntervalSec: tok.cutIntervalSec ?? 0,
    firstCutSec: tok.firstCutSec ?? 0,
  };

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=1080, height=1920" />
<title>CLIP &amp; GO</title>
<script src="assets/gsap.min.js"></script>
<style>
@font-face{font-family:'Anton';src:url('assets/anton.woff2') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Bebas Neue';src:url('assets/bebas.woff2') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Playfair Display';src:url('assets/playfair-800.woff2') format('woff2');font-weight:800;font-style:normal;font-display:block;}
@font-face{font-family:'DM Serif Display';src:url('assets/dmserif.woff2') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Caveat';src:url('assets/caveat-700.woff2') format('woff2');font-weight:700;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('assets/inter-600.woff2') format('woff2');font-weight:600;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('assets/inter-800.woff2') format('woff2');font-weight:800;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('assets/inter-900.woff2') format('woff2');font-weight:900;font-style:normal;font-display:block;}
*{box-sizing:border-box;}
html,body{margin:0;padding:0;width:1080px;height:1920px;overflow:hidden;background:#000;}
#cdg-root{position:relative;width:1080px;height:1920px;overflow:hidden;background:#000;font-family:'Inter',sans-serif;}
.clip{position:absolute;top:0;left:0;width:1080px;height:1920px;}
#bgvideo{object-fit:cover;z-index:0;transform-origin:50% 46%;will-change:transform;}
${hookFlashCss}
#shade{z-index:1;pointer-events:none;background:linear-gradient(180deg, rgba(0,0,0,${tok.shadeTop}) 0%, rgba(0,0,0,0) 24%, rgba(0,0,0,0) 54%, rgba(0,0,0,${tok.shadeBottom}) 100%);}
#ui{z-index:2;pointer-events:none;}
#titleWrap{position:absolute;top:${titleTop}px;left:54px;right:54px;display:flex;justify-content:center;z-index:30;opacity:0;transform-origin:50% 50%;}
${titleCardCss}
${titleInnerCss}
#titleInner .tl{display:block;}
#titleInner .hl{color:${titleHl};font-family:${keyFamily};font-weight:${keyWeight};font-size:${keyScale}em;}
${barCss}
#capWrap{position:absolute;left:0;right:0;bottom:${captionsBottom}px;display:flex;justify-content:center;padding:0 40px;z-index:35;opacity:0;}
#capBox{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;${capBoxFontCss}font-size:84px;line-height:1.02;text-align:center;${capMeta.uppercase ? "text-transform:uppercase;" : ""}max-width:1000px;${capCardCss}}
#capBox .w{display:inline-block;color:${capInk};${capStrokeCss}${capTextShadowCss}padding:4px 10px 8px;margin:2px 3px;transform-origin:50% 60%;will-change:transform;border-radius:${capWordRadius}px;}
#capBox .w.key{font-family:${keyFamily};font-weight:${keyWeight};color:${capHl};font-size:1.07em;}
#capBox .w.on{background:${tok.activeBg};color:${tok.activeText};-webkit-text-stroke:0px transparent;text-shadow:none;box-shadow:${tok.capActiveShadow === "none" ? "none" : (tok.capActiveShadow ?? "0 10px 0 rgba(0,0,0,.3)")};padding:4px 18px 8px;}
#safe{display:none;}
${deco ? deco.css : ""}
${da ? da.css : ""}
</style>
</head>
<body>
<div id="cdg-root" data-composition-id="clip" data-start="0" data-duration="${D}" data-width="1080" data-height="1920" data-fps="30" data-root="true">
  <video id="bgvideo" class="clip" src="assets/base.mp4" playsinline data-start="0" data-duration="${D}" data-track-index="0" data-has-audio="true" data-volume="1"></video>
  <div id="shade" class="clip" data-start="0" data-duration="${D}" data-track-index="1"></div>
  <div id="hookFlash"></div>
  <div id="ui" class="clip" data-start="0" data-duration="${D}" data-track-index="2">
    ${deco ? deco.html : ""}
    ${da ? da.html : ""}
    ${showTitle ? `<div id="titleWrap"><div id="titleCard"><div id="titleInner">${title.html}</div><div id="titleBar"></div></div></div>` : ""}
    ${showCaptions ? `<div id="capWrap"><div id="capBox"></div></div>` : ""}
  </div>
</div>
<script>
window.__timelines = window.__timelines || {};
(function () {
  var DATA = ${JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")};
  var TITLE_ON = ${showTitle ? "true" : "false"};
  var CAPS_ON = ${showCaptions ? "true" : "false"};
  var titleWrap = document.getElementById("titleWrap");
  var capWrap = document.getElementById("capWrap");
  var capBox = document.getElementById("capBox");
  var hookFlash = document.getElementById("hookFlash");
  var bgVideo = document.getElementById("bgvideo");
  var currentGroup = -2;
  var wordEls = [];
  var decoEls = [].slice.call(document.querySelectorAll("[data-in]"));
  var KEY_RE = /[0-9]|^(?:jamais|toujours|secret|argent|erreur|peur|r[eê]ve|libert[eé]|million|milliard|gratuit|rapide|facile|meilleur|pire|vrai|v[eé]rit[eé]|stop|maintenant|aujourd'hui|why|how|never|always|money|secret|free|best|worst)$/i;

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function easeOut(x) { x = clamp01(x); return 1 - Math.pow(1 - x, 3); }
  function easeOutBack(x) { x = clamp01(x); var c1 = 1.70158; var c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }

  function setGroup(gi) {
    if (gi === currentGroup) return;
    currentGroup = gi;
    capBox.innerHTML = "";
    wordEls = [];
    if (gi < 0) return;
    var g = DATA.groups[gi];
    var len = 0;
    for (var k = 0; k < g.words.length; k++) len += g.words[k].t.length;
    var fs = len > 30 ? 62 : len > 23 ? 70 : len > 16 ? 78 : 86;
    capBox.style.fontSize = Math.round(fs * (DATA.capScale || 1)) + "px";
    for (var i = 0; i < g.words.length; i++) {
      var el = document.createElement("span");
      var rawWord = String(g.words[i].t || "");
      var cleanWord = rawWord.replace(/^[^0-9A-Za-zÀ-ÿ]+|[^0-9A-Za-zÀ-ÿ]+$/g, "");
      var isKey = KEY_RE.test(cleanWord) || cleanWord.length >= 9;
      el.className = isKey ? "w key" : "w";
      el.setAttribute("data-key", isKey ? "1" : "0");
      el.textContent = g.words[i].t;
      capBox.appendChild(el);
      wordEls.push(el);
    }
  }

  function render(t) {
    t = Math.max(0, Math.min(DATA.duration, t));
    var decorFactor = Number(DATA.decorFactor) || 1;
    var decorDur = Math.max(0.22, 0.55 * decorFactor);
    for (var di = 0; di < decoEls.length; di++) {
      var de = decoEls[di];
      var dd = (parseFloat(de.getAttribute("data-in")) || 0) * decorFactor;
      de.style.setProperty("--e", easeOut(clamp01((t - dd) / decorDur)).toFixed(3));
    }
    if (hookFlash) {
      var fp = clamp01(t / 0.48);
      hookFlash.style.opacity = String(t < 0.5 ? 0.95 : 0);
      hookFlash.style.transform = "scaleX(" + (1 - easeOut(fp)).toFixed(3) + ")";
    }
    if (bgVideo) {
      var zp = easeOut(clamp01(t / 0.9));
      // Punch-in court sur chaque entrée de B-roll : la coupe « claque » sans casser la lecture.
      var punch = 0;
      for (var pi = 0; pi < DATA.punchAt.length; pi++) {
        var dt = t - DATA.punchAt[pi];
        if (dt >= 0 && dt < 0.5) {
          var pv = (1 - easeOut(dt / 0.5)) * DATA.punchAmp;
          if (pv > punch) punch = pv;
        }
      }
      bgVideo.style.transform = "scale(" + (1 + DATA.introZoom - DATA.introZoom * zp + punch).toFixed(4) + ")";
    }
    if (TITLE_ON && titleWrap) {
      var titleIn = Math.max(0.16, Math.min(0.32, Number(DATA.titleIn) || 0.3));
      var exit = clamp01((t - DATA.titleOut) / 0.42);
      if (exit >= 1) {
        // Le titre a rempli son rôle de hook : il sort et ne masque plus la vidéo.
        titleWrap.style.opacity = "0";
        titleWrap.style.display = "none";
      } else {
        var e = easeOutBack(clamp01(t / (titleIn + 0.12)));
        var pe = easeOut(exit);
        titleWrap.style.display = "";
        titleWrap.style.opacity = String(clamp01(t / 0.12) * (1 - pe));
        titleWrap.style.transform =
          "translateY(" + ((1 - e) * -42 - pe * 34).toFixed(2) + "px) scale(" + ((1.22 - 0.22 * e) * (1 - 0.06 * pe)).toFixed(4) + ")" +
          (t < titleIn ? " rotate(" + ((1 - e) * -2.4).toFixed(2) + "deg)" : "");
      }
    }
    if (CAPS_ON && capWrap && capBox) {
      var gi = -1;
      for (var i = 0; i < DATA.groups.length; i++) {
        var g = DATA.groups[i];
        if (t >= g.start && t <= g.end) { gi = i; break; }
      }
      setGroup(gi);
      if (gi >= 0) {
        var grp = DATA.groups[gi];
        capWrap.style.opacity = String(clamp01((t - grp.start + 0.03) / 0.08));
        var active = -1;
        for (var j = 0; j < grp.words.length; j++) {
          if (t >= grp.words[j].s - 0.02) active = j;
        }
        for (var k = 0; k < wordEls.length; k++) {
          var el = wordEls[k];
          var w = grp.words[k];
          if (k === active) {
            var dur = Math.max(0.14, w.e - w.s);
            var pr = clamp01((t - w.s) / dur);
            el.className = el.getAttribute("data-key") === "1" ? "w key on" : "w on";
            el.style.transform = "scale(" + (1.1 - 0.07 * pr).toFixed(4) + ")";
          } else {
            el.className = el.getAttribute("data-key") === "1" ? "w key" : "w";
            el.style.transform = "scale(1)";
          }
        }
      } else {
        capWrap.style.opacity = "0";
      }
    }
  }

  var state = { t: 0 };
  var tl = gsap.timeline({ paused: true, onUpdate: function () { render(state.t); } });
  tl.to(state, { t: DATA.duration, duration: DATA.duration, ease: "none" }, 0);
  window.__timelines["clip"] = tl;
  render(0);
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(function () { render(state.t); }); }
})();
</script>
</body>
</html>`;
}

async function copyFontsAndScripts(assetsDir) {
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2"), path.join(assetsDir, "anton.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/inter/files/inter-latin-600-normal.woff2"), path.join(assetsDir, "inter-600.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/inter/files/inter-latin-800-normal.woff2"), path.join(assetsDir, "inter-800.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/inter/files/inter-latin-900-normal.woff2"), path.join(assetsDir, "inter-900.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff2"), path.join(assetsDir, "bebas.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/playfair-display/files/playfair-display-latin-800-normal.woff2"), path.join(assetsDir, "playfair-800.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/dm-serif-display/files/dm-serif-display-latin-400-normal.woff2"), path.join(assetsDir, "dmserif.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/caveat/files/caveat-latin-700-normal.woff2"), path.join(assetsDir, "caveat-700.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/gsap/dist/gsap.min.js"), path.join(assetsDir, "gsap.min.js"));
}

/**
 * Arguments HyperFrames « full boost » : qualité livraison (high), frames source PNG pour des
 * couleurs nettes, et suréchantillonnage natif 4K par DPR Chrome (`--resolution portrait-4k`)
 * quand REMOTION_SCALE=2 : le décor et les lettres sont rendus à 2160×3840, sans upscale flou.
 */
export function hyperframesRenderArgs({ compDir, out, quality = "delivery", scale = remotionScale() } = {}) {
  const resolution = Number(scale) >= 2 ? "portrait-4k" : "portrait";
  const q = quality === "looks" || !quality ? "delivery" : String(quality);
  const frameFormat = process.env.HYPERFRAMES_FRAME_FORMAT || "png";
  return [
    "render",
    compDir,
    "-o",
    out,
    "--fps",
    "30",
    "--quality",
    q,
    "--resolution",
    resolution,
    "--video-frame-format",
    frameFormat,
    "--workers",
    "auto",
  ];
}

export async function renderWithHyperframes({ compDir, out, log = () => {}, quality = "delivery", scale = remotionScale() }) {
  const args = hyperframesRenderArgs({ compDir, out, quality, scale });
  const resLabel = scale >= 2 ? "2160×3840" : "1080×1920";
  log(`hyperframes ${resLabel} (${args.includes("portrait-4k") ? "4K natif DPR" : "natif"}, qualité ${args[args.indexOf("--quality") + 1]})…`);
  const { stdout, stderr } = await run(HF_BIN, args, { cwd: RUNNER_DIR, timeoutMs: 20 * 60 * 1000 });
  log(`hyperframes ok (${(stdout + stderr).trim().split("\n").slice(-2).join(" | ").slice(0, 200)})`);
}

// ---------------------------------------------------------------------------
// Secours FFmpeg + ASS (karaoké)
// ---------------------------------------------------------------------------

function assColor(hex) {
  const h = String(hex || "#ffffff").replace("#", "");
  const r = h.slice(0, 2).padEnd(2, "f");
  const g = h.slice(2, 4).padEnd(2, "f");
  const b = h.slice(4, 6).padEnd(2, "f");
  return `&H00${b}${g}${r}`.toUpperCase();
}

/** Couleur ASS pour une balise d'override (\1c&HBBGGRR&). */
function assBgr(hex) {
  return `&H${assColor(hex).slice(4)}&`;
}

function assTime(sec) {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

export function buildAss({ duration, hook, groups, options, styleId, tokens = null }) {
  const tok = tokens || STYLE_TOKENS[styleId] || STYLE_TOKENS.neon;
  const accent = assColor(tok.activeBg);
  const white = "&H00FFFFFF";
  const title = wrapTitle(hook || "", 3);
  const titleMeta = fontMeta(tok.titleFamily) || FONT_META.display;
  const capMeta = fontMeta(tok.capFont) || FONT_META.sans;
  // Libass n'a que les polices système en CI : la famille demandée est transmise (repli DejaVu Sans).
  const assFont = (meta) => String(meta.stack || "DejaVu Sans").split(",")[0].replace(/['"]/g, "").trim() || "DejaVu Sans";
  const titleFont = assFont(titleMeta);
  const capFont = assFont(capMeta);
  const titleUpper = Boolean(tok.titleUppercase);
  const lines = title.lines
    .map((l) => (titleUpper ? l.join(" ").toUpperCase() : l.join(" ")).replace(/[{}\\]/g, ""))
    .join("\\N");
  // Énergie et typographie du clip s'appliquent aussi au repli FFmpeg (tailles, graisse).
  const titleSize = Math.max(46, Math.min(110, Math.round((title.fontSize - 24) * (tok.titleScale ?? 1))));
  const capSize = Math.max(54, Math.min(110, Math.round(78 * (tok.capScale ?? 1))));
  const titleBold = (tok.titleWeight ?? titleMeta.weight) >= 700 ? -1 : 0;
  const capBold = (tok.capWeight ?? capMeta.capWeight) >= 700 ? -1 : 0;
  const events = [];
  if (options.hook !== false && hook) {
    events.push(
      `Dialogue: 0,${assTime(0.15)},${assTime(duration)},Title,,0,0,0,,{\\an8\\pos(540,190)\\fad(180,0)}${lines}`,
    );
  }
  if (options.captions !== false) {
    for (const g of groups) {
      let parts = "";
      for (const w of g.words) {
        const cs = Math.max(8, Math.round((w.e - w.s) * 100));
        parts += `{\\k${cs}}${w.t.replace(/[{}\\]/g, "")} `;
      }
      events.push(`Dialogue: 1,${assTime(g.start)},${assTime(g.end)},Caption,,0,0,0,,{\\an2\\pos(540,1420)}${parts.trim()}`);
    }
  }
  // Aucun filigrane, aucune barre de progression : le clip reste propre (titre + sous-titres seuls).
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,${titleFont},${titleSize},${white},${white},&H00000000,&H80000000,${titleBold},0,0,0,100,100,1,0,1,7,3,8,60,60,170,1
Style: Caption,${capFont},${capSize},${accent},${white},&H00000000,&H90000000,${capBold},0,0,0,100,100,0.5,0,1,8,3,2,50,50,330,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
}

export async function renderWithFfmpeg({ base, out, ass, tmpDir, log = () => {} }) {
  const assPath = path.join(tmpDir, "subs.ass");
  await writeFile(assPath, ass, "utf8");
  // La base est en 2160×3840 : libass met le script ASS (PlayRes 1080×1920) à l'échelle 4K.
  await run(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-i", base, "-vf", "ass=subs.ass", "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out],
    { cwd: tmpDir },
  );
  log(`ffmpeg/ass ${OUT_W}×${OUT_H} ok`);
}

/** Filet de sécurité : suréchantillonne en 4K vertical si un moteur a rendu sous la cible. */
async function upscaleTo4k(input, out, { crf = 18, preset = "fast", log = () => {} } = {}) {
  await run("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    input,
    "-vf",
    `scale=${OUT_W}:${OUT_H}:flags=lanczos,setsar=1,format=yuv420p`,
    "-c:v",
    "libx264",
    "-preset",
    preset,
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "copy",
    "-movflags",
    "+faststart",
    out,
  ]);
  log(`suréchantillonnage ${OUT_W}×${OUT_H} (lanczos) ok`);
}

export const SPEECH_TAIL_SEC = 0.55;

// ---------------------------------------------------------------------------
// Énergie du montage (fiche clip) : calme, normale, punchy.
// Modifie l'amplitude du zoom d'entrée, le punch-in des coupes et la taille des textes.
// ---------------------------------------------------------------------------
export const ENERGY = {
  calm: { punch: 0.025, zoom: 0.035, capScale: 0.94, titleScale: 0.94 },
  standard: { punch: 0.06, zoom: 0.07, capScale: 1, titleScale: 1 },
  punchy: { punch: 0.115, zoom: 0.105, capScale: 1.07, titleScale: 1.05 },
};

/** Applique l'énergie aux tokens : tailles de sous-titres et de titre ajustées, palette intacte. */
export function applyEnergy(tokens, energy = "standard") {
  const key = Object.prototype.hasOwnProperty.call(ENERGY, String(energy)) ? String(energy) : "standard";
  const cfg = ENERGY[key];
  const tok = tokens && typeof tokens === "object" ? { ...tokens } : {};
  tok.capScale = Math.max(0.7, Math.min(1.3, (Number(tok.capScale) || 1) * cfg.capScale));
  tok.titleScale = Math.max(0.7, Math.min(1.35, (Number(tok.titleScale) || 1) * cfg.titleScale));
  tok.energy = key;
  return tok;
}

/**
 * Sous-titres du montage selon le réglage du clip :
 *  - "off" : retirés ; "on" : forcés ;
 *  - "auto" (défaut) : retirés si la vidéo source en a déjà (detected === true), sinon réglage du projet.
 */
export function resolveCaptionsEnabled(mode, projectCaptions, detectedBurned = null) {
  const m = String(mode || "auto").toLowerCase();
  if (m === "off") return false;
  if (m === "on") return true;
  // Auto : le réglage du projet « sans sous-titres » prime, sinon on retire les sous-titres
  // quand la vidéo source en a déjà (et on les ajoute quand la détection dit qu'il n'y en a pas).
  if (projectCaptions === false) return false;
  if (detectedBurned === true) return false;
  return true;
}

/** Vrai si la sortie OCR ressemble à une ligne de sous-titres (plusieurs mots, assez de lettres). */
export function looksLikeSubtitleLine(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/[|_~=*^<>[\]{}]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return lines.some((line) => {
    const letters = (line.match(/[A-Za-zÀ-ÿ]/g) || []).length;
    const words = line.split(" ").filter((w) => (w.match(/[A-Za-zÀ-ÿ]{2,}/g) || []).length >= 1);
    return letters >= 10 && words.length >= 2;
  });
}

/**
 * Détecte des sous-titres déjà incrustés dans la vidéo source : OCR (tesseract) de la bande
 * basse sur 4 images réparties sur le clip. Le texte doit CHANGER d'une image à l'autre : un
 * logo ou une mention fixe en bas n'est pas un sous-titre (sinon tous les clips seraient
 * privés de sous-titres). Renvoie true/false, ou null si tesseract est absent ou trop peu
 * d'images exploitables (réglage du projet conservé).
 */
export async function detectBurnedSubtitles(file, { workDir, duration = 0, log = () => {}, skipRanges = [] } = {}) {
  const probe = await run("tesseract", ["--version"], { allowFail: true, timeoutMs: 8000 }).catch(() => null);
  if (!probe || probe.code !== 0) return null;
  const dur = Math.max(1, Number(duration) || 1);
  const dir = path.join(workDir, `subdetect-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  await mkdir(dir, { recursive: true });
  try {
    const n = 4;
    let tested = 0;
    let hits = 0;
    const texts = new Set();
    const ranges = Array.isArray(skipRanges) ? skipRanges : [];
    for (let i = 0; i < n; i++) {
      const at = Math.max(0.2, (dur * (i + 0.5)) / n);
      if (ranges.some(([a, b]) => at >= Number(a) - 0.2 && at <= Number(b) + 0.2)) continue;
      const img = path.join(dir, `f${i}.png`);
      // Bande basse : de 50 % à 95 % de la hauteur (sous-titres d'une vidéo verticale ou horizontale centrée).
      const ff = await run(
        "ffmpeg",
        ["-y", "-hide_banner", "-loglevel", "error", "-ss", at.toFixed(2), "-i", file, "-frames:v", "1", "-vf", "crop=iw:ih*0.45:0:ih*0.50,scale=iw*1.5:-2", "-update", "1", img],
        { allowFail: true, timeoutMs: 20000 },
      ).catch(() => null);
      if (!ff || ff.code !== 0) continue;
      let ocr = await run("tesseract", [img, "stdout", "-l", "fra+eng", "--psm", "6"], { allowFail: true, timeoutMs: 20000 }).catch(() => null);
      if (!ocr || ocr.code !== 0) {
        ocr = await run("tesseract", [img, "stdout", "--psm", "6"], { allowFail: true, timeoutMs: 20000 }).catch(() => null);
      }
      if (!ocr || ocr.code !== 0) continue;
      tested++;
      if (looksLikeSubtitleLine(ocr.stdout)) {
        hits++;
        texts.add(String(ocr.stdout || "").toLowerCase().replace(/[^a-zà-ÿ]+/g, " ").trim());
      }
    }
    if (tested < 2) return null;
    // Une seule et même phrase sur toutes les images = incrustation fixe (logo, mentions), pas un sous-titre.
    const detected = hits / tested >= 0.5 && texts.size >= 2;
    log(`détection sous-titres incrustés : ${hits}/${tested} image(s) avec texte en bas, ${texts.size} texte(s) différent(s) → ${detected ? "oui" : "non"}`);
    return detected;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Orchestration d'un clip
// ---------------------------------------------------------------------------

export async function renderClip({ source, meta, clip, workDir, styleId, options, engine, log = () => {}, quality = "looks", audioMix = null, logoDataUrl = null, brand = null, mix = null, brollShift = 0, styleProfile = null, typography = null, da = null, lookShift = 0, brollManual = false, captionsMode = "auto", energy = "standard" }) {
  // Plus de style préfait : le montage est toujours sobre ("ref"), teinté par la vidéo de référence,
  // la palette de marque et la typographie choisie (Anton, Bebas, Playfair, DM Serif, Caveat, Inter).
  const effectiveStyle = "ref";
  const idx = clip.idx;
  // Variante de montage (fiche clip) : décale look, décor et typographie sans toucher au contenu.
  const shift = Math.trunc(Number(lookShift) || 0);
  const lookIdx = Math.max(0, idx + shift);
  const typeSeed = (clip.typographySeed ?? idx) + shift;
  // L'image de marque auto-détectée n'impose pas de police : seule la typographie explicite compte.
  const explicitType = typography || brand?.typography || null;
  let tok = resolveReferenceTokens(styleProfile, brand, explicitType);
  if (!explicitType) tok = applyVariedTypography(tok, typeSeed, clip);
  // Présentation propre à ce clip (cartes, décor) : deux clips du même projet ne se ressemblent pas.
  tok = applyClipLook(tok, lookIdx);
  // Énergie (fiche clip) : amplitude du zoom/punch et taille des textes (palette inchangée).
  const energyKey = Object.prototype.hasOwnProperty.call(ENERGY, String(energy)) ? String(energy) : "standard";
  const energyCfg = ENERGY[energyKey];
  tok = applyEnergy(tok, energyKey);
  // Direction artistique Lemo-Opuscar (complément) : couche visuelle + étalonnage, tokens intacts.
  const daLayer = da ? buildOpuscarLayer(da, { brandAccent: brand?.colors?.accent || "" }) : null;
  if (daLayer) log(`direction artistique Lemo-Opuscar : ${daLayer.name} (${daLayer.slug})`);
  const timed = clipSpeechEnd(clip, meta?.duration || 0);
  const start = timed.start;
  const end = timed.end;
  const speechDuration = Math.max(1, end - start);
  const base = path.join(workDir, `base-${idx}.mp4`);
  const finalOut = path.join(workDir, `clip-${idx}.mp4`);
  const coverOut = path.join(workDir, `cover-${idx}.jpg`);

  const clipWords = (clip.words || [])
    .filter((w) => w.e > start + 0.02 && w.s < end - 0.02)
    .map((w) => ({
      w: String(w.w || "").trim(),
      s: round2(Math.max(0, w.s - start)),
      e: round2(Math.min(speechDuration, w.e - start)),
    }))
    .filter((w) => w.w && w.e > w.s);
  const clipText = [clip.title, clip.hook, clip.caption, clip.quote, clipWords.map((w) => w.w).join(" ")]
    .filter(Boolean)
    .join(" ");

  // Coupes B-roll : uniquement des médias dont le nom correspond au contenu du clip, coupes courtes
  // alignées sur les mots, fondu alpha. La timeline ne bouge pas (sous-titres synchronisés).
  const brollPool = mix?.broll || [];
  const brollContext = buildBrollContext({
    clipText,
    words: clipWords,
    styleProfile,
    extraBrolls: daLayer && Number(daLayer.extraBrolls) > 0 ? Number(daLayer.extraBrolls) : 0,
  });
  const brollWindows = buildBrollWindows(speechDuration, lookIdx, brollPool, {
    ...brollContext,
    manual: brollManual === true,
    brollShift: Math.max(0, Math.trunc(Number(brollShift) || 0)),
  });
  const pacing = referencePacing(styleProfile);
  const { layout, width: baseW, height: baseH } = await prepareBaseClip({ source, meta, start, end, out: base, log, broll: brollWindows });

  // Sous-titres : "on" les force, "off" les retire, "auto" les retire si la vidéo en a déjà
  // (OCR de la bande basse) pour ne jamais superposer deux lignes de sous-titres.
  const renderOptions = options && typeof options === "object" ? { ...options } : {};
  let burnedSubtitles = null;
  if (captionsMode === "auto" && renderOptions.captions !== false) {
    // Les fenêtres B-roll n'ont pas de sous-titres : on n'y échantillonne pas l'OCR.
    const skipRanges = brollWindows.map((w) => [Number(w.at) || 0, (Number(w.at) || 0) + (Number(w.len) || 0)]);
    burnedSubtitles = await detectBurnedSubtitles(base, { workDir, duration: speechDuration, log, skipRanges }).catch(() => null);
  }
  const captionsShown = resolveCaptionsEnabled(captionsMode, options?.captions, burnedSubtitles);
  renderOptions.captions = captionsShown;
  if (!captionsShown && captionsMode === "auto" && burnedSubtitles === true) {
    log("sous-titres déjà incrustés dans la vidéo source : sous-titres du montage retirés");
  }

  // CTA intégré à la base AVANT l'habillage : titre, sous-titres et décor vont jusqu'au bout du CTA,
  // avec un fondu court entre le clip et le CTA.
  let baseWithCta = base;
  let ctaDuration = 0;
  let totalDuration = speechDuration;
  let ctaApplied = false;
  if (mix?.cta?.path && mix?.cta?.meta) {
    try {
      const joined = await joinCtaToBase({ base, cta: mix.cta.path, ctaMeta: mix.cta.meta, workDir, idx, log });
      if (joined.path !== base) {
        baseWithCta = joined.path;
        ctaDuration = Number(joined.ctaDuration) || 0;
        totalDuration = Number(joined.total) || speechDuration + ctaDuration;
        ctaApplied = true;
      }
    } catch (e) {
      log(`CTA non ajouté : ${String(e?.message || e).slice(0, 160)}`);
    }
  }

  // Mixage éventuel (musique avec ducking sous la voix, SFX) sur toute la base (CTA inclus).
  let baseUsed = baseWithCta;
  if (hasAudioMix(audioMix)) {
    const mixed = path.join(workDir, `base-mix-${idx}.mp4`);
    baseUsed = await applyAudioMix({ base: baseWithCta, out: mixed, duration: totalDuration, mix: audioMix, log });
  }

  // Groupes de sous-titres : uniquement sur la parole (le CTA garde le titre/décor, sans sous-titres).
  // La densité de texte apprise règle la taille des groupes, donc le rythme de lecture.
  const groups = buildCaptionGroups(clipWords, speechDuration, {
    maxWords: tok.captionMaxWords ?? pacing.captionMaxWords,
    maxChars: tok.captionMaxChars ?? pacing.captionMaxChars,
    gap: tok.capGap ?? pacing.captionGap,
  });

  let usedEngine = engine === "ffmpeg" ? "ffmpeg" : engine === "remotion" ? "remotion" : "hyperframes";
  let rendered = false;
  let lastError = null;
  let usedScale = null;

  if (engine === "remotion") {
    // Habillage Remotion : images PNG transparentes (1080×1920 par défaut) composées sur la base.
    try {
      const res = await renderOverlayWithRemotion({
        base: baseUsed,
        out: finalOut,
        duration: totalDuration,
        fps: 30,
        scale: remotionScale(),
        props: {
          styleId: effectiveStyle,
          tokens: tok,
          layout,
          title: (() => {
            const td = buildTitleData(clip.hook || clip.title || "");
            return { ...td, fontSize: Math.max(40, Math.round(td.fontSize * (tok.titleScale ?? 1))) };
          })(),
          hook: String(clip.hook || clip.title || ""),
          groups,
          contentDuration: speechDuration,
          options: renderOptions,
          logoSrc: logoDataUrl || null,
          punchAt: brollWindows.map((w) => w.at),
          da: daLayer,
          punchAmp: energyCfg.punch,
          introZoom: energyCfg.zoom,
        },
        log: (m) => log(m),
      });
      usedScale = res.scale;
      if (!existsSync(finalOut)) throw new Error("Remotion n'a pas produit de fichier de sortie");
      usedEngine = "remotion";
      rendered = true;
    } catch (e) {
      lastError = e;
      log(`Remotion en échec pour le clip ${idx + 1}, bascule FFmpeg : ${String(e.message).slice(0, 400)}`);
      usedEngine = "ffmpeg-secours";
    }
  } else if (engine !== "ffmpeg") {
    try {
      const compDir = path.join(workDir, `comp-${idx}`);
      const assetsDir = path.join(compDir, "assets");
      await mkdir(assetsDir, { recursive: true });
      await copyFile(baseUsed, path.join(assetsDir, "base.mp4"));
      await copyFontsAndScripts(assetsDir);
      const html = buildCompositionHtml({
        duration: totalDuration,
        hook: clip.hook || clip.title,
        groups,
        options: renderOptions,
        styleId: effectiveStyle,
        layout,
        logoDataUrl: logoDataUrl || null,
        tokens: tok,
        daLayer,
        contentDuration: speechDuration,
        punchAt: brollWindows.map((w) => w.at),
        punchAmp: energyCfg.punch,
        introZoom: energyCfg.zoom,
      });
      await writeFile(path.join(compDir, "index.html"), html, "utf8");
      const hfRaw = path.join(workDir, `hf-${idx}.mp4`);
      const targetScale = remotionScale();
      await renderWithHyperframes({ compDir, out: hfRaw, log, quality, scale: targetScale });
      if (!existsSync(hfRaw)) throw new Error("HyperFrames n'a pas produit de fichier de sortie");
      const hfMeta = await probe(hfRaw).catch(() => null);
      const target = outputSize(targetScale);
      // HyperFrames sort nativement en 2160×3840 (--resolution portrait-4k). Le suréchantillonnage
      // FFmpeg ne sert que si le rendu est resté sous la cible (moteur externe, option ignorée).
      if (targetScale > 1 && (!hfMeta || Number(hfMeta.width) < target.width || Number(hfMeta.height) < target.height)) {
        log(`HyperFrames a rendu en ${hfMeta ? `${hfMeta.width}×${hfMeta.height}` : "résolution inconnue"} : suréchantillonnage 4K de secours`);
        await upscaleTo4k(hfRaw, finalOut, { log });
        await rm(hfRaw, { force: true }).catch(() => {});
      } else {
        await copyFile(hfRaw, finalOut);
        await rm(hfRaw, { force: true }).catch(() => {});
      }
      if (!existsSync(finalOut)) throw new Error("Rendu HyperFrames impossible");
      usedEngine = "hyperframes";
      usedScale = remotionScale();
      rendered = true;
    } catch (e) {
      lastError = e;
      log(`HyperFrames en échec pour le clip ${idx + 1}, bascule FFmpeg : ${String(e.message).slice(0, 400)}`);
      usedEngine = "ffmpeg-secours";
    }
  }

  if (!rendered) {
    try {
      const ass = buildAss({
        duration: totalDuration,
        hook: clip.hook || clip.title,
        groups,
        options: renderOptions,
        styleId: effectiveStyle,
        tokens: tok,
      });
      await renderWithFfmpeg({
        base: baseUsed,
        out: finalOut,
        ass,
        tmpDir: workDir,
        log,
      });
      rendered = true;
    } catch (e2) {
      throw new Error(
        `Rendu impossible (${engine === "remotion" ? "Remotion" : "HyperFrames"}: ${lastError?.message || "non utilisé"} / FFmpeg: ${e2.message})`,
      );
    }
  }

  let finalUsed = finalOut;
  if (!ctaApplied && mix?.cta?.path && mix?.cta?.meta) {
    // Repli si l'intégration avant habillage a échoué : ancien ajout après coup.
    try {
      const appended = await appendCta({ clip: finalOut, cta: mix.cta.path, ctaMeta: mix.cta.meta, workDir, idx, log });
      if (appended && appended !== finalOut) {
        finalUsed = appended;
        ctaApplied = true;
      }
    } catch (e) {
      log(`CTA non ajouté : ${String(e?.message || e).slice(0, 160)}`);
    }
  }

  await extractCover(finalUsed, coverOut, speechDuration);
  const finalMeta = await probe(finalUsed);
  const stat = await import("node:fs/promises").then((m) => m.stat(finalUsed));
  return {
    idx,
    finalPath: finalUsed,
    coverPath: coverOut,
    engine: usedEngine,
    layout,
    overlayScale: usedScale,
    durationSec: round2(finalMeta.duration || totalDuration),
    width: finalMeta.width || baseW,
    height: finalMeta.height || baseH,
    sizeBytes: stat.size,
    broll: brollWindows.length,
    look: lookIdx,
    captions: captionsShown,
    burnedSubtitles,
    energy: energyKey,
    da: daLayer ? daLayer.slug : null,
    brollWindows: brollWindows.map((w) => ({ name: w.name, at: w.at, len: w.len })),
    cta: ctaApplied,
    ctaDuration,
    speechDuration: round2(speechDuration),
    rhythm: {
      cutsPerMin: pacing.cutsPerMin,
      firstCutSec: pacing.firstCutSec,
      cutIntervalSec: pacing.cutIntervalSec,
      textDensity: pacing.textDensity,
      maxBrolls: pacing.maxBrolls,
      captionMaxWords: pacing.captionMaxWords,
      captionMaxChars: pacing.captionMaxChars,
      titleInSec: pacing.titleInSec,
    },
  };
}
