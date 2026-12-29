// État unifié du moteur de rendu, dérivé des réglages D1.
// Source unique pour triggerRunner, le watchdog, /api/status et /claim.

import { RUNNER_OFFLINE_MS } from "./constants";

export type EngineMode = "local" | "cloud";

export interface EngineState {
  /** Mode configuré : "local" dès que le moteur local (Mac) a été activé. */
  mode: EngineMode;
  localEnabled: boolean;
  /** Présence du moteur du mode courant (local et/ou cloud) : heartbeat de moins de 3 min. */
  runnerOnline: boolean;
  localOnline: boolean;
  cloudOnline: boolean;
  lastSeen: number | null;
  cloudLastSeen: number | null;
}

export function engineState(settings: Record<string, string>, now = Date.now()): EngineState {
  const parseSeen = (v: string | undefined): number | null => {
    const n = v ? Number(v) : null;
    return n != null && Number.isFinite(n) && n > 0 ? n : null;
  };
  const lastSeen = parseSeen(settings.runner_last_seen);
  const cloudLastSeen = parseSeen(settings.cloud_runner_last_seen);
  const localFresh = lastSeen != null && now - lastSeen < RUNNER_OFFLINE_MS;
  const cloudFresh = cloudLastSeen != null && now - cloudLastSeen < RUNNER_OFFLINE_MS;
  const localEnabled = settings.local_runner_enabled === "1";
  const runnerMode = settings.runner_mode === "local" ? "local" : "cloud";
  const localOnline = localEnabled && runnerMode === "local" && localFresh;
  // Le cloud (GitHub Actions) peut tourner en secours même quand le moteur local est configuré.
  const cloudOnline = localEnabled ? cloudFresh : cloudFresh || (runnerMode === "cloud" && localFresh);
  return {
    mode: localEnabled ? "local" : "cloud",
    localEnabled,
    localOnline,
    cloudOnline,
    runnerOnline: localEnabled ? localOnline || cloudOnline : cloudOnline,
    lastSeen,
    cloudLastSeen,
  };
}
