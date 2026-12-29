// Types partagés entre le Worker et l'interface React.

export type PlatformId = "tiktok" | "reels" | "shorts";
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
export type EngineId = "remotion" | "hyperframes" | "ffmpeg";

/** Moteurs de rendu : tous exportent au minimum en 2160×3840 (4K vertical). */
export const ENGINES_META: { id: EngineId; name: string; short: string; desc: string }[] = [
  {
    id: "remotion",
    name: "Remotion Motion 4K",
    short: "Remotion 4K",
    desc: "Habillage motion design sur mesure (titre cinétique, sous-titres animés, motifs de marque), rendu et exporté en 2160×3840 (4K vertical). Recommandé.",
  },
  {
    id: "hyperframes",
    name: "Signature HyperFrames",
    short: "HyperFrames",
    desc: "Habillage HTML/CSS/GSAP rendu par Chromium puis suréchantillonné en 2160×3840 (4K vertical).",
  },
  {
    id: "ffmpeg",
    name: "Rapide FFmpeg",
    short: "FFmpeg",
    desc: "Incrustation ASS directe par FFmpeg sur une base 2160×3840 (4K vertical), plus léger.",
  },
];

export function engineLabel(id?: string | null): string {
  if (!id) return "—";
  if (id === "ffmpeg-secours") return "FFmpeg (secours)";
  return ENGINES_META.find((e) => e.id === id)?.name || id;
}

export function engineShort(id?: string | null): string {
  if (!id) return "—";
  if (id === "ffmpeg-secours") return "FFmpeg (secours)";
  return ENGINES_META.find((e) => e.id === id)?.short || id;
}
export type ClipStatus =
  | "queued"
  | "claimed"
  | "downloading"
  | "transcribing"
  | "analyzing"
  | "rendering"
  | "done"
  | "error";

export interface ProjectOptions {
  captions: boolean;
  hook: boolean;
  progress: boolean;
  watermark: boolean;
  emoji?: boolean;
}

/** Statuts d'un projet encore en cours de traitement (file, upload, rendu…). */
export const ACTIVE_CLIP_STATUSES: ClipStatus[] = [
  "queued",
  "claimed",
  "downloading",
  "transcribing",
  "analyzing",
  "rendering",
];

export const DEFAULT_OPTIONS: ProjectOptions = {
  captions: true,
  hook: true,
  progress: true,
  watermark: true,
};

export interface ClipScores {
  hook?: number;
  clarity?: number;
  emotion?: number;
  share?: number;
  overall?: number;
}

export interface Project {
  id: string;
  title: string;
  sourceType: "url" | "campaign";
  campaignId?: string | null;
  sourceUrl?: string | null;
  platform: PlatformId;
  style: StyleId;
  language: string;
  clipCount: number;
  minDur: number;
  maxDur: number;
  engine: EngineId;
  options: ProjectOptions;
  status: ClipStatus;
  progress: number;
  stage: string;
  error?: string | null;
  transcript?: Utterance[] | null;
  durationSec?: number | null;
  createdAt: number;
  updatedAt: number;
  clipsCount?: number;
}

export interface Utterance {
  s: number;
  e: number;
  text: string;
}

export interface Word {
  w: string;
  s: number;
  e: number;
}

export interface Clip {
  id: string;
  projectId: string;
  idx: number;
  title: string;
  hook: string;
  description: string;
  caption: string;
  hashtags: string[];
  quote: string;
  reason: string;
  startSec: number;
  endSec: number;
  score: number;
  scores: ClipScores;
  videoUrl?: string | null;
  coverUrl?: string | null;
  renderEngine?: string | null;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  sizeBytes?: number | null;
  createdAt: number;
}

export type ClipWithProject = Clip & { projectTitle?: string; projectPlatform?: PlatformId };

// ---------------------------------------------------------------------------
// Campagnes : espace privé (brief + fichiers raw/, refs/, proofs/ dans Neon) — rien dans le dépôt public
// ---------------------------------------------------------------------------

export type CampaignStatus = "draft" | "generating" | "done" | "error";
export type CampaignFolder = "raw" | "refs" | "proofs" | "renders";
export type CampaignFileKind = "video" | "image" | "audio" | "file";

export interface CampaignAccount {
  network: string;
  handle: string;
}

