// Moteur de rendu cloud. Voie principale : workflow GitHub Actions render-worker.yml (hors quota Vercel).
// Repli : sandbox Vercel persistante (« clipio-render »).
//
// La sandbox contient l'environnement de rendu préparé une fois pour toutes (FFmpeg, Chrome
// headless + HyperFrames/Remotion, faster-whisper + modèle, yt-dlp, deno, gh). Chaque déclenchement
// reprend la sandbox (snapshot restauré en ~1 s), met le code du runner à jour (git) puis
// lance runner/worker.mjs en arrière-plan. Le worker traite la file, envoie ses heartbeats,
// publie les clips en 4K sur les releases GitHub puis, en sortant, appelle /api/runner/sleep
// pour stopper la sandbox (snapshot) et remettre le heartbeat à zéro.

import { Sandbox } from "@vercel/sandbox";
import type { Bindings } from "./env";
import { engineState } from "./engine";
import { githubRepo } from "./github";
import { getSettings, setSetting } from "./settings";
import { nowMs } from "./util";

export const SANDBOX_NAME = "clipio-render";
/** Durée de vie d'une session sandbox (limite Hobby : 45 min) ; la sandbox est stoppée avant en fin de file. */
const SANDBOX_TIMEOUT_MS = 40 * 60 * 1000;
const TRIGGER_COOLDOWN_MS = 15_000;
/** Délai max de bootstrap complet d'une sandbox fraîche (workerLaunchScript attend 20 min). */
export const BOOTSTRAP_GRACE_MS = 22 * 60 * 1000;
/** Grâce après un dispatch GitHub Actions de relance : le temps que le run neuf démarre et pinge. */
export const GITHUB_DISPATCH_GRACE_MS = 5 * 60 * 1000;

export interface TriggerResult {
  ok: boolean;
  detail?: string;
  /** Moteur unique : le cloud (sandbox Vercel). */
  mode?: "cloud";
  /** Nom de la sandbox réellement utilisée pour ce déclenchement. */
  sandboxName?: string;
  /** Vrai si la sandbox vient d'être créée de zéro (sans snapshot). */
  fresh?: boolean;
  /** Vrai si le rendu a été dispatché sur GitHub Actions (aucune sandbox Vercel créée). */
  github?: boolean;
}

const ROOT = "/home/ubuntu";
const MAX_SANDBOX_NAME = 32;

/** Nom de base configuré (RENDER_SANDBOX_NAME ou « clipio-render »). */
export function sandboxBaseName(env: Bindings): string {
  const raw = (env.RENDER_SANDBOX_NAME || SANDBOX_NAME).toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return /^[a-z_]/.test(raw) ? raw : `s-${raw}`;
}

/** Nom de la sandbox active : la dernière créée (rotation après blocage anti-robot) ou le nom configuré. */
export function activeSandboxName(env: Bindings, settings: Record<string, string> = {}): string {
  const saved = String(settings.sandbox_name || "").trim();
  return saved || sandboxBaseName(env);
}

/** Nouveau nom unique (≤ 32 caractères, minuscules/chiffres/tirets) pour une sandbox fraîche. */
function freshSandboxName(base: string): string {
  const suffix = `-f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`;
  const room = Math.max(1, MAX_SANDBOX_NAME - suffix.length);
  const prefix = base.slice(0, room).replace(/-+$/, "") || "clipio";
  return `${prefix}${suffix}`.slice(0, MAX_SANDBOX_NAME);
}

function bootstrapScript(env: Bindings): string {
  const repo = githubRepo(env);
  return [
    "set -e",
    "export DEBIAN_FRONTEND=noninteractive",
    `rm -f ${ROOT}/BOOTSTRAP_OK ${ROOT}/BOOTSTRAP_FAILED`,
    `trap 'touch ${ROOT}/BOOTSTRAP_FAILED' ERR`,
    "apt-get update -qq",
    "apt-get install -y -qq ffmpeg gh fonts-dejavu-core libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2t64 libpango-1.0-0 libcairo2 libatspi2.0-0 libxshmfence1 || true",
    `mkdir -p ${ROOT} && chown ubuntu:ubuntu ${ROOT}`,
    `runuser -u ubuntu -- env HOME=${ROOT} bash -lc 'set -e
      cd ${ROOT}
      rm -rf clip-and-go
      git clone --depth 1 https://github.com/${repo}.git clip-and-go
      cd clip-and-go/runner && npm ci --no-audit --no-fund && npx --no-install hyperframes browser ensure && npx remotion browser ensure
      uv venv --python 3.12 ${ROOT}/whisper-env
      uv pip install --python ${ROOT}/whisper-env/bin/python faster-whisper
      ${ROOT}/whisper-env/bin/python -c "from faster_whisper import WhisperModel; WhisperModel(\\"small\\", device=\\"cpu\\", compute_type=\\"int8\\", download_root=\\"${ROOT}/whisper-models\\")"
      if [ -f ../scripts/sandbox-ytdlp-setup.sh ]; then bash ../scripts/sandbox-ytdlp-setup.sh; else uv tool install yt-dlp; fi
      curl -fsSL https://deno.land/install.sh | sh -s -- -y
    '`,
    `touch ${ROOT}/BOOTSTRAP_OK`,
  ].join("\n");
}

