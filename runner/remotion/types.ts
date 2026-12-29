// Contrat de données entre le runner (Node) et la composition Remotion « ClipOverlay ».
// L'habillage est rendu seul, sur fond transparent, puis composé sur la vidéo de base par FFmpeg.

export type StyleId =
  | "neon"
  | "clean"
  | "emerald"
  | "street"
  | "terracotta"
  | "affiche"
  | "sky"
  | "cinema"
  | "violet"
  | "comic";
export type LayoutId = "cover" | "blur";

export interface ThemeTokens {
  accent: string;
  onAccent?: string;
  titleText: string;
  titleCard: string | null;
  hl: string;
  activeBg: string;
  activeText: string;
  bar: string | null;
  skew: number;
  shadeTop: number;
  shadeBottom: number;
  titleShadow: boolean;
  watermark: "dark" | "cream";
  // Habillage avancé (styles ajoutés : carte, affiche, comics…)
  titleFamily?: "display" | "sans";
  titleWeight?: number;
  titleUppercase?: boolean;
  titleTracking?: number;
  titleScale?: number;
  titleRadius?: number;
  titleRotate?: number;
  titleCardBorder?: string | null;
  titleCardShadow?: string;
  titleCardPad?: string;
  barW?: number;
  barH?: number;
  barShadow?: string;
  capFont?: "display" | "sans";
  capWeight?: number;
  capScale?: number;
  capCard?: string | null;
  capInk?: string;
  capStroke?: string | null;
  capShadow?: boolean;
  capRadius?: number;
  capCardRadius?: number;
  capBorder?: string | null;
  capCardShadow?: string;
  capRotate?: number;
  capPadding?: string;
  capTracking?: number;
  capActiveShadow?: string;
}

export interface CaptionWord {
  t: string;
  s: number;
  e: number;
}

export interface CaptionGroup {
  start: number;
  end: number;
  words: CaptionWord[];
}

export interface TitleWord {
  text: string;
  hl: boolean;
}

export interface TitleData {
  fontSize: number;
  lines: TitleWord[][];
}

export interface OverlayOptions {
  captions?: boolean;
  hook?: boolean;
  progress?: boolean;
  watermark?: boolean;
}

export interface OverlayProps {
  fps: number;
  duration: number;
  styleId: StyleId;
  tokens: ThemeTokens;
  layout: LayoutId;
  title: TitleData;
  hook: string;
  groups: CaptionGroup[];
  options: OverlayOptions;
  logoSrc?: string | null;
}
