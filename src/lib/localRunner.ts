// Sonde et réveil du moteur local CLIP & GO (agent sur le Mac de l'utilisateur).
// Le serveur de contrôle écoute uniquement sur 127.0.0.1:4389 ; en cas d'échec (moteur
// arrêté, navigateur distant, blocage réseau privé), l'appelant retombe sur le Worker.

export interface LocalRunnerHealth {
  ok: boolean;
  app?: string;
  busy?: boolean;
  activeProject?: string | null;
  processed?: number;
  startedAt?: number;
  workerConnected?: boolean;
  lastPingAt?: number | null;
  lastError?: string;
  tools?: Record<string, boolean>;
}

const DEFAULT_URL = "http://127.0.0.1:4389";

export function localRunnerUrl(): string {
  const fromEnv = (import.meta.env.VITE_LOCAL_RUNNER_URL as string | undefined) || "";
  return (fromEnv || DEFAULT_URL).replace(/\/+$/, "");
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, mode: "cors", credentials: "omit", cache: "no-store" });
  } finally {
    window.clearTimeout(timer);
  }
}

/** Interroge GET /health. Renvoie null si le moteur local n'est pas joignable. */
export async function probeLocalRunner(timeoutMs = 1500): Promise<LocalRunnerHealth | null> {
  try {
    const res = await fetchWithTimeout(`${localRunnerUrl()}/health`, { method: "GET" }, timeoutMs);
    if (!res.ok) return null;
    const data = (await res.json()) as LocalRunnerHealth;
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}

/** Demande un rendu immédiat (POST /render). Renvoie true si le moteur local a répondu. */
export async function wakeLocalRunner(timeoutMs = 2000): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `${localRunnerUrl()}/render`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      timeoutMs,
    );
    return res.ok;
  } catch {
    return false;
  }
}
