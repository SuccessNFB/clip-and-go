// Constantes partagées du Worker : statuts de rendu et seuil de présence du runner.

/** Statuts d'un projet pris en charge par un runner (hors "uploading" et "queued"). */
export const RUNNER_STATUSES = ["claimed", "downloading", "transcribing", "analyzing", "rendering"];
export const ACTIVE_STATUSES = ["uploading", "queued", ...RUNNER_STATUSES];
/** Au-delà de ce délai sans heartbeat, le runner est considéré comme disparu / hors ligne. */
export const RUNNER_OFFLINE_MS = 3 * 60 * 1000;
