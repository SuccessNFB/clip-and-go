// Vérification automatique du watchdog (filet de sécurité des projets bloqués) et du moteur
// de rendu cloud (sandbox Vercel simulée par un stub esbuild).
// Lancement : npm run test:watchdog
// - projet en file sans runner → sandbox réveillée (getOrCreate + lancement du worker) ;
// - runner en ligne ou projet actif sous verrou → pas de double déclenchement ;
// - projet actif dont le runner a disparu (verrou expiré ou heartbeat absent) → remis en file ;
// - runner vivant mais bloqué → sandbox stoppée puis relancée ;
// - 3 interruptions → erreur (projet + campagne) sans boucle infinie ;
// - panne de la sandbox → message explicite ;
// - route manuelle POST /api/runner/watchdog protégée par RUNNER_SECRET ;
// - /api/runner/sleep : heartbeat remis à zéro + sandbox stoppée.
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
  return { projects: [], campaigns: [], settings: {}, created: 0, stopped: 0, commands: [], fail: false };
}

function installStub(state) {
  globalThis.__sbStub = state;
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
        if (sql.includes("SELECT value FROM settings WHERE key = 'watchdog_last_run'")) {
          return state.settings.watchdog_last_run ? { value: state.settings.watchdog_last_run } : null;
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
  };
}

const sandboxStubPlugin = {
  name: "sandbox-stub",
  setup(b) {
    b.onResolve({ filter: /^@vercel\/sandbox$/ }, () => ({ path: "sandbox-stub", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: `
        export class Sandbox {
          constructor(name) { this.name = name; }
          static async getOrCreate(params) {
            const st = globalThis.__sbStub;
            if (st?.fail) throw new Error("panne sandbox simulée");
            if (st) st.created++;
            return new Sandbox(params?.name);
          }
          static async get(params) {
            const st = globalThis.__sbStub;
            if (st?.fail) throw new Error("panne sandbox simulée");
            return new Sandbox(params?.name);
          }
          async runCommand(cmd) {
            const st = globalThis.__sbStub;
            if (st) st.commands.push({ name: this.name, cmd });
            return { exitCode: 0, stdout: async () => "", stderr: async () => "" };
          }
          async extendTimeout() {}
          async stop() {
            const st = globalThis.__sbStub;
            if (st) st.stopped++;
          }
        }
      `,
      loader: "js",
    }));
  },
};