function workerLaunchScript(env: Bindings): string {
  const gating = [
    `for i in $(seq 1 240); do`,
    `  [ -f ${ROOT}/BOOTSTRAP_OK ] && break`,
    `  [ -f ${ROOT}/BOOTSTRAP_FAILED ] && { echo "bootstrap en échec" >> ${ROOT}/worker.log; exit 1; }`,
    "  sleep 5",
    "done",
    `[ -f ${ROOT}/BOOTSTRAP_OK ] || { echo "bootstrap non terminé" >> ${ROOT}/worker.log; exit 1; }`,
  ].join("\n");
  return [
    "set -e",
    gating,
    `cd ${ROOT}/clip-and-go`,
    "git fetch --depth 1 origin main >/dev/null 2>&1 && git reset --hard origin/main >/dev/null 2>&1 || true",
    // Sandbox déjà créée avant la mise à niveau yt-dlp + PO tokens (sans cookies) : installation unique.
    `if [ -f scripts/sandbox-ytdlp-setup.sh ] && [ ! -f ${ROOT}/YTDLP_SETUP_OK ]; then`,
    `  if [ "$(id -u)" = "0" ]; then runuser -u ubuntu -- env HOME=${ROOT} PATH="$PATH" bash scripts/sandbox-ytdlp-setup.sh >> ${ROOT}/worker.log 2>&1 || true; else HOME=${ROOT} bash scripts/sandbox-ytdlp-setup.sh >> ${ROOT}/worker.log 2>&1 || true; fi`,
    `fi`,
    `if [ ! -f ${ROOT}/HF_BROWSER_OK ]; then`,
    `  if [ "$(id -u)" = "0" ]; then runuser -u ubuntu -- env HOME=${ROOT} bash -lc 'cd ${ROOT}/clip-and-go/runner && npx --no-install hyperframes browser ensure' >> ${ROOT}/worker.log 2>&1 && touch ${ROOT}/HF_BROWSER_OK || true; else (cd ${ROOT}/clip-and-go/runner && HOME=${ROOT} npx --no-install hyperframes browser ensure >> ${ROOT}/worker.log 2>&1 && touch ${ROOT}/HF_BROWSER_OK) || true; fi`,
    `fi`,
    `echo "=== run $(date -u +%FT%TZ) ===" >> ${ROOT}/worker.log`,
    // Un seul worker par sandbox : un déclenchement concurrent (watchdog, double clic) sort sans effet.
    `if command -v flock >/dev/null 2>&1; then`,
    `  exec flock -n ${ROOT}/worker.lock node runner/worker.mjs >> ${ROOT}/worker.log 2>&1`,
    `else`,
    `  exec node runner/worker.mjs >> ${ROOT}/worker.log 2>&1`,
    `fi`,
  ].join("\n");
}

