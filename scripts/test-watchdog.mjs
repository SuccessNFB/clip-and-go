// Vérification automatique du watchdog (filet de sécurité des projets bloqués).
// Lancement : npm run test:watchdog
// Le handler scheduled() du Worker (Cron Trigger Cloudflare toutes les 5 min) est exercé avec
// une base D1 simulée et un GitHub simulé :
// - projet en file sans runner → workflow_dispatch ;
// - runner en ligne ou workflow déjà actif → pas de double déclenchement ;
// - projet actif dont le runner a disparu (verrou expiré ou heartbeat absent) → remis en file ;
// - 3 interruptions → erreur (projet + campagne) sans boucle infinie ;
// - route manuelle POST /api/runner/watchdog protégée par RUNNER_SECRET.
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const STATUSES = ["claimed", "downloading", "transcribing", "analyzing", "rendering"];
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

function makeState() {
  return { projects: [], campaigns: [], settings: {}, dispatches: 0, cancels: 0, runsHttpStatus: 200, workflowRuns: [], runsCalls: 0 };
}

function project(id, over = {}) {
  return { id, status: "queued", campaign_id: null, attempts: 0, lease_until: null, updated_at: Date.now() - 1000, stage: "", error: null, ...over };
}

function makeEnv(state) {
  const stmt = (sql) => {
    let binds = [];
    const api = {
      bind(...args) {
        binds = args;
        return api;
      },
      async all() {
        if (/SELECT key, value FROM settings/.test(sql)) {
          return { results: Object.entries(state.settings).map(([key, value]) => ({ key, value })) };
        }
        if (sql.includes("SELECT id, campaign_id, attempts FROM projects")) {
          const statuses = binds.slice(0, STATUSES.length);
          const now = binds[STATUSES.length];
          const offline = Number(binds[STATUSES.length + 1]) === 1;
          const cutoff = binds[STATUSES.length + 2];
          const results = state.projects
            .filter((p) => statuses.includes(p.status) && ((p.lease_until != null && p.lease_until < now) || (offline && p.updated_at < cutoff)))
            .map((p) => ({ ...p }));
          return { results };
        }
        return { results: [] };
      },
      async first() {
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE status='queued'")) {
          return { n: state.projects.filter((p) => p.status === "queued").length };
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE status IN")) {
          const statuses = binds.slice(0, STATUSES.length);
          const now = binds[STATUSES.length];
          return { n: state.projects.filter((p) => statuses.includes(p.status) && p.lease_until != null && p.lease_until > now).length };
        }
        if (sql.includes("SELECT MIN(updated_at) AS oldest FROM projects WHERE status='queued'")) {
          const queued = state.projects.filter((p) => p.status === "queued");
          return { oldest: queued.length ? Math.min(...queued.map((p) => p.updated_at)) : null };
        }
        return null;
      },
      async run() {
        if (sql.includes("UPDATE projects SET status='error'")) {
          const [msg, now, id] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p) {
            p.status = "error";
            p.stage = "Erreur";
            p.error = msg;
            p.lease_until = null;
            p.updated_at = now;
          }
        } else if (sql.includes("UPDATE projects SET status='queued'")) {
          const [now, id] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p) {
            p.status = "queued";
            p.stage = "Reprise après interruption";
            p.lease_until = null;
            p.updated_at = now;
          }
        } else if (sql.includes("UPDATE campaigns SET status='error'")) {
          const [msg, now, generationId] = binds;
          const c = state.campaigns.find((x) => x.generation_id === generationId && x.status === "generating");
          if (c) {
            c.status = "error";
            c.error = msg;
            c.updated_at = now;
          }
        } else if (sql.includes("UPDATE campaigns SET status='generating'")) {
          const [now, generationId] = binds;
          const c = state.campaigns.find((x) => x.generation_id === generationId);
          if (c) {
            c.status = "generating";
            c.error = null;
            c.updated_at = now;
          }
        } else if (sql.includes("INSERT INTO settings")) {
          const [key, value] = binds;
          state.settings[key] = String(value);
        }
        return { success: true };
      },
    };
    return api;
  };
  return {
    RUNNER_SECRET: "test-secret",
    APP_URL: "https://example.test",
    GITHUB_REPO: "SuccessNFB/clip-and-go",
    GITHUB_DISPATCH_TOKEN: "gh-token-test",
    DB: {
      prepare: stmt,
      batch: async (stmts) => {
        for (const s of stmts) await s.run();
        return [];
      },
    },
    KV: { get: async () => null, put: async () => {}, delete: async () => {} },
    AI: { run: async () => { throw new Error("AI interdite dans le watchdog"); } },
  };
}