const dir = await mkdtemp(path.join(tmpdir(), "cg-watchdog-"));
const outfile = path.join(dir, "worker.mjs");
await build({
  entryPoints: [path.resolve("src/worker/index.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "error",
  plugins: [sandboxStubPlugin],
});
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
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.created, 0);
    assert.equal(state.commands.length, 0);
    assert.ok(Number(state.settings.watchdog_last_run) > 0);
    assert.equal(lastStatus(state).detail, "file vide");
  });

  await check("projet en file sans runner → sandbox Vercel réveillée", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.created, 1);
    assert.equal(state.commands.length, 1);
    assert.equal(state.commands[0].name, "clipio-render");
    assert.match(state.commands[0].cmd.args[1], /runner\/worker\.mjs/);
    assert.ok(Number(state.settings.sandbox_last_trigger) > 0);
    assert.ok(Number(state.settings.watchdog_last_dispatch) > 0);
    const st = lastStatus(state);
    assert.equal(st.dispatched, true);
    assert.equal(st.detail, "moteur Vercel réveillé");
    assert.equal(state.projects[0].status, "queued");
  });

  await check("projet en file mais runner en ligne → pas de nouveau réveil", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    state.settings.cloud_runner_last_seen = String(Date.now() - 10_000);
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.created, 0);
    assert.equal(lastStatus(state).detail, "runner actif");
  });

  await check("projet actif, verrou expiré, 1 tentative → remis en file, campagne « generating », sandbox réveillée", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "rendering", attempts: 1, campaign_id: "c1", lease_until: Date.now() - 1000 }));
    state.campaigns.push({ id: "c1", generation_id: "p1", status: "draft", error: "ancienne erreur" });
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.projects[0].stage, "Reprise après interruption");
    assert.equal(state.campaigns[0].status, "generating");
    assert.equal(state.campaigns[0].error, null);
    assert.equal(state.created, 1);
    assert.equal(lastStatus(state).requeued, 1);
  });

  await check("projet actif, runner disparu (heartbeat absent) sans verrou expiré → repris", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.cloud_runner_last_seen = String(now - 5 * 60 * 1000);
    state.projects.push(project("p1", { status: "transcribing", attempts: 1, lease_until: now + 20 * 60 * 1000, updated_at: now - 4 * 60 * 1000 }));
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.created, 1);
    assert.equal(lastStatus(state).requeued, 1);
  });

  await check("runner vivant mais bloqué (verrou expiré) → sandbox stoppée puis relancée", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.cloud_runner_last_seen = String(now - 10_000);
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: now - 1000, updated_at: now - 40 * 60 * 1000 }));
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.stopped, 1);
    assert.equal(state.created, 1);
    assert.equal(lastStatus(state).detail, "runner bloqué relancé dans une sandbox neuve");
    assert.equal(state.settings.cloud_runner_last_seen, "0", "l'ancien heartbeat est invalidé avant le réveil");
  });

  await check("projet en file depuis plus de 90 s avec runner en ligne mais inactif → sandbox relancée", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.cloud_runner_last_seen = String(now - 10_000);
    state.projects.push(project("p1", { status: "queued", updated_at: now - 120_000 }));
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.stopped, 1);
    assert.equal(state.created, 1);
    assert.equal(lastStatus(state).detail, "runner bloqué relancé dans une sandbox neuve");
  });

  await check("runner actif sur un autre projet sain → aucun stop, aucun nouveau départ", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.cloud_runner_last_seen = String(now - 10_000);
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: now + 20 * 60 * 1000, updated_at: now - 60_000 }));
    state.projects.push(project("p2", { status: "rendering", attempts: 1, lease_until: now - 1000, updated_at: now - 40 * 60 * 1000 }));
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "rendering");
    assert.equal(state.projects[1].status, "queued");
    assert.equal(state.stopped, 0);
    assert.equal(state.created, 0, "le runner vivant reprend le projet remis en file sans nouveau départ");
    assert.equal(lastStatus(state).detail, "runner actif");
  });

  await check("projet actif tout juste mis à jour → protégé par le délai de grâce", async () => {
    const state = makeState();
    const now = Date.now();
    state.settings.cloud_runner_last_seen = String(now - 4 * 60 * 1000);
    state.projects.push(project("p1", { status: "rendering", attempts: 1, lease_until: now + 20 * 60 * 1000, updated_at: now - 30_000 }));
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "rendering");
    assert.equal(state.created, 0);
    assert.equal(lastStatus(state).requeued, 0);
    assert.equal(lastStatus(state).detail, "projet actif (verrou vivant)");
  });

  await check("3 interruptions → projet et campagne en erreur, pas de boucle infinie", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "rendering", attempts: 3, campaign_id: "c1", lease_until: Date.now() - 1000 }));
    state.campaigns.push({ id: "c1", generation_id: "p1", status: "generating", error: null });
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "error");
    assert.match(state.projects[0].error, /interrompu plusieurs fois/);
    assert.equal(state.campaigns[0].status, "error");
    assert.equal(state.created, 0);
    assert.equal(lastStatus(state).failed, 1);
  });

  await check("panne de la sandbox → message explicite, projet laissé en file", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    state.fail = true;
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.match(lastStatus(state).detail, /Sandbox Vercel/);
  });

  await check("ping cloud : heartbeat enregistré, mode cloud, jeton invalide refusé", async () => {
    const state = makeState();
    installStub(state);
    const env = makeEnv(state);
    const bad = await worker.fetch(
      new Request("https://example.test/api/runner/ping", { headers: { authorization: "Bearer mauvais" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(bad.status, 401);
    assert.equal(state.settings.cloud_runner_last_seen, undefined);
    const ok = await worker.fetch(
      new Request("https://example.test/api/runner/ping", { headers: { authorization: "Bearer test-secret" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(ok.status, 200);
    assert.equal(state.settings.runner_mode, "cloud");
    assert.ok(Number(state.settings.cloud_runner_last_seen) > 0);
  });

  await check("/api/runner/sleep : heartbeat remis à zéro et sandbox stoppée", async () => {
    const state = makeState();
    state.settings.cloud_runner_last_seen = String(Date.now());
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/sleep", { method: "POST", headers: { authorization: "Bearer test-secret" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(res.status, 200);
    assert.equal(state.stopped, 1);
    assert.equal(state.settings.cloud_runner_last_seen, "0");
    const denied = await worker.fetch(
      new Request("https://example.test/api/runner/sleep", { method: "POST", headers: { authorization: "Bearer autre" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(denied.status, 401);
  });

  await check("route POST /api/runner/watchdog : 401 sans jeton, 200 avec RUNNER_SECRET", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    installStub(state);
    const env = makeEnv(state);
    const denied = await callWatchdog(env, "");
    assert.equal(denied.status, 401);
    assert.equal(state.created, 0);
    const ok = await callWatchdog(env, "test-secret");
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.dispatched, true);
    assert.equal(state.created, 1);
  });

  await check("cron /api/cron/watchdog : protégé par CRON_SECRET quand il est configuré", async () => {
    const state = makeState();
    state.projects.push(project("p1"));
    installStub(state);
    const env = { ...makeEnv(state), CRON_SECRET: "cron-secret" };
    const noAuth = await worker.fetch(new Request("https://example.test/api/cron/watchdog"), env, { waitUntil() {} });
    assert.equal(noAuth.status, 401);
    const auth = await worker.fetch(
      new Request("https://example.test/api/cron/watchdog", { headers: { authorization: "Bearer cron-secret" } }),
      env,
      { waitUntil() {} },
    );
    assert.equal(auth.status, 200);
    assert.equal(state.created, 1);
  });
} finally {
  delete globalThis.__sbStub;
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nWatchdog des projets bloqués (sandbox Vercel) : toutes les vérifications passent.");
