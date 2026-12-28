// État unifié du moteur de rendu, dérivé des réglages D1.
// Source unique pour triggerRunner, le watchdog, /api/status et /claim.

import { RUNNER_OFFLINE_MS } from "./constants";

export type EngineMode = "local" | "cloud";

export interface EngineState {
  /** Mode effectif : "local" dès que le moteur local (Mac) a été activé. */
  mode: EngineMode;
  localEnabled: boolean;
  /** Présence du moteur du mode courant (heartbeat de moins de 3 min). */
  runnerOnline: boolean;
  localOnline: boolean;
  cloudOnline: boolean;
  lastSeen: number | null;
}

export function engineState(settings: Record<string, string>, now = Date.now()): EngineState {
  const raw = settings.runner_last_seen ? Number(settings.runner_last_seen) : null;
  const lastSeen = raw != null && Number.isFinite(raw) && raw > 0 ? raw : null;
  const fresh = lastSeen != null && now - lastSeen < RUNNER_OFFLINE_MS;
  const localEnabled = settings.local_runner_enabled === "1";
  const runnerMode = settings.runner_mode === "local" ? "local" : "cloud";
  const localOnline = localEnabled && runnerMode === "local" && fresh;
  const cloudOnline = !localEnabled && runnerMode === "cloud" && fresh;
  return {
    mode: localEnabled ? "local" : "cloud",
    localEnabled,
    runnerOnline: localEnabled ? localOnline : cloudOnline,
    localOnline,
    cloudOnline,
    lastSeen,
  };
}
