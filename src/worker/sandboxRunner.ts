// Moteur de rendu cloud : sandbox Vercel persistante (« clipio-render »).
//
// La sandbox contient l'environnement de rendu préparé une fois pour toutes (FFmpeg, Chrome
// headless + Remotion, faster-whisper + modèle, yt-dlp, deno, gh). Chaque déclenchement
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

export interface TriggerResult {
  ok: boolean;
  detail?: string;
  /** Moteur unique : le cloud (sandbox Vercel). */
  mode?: "cloud";
}

const ROOT = "/home/ubuntu";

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
      cd clip-and-go/runner && npm ci --no-audit --no-fund && npx remotion browser ensure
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
    `echo "=== run $(date -u +%FT%TZ) ===" >> ${ROOT}/worker.log`,
    `exec node runner/worker.mjs >> ${ROOT}/worker.log 2>&1`,
  ].join("\n");
}

function runnerEnv(env: Bindings): Record<string, string> {
  const token = env.GITHUB_DISPATCH_TOKEN || "";
  return {
    APP_URL: env.APP_URL || "https://clip-and-go.vercel.app",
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
    HOME: ROOT,
    PATH: `${ROOT}/.local/bin:${ROOT}/.deno/bin:/vercel/.local/bin:/vercel/.deno/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
  };
}

function sandboxName(env: Bindings): string {
  return env.RENDER_SANDBOX_NAME || SANDBOX_NAME;
}

/**
 * Réveille le moteur de rendu cloud (sandbox Vercel) : reprend la sandbox persistante,
 * met le code du runner à jour et lance le worker en arrière-plan.
 */
export async function triggerRunner(env: Bindings, opts: { force?: boolean } = {}): Promise<TriggerResult> {
  try {
    const settings = await getSettings(env);
    const now = nowMs();
    const engine = engineState(settings, now);
    if (!opts.force && engine.runnerOnline) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud déjà en cours." };
    }
    const last = Number(settings.sandbox_last_trigger || 0);
    if (!opts.force && last > 0 && now - last < TRIGGER_COOLDOWN_MS) {
      return { ok: true, mode: "cloud", detail: "Rendu cloud déjà lancé." };
    }
    // Verrou optimiste : évite deux créations simultanées de sandbox sur double clic.
    await setSetting(env, "sandbox_last_trigger", String(now));

    const sandbox = await Sandbox.getOrCreate({
      name: sandboxName(env),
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
      env: runnerEnv(env),
      detached: true,
    });
    try {
      await sandbox.extendTimeout(10 * 60 * 1000);
    } catch {
      // Session déjà prolongée au maximum : sans conséquence.
    }
    await setSetting(env, "sandbox_name", sandboxName(env));
    return { ok: true, mode: "cloud", detail: "Rendu lancé dans le cloud Vercel." };
  } catch (e) {
    return { ok: false, mode: "cloud", detail: `Sandbox Vercel : ${(e as Error).message || "erreur inconnue"}` };
  }
}

/** Stoppe la sandbox de rendu (snapshot automatique) — fin de file ou runner bloqué. */
export async function stopSandbox(env: Bindings, name?: string): Promise<boolean> {
  try {
    const sandbox = await Sandbox.get({ name: name || sandboxName(env) });
    await sandbox.stop();
    return true;
  } catch (e) {
    console.warn("stopSandbox", (e as Error).message);
    return false;
  }
}
