// Constantes partagées du Worker : statuts de rendu et seuil de présence du runner.

/** Statuts d'un projet pris en charge par un runner (hors "queued"). */
export const RUNNER_STATUSES = ["claimed", "downloading", "transcribing", "analyzing", "rendering"];
export const ACTIVE_STATUSES = ["queued", ...RUNNER_STATUSES];
/** Au-delà de ce délai sans heartbeat, le runner est considéré comme disparu / hors ligne. */
export const RUNNER_OFFLINE_MS = 3 * 60 * 1000;
/** Nombre maximal de projets actifs en file (plusieurs campagnes peuvent être lancées en parallèle). */
export const MAX_ACTIVE_PROJECTS = 6;
/** Seuil qualité par défaut des campagnes : seuls les clips avec un score ≥ seuil sont retenus. */
export const DEFAULT_QUALITY_MIN = 90;
/** Heure UTC du passage quotidien de l'agent automatique (06:00 UTC ≈ 7 h à Paris). */
export const AUTOMATION_CRON_HOUR_UTC = 6;