export interface CampaignBrief {
  version: number;
  slug: string;
  name: string;
  /** Brief libre : consignes pour l'IA quand elle est autorisée (ignoré en projet strict). */
  notes: string;
  createdAt: string;
  updatedAt: string;
  /**
   * Campagne stricte (défaut) : zéro IA ajoutée. Aucun texte réécrit par LLM (titres, accroches et
   * légendes tirés mot pour mot de la transcription), aucune voix-off IA, aucun recadrage IA.
   * Les règles de score (AutoClip) et la coupe des silences (video-use) restent déterministes.
   */
  strict: boolean;
  /** false = « Sans voix-off » : aucun TTS ni voix-off IA, audio original du rush (+ musique d'ambiance si définie). */
  voiceover: boolean;
  cpm: number | null;
  geo: string[];
  tags: string[];
  logo: string;
  forbidden: string[];
  accounts: CampaignAccount[];
  driveUrl: string;
  proofJ3: { dueDate: string; done: boolean; note: string };
  platform: PlatformId;
  style: StyleId;
  engine: EngineId;
  language: string;
  /** Champ de compatibilité : 0 = auto (tous les passages viraux). Non utilisé pour plafonner les clips. */
  clipCount: number;
  minDur: number;
  maxDur: number;
  sfx: boolean;
  cutSilences: boolean;
  /** Fichier audio du dossier raw/ à mixer en fond (ex. « ambiance.mp3 »), ou "". */
  music: string;
  /** Options d'habillage appliquées au montage (toutes activées par défaut). */
  options: BriefOverlayOptions;
}

export interface BriefOverlayOptions {
  captions: boolean;
  hook: boolean;
  progress: boolean;
  watermark: boolean;
}

/**
 * Règle unique « campagne stricte » (Worker, interface et runner) : champ strict explicite, sinon
 * ancien brief « Sans voix-off » sans champ strict ("voiceover": false).
 */
export function isStrictBrief(brief: { strict?: unknown; voiceover?: unknown } | null | undefined): boolean {
  if (!brief) return false;
  return typeof brief.strict === "boolean" ? brief.strict : brief.voiceover === false;
}

/** Champs modifiables du brief depuis l'interface. */
export interface CampaignBriefInput {
  name?: string;
  notes?: string;
  strict?: boolean;
  voiceover?: boolean;
  cpm?: number | null;
  geo?: string[];
  tags?: string[];
  logo?: string;
  forbidden?: string[];
  accounts?: CampaignAccount[];
  driveUrl?: string;
  proofJ3?: { dueDate?: string; done?: boolean; note?: string };
  platform?: PlatformId;
  style?: StyleId;
  engine?: EngineId;
  language?: string;
  clipCount?: number;
  minDur?: number;
  maxDur?: number;
  sfx?: boolean;
  cutSilences?: boolean;
  music?: string;
  options?: Partial<BriefOverlayOptions>;
}

