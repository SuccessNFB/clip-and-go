// Vérification du blocage anti-robot YouTube :
// - détection des messages yt-dlp (YouTube uniquement, pas l'âge/une autre plateforme) ;
// - downloadUrl() lève YouTubeAntiBotError après avoir tenté les clients yt-dlp ;
// - processJob()/processCampaignJob() demandent une sandbox fraîche au lieu de signaler un échec ;
// - plafond atteint ou relance impossible → message final clair, sans redémarrage manuel demandé.
// Lancement : npm run test:antibot
import http from "node:http";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { isYouTubeAntiBotError, isYouTubeUrl } from "../runner/lib/youtube.mjs";

const failures = [];
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL  ${name} — ${e.message}`);
  }
}

const dir = await mkdtemp(path.join(tmpdir(), "cg-antibot-"));
const binDir = path.join(dir, "bin");
const fakeYtDlp = path.join(binDir, "yt-dlp");
await mkdir(binDir, { recursive: true });
await writeFile(
  fakeYtDlp,
  `#!/bin/sh
if [ -n "$FAKE_YTDLP_ARGS" ]; then
  printf '%s ' "$@" >> "$FAKE_YTDLP_ARGS"
  printf '\\n' >> "$FAKE_YTDLP_ARGS"
fi
if [ "$1" = "--list-impersonate-targets" ]; then
  exit 0
fi
if [ -n "$FAKE_YTDLP_FATAL_FILE" ]; then
  if [ -f "$FAKE_YTDLP_FATAL_FILE" ]; then
    printf '%s\\n' 'ERROR: [youtube] dQw4w9WgXcQ: Video unavailable' >&2
    exit 1
  fi
  touch "$FAKE_YTDLP_FATAL_FILE"
fi
printf '%s\\n' 'ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.' >&2
exit 1
`,
);
await chmod(fakeYtDlp, 0o755);
// Faux warp-cli et curl : simulent la rotation du proxy WARP du runner GitHub Actions.
const fakeWarpCli = path.join(binDir, "warp-cli");
await writeFile(
  fakeWarpCli,
  `#!/bin/sh
if [ -n "$FAKE_WARP_LOG" ]; then
  printf '%s\\n' "$*" >> "$FAKE_WARP_LOG"
fi
case "$*" in
  *status*) echo "Status update: Connected";;
esac
exit 0
`,
);
await chmod(fakeWarpCli, 0o755);
const fakeCurl = path.join(binDir, "curl");
await writeFile(
  fakeCurl,
  `#!/bin/sh
if [ -n "$FAKE_CURL_FIXED_IP" ]; then
  printf 'ip=198.51.100.9\\ncolo=TST\\n'
  exit 0
fi
N=0
if [ -n "$FAKE_CURL_COUNT" ]; then
  if [ -f "$FAKE_CURL_COUNT" ]; then N=$(cat "$FAKE_CURL_COUNT"); fi
  N=$((N + 1))
  echo "$N" > "$FAKE_CURL_COUNT"
fi
printf 'ip=203.0.113.%s\\ncolo=TST\\n' "\${N}"
exit 0
`,
);
await chmod(fakeCurl, 0o755);

// Serveur local simulant l'API du Worker (progress, anti-bot, fail, brief de campagne).
const calls = [];
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  let raw = "";
  for await (const chunk of req) raw += chunk;
  let body = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }
  calls.push({ method: req.method, path: u.pathname, body });
  const send = (data, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const anti = u.pathname.match(/^\/api\/runner\/projects\/([^/]+)\/anti-bot$/);
  if (anti) {
    const id = anti[1];
    if (id === "p2") return send({ ok: true, accepted: false, reason: "exhausted" });
    if (id === "p4") return send({ ok: true, accepted: false, reason: "sandbox-failed", error: "panne simulée" });
    if (id === "p5") return send({ ok: true, accepted: false, reason: "not-active" });
    return send({ ok: true, accepted: true, relaunch: 1, maxRelaunches: 2, sandbox: `clipio-render-fresh-${id}` });
  }
  if (u.pathname === "/api/runner/campaigns/c1/brief") return send({ brief: { name: "Test", slug: "test" } });
  if (u.pathname === "/api/runner/campaigns/c1/files") return send({ files: [] });
  if (u.pathname.endsWith("/progress") || u.pathname.endsWith("/fail")) return send({ ok: true });
  return send({ ok: true });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

process.env.APP_URL = `http://127.0.0.1:${port}`;
process.env.RUNNER_SECRET = "test-secret";
process.env.RUNNER_SANDBOX_NAME = "clipio-render-test";
process.env.STOP_ON_EXIT = "0";
process.env.PATH = `${binDir}:${process.env.PATH || ""}`;
const worker = await import(pathToFileURL(path.resolve("runner/worker.mjs")).href);

