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
  | "comic"
  | "ref";
export type LayoutId = "cover" | "blur";
export type FontFamilyKey = "display" | "sans" | "condensed" | "editorial" | "serif" | "script";

export interface ThemeTokens {
  accent: string;
  onAccent?: string;
  titleText: string;
  titleCard: string | null;
  hl: string;
  /** Couleur du mot surligné du titre, calculée contre la carte du titre. */
  titleHl?: string;
  /** Couleur des mots-clés des sous-titres, calculée contre la carte des sous-titres. */
  capHl?: string;
  activeBg: string;
  activeText: string;
  bar: string | null;
  skew: number;
  shadeTop: number;
  shadeBottom: number;
  titleShadow: boolean;
  // Habillage avancé (styles ajoutés : carte, affiche, comics…)
  titleFamily?: FontFamilyKey;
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
  capFont?: FontFamilyKey;
  capWeight?: number;
  /** Police et graisse des mots-clés (titre surligné et mots forts des sous-titres). */
  keyFont?: FontFamilyKey;
  keyWeight?: number;
  keyScale?: number;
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
  capActiveScale?: number;
  // Rythme appris (profil de référence) : entrée du titre, décor et cadence des coupes.
  titleInSec?: number;
  decorFactor?: number;
  /** Variante de décor par clip (0, 1 ou 2) : évite que tous les clips se ressemblent. */
  decorVariant?: number;
  textDensity?: "high" | "medium" | "low";
  cutIntervalSec?: number;
  firstCutSec?: number;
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
}

/** Couche de direction artistique Lemo-Opuscar (banque Opuscar) : CSS + HTML + étalonnage. */
export interface DaLayer {
  slug: string;
  name?: string;
  css: string;
  html: string;
  grade?: string;
  accent?: string;
  paper?: string;
  ink?: string;
}

export interface OverlayProps {
  fps: number;
  duration: number;
  /** Durée de la parole (hors CTA) : le titre s'efface sur cette durée, l'habillage continue jusqu'au bout du CTA. */
  contentDuration?: number;
  styleId: StyleId;
  tokens: ThemeTokens;
  layout: LayoutId;
  title: TitleData;
  hook: string;
  groups: CaptionGroup[];
  options: OverlayOptions;
  logoSrc?: string | null;
  /** Rendu en un passage : fichier de base copié dans public/ du bundle Remotion. */
  baseVideo?: string | null;
  /** Instants des coupes B-roll : punch-in court à chaque entrée (0 = aucun). */
  punchAt?: number[];
  /** Énergie du montage : amplitude du punch-in (défaut 0,06) et du zoom d'entrée (défaut 0,07). */
  punchAmp?: number;
  introZoom?: number;
  /** Direction artistique Lemo-Opuscar rendue dans la composition Remotion. */
  da?: DaLayer | null;
}