const realFetch = globalThis.fetch;
function installFetch(state) {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/actions/workflows/render-worker.yml/runs")) {
      state.runsCalls++;
      if (state.runsHttpStatus !== 200) return new Response("erreur github", { status: state.runsHttpStatus });
      return new Response(JSON.stringify({ workflow_runs: state.workflowRuns.map((status, i) => ({ id: 1000 + i, status })) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (/\/actions\/runs\/\d+\/cancel$/.test(u) && init.method === "POST") {
      state.cancels++;
      return new Response(null, { status: 202 });
    }
    if (u.includes("/actions/workflows/render-worker.yml/dispatches") && init.method === "POST") {
      state.dispatches++;
      return new Response(null, { status: 204 });
    }
    throw new Error(`fetch inattendu : ${u}`);
  };
}

const dir = await mkdtemp(path.join(tmpdir(), "cg-watchdog-"));
const outfile = path.join(dir, "worker.mjs");
await build({ entryPoints: [path.resolve("src/worker/index.ts")], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error" });
const worker = (await import(pathToFileURL(outfile).href)).default;

async function runScheduled(env) {
  const pending = [];
  worker.scheduled({}, env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
}

function lastStatus(state) {
  return JSON.parse(state.settings.watchdog_last_status || "{}");
}

async function callWatchdog(env, bearer = "test-secret") {
  const headers = { "content-type": "application/json" };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  const res = await worker.fetch(new Request("https://example.test/api/runner/watchdog", { method: "POST", headers, body: "{}" }), env, { waitUntil() {} });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

try {
  await check("file vide → aucun réveil, dernier passage enregistré", async () => {
    const state = makeState();
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.dispatches, 0);
    assert.equal(state.runsCalls, 0);
    assert.ok(Number(state.settings.watchdog_last_run) > 0);
    assert.equal(lastStatus(state).detail, "file vide");
  });

  await check("projet en file sans runner → workflow réveillé (workflow_dispatch)", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.dispatches, 1);
    assert.equal(state.runsCalls, 1);
    assert.ok(Number(state.settings.watchdog_last_dispatch) > 0);
    const st = lastStatus(state);
    assert.equal(st.dispatched, true);
    assert.equal(st.detail, "workflow réveillé");
    assert.equal(state.projects[0].status, "queued");
  });

  await check("projet en file mais runner en ligne → pas de nouveau run", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    state.settings.runner_last_seen = String(Date.now() - 10_000);
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.dispatches, 0);
    assert.equal(lastStatus(state).detail, "runner actif");
  });

  await check("projet en file mais workflow déjà actif → pas de double déclenchement", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    state.workflowRuns = ["in_progress"];
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.dispatches, 0);
    assert.equal(lastStatus(state).detail, "workflow déjà en cours");
  });

  await check("API GitHub runs en échec → le réveil est tenté quand même", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    state.runsHttpStatus = 500;
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.dispatches, 1);
    assert.equal(lastStatus(state).detail, "workflow réveillé");
  });

  await check("projet actif, verrou expiré, 1 tentative → remis en file, campagne « generating », workflow réveillé", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "rendering", attempts: 1, campaign_id: "c1", lease_until: Date.now() - 1000 }));
    state.campaigns.push({ id: "c1", generation_id: "p1", status: "draft", error: "ancienne erreur" });
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.projects[0].stage, "Reprise après interruption");
    assert.equal(state.campaigns[0].status, "generating");
    assert.equal(state.campaigns[0].error, null);
    assert.equal(state.dispatches, 1);
    assert.equal(lastStatus(state).requeued, 1);
  });

  await check("projet actif, runner disparu (heartbeat absent) sans verrou expiré → repris", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.runner_last_seen = String(now - 5 * 60 * 1000);
    state.projects.push(project("p1", { status: "transcribing", attempts: 1, lease_until: now + 20 * 60 * 1000, updated_at: now - 4 * 60 * 1000 }));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.dispatches, 1);
    assert.equal(lastStatus(state).requeued, 1);
  });

  await check("runner vivant mais bloqué (verrou expiré, run GitHub actif) → run annulé puis relancé", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.runner_last_seen = String(now - 10_000); // heartbeat frais : le processus vit
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: now - 1000, updated_at: now - 40 * 60 * 1000 }));
    state.workflowRuns = ["in_progress"];
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.cancels, 1);
    assert.equal(state.dispatches, 1);
    assert.equal(lastStatus(state).detail, "run bloqué annulé, workflow relancé");
  });

  await check("projet en file depuis plus de 90 s avec runner en ligne mais inactif → run annulé puis relancé", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.runner_last_seen = String(now - 10_000);
    state.projects.push(project("p1", { status: "queued", updated_at: now - 120_000 }));
    state.workflowRuns = ["in_progress"];
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.cancels, 1);
    assert.equal(state.dispatches, 1);
    assert.equal(lastStatus(state).detail, "run bloqué annulé, workflow relancé");
  });

  await check("runner actif sur un autre projet sain → run en cours non annulé, aucun double départ", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.runner_last_seen = String(now - 10_000);
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: now + 20 * 60 * 1000, updated_at: now - 60_000 }));
    state.projects.push(project("p2", { status: "rendering", attempts: 1, lease_until: now - 1000, updated_at: now - 40 * 60 * 1000 }));
    state.workflowRuns = ["in_progress"];
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "rendering");
    assert.equal(state.projects[1].status, "queued");
    assert.equal(state.cancels, 0);
    assert.equal(state.dispatches, 0);
    assert.equal(lastStatus(state).detail, "runner actif");
  });

  await check("projet actif tout juste mis à jour → protégé par le délai de grâce", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.runner_last_seen = String(now - 4 * 60 * 1000);
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: now + 20 * 60 * 1000, updated_at: now - 30_000 }));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "rendering");
    assert.equal(state.dispatches, 0);
    assert.equal(lastStatus(state).requeued, 0);
  });

  await check("3 interruptions → projet et campagne en erreur, pas de boucle infinie", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "rendering", attempts: 3, campaign_id: "c1", lease_until: Date.now() - 1000 }));
    state.campaigns.push({ id: "c1", generation_id: "p1", status: "generating", error: null });
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "error");
    assert.match(state.projects[0].error, /interrompu plusieurs fois/);
    assert.equal(state.campaigns[0].status, "error");
    assert.equal(state.dispatches, 0);
    assert.equal(lastStatus(state).failed, 1);
  });

  await check("ping local : LOCAL_RUNNER_SECRET accepté, active le mode local ; jeton invalide refusé", async () => {
    const state = makeState();
    installFetch(state);
    const env = { ...makeEnv(state), LOCAL_RUNNER_SECRET: "local-secret" };
    const bad = await worker.fetch(
      new Request("https://example.test/api/runner/ping?mode=local", { headers: { authorization: "Bearer mauvais" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(bad.status, 401);
    assert.equal(state.settings.local_runner_enabled, undefined);
    const ok = await worker.fetch(
      new Request("https://example.test/api/runner/ping?mode=local", { headers: { authorization: "Bearer local-secret" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(ok.status, 200);
    assert.equal(state.settings.local_runner_enabled, "1");
    assert.equal(state.settings.runner_mode, "local");
    assert.ok(Number(state.settings.runner_last_seen) > 0);
  });

  await check("ping cloud après activation locale → n'écrase pas le mode local ni le heartbeat local", async () => {
    const state = makeState();
    const before = Date.now() - 5000;
    state.settings.local_runner_enabled = "1";
    state.settings.runner_mode = "local";
    state.settings.runner_last_seen = String(before);
    installFetch(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/ping?mode=cloud", { headers: { authorization: "Bearer test-secret" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(res.status, 200);
    assert.equal(state.settings.runner_mode, "local");
    assert.equal(state.settings.local_runner_enabled, "1");
    assert.equal(state.settings.runner_last_seen, String(before));
    assert.ok(Number(state.settings.cloud_runner_last_seen) > 0, "présence du cloud enregistrée à part");
  });

  await check("moteur local activé mais arrêté (Mac éteint) → secours automatique par le cloud GitHub Actions", async () => {
    const state = makeState();
    state.settings.local_runner_enabled = "1";
    state.settings.runner_mode = "local";
    state.settings.runner_last_seen = String(Date.now() - 5 * 60 * 1000);
    state.projects.push(project("p1"));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.runsCalls, 1);
    assert.equal(state.dispatches, 1);
    assert.equal(state.cancels, 0);
    assert.equal(state.projects[0].status, "queued");
    assert.match(lastStatus(state).detail, /moteur local arrêté.*cloud/i);
    assert.equal(lastStatus(state).dispatched, true);
  });

  await check("moteur local arrêté mais run cloud déjà en cours → pas de double déclenchement", async () => {
    const state = makeState();
    state.settings.local_runner_enabled = "1";
    state.settings.runner_mode = "local";
    state.settings.runner_last_seen = String(Date.now() - 5 * 60 * 1000);
    state.settings.cloud_runner_last_seen = String(Date.now() - 10_000);
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: Date.now() + 20 * 60 * 1000, updated_at: Date.now() - 4 * 60 * 1000 }));
    state.projects.push(project("p2"));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.runsCalls, 0);
    assert.equal(state.dispatches, 0);
    assert.equal(state.projects[0].status, "rendering", "projet cloud actif non repris");
    assert.match(lastStatus(state).detail, /rendu cloud en cours/);
  });

  await check("moteur local arrêté sans jeton GitHub → message explicite, aucun appel", async () => {
    const state = makeState();
    state.settings.local_runner_enabled = "1";
    state.settings.runner_mode = "local";
    state.settings.runner_last_seen = String(Date.now() - 5 * 60 * 1000);
    state.projects.push(project("p1"));
    installFetch(state);
    const env = { ...makeEnv(state), GITHUB_DISPATCH_TOKEN: "" };
    await runScheduled(env);
    assert.equal(state.runsCalls, 0);
    assert.equal(state.dispatches, 0);
    assert.equal(state.projects[0].status, "queued");
    assert.match(lastStatus(state).detail, /moteur local arrêté/);
  });

  await check("moteur local actif avec projet en file → pas de dispatch GitHub", async () => {
    const state = makeState();
    state.settings.local_runner_enabled = "1";
    state.settings.runner_mode = "local";
    state.settings.runner_last_seen = String(Date.now() - 10_000);
    state.projects.push(project("p1"));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.runsCalls, 0);
    assert.equal(state.dispatches, 0);
    assert.equal(lastStatus(state).detail, "runner actif");
  });

  await check("moteur local en ligne mais inactif (projet en attente > 90 s) → pas de GitHub, message dédié", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.local_runner_enabled = "1";
    state.settings.runner_mode = "local";
    state.settings.runner_last_seen = String(now - 10_000);
    state.projects.push(project("p1", { status: "queued", updated_at: now - 120_000 }));
    installFetch(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.runsCalls, 0);
    assert.equal(state.dispatches, 0);
    assert.equal(state.cancels, 0);
    assert.match(lastStatus(state).detail, /moteur local en ligne mais inactif/);
  });

  await check("route POST /api/runner/watchdog : 401 sans jeton, 200 avec RUNNER_SECRET", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    installFetch(state);
    const env = makeEnv(state);
    const denied = await callWatchdog(env, "");
    assert.equal(denied.status, 401);
    assert.equal(state.dispatches, 0);
    const ok = await callWatchdog(env, "test-secret");
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.dispatched, true);
    assert.equal(state.dispatches, 1);
  });
} finally {
  globalThis.fetch = realFetch;
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nWatchdog des projets bloqués : toutes les vérifications passent.");
