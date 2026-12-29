// Accès GitHub du Worker : réveil du workflow de rendu (workflow_dispatch), lecture de l'état
// des runs, suppression de la release de clips d'un projet et utilitaires base64.
// Les données de campagne ne sont pas écrites dans le dépôt : elles vivent dans le stockage
// privé Cloudflare (D1 + KV).

import type { Bindings } from "./env";
import { engineState, type EngineMode } from "./engine";
import { getSettings } from "./settings";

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
 * Réveille le moteur de rendu.
 * - Moteur local (Mac) en ligne : rendu sur le Mac, sans GitHub Actions.
 * - Moteur local configuré mais arrêté (Mac éteint, en déplacement) : secours automatique par le
 *   cloud (workflow_dispatch GitHub Actions) si un jeton GitHub est configuré.
 * - Moteur cloud : workflow_dispatch sur le workflow GitHub Actions de rendu.
 */
export interface TriggerResult {
  ok: boolean;
  detail?: string;
  /** Moteur visé : "local" (Mac, prioritaire) ou "cloud" (GitHub Actions, secours). */
  mode?: EngineMode;
}

export async function triggerRunner(env: Bindings): Promise<TriggerResult> {
  const engine = engineState(await getSettings(env));
  if (engine.localEnabled && engine.localOnline) {
    return { ok: true, mode: "local", detail: "Moteur local actif : rendu sur votre Mac." };
  }
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return {
      ok: false,
      mode: engine.localEnabled ? "local" : "cloud",
      detail: engine.localEnabled
        ? "Moteur local arrêté et jeton GitHub non configuré : lancez « CLIP & GO Moteur local » sur votre Mac."
        : "Jeton GitHub non configuré : le moteur local (Mac) prend le relais s'il est lancé.",
    };
  }
  const repo = githubRepo(env);
  const fallback = engine.localEnabled;
  const already = { ok: true, mode: "cloud" as const, detail: fallback ? "Moteur local arrêté : rendu cloud déjà en cours." : "Rendu cloud déjà en cours." };
  // Secours cloud : un run tourne déjà (heartbeat cloud récent) → inutile d'en lancer un second.
  if (fallback && engine.cloudOnline) return already;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/render-worker.yml/dispatches`, {
      method: "POST",
      headers: ghHeaders(env, { "content-type": "application/json" }),
      body: JSON.stringify({ ref: "main" }),
    });
    if (res.ok || res.status === 204) {
      return {
        ok: true,
        mode: "cloud",
        detail: fallback ? "Moteur local arrêté : rendu dans le cloud (GitHub Actions)." : undefined,
      };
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
