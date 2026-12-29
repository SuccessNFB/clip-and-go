#!/usr/bin/env node
// Agent local CLIP & GO — rend les clips sur votre Mac, sans GitHub Actions.
//
// - Charge .runner-local.env (secret local dédié, URL du Worker, dépôt GitHub).
// - Lance la même boucle de rendu que runner/worker.mjs en mode "local" (veille permanente,
//   heartbeat toutes les 45 s, claim toutes les 7 s).
// - Sert un petit serveur de contrôle sur 127.0.0.1:4389 :
//     GET  /health  → état du moteur (outils, projet en cours)
//     POST /render  → réveille immédiatement la boucle (bouton « Rendre maintenant »)
//   CORS limité au studio (prod + dev local), compatible requêtes réseau privées (PNA).
// - Les clips sont publiés dans les GitHub Releases publiques via la connexion `gh` du Mac.

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = process.env.RUNNER_LOCAL_CONFIG || path.join(ROOT, ".runner-local.env");
const DEFAULT_APP_URL = "https://clip-and-go.fagebisson-nollan.workers.dev";

function log(...args) {
  console.log(`[${new Date().toISOString()}] [local-agent]`, ...args);
}

function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function addPathDir(dir) {
  if (!dir || !fs.existsSync(dir)) return;
  const parts = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  if (!parts.includes(dir)) process.env.PATH = [dir, ...parts].join(path.delimiter);
}

/** Complète le PATH (lancement par LaunchAgent ou double-clic : PATH minimal). */
function setupPath() {
  addPathDir(path.dirname(process.execPath));
  const home = os.homedir();
  for (const dir of [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
    path.join(home, ".local/bin"),
  ]) {
    addPathDir(dir);
  }
  // yt-dlp / whisperx installés avec pip --user (LaunchAgent : PATH minimal au démarrage).
  try {
    const pyBase = path.join(home, "Library/Python");
    for (const version of fs.readdirSync(pyBase)) {
      addPathDir(path.join(pyBase, version, "bin"));
    }
  } catch {
    // ignore
  }
  // ffmpeg/ffprobe fournis par le runtime Freebuff (pas d'installation Homebrew nécessaire).
  const ffBase = path.join(os.homedir(), ".config/freebuff-desktop/runtimes/ffmpeg");
  try {
    if (fs.existsSync(ffBase)) {
      for (const version of fs.readdirSync(ffBase).sort().reverse()) {
        for (const arch of ["darwin-arm64", "darwin-x64"]) {
          addPathDir(path.join(ffBase, version, arch));
        }
      }
    }
  } catch {
    // ignore
  }
}

function findTool(name) {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return null;
}

let remotionAvailable = false;
async function probeTools() {
  if (!remotionAvailable) {
    try {
      const remotion = await import("./lib/remotion.mjs");
      remotionAvailable = Boolean(await Promise.resolve(remotion.isRemotionAvailable()));
    } catch {
      remotionAvailable = false;
    }
  }
  return {
    ffmpeg: Boolean(findTool("ffmpeg")),
    ffprobe: Boolean(findTool("ffprobe")),
    gh: Boolean(findTool("gh")),
    remotion: remotionAvailable,
    whisperx: Boolean(findTool("whisperx")),
    ytDlp: Boolean(findTool("yt-dlp")),
  };
}

