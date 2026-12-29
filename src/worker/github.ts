// Accès GitHub du Worker : réveil du workflow de rendu cloud (workflow_dispatch), lecture de
// l'état des runs, suppression de la release de clips d'un projet et utilitaires base64.
// Les données de campagne ne sont pas écrites dans le dépôt : elles vivent dans le stockage
// privé Cloudflare (D1 + KV).

import type { Bindings } from "./env";

export function githubRepo(env: Bindings): string {
  return env.GITHUB_REPO || "SuccessNFB/clip-and-go";
}

export function ghHeaders(env: Bindings, extra: Record<string, string> = {}): Record<string, string> {
  return {
    authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN || ""}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "clip-and-go-worker",
    ...extra,
  };
}

/**
 * Réveille le moteur de rendu cloud (workflow GitHub Actions).
 * Un run déjà en cours ou en attente n'est pas doublé (sauf force=true, utilisé par le
 * watchdog après sa propre vérification).
 */
export interface TriggerResult {
  ok: boolean;
  detail?: string;
  /** Moteur unique : le cloud (GitHub Actions). */
  mode?: "cloud";
}

export async function triggerRunner(env: Bindings, opts: { force?: boolean } = {}): Promise<TriggerResult> {
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return {
      ok: false,
      mode: "cloud",
      detail: "Jeton GitHub non configuré (GITHUB_DISPATCH_TOKEN) : le rendu cloud ne peut pas démarrer.",
    };
  }
  if (!opts.force) {
    const active = await workflowRunnerActive(env);
    if (active === true) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud déjà en cours." };
    }
  }
  const repo = githubRepo(env);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/render-worker.yml/dispatches`, {
      method: "POST",
      headers: ghHeaders(env, { "content-type": "application/json" }),
      body: JSON.stringify({ ref: "main" }),
    });
    if (res.ok || res.status === 204) {
      return { ok: true, mode: "cloud", detail: "Rendu lancé dans le cloud (GitHub Actions)." };
    }
    const txt = await res.text();
    return { ok: false, mode: "cloud", detail: `GitHub ${res.status}: ${txt.slice(0, 180)}` };
  } catch (e) {
    return { ok: false, mode: "cloud", detail: (e as Error).message };
  }
}

/**
 * Indique si un run du workflow de rendu est déjà en cours ou en attente côté GitHub.
 * true = run actif, false = aucun, null = état inconnu (jeton absent ou API en échec).
 */
export async function workflowRunnerActive(env: Bindings): Promise<boolean | null> {
  if (!env.GITHUB_DISPATCH_TOKEN) return null;
  try {
    const repo = githubRepo(env);
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/render-worker.yml/runs?per_page=5`,
      { headers: ghHeaders(env) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { workflow_runs?: { status?: string }[] };
    const active = new Set(["in_progress", "queued", "waiting", "pending", "requested"]);
    return (data.workflow_runs || []).some((r) => active.has(String(r.status || "")));
  } catch {
    return null;
  }
}

/**
 * Annule les runs actifs du workflow de rendu (runner bloqué qui garde son heartbeat).
 * Renvoie le nombre de runs annulés.
 */
export async function cancelActiveWorkflowRuns(
  env: Bindings,
): Promise<{ ok: boolean; cancelled: number; detail?: string }> {
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return { ok: false, cancelled: 0, detail: "Jeton GitHub non configuré (GITHUB_DISPATCH_TOKEN)." };
  }
  const repo = githubRepo(env);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/render-worker.yml/runs?per_page=10`, {
      headers: ghHeaders(env),
    });
    if (!res.ok) return { ok: false, cancelled: 0, detail: `GitHub ${res.status}` };
    const data = (await res.json()) as { workflow_runs?: { id?: number; status?: string }[] };
    const active = new Set(["in_progress", "queued", "waiting", "pending", "requested"]);
    let cancelled = 0;
    for (const run of data.workflow_runs || []) {
      if (!run.id || !active.has(String(run.status || ""))) continue;
      const cr = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${run.id}/cancel`, {
        method: "POST",
        headers: ghHeaders(env),
      });
      if (cr.ok || cr.status === 202) cancelled++;
    }
    return { ok: true, cancelled };
  } catch (e) {
    return { ok: false, cancelled: 0, detail: (e as Error).message };
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(out);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