function runnerEnv(env: Bindings, sandboxName: string): Record<string, string> {
  const token = env.GITHUB_DISPATCH_TOKEN || "";
  return {
    APP_URL: env.APP_URL || "https://clip-and-go.fagebisson-nollan.workers.dev",
    RUNNER_SANDBOX_NAME: sandboxName,
    RUNNER_SECRET: env.RUNNER_SECRET || "",
    GITHUB_REPO: githubRepo(env),
    GITHUB_DISPATCH_TOKEN: token,
    GH_TOKEN: token,
    GITHUB_TOKEN: token,
    WHISPER_LOCAL_ONLY: "1",
    STOP_ON_EXIT: "1",
    WHISPER_PY: `${ROOT}/whisper-env/bin/python`,
    WHISPER_MODEL: "small",
    WHISPER_CACHE: `${ROOT}/whisper-models`,
    MAX_RUN_SECONDS: "2100",
    IDLE_EXIT_SECONDS: "30",
    REMOTION_CONCURRENCY: "4",
    REMOTION_SCALE: "1",
    HYPERFRAMES_QUALITY: "delivery",
    HOME: ROOT,
    PATH: `${ROOT}/.local/bin:${ROOT}/.deno/bin:/vercel/.local/bin:/vercel/.deno/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
  };
}

/**
 * Réveille le moteur de rendu cloud (sandbox Vercel) : reprend la sandbox active,
 * met le code du runner à jour et lance le worker en arrière-plan.
 * Avec `fresh`, crée une sandbox neuve sous un nouveau nom (sans snapshot).
 */

async function dispatchGithubWorkflow(env: Bindings): Promise<{ ok: boolean; detail: string }> {
  const token = env.GITHUB_DISPATCH_TOKEN || "";
  if (!token) return { ok: false, detail: "Jeton GitHub manquant." };
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "clip-and-go-worker",
    "content-type": "application/json",
  };
  try {
    // Un run est déjà EN ATTENTE : inutile d'en dispatcher un autre (GitHub remplace le run en
    // attente par le nouveau, et le rendu ne démarre jamais). Un run « in_progress » ne bloque
    // pas : GitHub met le nouveau run en file derrière lui (relance anti-robot, projet suivant).
    const activeRes = await fetch(
      `https://api.github.com/repos/${githubRepo(env)}/actions/workflows/render-worker.yml/runs?per_page=10`,
      { headers },
    );
    if (activeRes.ok) {
      const data = (await activeRes.json().catch(() => null)) as { workflow_runs?: { status?: string; conclusion?: string | null }[] } | null;
      const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
      const waiting = runs.some(
        (r) => !r?.conclusion && ["queued", "pending", "waiting", "requested"].includes(String(r?.status || "")),
      );
      if (waiting) return { ok: true, detail: "Rendu cloud déjà en file (GitHub Actions)." };
    }
    const res = await fetch(`https://api.github.com/repos/${githubRepo(env)}/actions/workflows/render-worker.yml/dispatches`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ref: "main" }),
    });
    if (res.ok) return { ok: true, detail: "Rendu lancé dans le cloud GitHub Actions." };
    const text = (await res.text().catch(() => "")).slice(0, 140);
    return { ok: false, detail: `GitHub Actions : ${res.status}${text ? ` ${text}` : ""}` };
  } catch (e) {
    return { ok: false, detail: `GitHub Actions injoignable : ${(e as Error).message || "erreur inconnue"}` };
  }
}

export async function triggerRunner(env: Bindings, opts: { force?: boolean; fresh?: boolean } = {}): Promise<TriggerResult> {
  try {
    const settings = await getSettings(env);
    const now = nowMs();
    const engine = engineState(settings, now);
    if (!opts.force && !opts.fresh && engine.runnerOnline) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud déjà en cours." };
    }
    const last = Number(settings.sandbox_last_trigger || 0);
    if (!opts.force && !opts.fresh && last > 0 && now - last < TRIGGER_COOLDOWN_MS) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud déjà lancé." };
    }
    // GitHub Actions d'abord : pas de quota Vercel Sandbox.
    const dispatched = await dispatchGithubWorkflow(env);
    if (dispatched.ok) {
      // Le run GitHub Actions est neuf à chaque dispatch : inutile de faire tourner le nom de
      // sandbox Vercel (il ne sert qu'au repli). Le produit n'utilise qu'un seul moteur à la fois.
      const ghName = activeSandboxName(env, settings);
      await setSetting(env, "sandbox_last_trigger", String(now)).catch(() => undefined);
      return {
        ok: true,
        mode: "cloud",
        detail: opts.fresh ? "Nouveau run cloud demandé (GitHub Actions)." : dispatched.detail,
        sandboxName: ghName,
        fresh: Boolean(opts.fresh),
        github: true,
      };
    }
    const targetName = opts.fresh ? freshSandboxName(activeSandboxName(env, settings)) : activeSandboxName(env, settings);
    // Verrou optimiste : évite deux créations simultanées de sandbox sur double clic.
    await setSetting(env, "sandbox_last_trigger", String(now));

    const sandbox = await Sandbox.getOrCreate({
      name: targetName,
      timeout: SANDBOX_TIMEOUT_MS,
      resources: { vcpus: 4 },
      onCreate: async (sb) => {
        await sb
          .runCommand({ cmd: "bash", args: ["-c", bootstrapScript(env)], detached: true, sudo: true })
          .catch((e) => console.error("sandbox bootstrap", e));
      },
    });
    await sandbox.runCommand({
      cmd: "bash",
      args: ["-c", workerLaunchScript(env)],
      cwd: ROOT,
      env: runnerEnv(env, targetName),
      detached: true,
    });
    try {
      await sandbox.extendTimeout(10 * 60 * 1000);
    } catch {
      // Session déjà prolongée au maximum : sans conséquence.
    }
    await setSetting(env, "sandbox_name", targetName);
    return {
      ok: true,
      mode: "cloud",
      detail: opts.fresh ? "Rendu relancé dans une sandbox fraîche." : "Rendu lancé dans le cloud Vercel.",
      sandboxName: targetName,
      fresh: Boolean(opts.fresh),
    };
  } catch (e) {
    return { ok: false, mode: "cloud", detail: `Sandbox Vercel : ${(e as Error).message || "erreur inconnue"}` };
  }
}

