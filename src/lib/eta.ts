/** Estimation simple de la durée d'un rendu (affichée dans la session). */

export interface EtaEstimate {
  /** Durée totale estimée une fois le moteur lancé (secondes). */
  totalSec: number;
  /** Temps restant estimé (secondes) ; null tant que le projet est en file d'attente. */
  remainingSec: number | null;
}

/** ~3 min par talk (transcription Whisper, analyse et rendu des clips) ; à défaut ~1,5 × la durée source. */
export function estimateDuration(input: {
  status: string;
  progress: number;
  rawVideos?: number | null;
  durationSec?: number | null;
}): EtaEstimate | null {
  if (input.status === "done" || input.status === "error") return null;
  const talks = Math.max(0, Math.round(Number(input.rawVideos) || 0));
  const sourceSec = Math.max(0, Number(input.durationSec) || 0);
  const totalSec = talks > 0 ? talks * 180 : sourceSec > 0 ? Math.max(180, Math.round(sourceSec * 1.5)) : 300;
  if (input.status === "queued" || !["claimed", "downloading", "transcribing", "analyzing", "rendering"].includes(input.status)) {
    return { totalSec, remainingSec: null };
  }
  const pct = Math.min(99, Math.max(0, Number(input.progress) || 0));
  const remainingSec = Math.max(30, Math.round((totalSec * (100 - pct)) / 100));
  return { totalSec, remainingSec };
}

/** Formate une durée en français court : « 45 min », « 1 h 05 », « 2 h ». */
export function formatEta(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return "< 1 min";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem >= 5 ? `${h} h ${String(rem).padStart(2, "0")}` : `${h} h`;
}