export interface Campaign {
  id: string;
  slug: string;
  name: string;
  status: CampaignStatus;
  error?: string | null;
  generationId?: string | null;
  folder: string;
  brief?: CampaignBrief;
  filesCount?: number;
  rawVideos?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CampaignFile {
  id: string;
  campaignId: string;
  folder: CampaignFolder;
  name: string;
  path: string;
  kind: CampaignFileKind;
  size: number;
  storage: "repo" | "kv";
  chunkCount: number;
  status: "uploading" | "ready";
  createdAt: number;
  updatedAt: number;
}

export interface CampaignGeneration {
  id: string;
  title: string;
  status: ClipStatus;
  progress: number;
  stage: string;
  error?: string | null;
  /** Réglages effectivement utilisés par cette génération (choisis au lancement ou via « Changer de style »). */
  style?: StyleId;
  platform?: PlatformId;
  engine?: EngineId;
  language?: string;
  minDur?: number;
  maxDur?: number;
}

export interface CampaignDetail {
  campaign: Campaign & { brief: CampaignBrief };
  files: CampaignFile[];
  generation: CampaignGeneration | null;
}

export interface StatusInfo {
  appName: string;
  appUrl: string;
  runner: {
    online: boolean;
    lastSeen: number | null;
    mode?: "cloud";
    /** Runner cloud (sandbox Vercel) joignable dans les 3 dernières minutes. */
    cloudOnline?: boolean;
  };
  /** Dépôt GitHub utilisé uniquement comme stockage des clips (releases publiques). */
  github: { dispatchConfigured: boolean; repo: string };
  /** Watchdog du moteur cloud : dernier passage et dernière reprise. */
  watchdog?: {
    lastRun: number | null;
    lastDispatch: number | null;
    lastStatus: Record<string, unknown> | null;
  };
  storage: "github-releases";
  limits: { chunkMb: number; maxSourceMin: number };
  stats: { projects: number; clips: number };
}

export const PLATFORMS: { id: PlatformId; label: string; ratio: string; hint: string }[] = [
  { id: "tiktok", label: "TikTok", ratio: "9:16", hint: "Texte court, hashtags FYP" },
  { id: "reels", label: "Instagram Reels", ratio: "9:16", hint: "Accroche + valeur" },
  { id: "shorts", label: "YouTube Shorts", ratio: "9:16", hint: "Titre optimisé recherche" },
];

export interface StyleMeta {
  id: StyleId;
  name: string;
  description: string;
  accent: string;
  /** Couleur de texte lisible posée sur la couleur d'accent (badges, pastilles). */
  onAccent: string;
  bg: string;
  ink: string;
  font: string;
  preview: string;
}

/** Catalogue des habillages de clips (Remotion + HyperFrames + secours FFmpeg). */
export const STYLES: StyleMeta[] = [
  {
    id: "neon",
    name: "Neon Punch",
    description: "Fond noir, accents lime, gros titres. Le style qui claque sur TikTok.",
    accent: "#d4ff3f",
    onAccent: "#08090c",
    bg: "#08090c",
    ink: "#ffffff",
    font: "Anton",
    preview: "NEON PUNCH",
  },
  {
    id: "clean",
    name: "Podcast Clean",
    description: "Crème et encre, typographie éditoriale. Idéal interviews et conseils.",
    accent: "#ff5a36",
    onAccent: "#08090c",
    bg: "#f4ead8",
    ink: "#15130f",
    font: "Anton",
    preview: "PODCAST CLEAN",
  },
  {
    id: "emerald",
    name: "Bold Finance",
    description: "Vert émeraude sur nuit, chiffres et mots-clés surlignés.",
    accent: "#34e3a0",
    onAccent: "#04140f",
    bg: "#06120f",
    ink: "#ffffff",
    font: "Anton",
    preview: "BOLD FINANCE",
  },
  {
    id: "street",
    name: "Street Energy",
    description: "Orange brûlé, blanc cassé, énergie brute. Parfait pour le sport et le vlog.",
    accent: "#ff8a1f",
    onAccent: "#120b06",
    bg: "#120b06",
    ink: "#fff6ea",
    font: "Anton",
    preview: "STREET ENERGY",
  },
  {
    id: "terracotta",
    name: "Terre Cuite",
    description: "Crème, encre brune et terre cuite : l'élégance de CLIP & GO, réchauffée d'un ciel bleu.",
    accent: "#d8673a",
    onAccent: "#f6f0e7",
    bg: "#f6f0e7",
    ink: "#2a1a12",
    font: "Anton",
    preview: "TERRE CUITE",
  },
  {
    id: "affiche",
    name: "Affiche Brute",
    description: "Typographie noire et épaisse sur papier crème, cadre imprimé et terre cuite. Un look d'affiche manifeste.",
    accent: "#d8673a",
    onAccent: "#f6f0e7",
    bg: "#f6f0e7",
    ink: "#2a1a12",
    font: "Inter",
    preview: "AFFICHE BRUTE",
  },
  {
    id: "sky",
    name: "Ciel Bleu",
    description: "Bleu ciel et crème, cartes douces et lumière claire. Parfait pour les formats lifestyle et conseils.",
    accent: "#7fa9cf",
    onAccent: "#12222f",
    bg: "#a9c6e6",
    ink: "#2a1a12",
    font: "Anton",
    preview: "CIEL BLEU",
  },
  {
    id: "cinema",
    name: "Cinéma Doré",
    description: "Nuit chaude, touches dorées, bandes letterbox et typographie espacée. Pour les récits et les ambiances.",
    accent: "#e7c48d",
    onAccent: "#20130c",
    bg: "#140d09",
    ink: "#f7efe2",
    font: "Anton",
    preview: "CINEMA DORE",
  },
  {
    id: "violet",
    name: "Violet Électrique",
    description: "Halos violets et roses sur nuit profonde, cartes arrondies et énergie créative.",
    accent: "#b9a3ff",
    onAccent: "#170f2e",
    bg: "#140f24",
    ink: "#ffffff",
    font: "Anton",
    preview: "VIOLET ELECTRIQUE",
  },
  {
    id: "comic",
    name: "Comic Pop",
    description: "Jaune punch, contours noirs épais et ombres dures : l'énergie BD qui arrête le pouce.",
    accent: "#ffd23f",
    onAccent: "#111111",
    bg: "#ffd23f",
    ink: "#111111",
    font: "Inter",
    preview: "COMIC POP",
  },
];

/** Identifiants valides, pour la validation côté Worker et runner. */
export const STYLE_IDS: StyleId[] = STYLES.map((s) => s.id);

export const DURATIONS: { id: string; label: string; min: number; max: number }[] = [
  { id: "short", label: "15 – 30 s", min: 15, max: 30 },
  { id: "std", label: "20 – 45 s", min: 20, max: 45 },
  { id: "long", label: "30 – 60 s", min: 30, max: 60 },
  { id: "xl", label: "45 – 75 s", min: 45, max: 75 },
];

// ---------------------------------------------------------------------------
// Agent Clipio : plan d'exécution issu du prompt (Accueil) et de la session
// ---------------------------------------------------------------------------

export interface AgentPlanInput {
  prompt?: string;
  /** Campagne présélectionnée dans l'interface (facultative). */
  campaignId?: string | null;
  style?: StyleId | string | null;
  platform?: PlatformId | string | null;
  /** Conservé pour compatibilité (ignoré : tous les passages viraux sont clippés). */
  clipCount?: number | null;
  minDur?: number | null;
  maxDur?: number | null;
  language?: string | null;
  /** Mode automatique : Clipio choisit tout depuis le prompt. */
  auto?: boolean;
  /** Des fichiers sont joints à la demande (vidéos, photos, brief). */
  hasFiles?: boolean;
  /** Rattacher à la campagne présélectionnée si un seul projet existe. */
  attachToCampaign?: boolean;
}

/** Réglages choisis au moment de créer les clips (sans modifier le brief). */
export interface CampaignGenerateOptions {
  style?: StyleId;
  platform?: PlatformId;
  engine?: EngineId;
  language?: string;
  minDur?: number;
  maxDur?: number;
  /** Lien YouTube, TikTok, Instagram (ou .mp4) : téléchargé par le moteur pour créer un montage depuis ce lien. */
  sourceUrl?: string;
}

/** État conservé entre les tours de la conversation avec Clipio. */
export interface AgentConversationState {
  started?: boolean;
  target?: "existing" | "create" | "choose";
  campaignId?: string | null;
  createName?: string | null;
  style?: StyleId;
  platform?: PlatformId;
  minDur?: number;
  maxDur?: number;
  language?: string;
  sourceUrl?: string | null;
  /** Demandes de l'utilisateur (hors confirmations) pour les consignes du brief. */
  request?: string;
}

export interface AgentChatInput extends AgentPlanInput {
  message: string;
  state?: AgentConversationState | null;
  /** Réglage manuel « Nouveau projet » coché dans l'interface. */
  newProject?: boolean;
  /** Nom saisi dans le réglage manuel « Nouveau projet ». */
  createName?: string | null;
}

export interface AgentChatChoice {
  label: string;
  value: string;
}

export interface AgentChatResponse {
  action: "launch" | "choose" | "clarify" | "answer" | "reset";
  reply: string;
  plan: AgentPlan;
  state: AgentConversationState;
  choices?: AgentChatChoice[];
  launch?: { mode: "existing" | "create"; campaignId?: string; createName?: string };
}

export interface AgentPlan {
  action: "existing" | "create" | "choose";
  campaignId?: string;
  campaignName?: string;
  /** Nom proposé quand action = "create". */
  createName?: string;
  candidates?: { id: string; name: string; status: CampaignStatus }[];
  create: {
    name: string;
    style: StyleId;
    platform: PlatformId;
    clipCount: number;
    minDur: number;
    maxDur: number;
    language: string;
    strict: boolean;
  };
  style: StyleId;
  platform: PlatformId;
  clipCount: number;
  minDur: number;
  maxDur: number;
  language: string;
  auto: boolean;
  strict: boolean;
  engine: EngineId;
  styleName?: string;
  platformLabel?: string;
  durationLabel?: string;
  /** Résumé lisible du plan, affiché par Clipio. */
  summary: string;
  /** Étapes de la session animée. */
  steps: string[];
}