/** Stoppe la sandbox de rendu active (snapshot automatique) — fin de file ou runner bloqué. */
export async function stopSandbox(env: Bindings, name?: string): Promise<boolean> {
  try {
    const target = name || activeSandboxName(env, await getSettings(env));
    const sandbox = await Sandbox.get({ name: target });
    await sandbox.stop();
    return true;
  } catch (e) {
    console.warn("stopSandbox", (e as Error).message);
    return false;
  }
}

/** Supprime définitivement une sandbox et ses snapshots orphelins (sans snapshot de sortie). */
export async function deleteSandbox(env: Bindings, name?: string): Promise<boolean> {
  try {
    const target = name || activeSandboxName(env, await getSettings(env));
    const sandbox = await Sandbox.get({ name: target });
    await sandbox.delete({ deleteOrphanSnapshots: true });
    return true;
  } catch (e) {
    const status = (e as { response?: { status?: number } }).response?.status;
    // Sandbox déjà absente : le nom est libre pour une création fraîche.
    if (status === 404) return true;
    console.warn("deleteSandbox", name || "", (e as Error).message);
    return false;
  }
}

export interface FreshSandboxResult extends TriggerResult {
  previousName?: string;
  deletedOld?: boolean;
}

/**
 * Remplace la sandbox active par une sandbox fraîche (sans snapshot) : nouveau nom,
 * bootstrap complet, worker relancé, puis suppression de l'ancienne sandbox.
 * Utilisé après un blocage anti-robot YouTube pour repartir d'une IP/empreinte propre.
 */
export async function restartInFreshSandbox(env: Bindings): Promise<FreshSandboxResult> {
  let previousName = sandboxBaseName(env);
  try {
    const settings = await getSettings(env);
    previousName = activeSandboxName(env, settings);
    const res = await triggerRunner(env, { force: true, fresh: true });
    if (!res.ok) return { ...res, previousName };
    if (res.github) {
      // GitHub Actions : le run précédent s'arrête de lui-même (handoff), un run neuf démarre
      // avec une IP et un cache propres. Aucune sandbox Vercel à créer, supprimer ou attendre
      // 22 minutes : simple grâce anti-double-dispatch pour le watchdog.
      await setSetting(env, "cloud_runner_last_seen", "0").catch(() => undefined);
      await setSetting(env, "sandbox_boot_until", String(nowMs() + GITHUB_DISPATCH_GRACE_MS)).catch(() => undefined);
      await setSetting(env, "fresh_mode", "github").catch(() => undefined);
      return { ...res, previousName, deletedOld: false };
    }
    // Repli Vercel Sandbox : bootstrap complet, le watchdog attend au lieu de relancer/arrêter.
    await setSetting(env, "cloud_runner_last_seen", "0").catch(() => undefined);
    await setSetting(env, "sandbox_boot_until", String(nowMs() + BOOTSTRAP_GRACE_MS)).catch(() => undefined);
    await setSetting(env, "fresh_mode", "vercel").catch(() => undefined);
    let deletedOld = false;
    if (previousName && previousName !== res.sandboxName) {
      deletedOld = await deleteSandbox(env, previousName);
    }
    return { ...res, previousName, deletedOld };
  } catch (e) {
    return {
      ok: false,
      mode: "cloud",
      detail: `Sandbox Vercel : ${(e as Error).message || "erreur inconnue"}`,
      previousName,
    };
  }
}
