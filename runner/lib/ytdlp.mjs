// Options yt-dlp partagées (téléchargement de la source, analyse des références) :
// runtime JS deno, cookies optionnels YT_COOKIES (Netscape ou base64), proxy YT_PROXY ou
// proxy WARP du runner GitHub Actions (WARP_PROXY_URL, liens YouTube seulement), provider de
// PO tokens bgutil, et rotation de l'IP WARP quand YouTube la refuse (anti-robot).

import { existsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "./proc.mjs";
import { isYouTubeUrl } from "./youtube.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ytCookiesCache = { raw: "", file: "" };

/** Écrit le secret YT_COOKIES dans un fichier temporaire lisible par yt-dlp (vide si absent). */
export function ensureYtCookiesFile() {
  const raw = String(process.env.YT_COOKIES || "").trim();
  if (!raw) return "";
  if (ytCookiesCache.raw === raw && ytCookiesCache.file && existsSync(ytCookiesCache.file)) return ytCookiesCache.file;
  let text = raw;
  if (!text.includes("\t")) {
    try {
      const decoded = Buffer.from(text, "base64").toString("utf8");
      if (decoded.includes("\t")) text = decoded;
    } catch {
      // pas du base64 : on garde la valeur telle quelle
    }
  }
  const file = path.join(os.tmpdir(), "cg-yt-cookies.txt");
  writeFileSync(file, text.endsWith("\n") ? text : `${text}\n`, { mode: 0o600 });
  ytCookiesCache = { raw, file };
  return file;
}

/** Proxy à utiliser pour yt-dlp : YT_PROXY (secret) partout, sinon WARP pour YouTube seul. */
export function ytProxyFor(url = "") {
  const explicit = String(process.env.YT_PROXY || "").trim();
  if (explicit) return { proxy: explicit, source: "secret" };
  const warp = String(process.env.WARP_PROXY_URL || "").trim();
  if (warp && isYouTubeUrl(url)) return { proxy: warp, source: "warp" };
  return { proxy: "", source: "" };
}

/** Options yt-dlp communes : runtime JS (deno), cookies/proxy éventuels + provider PO token bgutil. */
export function ytdlpExtraArgs(url = "") {
  const args = ["--js-runtimes", "deno"];
  const cookies = ensureYtCookiesFile();
  if (cookies) args.push("--cookies", cookies);
  const { proxy } = ytProxyFor(url);
  if (proxy) args.push("--proxy", proxy);
  const bgutilHome =
    process.env.BGUTIL_SERVER_HOME || path.join(os.homedir(), "bgutil-ytdlp-pot-provider", "server");
  if (existsSync(path.join(bgutilHome, "build", "generate_once.js"))) {
    args.push("--extractor-args", `youtubepot-bgutilscript:server_home=${bgutilHome}`);
  }
  return args;
}

async function warpProxyIp(proxy) {
  const probe = await run(
    "curl",
    ["-s", "-m", "10", "-x", proxy, "https://www.cloudflare.com/cdn-cgi/trace"],
    { allowFail: true, timeoutMs: 15000 },
  ).catch(() => null);
  return String(probe?.stdout || "").match(/^ip=(.+)$/m)?.[1]?.trim() || "";
}

/**
 * IP de sortie WARP partagées : certaines reçoivent le contrôle anti-robot de YouTube.
 * Déconnecte/reconnecte WARP jusqu'à obtenir une IP différente de la précédente (3 essais).
 * Retourne la nouvelle IP, ou "" si aucune IP différente n'a été obtenue.
 */
export async function rotateWarpProxy(log = () => {}) {
  const explicit = String(process.env.YT_PROXY || "").trim();
  const proxy = String(process.env.WARP_PROXY_URL || "").trim();
  if (explicit || !proxy) return "";
  const previous = await warpProxyIp(proxy);
  log("yt-dlp : IP WARP refusée par YouTube, rotation du proxy WARP");
  for (let attempt = 0; attempt < 3; attempt++) {
    await run("warp-cli", ["--accept-tos", "disconnect"], { allowFail: true, timeoutMs: 15000 }).catch(() => null);
    await sleep(2500);
    await run("warp-cli", ["--accept-tos", "connect"], { allowFail: true, timeoutMs: 15000 }).catch(() => null);
    for (let i = 0; i < 15; i++) {
      const st = await run("warp-cli", ["--accept-tos", "status"], { allowFail: true, timeoutMs: 10000 }).catch(() => null);
      if (!/status update:\s*connected/i.test(`${st?.stdout || ""}\n${st?.stderr || ""}`)) {
        await sleep(1500);
        continue;
      }
      const ip = await warpProxyIp(proxy);
      if (ip && ip !== previous) {
        log(`yt-dlp : nouvelle IP WARP ${ip}`);
        return ip;
      }
      break; // reconnecté mais même IP : nouvelle tentative de rotation
    }
  }
  return "";
}
