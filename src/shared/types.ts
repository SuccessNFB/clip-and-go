// Types partagés entre le Worker et l'interface React.

export type PlatformId = "tiktok" | "reels" | "shorts";
export type StyleId = "neon" | "clean" | "emerald" | "street";
export type EngineId = "hyperframes" | "ffmpeg";
export type ClipStatus =
  | "uploading"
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
  "uploading",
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
  sourceType: "url" | "upload" | "campaign";
  campaignId?: string | null;
  sourceUrl?: string | null;
  fileName?: string | null;
  fileSize: number;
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
// Campagnes : espace privé (brief en D1 + fichiers raw/, refs/, proofs/ en KV) — rien dans le dépôt public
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
  createdAt: string;
  updatedAt: string;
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
  clipCount: number;
  minDur: number;
  maxDur: number;
  sfx: boolean;
  cutSilences: boolean;
  /** Fichier audio du dossier raw/ à mixer en fond (ex. « ambiance.mp3 »), ou "". */
  music: string;
}

/** Champs modifiables du brief depuis l'interface. */
export interface CampaignBriefInput {
  name?: string;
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
}

export interface CampaignDetail {
  campaign: Campaign & { brief: CampaignBrief };
  files: CampaignFile[];
  generation: CampaignGeneration | null;
}

export interface PostizIntegration {
  id: string;
  name: string;
  identifier: string;
  picture?: string;
  disabled?: boolean;
  customer?: { id: string; name: string };
}

export interface ScheduledPost {
  id: string;
  clipId?: string | null;
  projectId?: string | null;
  provider?: string | null;
  integrationId?: string | null;
  integrationName?: string | null;
  content: string;
  scheduledAt?: string | null;
  status: string;
  postizPostId?: string | null;
  error?: string | null;
  createdAt: number;
  clipTitle?: string | null;
  clipCover?: string | null;
}

export interface StatusInfo {
  appName: string;
  appUrl: string;
  runner: { online: boolean; lastSeen: number | null };
  postiz: { configured: boolean; base: string; channels: PostizIntegration[] };
  github: { dispatchConfigured: boolean; repo: string };
  storage: "github-releases";
  limits: { maxUploadMb: number; chunkMb: number; maxSourceMin: number };
  stats: { projects: number; clips: number; posts: number };
}

export const PLATFORMS: { id: PlatformId; label: string; ratio: string; hint: string }[] = [
  { id: "tiktok", label: "TikTok", ratio: "9:16", hint: "Texte court, hashtags FYP" },
  { id: "reels", label: "Instagram Reels", ratio: "9:16", hint: "Accroche + valeur" },
  { id: "shorts", label: "YouTube Shorts", ratio: "9:16", hint: "Titre optimisé recherche" },
];

export const STYLES: {
  id: StyleId;
  name: string;
  description: string;
  accent: string;
  bg: string;
  ink: string;
  font: string;
  preview: string;
}[] = [
  {
    id: "neon",
    name: "Neon Punch",
    description: "Fond noir, accents lime, gros titres. Le style qui claque sur TikTok.",
    accent: "#d4ff3f",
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
    bg: "#120b06",
    ink: "#fff6ea",
    font: "Anton",
    preview: "STREET ENERGY",
  },
];

export const DURATIONS: { id: string; label: string; min: number; max: number }[] = [
  { id: "short", label: "15 – 30 s", min: 15, max: 30 },
  { id: "std", label: "20 – 45 s", min: 20, max: 45 },
  { id: "long", label: "30 – 60 s", min: 30, max: 60 },
  { id: "xl", label: "45 – 75 s", min: 45, max: 75 },
];