const YT = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const SHORT = "https://youtu.be/dQw4w9WgXcQ";

try {
  await check("détection anti-robot : messages YouTube reconnus (apostrophe droite ou typographique)", async () => {
    assert.equal(isYouTubeUrl(YT), true);
    assert.equal(isYouTubeUrl("https://www.youtube.com/shorts/abc"), true);
    assert.equal(isYouTubeUrl(SHORT), true);
    assert.equal(isYouTubeUrl("https://www.tiktok.com/@a/video/1"), false);
    assert.equal(isYouTubeAntiBotError(YT, "ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies"), true);
    assert.equal(isYouTubeAntiBotError(SHORT, "ERROR: Sign in to confirm you're not a bot."), true);
    assert.equal(isYouTubeAntiBotError(YT, "Please sign in. Sign in to confirm you're not a bot. This helps protect our community."), true);
  });

  await check("détection anti-robot : âge, vidéo privée ou autre plateforme non concernés", async () => {
    assert.equal(isYouTubeAntiBotError(YT, "ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate."), false);
    assert.equal(isYouTubeAntiBotError(YT, "ERROR: [youtube] x: Private video. Sign in if you've been granted access"), false);
    assert.equal(isYouTubeAntiBotError(YT, "ERROR: [youtube] x: Video unavailable"), false);
    assert.equal(isYouTubeAntiBotError(YT, ""), false);
    assert.equal(isYouTubeAntiBotError("https://www.tiktok.com/@a/video/1", "Sign in to confirm you're not a bot"), false);
    assert.equal(isYouTubeAntiBotError("pas une url", "not a bot"), false);
  });

  await check("downloadUrl YouTube : blocage anti-robot → YouTubeAntiBotError (clients essayés)", async () => {
    const work = await mkdtemp(path.join(dir, "dl-"));
    let err = null;
    try {
      await worker.downloadUrl(YT, work);
    } catch (e) {
      err = e;
    }
    assert.ok(err, "downloadUrl doit échouer");
    assert.equal(err.name, "YouTubeAntiBotError");
    assert.equal(err.code, "YOUTUBE_ANTIBOT");
    assert.match(err.detail, /not a bot/i);
    assert.match(err.message, /anti-robot/i);
  });

  await check("downloadUrl non-YouTube : le même message reste une erreur générique", async () => {
    const work = await mkdtemp(path.join(dir, "dl-tt-"));
    let err = null;
    try {
      await worker.downloadUrl("https://www.tiktok.com/@a/video/123", work);
    } catch (e) {
      err = e;
    }
    assert.ok(err);
    assert.notEqual(err.name, "YouTubeAntiBotError");
    assert.notEqual(err.code, "YOUTUBE_ANTIBOT");
  });

  const baseProject = (id) => ({
    id,
    title: "Test anti-robot",
    sourceType: "url",
    sourceUrl: YT,
    platform: "tiktok",
    style: "neon",
    engine: "remotion",
    language: "fr",
    minDur: 15,
    maxDur: 60,
    options: {},
  });

  await check("processJob : blocage YouTube → demande de sandbox fraîche, aucun /fail", async () => {
    calls.length = 0;
    const outcome = await worker.processJob(baseProject("p1"));
    assert.equal(outcome, "fresh-sandbox");
    const anti = calls.filter((c) => c.path === "/api/runner/projects/p1/anti-bot");
    assert.equal(anti.length, 1);
    assert.equal(anti[0].body.reason, "youtube-antibot");
    assert.match(anti[0].body.detail, /not a bot/i);
    assert.equal(calls.filter((c) => c.path === "/api/runner/projects/p1/fail").length, 0);
  });

  await check("processJob : plafond de relances atteint → /fail avec message final sans redémarrage manuel", async () => {
    calls.length = 0;
    const outcome = await worker.processJob(baseProject("p2"));
    assert.equal(outcome, undefined);
    assert.equal(calls.filter((c) => c.path === "/api/runner/projects/p2/anti-bot").length, 1);
    const fails = calls.filter((c) => c.path === "/api/runner/projects/p2/fail");
    assert.equal(fails.length, 1);
    assert.equal(fails[0].body.sandbox, "clipio-render-test");
    assert.match(fails[0].body.error, /plusieurs sandboxes fraîches/i);
    assert.match(fails[0].body.error, /importez le fichier MP4/i);
    assert.doesNotMatch(fails[0].body.error, /réessayez dans un instant|relancez le projet/i);
  });

  await check("processJob : échec de création de la sandbox fraîche → /fail explicite", async () => {
    calls.length = 0;
    const outcome = await worker.processJob(baseProject("p4"));
    assert.equal(outcome, undefined);
    const fails = calls.filter((c) => c.path === "/api/runner/projects/p4/fail");
    assert.equal(fails.length, 1);
    assert.match(fails[0].body.error, /n'a pas pu démarrer/i);
    assert.match(fails[0].body.error, /panne simulée/);
  });

  await check("processJob : projet déjà repris/supprimé → ignoré sans /fail", async () => {
    calls.length = 0;
    const outcome = await worker.processJob(baseProject("p5"));
    assert.equal(outcome, "ignored");
    assert.equal(calls.filter((c) => c.path === "/api/runner/projects/p5/anti-bot").length, 1);
    assert.equal(calls.filter((c) => c.path === "/api/runner/projects/p5/fail").length, 0);
  });

  await check("processCampaignJob (lien YouTube de campagne) : relance sur sandbox fraîche, aucun /fail", async () => {
    calls.length = 0;
    const outcome = await worker.processJob({
      ...baseProject("p3"),
      sourceType: "campaign",
      sourceUrl: SHORT,
      campaign: { id: "c1", slug: "test", name: "Test" },
      language: "auto",
    });
    assert.equal(outcome, "fresh-sandbox");
    const anti = calls.filter((c) => c.path === "/api/runner/projects/p3/anti-bot");
    assert.equal(anti.length, 1);
    assert.equal(anti[0].body.reason, "youtube-antibot");
    assert.equal(calls.filter((c) => c.path === "/api/runner/projects/p3/fail").length, 0);
  });

  await check("processJob sur GitHub Actions : blocage YouTube → échec immédiat avec conseil, sans relance inutile", async () => {
    calls.length = 0;
    process.env.GITHUB_ACTIONS = "true";
    try {
      const outcome = await worker.processJob(baseProject("p6"));
      assert.equal(outcome, undefined);
      assert.equal(calls.filter((c) => c.path === "/api/runner/projects/p6/anti-bot").length, 0);
      const fails = calls.filter((c) => c.path === "/api/runner/projects/p6/fail");
      assert.equal(fails.length, 1);
      assert.match(fails[0].body.error, /médiathèque/i);
      assert.match(fails[0].body.error, /YT_COOKIES/);
      assert.doesNotMatch(fails[0].body.error, /sandbox/i);
    } finally {
      delete process.env.GITHUB_ACTIONS;
    }
  });

  await check("downloadUrl : cookies YT_COOKIES (Netscape ou base64) et proxy YT_PROXY transmis à yt-dlp", async () => {
    const work = await mkdtemp(path.join(dir, "dl-args-"));
    const log = path.join(work, "args.log");
    process.env.FAKE_YTDLP_ARGS = log;
    process.env.YT_COOKIES = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc\n";
    process.env.YT_PROXY = "http://proxy.test:8080";
    try {
      await worker.downloadUrl(YT, work).catch(() => undefined);
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
      delete process.env.YT_PROXY;
    }
    const args = await readFile(log, "utf8").catch(() => "");
    assert.match(args, /--cookies \S*cg-yt-cookies\.txt/);
    assert.match(args, /--proxy http:\/\/proxy\.test:8080/);
    assert.match(args, /--js-runtimes deno/);
    const cookieFile = args.match(/--cookies (\S*cg-yt-cookies\.txt)/)?.[1];
    assert.ok(cookieFile, "fichier cookies transmis");
    assert.match(await readFile(cookieFile, "utf8"), /\tSID\tabc/);
    // Secret encodé en base64 : décodé avant écriture.
    process.env.YT_COOKIES = Buffer.from("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\txyz\n").toString("base64");
    try {
      await worker.downloadUrl(YT, work).catch(() => undefined);
    } finally {
      delete process.env.YT_COOKIES;
    }
    assert.match(await readFile(cookieFile, "utf8"), /\tSID\txyz/);
  });

  await check("downloadUrl : WARP_PROXY_URL (proxy local) pour YouTube seulement, YT_PROXY prioritaire", async () => {
    const work = await mkdtemp(path.join(dir, "dl-warp-"));
    const log = path.join(work, "args.log");
    process.env.FAKE_YTDLP_ARGS = log;
    process.env.WARP_PROXY_URL = "socks5h://127.0.0.1:40000";
    try {
      await worker.downloadUrl(YT, work).catch(() => undefined);
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
    }
    let args = await readFile(log, "utf8").catch(() => "");
    assert.match(args, /--proxy socks5h:\/\/127\.0\.0\.1:40000/);
    // Hors YouTube : le proxy WARP n'est pas utilisé (téléchargement direct).
    await rm(log, { force: true });
    process.env.FAKE_YTDLP_ARGS = log;
    try {
      await worker.downloadUrl("https://www.tiktok.com/@a/video/123", work).catch(() => undefined);
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
    }
    args = await readFile(log, "utf8").catch(() => "");
    assert.ok(args.length > 0, "yt-dlp a été appelé");
    assert.doesNotMatch(args, /--proxy/);
    // YT_PROXY (secret explicite) reste prioritaire sur WARP, même pour YouTube.
    await rm(log, { force: true });
    process.env.FAKE_YTDLP_ARGS = log;
    process.env.YT_PROXY = "http://proxy.test:8080";
    try {
      await worker.downloadUrl(YT, work).catch(() => undefined);
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
      delete process.env.YT_PROXY;
      delete process.env.WARP_PROXY_URL;
    }
    args = await readFile(log, "utf8").catch(() => "");
    assert.match(args, /--proxy http:\/\/proxy\.test:8080/);
    assert.doesNotMatch(args, /socks5h:\/\/127\.0\.0\.1:40000/);
  });

  await check("downloadUrl : IP WARP refusée par YouTube → rotation du proxy et nouvelle série d'essais", async () => {
    const work = await mkdtemp(path.join(dir, "dl-rotate-"));
    const log = path.join(work, "args.log");
    const warpLog = path.join(work, "warp.log");
    process.env.FAKE_YTDLP_ARGS = log;
    process.env.FAKE_WARP_LOG = warpLog;
    process.env.FAKE_CURL_COUNT = path.join(work, "curl-count");
    process.env.WARP_PROXY_URL = "socks5h://127.0.0.1:40000";
    let err = null;
    try {
      await worker.downloadUrl(YT, work).catch((e) => {
        err = e;
      });
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
      delete process.env.FAKE_WARP_LOG;
      delete process.env.FAKE_CURL_COUNT;
      delete process.env.WARP_PROXY_URL;
    }
    assert.ok(err && err.name === "YouTubeAntiBotError", "erreur anti-robot propagée après les rotations");
    const warpCalls = await readFile(warpLog, "utf8").catch(() => "");
    assert.match(warpCalls, /--accept-tos disconnect/);
    assert.match(warpCalls, /--accept-tos connect/);
    const args = await readFile(log, "utf8").catch(() => "");
    const proxyCalls = args.split("\n").filter((l) => l.includes("--proxy socks5h://127.0.0.1:40000")).length;
    assert.equal(proxyCalls, 12, "4 clients × 3 IP WARP distinctes");
  });

  await check("downloadUrl : WARP reconnecté sur la même IP → rotation abandonnée, une seule série d'essais", async () => {
    const work = await mkdtemp(path.join(dir, "dl-sameip-"));
    const log = path.join(work, "args.log");
    const warpLog = path.join(work, "warp.log");
    process.env.FAKE_YTDLP_ARGS = log;
    process.env.FAKE_WARP_LOG = warpLog;
    process.env.FAKE_CURL_FIXED_IP = "1";
    process.env.WARP_PROXY_URL = "socks5h://127.0.0.1:40000";
    let err = null;
    try {
      await worker.downloadUrl(YT, work).catch((e) => {
        err = e;
      });
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
      delete process.env.FAKE_WARP_LOG;
      delete process.env.FAKE_CURL_FIXED_IP;
      delete process.env.WARP_PROXY_URL;
    }
    assert.ok(err && err.name === "YouTubeAntiBotError");
    const warpCalls = await readFile(warpLog, "utf8").catch(() => "");
    assert.equal(warpCalls.split("\n").filter((l) => l.includes("--accept-tos disconnect")).length, 3, "3 tentatives de rotation");
    const args = await readFile(log, "utf8").catch(() => "");
    const proxyCalls = args.split("\n").filter((l) => l.includes("--proxy socks5h://127.0.0.1:40000")).length;
    assert.equal(proxyCalls, 4, "une seule série de 4 clients sur une IP identique");
  });

  await check("downloadUrl : erreur fatale après un anti-robot → pas de rotation, message « indisponible » prioritaire", async () => {
    const work = await mkdtemp(path.join(dir, "dl-fatal-"));
    const log = path.join(work, "args.log");
    const warpLog = path.join(work, "warp.log");
    process.env.FAKE_YTDLP_ARGS = log;
    process.env.FAKE_WARP_LOG = warpLog;
    process.env.FAKE_YTDLP_FATAL_FILE = path.join(work, "fatal.flag");
    process.env.WARP_PROXY_URL = "socks5h://127.0.0.1:40000";
    let err = null;
    try {
      await worker.downloadUrl(YT, work).catch((e) => {
        err = e;
      });
    } finally {
      delete process.env.FAKE_YTDLP_ARGS;
      delete process.env.FAKE_WARP_LOG;
      delete process.env.FAKE_YTDLP_FATAL_FILE;
      delete process.env.WARP_PROXY_URL;
    }
    assert.ok(err, "downloadUrl doit échouer");
    assert.notEqual(err.name, "YouTubeAntiBotError", "l'erreur fatale prime sur l'anti-robot");
    assert.match(err.message, /indisponible|privée/i);
    const warpCalls = await readFile(warpLog, "utf8").catch(() => "");
    assert.equal(warpCalls, "", "aucune rotation WARP après une erreur fatale");
    const args = await readFile(log, "utf8").catch(() => "");
    const proxyCalls = args.split("\n").filter((l) => l.includes("--proxy socks5h://127.0.0.1:40000")).length;
    assert.equal(proxyCalls, 2, "deux essais : anti-robot puis erreur fatale");
  });

  await check("ytdlpExtraArgs (partagé avec les références) : proxy WARP pour YouTube seul, dédié aux cookies", async () => {
    const { ytdlpExtraArgs } = await import("../runner/lib/ytdlp.mjs");
    process.env.WARP_PROXY_URL = "socks5h://127.0.0.1:40000";
    try {
      const ytArgs = ytdlpExtraArgs(YT);
      assert.ok(ytArgs.includes("--proxy") && ytArgs.includes("socks5h://127.0.0.1:40000"));
      assert.ok(ytArgs.includes("--js-runtimes") && ytArgs.includes("deno"));
      const ttArgs = ytdlpExtraArgs("https://www.tiktok.com/@a/video/1");
      assert.ok(!ttArgs.includes("--proxy"), "pas de proxy WARP hors YouTube");
    } finally {
      delete process.env.WARP_PROXY_URL;
    }
  });

  await check("processJob sur GitHub Actions avec YT_COOKIES : message d'échec dédié (cookies expirés)", async () => {
    calls.length = 0;
    process.env.GITHUB_ACTIONS = "true";
    process.env.YT_COOKIES = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc\n";
    try {
      const outcome = await worker.processJob(baseProject("p7"));
      assert.equal(outcome, undefined);
      const fails = calls.filter((c) => c.path === "/api/runner/projects/p7/fail");
      assert.equal(fails.length, 1);
      assert.match(fails[0].body.error, /cookies/i);
      assert.match(fails[0].body.error, /expiré/i);
      assert.match(fails[0].body.error, /YT_COOKIES/);
    } finally {
      delete process.env.GITHUB_ACTIONS;
      delete process.env.YT_COOKIES;
    }
  });
} finally {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nBlocage anti-robot YouTube (détection + relance sandbox fraîche) : toutes les vérifications passent.");
