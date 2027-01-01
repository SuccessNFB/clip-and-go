import type { MediaCategoryId } from "./mediaLibrary";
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

/** Moteurs de rendu : tous exportent en 1080×1920 (Full HD vertical, format Reels/TikTok/Shorts). */
export const ENGINES_META: { id: EngineId; name: string; short: string; desc: string }[] = [
  {
    id: "hyperframes",
    name: "Signature HyperFrames HD",
    short: "HyperFrames HD",
    desc: "Habillage HTML/CSS/GSAP rendu par Chromium en 1080×1920 natif (Full HD vertical, qualité livraison, images source PNG). Recommandé.",
  },
  {
    id: "remotion",
    name: "Remotion Motion HD",
    short: "Remotion HD",
    desc: "Habillage motion design sur mesure (titre cinétique, sous-titres animés, motifs de marque), rendu en un passage et exporté en 1080×1920 (Full HD vertical).",
  },
  {
    id: "ffmpeg",
    name: "Rapide FFmpeg",
    short: "FFmpeg",
    desc: "Incrustation ASS directe par FFmpeg sur une base 1080×1920 (Full HD vertical), plus léger.",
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
  /** Seuil qualité (0–100) : seuls les clips avec un score ≥ seuil sont retenus. */
  qualityMin?: number;
  /** Projet lancé par l'agent automatique quotidien. */
  auto?: boolean;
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
  // Clip propre : ni barre de progression, ni filigrane.
  progress: false,
  watermark: false,
};

export interface ClipScores {
  hook?: number;
  clarity?: number;
  emotion?: number;
  share?: number;
  overall?: number;
}

/** Explication de la file d'attente d'un projet (affichée dans la session). */
/** Activité réelle d'un agent (Clipio pour le montage, Copyos pour le copy) pendant l'édition. */
export interface LiveActivity {
  id: string;
  agent: "clipio" | "copyos";
  kind: string;
  label: string;
  detail?: string;
  at: number;
}

/** État réel d'un clip pendant l'édition (copie, montage, rendu, publication). */
export interface LiveClipState {
  idx?: number;
  title?: string;
  hook?: string;
  caption?: string;
  description?: string;
  hashtags?: string[];
  score?: number;
  startSec?: number;
  endSec?: number;
  durationSec?: number;
  stage?: "candidate" | "copy" | "rendering" | "rendered" | "published" | "error";
  videoUrl?: string;
  coverUrl?: string;
  music?: string;
  cta?: string;
  brolls?: number;
  reason?: string;
  engine?: string;
  copyAgent?: "copyos";
}

/** Studio live d'un projet : données réelles émises par le moteur de rendu et Copyos. */
export interface ProjectLive {
  v?: number;
  updatedAt: number;
  source?: {
    title?: string;
    url?: string;
    durationSec?: number;
    engine?: string;
    platform?: string;
    style?: string;
    da?: string;
    filename?: string;
  };
  transcript?: Utterance[];
  candidates?: {
    idx: number;
    title: string;
    hook: string;
    score: number;
    startSec: number;
    endSec: number;
    agent: "clipio" | "copyos";
    reason?: string;
  }[];
  selectionDone?: boolean;
  clips?: LiveClipState[];
  editing?: {
    clipIdx?: number;
    title?: string;
    hook?: string;
    music?: string;
    cta?: string;
    phase?: string;
    brolls?: number;
    brollWindows?: { at: number; dur: number }[];
  };
  activity?: LiveActivity[];
}

export interface ProjectQueueInfo {
  reason: "quota" | "engine" | "starting" | "busy" | "relaunch";
  message: string;
  /** Date de réinitialisation du quota moteur (ms), si connue. */
  retryAt?: number | null;
  /** Détail technique court pour les pannes du moteur (hors quota). */
  detail?: string | null;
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
  /** Renseigné seulement quand le projet est en file d'attente (GET /api/projects/:id). */
  queue?: ProjectQueueInfo | null;
  /** Conversation Clipio d'origine du projet (bouton « Continuer avec Clipio »). */
  conversationId?: string | null;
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

/** Réglages de montage cumulés demandés à Clipio pour un clip (relance du rendu). */
export interface ClipEditState {
  /** "off" = musique retirée ; "original" = musique du brief (éventuellement décalée). */
  music?: "original" | "off";
  /** Décalage dans le pool de musiques ("changer la musique" = +1). */
  musicShift?: number;
  /** "off" = CTA retiré ; "original" = CTA du pool. */
  cta?: "original" | "off";
  /** Décalage appliqué au pool de B-rolls. */
  brollShift?: number;
  /** B-rolls désactivés pour ce clip. */
  brollOff?: boolean;
  /** B-rolls choisis à la main sur la fiche clip (noms de fichiers, dans l'ordre d'apparition). */
  brollPick?: string[];
  /** Direction artistique Lemo-Opuscar choisie ("none" = aucun habillage Opuscar). */
  da?: string;
  /** Variante de montage : décale look, décor et typographie du clip. */
  lookShift?: number;
  /** Moteur de rendu forcé pour ce clip (absent = moteur du projet). */
  engine?: EngineId;
  /** Sous-titres : "on" forcé, "off" retiré ; absent = auto (retirés si la vidéo en a déjà). */
  captions?: "on" | "off";
  /** Typographie du clip (titre + sous-titres) ; absent = auto (variée selon le clip). */
  typography?: TypographyId;
  /** Énergie du montage : calme, normale ou punchy (zoom, punch-in, tailles des textes). */
  energy?: "calm" | "standard" | "punchy";
  /** Coupe des silences forcée (true) ou désactivée (false) ; absent = montage d'origine. */
  cutSilences?: boolean | null;
  updatedAt?: number;
}

/** Modification de montage demandée depuis la fiche clip ou le chat Clipio. */
export interface ClipEditInput {
  music?: "off" | "original" | "next";
  cta?: "off" | "original";
  broll?: "off" | "original" | "next";
  /** B-roll imposé(s) pour ce clip (noms de fichiers) ; null ou liste vide = choix manuel retiré. */
  brollPick?: string[] | null;
  /** Direction artistique Lemo-Opuscar (slug), "auto" = DA du brief, "none" = aucun habillage Opuscar. */
  da?: string;
  /** "next" = variante de montage suivante (look, décor, typographie) ; "original" = variante d'origine. */
  lookShift?: "next" | "original";
  /** Moteur de rendu : "auto" = moteur du projet. */
  engine?: EngineId | "auto";
  /** Sous-titres : "auto" = retirés si la vidéo source en a déjà. */
  captions?: "auto" | "on" | "off";
  /** Typographie : "auto" = police variée selon le clip. */
  typography?: TypographyId | "auto";
  /** Énergie du montage : "auto" = normale. */
  energy?: "calm" | "standard" | "punchy" | "auto";
  cutSilences?: boolean;
  /** Remet tous les réglages de montage d'origine. */
  reset?: boolean;
}

/** Options de montage proposées sur la fiche clip (B-rolls du projet, DA Opuscar). */
export interface ClipMontageOptions {
  brolls: { name: string; url: string }[];
  da: { current: string; suggested: string | null; brief: string | null };
  hasCampaign: boolean;
  /** Valeurs par défaut du projet et détection des sous-titres déjà incrustés dans la vidéo source. */
  defaults: { engine: EngineId; typography: TypographyId | null; burnedSubtitles: boolean | null };
}

/** État du dernier re-rendu d'un clip lancé par une action Clipio. */
export interface ClipRerenderState {
  status: "queued" | "running" | "done" | "error";
  jobId?: string;
  progress?: number;
  stage?: string;
  error?: string | null;
  at?: number;
  startedAt?: number;
  finishedAt?: number | null;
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
  /** Réglages de montage demandés à Clipio (null = montage d'origine). */
  edit?: ClipEditState | null;
  /** Dernier re-rendu lancé par Clipio (null = aucun). */
  rerender?: ClipRerenderState | null;
}

export type ClipWithProject = Clip & { projectTitle?: string; projectPlatform?: PlatformId };

// ---------------------------------------------------------------------------
// Montage (découpage réel) et workflow Clipio d'un projet
// ---------------------------------------------------------------------------

/** Coupe B-roll posée sur un clip (temps dans le clip, avant le CTA). */
export interface ClipBrollCut {
  start: number;
  end: number;
  name: string | null;
}

/** Découpage réel d'un clip : rush, titre, B-rolls, CTA final et musique. */
export interface ClipAssembly {
  idx: number;
  /** Durée du passage parlé (hors CTA). */
  baseSec: number;
  /** Durée du CTA ajouté à la fin (0 = aucun). */
  ctaSec: number;
  /** Durée totale du MP4 publié. */
  totalSec: number;
  ctaName: string | null;
  musicName: string | null;
  brolls: ClipBrollCut[];
  /** Durée d'affichage du titre cinétique. */
  titleSec: number;
  quote: string;
}

/** Données d'assemblage d'un projet : pools d'assets, inventaire et découpage par clip. */
export interface ProjectAssembly {
  projectId: string;
  style: StyleId;
  platform: PlatformId;
  engine: EngineId;
  status: ClipStatus;
  /** true = manifeste privé lu (CTA et musique réellement appliqués par clip). */
  hasManifest: boolean;
  pools: { brolls: string[]; ctas: string[]; musics: string[] };
  inventory: { file: string; role: string; use: string }[];
  transcription: { engine: string | null; files: number };
  cutSilences: boolean;
  clips: ClipAssembly[];
}

/** Action demandée à Clipio depuis la fiche d'un clip (relance ou réécriture du copy). */
export type ClipAssistAction =
  | { type: "restyle"; style: StyleId }
  | { type: "recopy" }
  | { type: "edit"; edits: ClipEditInput };

/** Réponse de POST /api/clips/:id/assist : ce que Clipio a dit et changé. */
export interface ClipAssistResult {
  reply: string;
  changed: boolean;
  clip?: Clip;
  action?: ClipAssistAction;
}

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

/** Rôle d'un fichier importé depuis un Drive : CTA, B-roll ou vidéo à analyser par le moteur. */
export type DriveMediaRole = "auto" | "cta" | "broll" | "logo" | "music";

/** Fichier repéré dans un dossier Google Drive public. */
export interface DriveEntry {
  id: string;
  /** Nom du fichier dans le Drive. */
  name: string;
  /** Chemin relatif dans le dossier (sous-dossiers compris). */
  path: string;
  /** Chemin + icône de dossier, pour reconnaître CTA / B-roll / briefs. */
  mime: string;
  size: number | null;
  kind: "video" | "image" | "audio" | "doc" | "other";
  role: DriveMediaRole | "brief" | "ref" | "ignore";
  /** Dossier de destination dans le projet (raw/ pour les médias, refs/ pour les briefs). */
  folder: "raw" | "refs" | null;
  /** Nom normalisé et unique qui sera utilisé dans le projet. */
  exportName: string;
  importable: boolean;
  reason?: string;
}

export interface DriveBriefText {
  name: string;
  text: string;
}

/** Résultat de l'analyse d'un dossier Drive (fichiers à plat, avec leur rôle). */
export interface DriveScan {
  url: string;
  folderId: string;
  name: string;
  scannedAt: number;
  entries: DriveEntry[];
  counts: {
    files: number;
    videos: number;
    mains: number;
    cta: number;
    broll: number;
    briefs: number;
    logos: number;
    music: number;
    ignored: number;
  };
  warnings: string[];
  /** Extraits des briefs, lus pendant l'analyse (pour que Clipio les comprenne avant le lancement). */
  briefTexts?: DriveBriefText[];
}

/** Version condensée transmise avec la proposition de Clipio et au modèle de langage. */
export interface DriveSummary {
  url: string;
  folderId: string;
  name: string;
  counts: DriveScan["counts"];
  entries: { id: string; name: string; path: string; kind: DriveEntry["kind"]; role: DriveEntry["role"] }[];
  warnings: string[];
  briefTexts?: DriveBriefText[];
}

/** Réponse de POST /api/campaigns/:id/drive/import-all (tous les fichiers du dossier, sans plafond). */
export interface DriveImportAllResult {
  ok: boolean;
  /** Fichiers Drive reliés à la campagne (sans copie : lus à la demande pendant le rendu). */
  linked: number;
  /** Fichiers déjà présents dans la campagne ou non importables. */
  skipped: number;
  /** Nombre de fichiers analysés dans le dossier Drive. */
  total: number;
  /** Vidéos reliées. */
  videos: number;
}

export type TypographyId = "display" | "sans" | "condensed" | "editorial" | "serif" | "script";

/** Profil de montage appris sur une vidéo de référence (YouTube, TikTok, Shorts, Reels). */
export interface ReferenceStyleProfile {
  version: 1;
  sourceUrl: string;
  /** Toutes les vidéos de référence analysées (1 à 3). */
  sourceUrls?: string[];
  platform?: string;
  durationSec: number;
  analyzedSec: number;
  cutCount: number;
  cutTimes: number[];
  cutsPerMin: number;
  firstCutSec: number;
  shotLengthSec: number;
  /** 0 = plan fixe, 1 = montage très animé (différence moyenne entre images). */
  motion: number;
  textDensity: "low" | "medium" | "high";
  accentHex: string;
  bgHex: string;
  inkHex: string;
  avgBrightness: number;
  avgSaturation: number;
  notes?: string[];
  analyzedAt: string;
}

export interface CampaignBrief {
  version: number;
  slug: string;
  name: string;
  /** Texte des briefs joints, extrait automatiquement ; utilisé pour l'analyse quand l'IA est autorisée (ignoré en projet strict). */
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
  /** Dossier Drive analysé (identifiant Google Drive). */
  driveFolderId?: string;
  /** Rôle de chaque fichier importé du Drive, par nom dans raw/ (auto = à classer par le moteur). */
  mediaRoles?: Record<string, DriveMediaRole>;
  /** Catégorie choisie à la main dans la médiathèque (nom du fichier → catégorie). */
  fileCategories?: Record<string, MediaCategoryId>;
  /** Fichier Drive d'origine de chaque fichier importé (nom dans le projet → identifiant Drive). */
  driveFiles?: Record<string, string>;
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
  /** Vidéos de référence (YouTube, TikTok, Shorts, Reels) dont le style de montage est appris. */
  referenceUrls?: string[];
  /** Dernier style appris sur une référence, appliqué au rendu à la place des styles préfaits. */
  referenceStyle?: ReferenceStyleProfile | null;
  /** Fichier audio du dossier raw/ à mixer en fond (ex. « ambiance.mp3 »), ou "". */
  music: string;
  /** Plusieurs musiques importées du Drive : une musique différente est mixée à chaque clip. */
  musics?: string[];
  /** Options d'habillage appliquées au montage (toutes activées par défaut). */
  options: BriefOverlayOptions;
  /** Identité de marque extraite par Clipio : palette et direction visuelle appliquées au rendu. */
  brandKit?: BrandKit | null;
  /** Police d'écriture du titre et des sous-titres (auto si absent : polices variées par mots-clés). */
  typography?: TypographyId;
  /** Direction artistique Lemo-Opuscar (slug du catalogue) appliquée en complément du montage. */
  da?: string;
  /** Campagne en pause : aucune nouvelle génération, l'agent auto l'ignore. */
  paused?: boolean;
  /** Fichiers marqués favoris (étoile) dans la médiathèque. */
  favorites?: string[];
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

/** Bloc ajouté aux consignes pour un brief joint (même format que les briefs .txt/.md). */
export function briefTextBlock(fileName: string, text: string, maxChars = 3500): string {
  const clean = String(text || "").trim();
  if (!clean) return "";
  return `Brief joint (${fileName}) :\n${clean.slice(0, maxChars)}`;
}

/** Retire des consignes le bloc du brief `fileName` (fichier supprimé ou remplacé). */
export function removeBriefTextBlock(notes: string, fileName: string): { notes: string; removed: boolean } {
  const base = String(notes || "").trim();
  const label = String(fileName || "").trim();
  if (!base || !label) return { notes: base, removed: false };
  const header = `Brief joint (${label}) :`;
  const parts = base.split(/\n{2,}(?=Brief joint \()/);
  const kept = parts.filter((part) => {
    const firstLine = part.split("\n", 1)[0].trim();
    return firstLine !== header;
  });
  if (kept.length === parts.length) return { notes: base, removed: false };
  return { notes: kept.join("\n\n").trim(), removed: true };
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
  mediaRoles?: Record<string, DriveMediaRole>;
  fileCategories?: Record<string, MediaCategoryId | null>;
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
  musics?: string[];
  /** Liens de vidéos de référence (3 maximum) pour apprendre le montage. */
  referenceUrls?: string[];
  options?: Partial<BriefOverlayOptions>;
  brandKit?: BrandKit | null;
  typography?: TypographyId;
  /** Direction artistique Lemo-Opuscar (slug du catalogue, vide = automatique). */
  da?: string;
  favorites?: string[];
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
  storage: "repo" | "kv" | "drive";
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

export interface CampaignGenerationSummary {
  id: string;
  title: string;
  status: string;
  clips: number;
  createdAt: number;
}

export interface CampaignDetail {
  campaign: Campaign & { brief: CampaignBrief };
  files: CampaignFile[];
  generation: CampaignGeneration | null;
  /** Toutes les générations de la campagne (talks précédents + talks suivants). */
  generations?: CampaignGenerationSummary[];
}

export interface AutomationNotificationClip {
  title: string;
  hook: string;
  score: number;
}

export interface AutomationNotificationCampaign {
  id: string;
  name: string;
  clips: AutomationNotificationClip[];
  minScore?: number | null;
}

export interface AutomationNotification {
  id: string;
  at: number;
  kind: "clips_ready" | "quality_empty" | "automation_error" | "test";
  title: string;
  body: string;
  campaigns?: AutomationNotificationCampaign[];
  telegram?: { status: "sent" | "skipped" | "failed"; to?: string; error?: string };
}

export interface AutomationRunLaunch {
  id: string;
  name: string;
  projectId: string;
}

export interface AutomationRunSkip {
  id: string;
  name: string;
  reason: string;
}

export interface AutomationRunResult {
  ok: boolean;
  at: number;
  reason: "cron" | "manual";
  /** Renseigné si le run n'a rien lancé (off, déjà passé aujourd'hui, aucune campagne). */
  skipped?: "disabled" | "already-ran" | "no-campaigns";
  launched: AutomationRunLaunch[];
  skippedCampaigns: AutomationRunSkip[];
  dispatch?: { ok: boolean; detail?: string } | null;
  detail?: string;
}

export interface AutomationCampaignState {
  id: string;
  name: string;
  active: boolean;
  rawVideos: number;
  status: CampaignStatus;
  hasActiveGeneration: boolean;
  lastGeneratedAt: number | null;
}

export interface AutomationState {
  enabled: boolean;
  qualityMin: number;
  /** Chat Telegram qui reçoit les messages du bot assistant (vide = non configuré). */
  notifyTelegramChatId: string;
  telegramConfigured: boolean;
  /** Jeton du bot Telegram présent dans l'environnement (valeur jamais exposée). */
  telegramBotConfigured: boolean;
  scheduleHourUtc: number;
  campaigns: AutomationCampaignState[];
  activeCampaigns: number;
  lastRun: AutomationRunResult | null;
  notifications: AutomationNotification[];
  serverNow: number;
}

export interface AutomationConfigInput {
  enabled?: boolean;
  qualityMin?: number;
  notifyTelegramChatId?: string;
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
  /** Seuil qualité (0–100). Par défaut : réglage de l'agent automatique (90). */
  qualityMin?: number;
  /** Réservé à l'agent automatique quotidien. */
  auto?: boolean;
  /** "Changer de style" : refait tous les talks, même ceux qui ont déjà leurs clips. */
  regenerateAll?: boolean;
  /** Nombre de meilleurs clips à produire (1 à 50, 10 par défaut en mode rapide). */
  targetClips?: number;
  /** Traitement par lot rapide : analyse des meilleurs moments puis rendu parallèle (10 clips en quelques minutes). */
  fastBatch?: boolean;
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
  /** Lien d'un dossier Google Drive à analyser (vidéos, CTA, B-roll, briefs). */
  driveUrl?: string | null;
  /** Demandes de l'utilisateur (hors confirmations) pour les consignes du brief. */
  request?: string;
  /** Retours de l'utilisateur sur la direction proposée (ex. « le style est pas bon vu que c'est un jeu »). */
  feedback?: string;
  /** Styles déjà refusés : Clipio ne les repropose pas au tour suivant. */
  rejectedStyles?: StyleId[];
}

/** Préférences que Clipio a apprises et réutilise d'une conversation à l'autre. */
export interface AgentRememberedPrefs {
  style?: StyleId;
  platform?: PlatformId;
  minDur?: number;
  maxDur?: number;
  language?: string;
}

export interface AgentHistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AgentMemoryFact {
  key: string;
  value: string;
  updatedAt?: number;
}

/** Mémoire persistante de Clipio (préférences + faits retenus sur l'utilisateur). */
export interface AgentMemoryProfile {
  preferences: AgentRememberedPrefs;
  facts: AgentMemoryFact[];
  updatedAt?: number;
}

// ---------------------------------------------------------------------------
// Clipio — cerveau clipping : activité, marque, tendances, apprentissage et propositions
// ---------------------------------------------------------------------------

export type AgentActivityKind = "step" | "search" | "tool" | "trace" | "text";
export type AgentActivityStatus = "pending" | "active" | "complete" | "error";
export type AgentActivityContentType = AgentActivityKind | "mixed";

/** Étape affichée dans le panneau d'activité de l'agent (style « agent activity »). */
export interface AgentActivityItem {
  id: string;
  type: AgentActivityKind;
  label: string;
  status: AgentActivityStatus;
  meta?: string;
  detail?: string;
}

/** Preuve de lecture de la vidéo source : miniature, titre, auteur et sujet compris. */
export interface BrandVideo {
  url: string;
  title?: string;
  authorName?: string;
  thumbnailUrl?: string;
  provider?: string;
  /** Thématique / sujet détecté (ex. « Finance / business », « Jeu vidéo / gaming »). */
  subject?: string;
}

/** Identité de marque complète extraite d'une vidéo, d'un créateur ou d'un brief. */
export interface BrandKit {
  name: string;
  category: string;
  categoryLabel?: string;
  tagline?: string;
  description?: string;
  tone: string[];
  audience?: string;
  values: string[];
  keywords: string[];
  colors: { accent: string; bg: string; ink: string };
  font?: TypographyId;
  visualStyle?: string;
  /** Style de mise en page de base (parmi les styles du studio) adapté à la marque. */
  baseStyle: StyleId;
  styleRationale?: string;
  doList: string[];
  avoid: string[];
  musicVibe: string[];
  sources: { title: string; url: string }[];
  confidence?: number;
  /** Vidéo réellement récupérée et comprise (miniature + sujet) pour la preuve dans le chat. */
  video?: BrandVideo;
}

export interface AgentTrendItem {
  title: string;
  detail: string;
  format?: string;
}

export interface AgentSoundItem {
  title: string;
  artist?: string;
  vibe?: string;
  useFor?: string;
}

/** Veille tendances + sons pour une plateforme (issue d'une vraie recherche web ou du playbook). */
export interface AgentTrendBrief {
  platform: PlatformId;
  region: string;
  fetchedAt: number;
  /** true = résultats de recherche web réels ; false = playbook seulement (pas de tendances inventées). */
  live: boolean;
  provider?: string;
  summary: string;
  trends: AgentTrendItem[];
  sounds: AgentSoundItem[];
  hashtags: string[];
  musicTip: string;
  playbook: string[];
  sources: { title: string; url: string }[];
}

export type AgentFeedbackRating = "top" | "ok" | "flop";

export interface AgentLaunchRecord {
  id: string;
  projectId?: string | null;
  campaignId?: string | null;
  title: string;
  request?: string;
  style: StyleId;
  platform: PlatformId;
  minDur?: number;
  maxDur?: number;
  brandName?: string;
  brandCategory?: string;
  sound?: string;
  createdAt: number;
  status?: string;
  clipsCount?: number;
  feedback?: AgentFeedbackRating | null;
  feedbackNote?: string;
  feedbackAt?: number;
}

/** Ce que Clipio a appris des lancements et retours de l'utilisateur. */
export interface AgentInsightSummary {
  totalLaunches: number;
  rated: number;
  wins: number;
  winRate: number | null;
  lessons: string[];
  recent: AgentLaunchRecord[];
}

/** Proposition finale prête à lancer, fidèle à la demande écrite par l'utilisateur. */
export interface AgentProposal {
  id: string;
  mode: "create" | "existing";
  campaignId?: string;
  title: string;
  request: string;
  summary: string;
  platform: PlatformId;
  platformLabel: string;
  style: StyleId;
  styleName: string;
  styleReason?: string;
  /** Direction artistique Lemo-Opuscar choisie par Clipio (slug du catalogue) — complément au montage. */
  da?: string;
  daName?: string;
  daCategory?: string;
  minDur: number;
  maxDur: number;
  durationLabel: string;
  language: string;
  clipCount: number;
  ready: boolean;
  missing?: string;
  sourceUrl?: string | null;
  /** Dossier Drive analysé pour cette proposition (fichiers, rôles, briefs lus). */
  driveUrl?: string | null;
  drive?: DriveSummary | null;
  brand?: BrandKit;
  trends?: AgentTrendBrief;
  sounds: AgentSoundItem[];
  launch?: { mode: "create" | "existing"; campaignId?: string; createName?: string };
  createdAt: number;
}

export interface AgentChatInput extends AgentPlanInput {
  message: string;
  state?: AgentConversationState | null;
  /** Réglage manuel « Nouveau projet » coché dans l'interface. */
  newProject?: boolean;
  /** Nom saisi dans le réglage manuel « Nouveau projet ». */
  createName?: string | null;
  /** Derniers échanges visibles, pour que le modèle garde le contexte. */
  history?: AgentHistoryTurn[];
  /** Préférences apprises (remplies par le serveur, jamais par le client). */
  remembered?: AgentRememberedPrefs | null;
  /** Noms des fichiers joints (pour identifier une marque ou un créateur dans le nom du fichier). */
  fileNames?: string[];
  /** Conversation persistante à reprendre (créée si absente). */
  conversationId?: string | null;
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
  /** Mémoire persistante mise à jour après ce tour. */
  memory?: AgentMemoryProfile;
  /** « live » = vrai modèle en streaming, « local » = moteur déterministe de secours. */
  brain?: "live" | "local";
  /** Identité de marque extraite pour ce tour. */
  brand?: BrandKit;
  /** Vidéo source récupérée (miniature, titre, auteur, sujet) — preuve affichée dans le chat. */
  video?: BrandVideo;
  /** Dossier Drive analysé pour ce tour. */
  drive?: DriveSummary | null;
  /** Veille tendances et sons du moment. */
  trends?: AgentTrendBrief;
  /** Proposition finale prête à lancer. */
  proposal?: AgentProposal;
  /** Apprentissages terrain (lancements + retours) utilisés pour ce tour. */
  insights?: AgentInsightSummary;
  /** Conversation persistante liée à ce tour. */
  conversationId?: string;
}

/** Conversation persistante avec Clipio (reprise à tout moment). */
export interface AgentConversation {
  id: string;
  title: string;
  projectId?: string | null;
  campaignId?: string | null;
  state?: AgentConversationState | null;
  createdAt: number;
  updatedAt: number;
  messageCount?: number;
  lastMessage?: string;
}

export interface AgentConversationMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  text: string;
  data?: {
    proposal?: AgentProposal;
    brand?: BrandKit;
    trends?: AgentTrendBrief;
    choices?: AgentChatChoice[];
    brain?: "live" | "local";
  } | null;
  createdAt: number;
}

/** Événements envoyés en NDJSON par POST /api/agent/chat/stream. */
export type AgentStreamEvent =
  | {
      type: "meta";
      action: AgentChatResponse["action"];
      plan: AgentPlan;
      state: AgentConversationState;
      choices?: AgentChatChoice[];
      brain: "live" | "local";
      brand?: BrandKit;
      trends?: AgentTrendBrief;
      drive?: DriveSummary | null;
      conversationId?: string;
    }
  | { type: "delta"; text: string }
  /** Étape de l'activité de l'agent (créée ou mise à jour par son id). */
  | { type: "activity"; item: AgentActivityItem }
  | { type: "done"; response: AgentChatResponse }
  /** Mémoire enrichie après coup par le modèle (arrive après `done`, sans bloquer l'interface). */
  | { type: "memory"; memory: AgentMemoryProfile }
  | { type: "error"; error: string };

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
  /** Marque extraite et utilisée pour ce plan. */
  brand?: BrandKit;
  /** Raison du choix de style (marque, demande ou préférence). */
  styleReason?: string;
}
