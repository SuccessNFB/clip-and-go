// État unifié du moteur de rendu : le rendu tourne dans la sandbox Vercel persistante (sandboxRunner.ts).
// Source unique pour triggerRunner, le watchdog, /api/status et /claim.

import { RUNNER_OFFLINE_MS } from "./constants";

export type EngineMode = "cloud";

export interface EngineState {
  /** Mode unique : rendu dans le cloud (GitHub Actions). */
  mode: EngineMode;
  /** Run cloud (GitHub Actions) joignable dans les 3 dernières minutes. */
  runnerOnline: boolean;
  cloudOnline: boolean;
  lastSeen: number | null;
}

export function engineState(settings: Record<string, string>, now = Date.now()): EngineState {
  const raw = settings.cloud_runner_last_seen;
  const n = raw ? Number(raw) : NaN;
  const lastSeen = Number.isFinite(n) && n > 0 ? n : null;
  const cloudOnline = lastSeen != null && now - lastSeen < RUNNER_OFFLINE_MS;
  return {
    mode: "cloud",
    runnerOnline: cloudOnline,
    cloudOnline,
    lastSeen,
  };
}