async function main() {
  setupPath();

  // Priorité aux variables d'environnement, puis au fichier .runner-local.env.
  const fileEnv = loadEnvFile(ENV_FILE);
  for (const [key, value] of Object.entries(fileEnv)) {
    if (process.env[key] === undefined || process.env[key] === "") process.env[key] = value;
  }
  if (!process.env.APP_URL) process.env.APP_URL = DEFAULT_APP_URL;
  if (!process.env.GITHUB_REPO) process.env.GITHUB_REPO = "SuccessNFB/clip-and-go";
  process.env.RUNNER_MODE = "local";
  const port = Number(process.env.LOCAL_RUNNER_PORT || 4389);
  const appUrl = process.env.APP_URL.replace(/\/+$/, "");

  if (!process.env.RUNNER_SECRET) {
    console.error(
      "Configuration manquante : lancez d'abord « bash scripts/setup-local-runner.sh » (crée .runner-local.env).",
    );
    process.exit(1);
  }

  const origins = new Set(["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173"]);
  try {
    origins.add(new URL(appUrl).origin);
  } catch {
    // URL invalide : le Worker répondra une erreur explicite.
  }
  for (const extra of String(process.env.LOCAL_RUNNER_EXTRA_ORIGINS || "").split(",")) {
    const o = extra.trim();
    if (o) origins.add(o);
  }

  const { startWorker, wakeWorker, getWorkerState } = await import("./worker.mjs");
  const tools = await probeTools();
  log(`mode local — app=${appUrl} port=${port} node=${process.version}`);
  log(
    `outils : ffmpeg=${tools.ffmpeg ? "ok" : "absent"} ffprobe=${tools.ffprobe ? "ok" : "absent"} gh=${tools.gh ? "ok" : "absent"} ` +
      `remotion=${tools.remotion ? "ok" : "absent"} whisperx=${tools.whisperx ? "ok" : "absent (repli Workers AI)"} yt-dlp=${tools.ytDlp ? "ok" : "absent"}`,
  );
  if (!tools.ffmpeg || !tools.ffprobe) log("ATTENTION : ffmpeg/ffprobe introuvables — le rendu échouera.");
  if (!tools.gh) log("ATTENTION : gh introuvable ou non connecté — la publication des clips échouera.");
  if (!tools.ytDlp) log("Info : yt-dlp absent — les imports par lien échoueront (uploads et campagnes OK).");

  const startedAt = Date.now();
  const allowed = origins;
  const server = http.createServer(async (req, res) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (origin && allowed.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "content-type");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    const send = (code, payload) => {
      const body = JSON.stringify(payload);
      res.writeHead(code, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(body),
      });
      res.end(body);
    };
    const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    if (req.method === "OPTIONS") {
      if (!origin || allowed.has(origin)) {
        res.writeHead(204);
        res.end();
      } else {
        send(403, { ok: false, error: "Origine non autorisée." });
      }
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      const st = getWorkerState();
      send(200, {
        ok: true,
        app: "clip-go-local-runner",
        version: 1,
        mode: "local",
        port,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
        busy: Boolean(st.activeProject),
        activeProject: st.activeProject || null,
        processed: Number(st.processed || 0),
        startedAt,
        workerConnected: st.lastPingOk !== false,
        lastPingAt: st.lastPingAt || null,
        lastError: String(st.lastError || "").slice(0, 200),
        tools: await probeTools(),
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/render") {
      if (origin && !allowed.has(origin)) {
        send(403, { ok: false, error: "Origine non autorisée." });
        return;
      }
      req.resume();
      wakeWorker();
      const st = getWorkerState();
      send(200, {
        ok: true,
        message: "Rendu demandé : le moteur local prend le projet en file.",
        busy: Boolean(st.activeProject),
        activeProject: st.activeProject || null,
      });
      log("réveil demandé par le studio");
      return;
    }
    send(404, { ok: false, error: "Route inconnue." });
  });

  // Écouter d'abord : une seconde instance s'arrête proprement sans jamais réclamer de projet.
  const listenError = await new Promise((resolve) => {
    server.once("error", (err) => resolve(err));
    server.listen(port, "127.0.0.1", () => resolve(null));
  });
  if (listenError) {
    if (listenError.code === "EADDRINUSE") {
      log(`port ${port} déjà utilisé : un moteur local tourne probablement déjà.`);
      process.exit(0);
    }
    console.error("Erreur du serveur de contrôle :", listenError);
    process.exit(1);
  }
  server.on("error", (err) => log("erreur du serveur de contrôle", err?.message || err));
  log(`serveur de contrôle prêt : http://127.0.0.1:${port}/health`);

  const shutdown = (sig) => {
    log(`arrêt demandé (${sig})`);
    try {
      server.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  startWorker().catch((err) => {
    console.error("fatal moteur local", err);
    process.exit(1);
  });
}

main().catch((err) => {
  console.error("fatal agent local", err);
  process.exit(1);
});
