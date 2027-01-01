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
import crypto from "node:crypto";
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
  return {
    projects: [],
    campaigns: [],
    settings: {},
    created: 0,
    createdNames: [],
    stopped: 0,
    stoppedNames: [],
    deleted: 0,
    deletedNames: [],
    commands: [],
    fail: false,
  };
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
        if (sql.includes("FROM projects p LEFT JOIN campaigns c ON c.id = p.campaign_id WHERE p.status='queued'")) {
          const results = state.projects
            .filter((p) => p.status === "queued")
            .map((p) => {
              const c = p.campaign_id ? state.campaigns.find((y) => y.id === p.campaign_id) : null;
              return { id: p.id, updated_at: p.updated_at, campaign_id: p.campaign_id ?? null, brief: c ? JSON.stringify(c.brief ?? {}) : null };
            });
          return { results };
        }
        if (sql.includes("SELECT DISTINCT c.id AS id, c.brief AS brief FROM campaigns c JOIN projects p ON p.campaign_id = c.id")) {
          const rows = [];
          for (const p of state.projects.filter((x) => x.status === "queued" && x.campaign_id)) {
            const c = state.campaigns.find((y) => y.id === p.campaign_id);
            if (c) rows.push({ id: c.id, brief: JSON.stringify(c.brief ?? {}) });
          }
          return { results: rows };
        }
        if (sql.includes("SELECT id, campaign_id FROM projects WHERE status='queued' AND stage LIKE")) {
          const prefix = String(binds[0] ?? "").replace(/%$/, "");
          return {
            results: state.projects
              .filter((p) => p.status === "queued" && String(p.stage || "").startsWith(prefix))
              .map((p) => ({ id: p.id, campaign_id: p.campaign_id ?? null })),
          };
        }
        return { results: [] };
      },
      async first() {
        if (sql.includes("SELECT * FROM projects WHERE id = ?")) {
          const p = state.projects.find((x) => x.id === binds[0]);
          return p ? { ...p } : null;
        }
        if (sql.includes("SELECT brief FROM campaigns WHERE id = ?")) {
          const c = state.campaigns.find((x) => x.id === binds[0]);
          return c ? { brief: JSON.stringify(c.brief ?? {}) } : null;
        }
        if (sql.includes("SELECT * FROM campaigns WHERE id = ?")) {
          const c = state.campaigns.find((x) => x.id === binds[0]);
          return c
            ? { slug: "test", name: "Test", status: "error", error: null, generation_id: null, updated_at: 0, ...c, brief: JSON.stringify(c.brief ?? {}) }
            : null;
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE campaign_id=? AND status='queued'")) {
          return { n: state.projects.filter((p) => p.campaign_id === binds[0] && p.status === "queued").length };
        }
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
        // Comme Neon pour un UPDATE sans RETURNING : meta.changes vaut 0 ; seules les lignes
        // RETURNING (results) permettent de savoir si la réservation a réussi.
        const results = [];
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
        } else if (sql.includes("UPDATE projects SET status='claimed', stage=?") && sql.includes("AND status IN")) {
          const [stage, now, id] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p && ["downloading", "transcribing", "analyzing", "rendering"].includes(p.status)) {
            p.status = "claimed";
            p.stage = stage;
            p.error = null;
            p.progress = 0;
            p.lease_until = null;
            p.updated_at = now;
            results.push({ id });
          }
        } else if (sql.includes("UPDATE projects SET status=?, stage=?, error=?, progress=?, lease_until=?, updated_at=?")) {
          const [status, stage, err, progress, lease, updatedAt, id, expectedStage] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p && p.status === "claimed" && p.stage === expectedStage) {
            p.status = status;
            p.stage = stage;
            p.error = err;
            p.progress = progress;
            p.lease_until = lease;
            p.updated_at = updatedAt;
          }
        } else if (sql.includes("UPDATE projects SET status='claimed', stage=?")) {
          const [stage, now, id] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p) {
            p.status = "claimed";
            p.stage = stage;
            p.error = null;
            p.progress = 0;
            p.lease_until = null;
            p.updated_at = now;
          }
        } else if (sql.includes("UPDATE projects SET status='queued', error=NULL, progress=0, stage='En file d’attente'")) {
          const [now, id, msg] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p && p.status === "error" && p.error === msg) {
            p.status = "queued";
            p.error = null;
            p.progress = 0;
            p.stage = "En file d’attente";
            p.lease_until = null;
            p.attempts = 0;
            p.updated_at = now;
          }
        } else if (sql.includes("UPDATE projects SET attempts=0, updated_at=?")) {
          const [now, campaignId] = binds;
          for (const p of state.projects) {
            if (p.campaign_id === campaignId && p.status === "queued") {
              p.attempts = 0;
              p.updated_at = now;
            }
          }
        } else if (sql.includes("UPDATE campaigns SET brief = ?")) {
          const [briefStr, now, id] = binds;
          const c = state.campaigns.find((x) => x.id === id);
          if (c) {
            try {
              c.brief = JSON.parse(briefStr);
            } catch {
              c.brief = c.brief || {};
            }
            c.updated_at = now;
          }
        } else if (sql.includes("UPDATE projects SET status='queued', progress=0, stage=?")) {
          const [stage, now, id] = binds;
          const p = state.projects.find((x) => x.id === id);
          if (p && p.status === "claimed") {
            p.status = "queued";
            p.progress = 0;
            p.stage = stage;
            p.error = null;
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
          const [msg, now, key] = binds;
          const c = sql.includes("WHERE id=?")
            ? state.campaigns.find((x) => x.id === key)
            : state.campaigns.find((x) => x.generation_id === key && x.status === "generating");
          if (c) {
            c.status = "error";
            c.error = msg;
            c.updated_at = now;
          }
        } else if (sql.includes("UPDATE campaigns SET status='generating'")) {
          const [now, key] = binds;
          const c = sql.includes("WHERE id=?")
            ? state.campaigns.find((x) => x.id === key)
            : state.campaigns.find((x) => x.generation_id === key);
          if (c) {
            c.status = "generating";
            c.error = null;
            c.updated_at = now;
          }
        } else if (sql.includes("UPDATE projects SET status='claimed', stage='Moteur connecté'")) {
          const [lease, now, ...pausedIds] = binds;
          const p = state.projects
            .filter((x) => x.status === "queued" && !(x.campaign_id && pausedIds.includes(x.campaign_id)))
            .sort((a, b) => (a.created_at || 0) - (b.created_at || 0))[0];
          if (p) {
            p.status = "claimed";
            p.stage = "Moteur connecté";
            p.progress = 3;
            p.lease_until = lease;
            p.attempts = (p.attempts || 0) + 1;
            p.updated_at = now;
            results.push({ ...p });
          }
        } else if (sql.includes("INSERT INTO settings")) {
          const [key, value] = binds;
          state.settings[key] = String(value);
        }
        return { success: true, meta: { changes: 0 }, results };
      },
    };
    return api;
  };
  return {
    RUNNER_SECRET: "test-secret",
    SESSION_SECRET: "test-session",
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
            if (st) {
              st.created++;
              st.createdNames.push(params?.name);
            }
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
            if (st) {
              st.stopped++;
              st.stoppedNames.push(this.name);
            }
          }
          async delete() {
            const st = globalThis.__sbStub;
            if (st) {
              st.deleted++;
              st.deletedNames.push(this.name);
            }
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
const outWd = path.join(dir, "watchdog-only.mjs");
await build({
  entryPoints: [path.resolve("src/worker/watchdog.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: outWd,
  logLevel: "error",
  plugins: [sandboxStubPlugin],
});
const { queuedProjectInfo } = await import(pathToFileURL(outWd).href);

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

  await check("blocage anti-robot : relance auto sur sandbox fraîche et suppression de l'ancienne", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "downloading", attempts: 1, source_type: "campaign", campaign_id: "c1" }));
    state.campaigns.push({ id: "c1", generation_id: "p1", status: "generating", error: "ancienne erreur" });
    state.settings.cloud_runner_last_seen = String(Date.now());
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/projects/p1/anti-bot", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
        body: JSON.stringify({ reason: "youtube-antibot" }),
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.accepted, true);
    assert.equal(body.relaunch, 1);
    assert.equal(body.maxRelaunches, 2);
    assert.match(body.sandbox, /^clipio-render-f[a-z0-9]+$/);
    assert.notEqual(body.sandbox, "clipio-render");
    assert.equal(state.projects[0].status, "queued");
    assert.match(state.projects[0].stage, /sandbox fraîche/);
    assert.ok(Number(state.settings.sandbox_boot_until) > Date.now(), "délai de bootstrap enregistré pour le watchdog");
    assert.equal(state.projects[0].attempts, 1, "la tentative de relance est comptée au prochain claim");
    assert.equal(state.projects[0].error, null);
    assert.equal(state.campaigns[0].status, "generating");
    assert.equal(state.campaigns[0].error, null);
    assert.equal(state.settings.sandbox_name, body.sandbox);
    assert.equal(state.settings.cloud_runner_last_seen, "0");
    assert.equal(state.created, 1);
    assert.deepEqual(state.createdNames, [body.sandbox]);
    assert.equal(state.commands.length, 1);
    assert.equal(state.commands[0].name, body.sandbox);
    assert.equal(state.commands[0].cmd.env.RUNNER_SANDBOX_NAME, body.sandbox);
    assert.equal(state.deleted, 1);
    assert.deepEqual(state.deletedNames, ["clipio-render"]);
  });

  await check("anti-robot : 2e relance acceptée puis 3e bloquée (plafond), aucune sandbox recréée", async () => {
    const state = makeState();
    state.projects.push(project("p2", { status: "downloading", attempts: 2 }));
    state.settings.sandbox_name = "clipio-render-fold";
    installStub(state);
    const env = makeEnv(state);
    const call = () =>
      worker.fetch(
        new Request("https://example.test/api/runner/projects/p2/anti-bot", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
          body: "{}",
        }),
        env,
        { waitUntil() {} },
      );
    const second = await (await call()).json();
    assert.equal(second.accepted, true);
    assert.equal(second.relaunch, 2);
    assert.equal(second.previousSandbox, "clipio-render-fold");
    assert.notEqual(second.sandbox, "clipio-render-fold");
    assert.deepEqual(state.deletedNames, ["clipio-render-fold"]);
    const createdAfterSecond = state.created;
    const deletedAfterSecond = state.deleted;
    state.projects[0].status = "downloading";
    state.projects[0].attempts = 3;
    const third = await (await call()).json();
    assert.equal(third.accepted, false);
    assert.equal(third.reason, "exhausted");
    assert.equal(state.created, createdAfterSecond);
    assert.equal(state.deleted, deletedAfterSecond);
    assert.equal(state.projects[0].status, "downloading");
  });

  await check("anti-robot : appel répété idempotent et projet déjà terminé ignoré", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "queued", attempts: 1, stage: "Relance automatique sur une sandbox fraîche (anti-robot YouTube 1/2)" }));
    state.settings.sandbox_name = "clipio-render-fnew";
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/projects/p1/anti-bot", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
        body: "{}",
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(body.accepted, true);
    assert.equal(body.alreadyQueued, true);
    assert.equal(body.sandbox, "clipio-render-fnew");
    assert.equal(state.created, 0);
    assert.equal(state.deleted, 0);
    state.projects.push(project("p3", { status: "done", attempts: 1 }));
    const done = await worker.fetch(
      new Request("https://example.test/api/runner/projects/p3/anti-bot", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
        body: "{}",
      }),
      env,
      { waitUntil() {} },
    );
    const doneBody = await done.json();
    assert.equal(doneBody.accepted, false);
    assert.equal(doneBody.reason, "not-active");
    assert.equal(state.created, 0);
  });

  await check("sleep : un ancien nom de sandbox n'arrête pas la sandbox fraîche active", async () => {
    const state = makeState();
    state.settings.sandbox_name = "clipio-render-fnew";
    state.settings.cloud_runner_last_seen = String(Date.now());
    installStub(state);
    const env = makeEnv(state);
    const sleep = (body) =>
      worker.fetch(
        new Request("https://example.test/api/runner/sleep", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
          body: JSON.stringify(body),
        }),
        env,
        { waitUntil() {} },
      );
    const old = await (await sleep({ name: "clipio-render" })).json();
    assert.equal(old.stopped, false);
    assert.equal(old.ignored, true);
    assert.equal(state.stopped, 0);
    assert.notEqual(state.settings.cloud_runner_last_seen, "0");
    const current = await (await sleep({ name: "clipio-render-fnew" })).json();
    assert.equal(current.stopped, true);
    assert.deepEqual(state.stoppedNames, ["clipio-render-fnew"]);
    assert.equal(state.settings.cloud_runner_last_seen, "0");
  });

  await check("anti-robot : échec de création de la sandbox fraîche → projet restauré tel quel", async () => {
    const state = makeState();
    const now = Date.now();
    state.projects.push(
      project("p1", {
        status: "downloading",
        stage: "Téléchargement de la vidéo",
        error: "ancienne erreur",
        progress: 42,
        attempts: 1,
        lease_until: now + 600000,
        updated_at: now - 5000,
      }),
    );
    state.fail = true;
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/projects/p1/anti-bot", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
        body: "{}",
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(body.accepted, false);
    assert.equal(body.reason, "sandbox-failed");
    assert.match(body.error, /panne sandbox simulée/);
    const p = state.projects[0];
    assert.equal(p.status, "downloading");
    assert.equal(p.stage, "Téléchargement de la vidéo");
    assert.equal(p.error, "ancienne erreur");
    assert.equal(p.progress, 42);
    assert.equal(p.attempts, 1);
    assert.equal(p.lease_until, now + 600000);
    assert.equal(p.updated_at, now - 5000);
    assert.equal(state.created, 0);
    assert.equal(state.deleted, 0);
    assert.equal(state.settings.sandbox_name, undefined);
  });

  await check("anti-robot : projet déjà en cours de relance (claimed) → idempotent sans nouvelle sandbox", async () => {
    const state = makeState();
    state.projects.push(
      project("p1", {
        status: "claimed",
        stage: "Relance automatique sur une sandbox fraîche (anti-robot YouTube 1/2)",
        attempts: 1,
      }),
    );
    state.settings.sandbox_name = "clipio-render-fnew";
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/projects/p1/anti-bot", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
        body: "{}",
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(body.accepted, true);
    assert.equal(body.alreadyQueued, true);
    assert.equal(body.sandbox, "clipio-render-fnew");
    assert.equal(state.created, 0);
    assert.equal(state.deleted, 0);
  });

  await check("watchdog : n'arrête ni ne relance une sandbox fraîche en cours de bootstrap", async () => {
    const state = makeState();
    const now = Date.now();
    state.projects.push(project("p1", { status: "queued", updated_at: now - 120000 }));
    state.settings.cloud_runner_last_seen = String(now);
    state.settings.sandbox_boot_until = String(now + 600000);
    state.settings.sandbox_name = "clipio-render-fnew";
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/watchdog", {
        method: "POST",
        headers: { authorization: "Bearer test-secret" },
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.match(body.detail, /sandbox fraîche en cours de démarrage/);
    assert.equal(body.stopped, false);
    assert.equal(body.dispatched, false);
    assert.equal(state.stopped, 0);
    assert.equal(state.created, 0);
  });

  await check("watchdog : relance GitHub anti-robot en cours de grâce → aucun échec, aucun nouveau run", async () => {
    const state = makeState();
    const now = Date.now();
    state.projects.push(project("p1", { status: "queued", stage: "Relance automatique (anti-robot YouTube 1/2) — nouveau run cloud", updated_at: now - 120000 }));
    state.settings.fresh_mode = "github";
    state.settings.sandbox_boot_until = String(now + 300000);
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued");
    assert.equal(state.projects[0].error, null);
    assert.equal(state.created, 0);
    assert.match(lastStatus(state).detail, /sandbox fraîche en cours de démarrage/);
  });

  await check("watchdog : grâce GitHub expirée sans heartbeat → projet gardé en file, un seul nouveau run, état effacé", async () => {
    const state = makeState();
    const now = Date.now();
    state.projects.push(project("p1", { status: "queued", stage: "Relance automatique (anti-robot YouTube 2/2) — nouveau run cloud", updated_at: now - 420000 }));
    state.settings.fresh_mode = "github";
    state.settings.sandbox_boot_until = String(now - 60000);
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.projects[0].status, "queued", "le projet ne passe jamais en erreur pour une relance GitHub");
    assert.equal(state.projects[0].error, null);
    assert.equal(state.created, 1);
    assert.equal(state.stopped, 0);
    assert.equal(state.settings.fresh_mode, "");
    assert.equal(state.settings.sandbox_boot_until, "0");
    const st = lastStatus(state);
    assert.equal(st.dispatched, true);
    assert.match(st.detail, /run cloud \(GitHub Actions\) relancé/);
  });

  await check("claim : un run qui reprend le projet efface l'état de relance GitHub", async () => {
    const state = makeState();
    const now = Date.now();
    state.projects.push(project("p1", { status: "queued" }));
    state.settings.fresh_mode = "github";
    state.settings.sandbox_boot_until = String(now + 300000);
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/claim", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
        body: "{}",
      }),
      env,
      { waitUntil() {} },
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.project?.id, "p1");
    assert.equal(state.projects[0].status, "claimed");
    assert.equal(state.settings.fresh_mode, "");
    assert.equal(state.settings.sandbox_boot_until, "0");
  });

  await check("claim : projet de campagne en pause non réclamé, puis réclamé après reprise", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "queued", campaign_id: "c1" }));
    state.campaigns.push({ id: "c1", brief: { paused: true }, status: "error" });
    installStub(state);
    const env = makeEnv(state);
    const claim = () =>
      worker.fetch(
        new Request("https://example.test/api/runner/claim", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
          body: "{}",
        }),
        env,
        { waitUntil() {} },
      );
    const res = await claim();
    assert.equal(res.status, 204, "aucun projet réclamé tant que la campagne est en pause (reçu " + res.status + ")");
    assert.equal(state.projects[0].status, "queued");
    state.campaigns[0].brief = { paused: false };
    const res2 = await claim();
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.project?.id, "p1");
    assert.equal(state.projects[0].status, "claimed");
  });

  await check("retry : refusé (409) quand la campagne est en pause", async () => {
    const state = makeState();
    state.projects.push(project("p2", { status: "error", error: "Campagne mise en pause.", campaign_id: "c1", source_type: "campaign" }));
    state.campaigns.push({ id: "c1", brief: { paused: true }, status: "error" });
    installStub(state);
    const env = makeEnv(state);
    // Cookie de session signé (HMAC-SHA256) pour passer l'auth du studio.
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sig = crypto.createHmac("sha256", "test-session").update(`cg2:${exp}:owner`).digest("base64url");
    const res = await worker.fetch(
      new Request("https://example.test/api/projects/p2/retry", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `cg_session=${exp}.owner.${sig}` },
        body: "{}",
      }),
      env,
      { waitUntil() {} },
    );
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.match(String(body.error || body.message || JSON.stringify(body)), /en pause/i);
    assert.equal(state.projects[0].status, "error", "le projet reste en erreur tant que la campagne est en pause");
  });

  await check("watchdog : projets en file d'une campagne en pause → ignorés, aucun run lancé", async () => {
    const state = makeState();
    state.projects.push(project("p1", { status: "queued", updated_at: Date.now() - 200000, campaign_id: "c1" }));
    state.campaigns.push({ id: "c1", brief: { paused: true }, status: "error" });
    installStub(state);
    const env = makeEnv(state);
    await runScheduled(env);
    assert.equal(state.created, 0, "aucun run pour un projet de campagne en pause");
    assert.equal(state.projects[0].status, "queued");
    assert.equal(lastStatus(state).detail, "file vide");
  });

  await check("reprise de campagne : restaure la génération interrompue par la pause et relance le moteur", async () => {
    const state = makeState();
    state.projects.push(
      project("p1", { status: "error", error: "Campagne mise en pause.", campaign_id: "c1", source_type: "campaign", attempts: 3 }),
    );
    state.campaigns.push({
      id: "c1",
      slug: "la-rgt",
      name: "la RGT",
      status: "error",
      error: "Campagne mise en pause.",
      generation_id: "p1",
      brief: { paused: true, name: "la RGT" },
    });
    installStub(state);
    const env = makeEnv(state);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sig = crypto.createHmac("sha256", "test-session").update(`cg2:${exp}:owner`).digest("base64url");
    const res = await worker.fetch(
      new Request("https://example.test/api/campaigns/c1/pause", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `cg_session=${exp}.owner.${sig}` },
        body: JSON.stringify({ paused: false }),
      }),
      env,
      { waitUntil() {} },
    );
    assert.equal(res.status, 200);
    const p = state.projects[0];
    assert.equal(p.status, "queued", "la génération interrompue par la pause repart en file");
    assert.equal(p.error, null);
    assert.equal(p.attempts, 0);
    const c = state.campaigns[0];
    assert.equal(c.status, "generating", "la campagne repasse en génération");
    assert.equal(c.error, null);
    assert.equal(c.generation_id, "p1");
    assert.ok(state.created >= 1, "le moteur est relancé");
  });

  await check("watchdog : stop et relance utilisent le nom de la sandbox active après rotation", async () => {
    const state = makeState();
    const now = Date.now();
    state.projects.push(project("p1", { status: "downloading", lease_until: now - 1000, updated_at: now - 300000, attempts: 1 }));
    state.settings.cloud_runner_last_seen = String(now);
    state.settings.sandbox_name = "clipio-render-fnew";
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/watchdog", {
        method: "POST",
        headers: { authorization: "Bearer test-secret" },
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.stopped, true);
    assert.equal(body.dispatched, true);
    assert.deepEqual(state.stoppedNames, ["clipio-render-fnew"]);
    assert.deepEqual(state.createdNames, ["clipio-render-fnew"]);
  });

  await check("fail : échec tardif d'une ancienne sandbox ou pendant la relance ignoré", async () => {
    const state = makeState();
    state.settings.sandbox_name = "clipio-render-fnew";
    state.projects.push(project("p1", { status: "downloading", stage: "Téléchargement", error: null }));
    state.projects.push(
      project("p2", {
        status: "claimed",
        stage: "Relance automatique sur une sandbox fraîche (anti-robot YouTube 1/2)",
        attempts: 1,
      }),
    );
    installStub(state);
    const env = makeEnv(state);
    const fail = (id, body) =>
      worker.fetch(
        new Request(`https://example.test/api/runner/projects/${id}/fail`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer test-secret" },
          body: JSON.stringify(body),
        }),
        env,
        { waitUntil() {} },
      );
    const old = await (await fail("p1", { error: "échec tardif", sandbox: "clipio-render" })).json();
    assert.equal(old.ignored, true);
    assert.equal(old.reason, "old-sandbox");
    assert.equal(state.projects[0].status, "downloading");
    assert.equal(state.projects[0].error, null);
    const relaunching = await (await fail("p2", { error: "échec tardif", sandbox: "clipio-render-fnew" })).json();
    assert.equal(relaunching.ignored, true);
    assert.equal(relaunching.reason, "relaunch-in-progress");
    assert.equal(state.projects[1].status, "claimed");
    const current = await (await fail("p1", { error: "échec réel", sandbox: "clipio-render-fnew" })).json();
    assert.equal(current.ignored, undefined);
    assert.equal(state.projects[0].status, "error");
    assert.equal(state.projects[0].error, "échec réel");
  });

  await check("watchdog : bootstrap d'une sandbox fraîche en échec → projet en erreur, sandbox nettoyée", async () => {
    const state = makeState();
    const now = Date.now();
    const stage = "Relance automatique sur une sandbox fraîche (anti-robot YouTube 1/2)";
    state.projects.push(project("p1", { status: "queued", stage, updated_at: now - 120000, campaign_id: "c1", source_type: "campaign" }));
    state.campaigns.push({ id: "c1", generation_id: "p1", status: "generating", error: null });
    state.settings.sandbox_boot_until = String(now - 1000);
    state.settings.sandbox_name = "clipio-render-fdead";
    state.settings.cloud_runner_last_seen = "0";
    installStub(state);
    const env = makeEnv(state);
    const res = await worker.fetch(
      new Request("https://example.test/api/runner/watchdog", {
        method: "POST",
        headers: { authorization: "Bearer test-secret" },
      }),
      env,
      { waitUntil() {} },
    );
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.failed, 1);
    assert.match(body.detail, /sandbox fraîche non démarrée/);
    assert.equal(state.projects[0].status, "error");
    assert.equal(state.projects[0].stage, "Erreur");
    assert.match(state.projects[0].error, /n'a pas pu démarrer/);
    assert.equal(state.campaigns[0].status, "error");
    assert.match(state.campaigns[0].error, /n'a pas pu démarrer/);
    assert.deepEqual(state.deletedNames, ["clipio-render-fdead"]);
    assert.equal(state.settings.sandbox_name, "clipio-render");
    assert.equal(state.settings.sandbox_boot_until, "0");
    assert.equal(state.settings.cloud_runner_last_seen, "0");
    assert.equal(state.stopped, 0);
    assert.equal(state.created, 0);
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

  await check("file d'attente expliquée : quota Vercel (date de reset), panne moteur, moteur occupé, démarrage", async () => {
    const now = Date.now();
    let state = makeState();
    let env = makeEnv(state);
    // Quota Hobby : date de réinitialisation extraite du détail watchdog.
    state.settings.watchdog_last_status = JSON.stringify({
      detail:
        "Sandbox Vercel : Status code 402 is not ok: Hobby plan usage limit exceeded. Limit will be reset on 2027-01-01T00:00:00.000Z. Please upgrade to a Pro plan to continue using Vercel Sandbox.",
    });
    let info = await queuedProjectInfo(env, now);
    assert.equal(info.reason, "quota");
    assert.equal(info.retryAt, Date.parse("2027-01-01T00:00:00.000Z"));
    assert.equal(info.detail, undefined);
    // Quota sans date : pas de date inventée.
    state.settings.watchdog_last_status = JSON.stringify({ detail: "Sandbox Vercel : quota atteint" });
    info = await queuedProjectInfo(env, now);
    assert.equal(info.reason, "quota");
    assert.equal(info.retryAt, null);
    // Panne du moteur hors quota : détail technique court conservé.
    state.settings.watchdog_last_status = JSON.stringify({ detail: "Sandbox Vercel : panne sandbox simulée" });
    info = await queuedProjectInfo(env, now);
    assert.equal(info.reason, "engine");
    assert.match(info.detail, /panne sandbox simulée/);
    // Runner en ligne : un autre projet tourne, celui-ci passe juste après.
    state = makeState();
    state.settings.cloud_runner_last_seen = String(now);
    env = makeEnv(state);
    info = await queuedProjectInfo(env, now);
    assert.equal(info.reason, "busy");
    // Rien de connu : le moteur se prépare.
    state = makeState();
    env = makeEnv(state);
    info = await queuedProjectInfo(env, now);
    assert.equal(info.reason, "starting");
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

  await check("auth : rôles propriétaire / ami séparés dans le cookie signé", async () => {
    const env = { ...makeEnv(makeState()), STUDIO_PASSWORD: "code-proprio", STUDIO_FRIEND_PASSWORD: "code-ami" };
    const login = async (password) => {
      const res = await worker.fetch(
        new Request("https://example.test/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password }),
        }),
        env,
        { waitUntil() {} },
      );
      return { status: res.status, cookie: (res.headers.get("set-cookie") || "").split(";")[0] };
    };
    const owner = await login("code-proprio");
    const friend = await login("code-ami");
    assert.equal(owner.status, 200);
    assert.equal(friend.status, 200);
    assert.match(owner.cookie, /^cg_session=\d+\.owner\./);
    assert.match(friend.cookie, /^cg_session=\d+\.friend\./);
    const me = async (cookie) => {
      const res = await worker.fetch(
        new Request("https://example.test/api/auth/me", { headers: { cookie } }),
        env,
        { waitUntil() {} },
      );
      return res.json();
    };
    assert.equal((await me(owner.cookie)).role, "owner");
    assert.equal((await me(friend.cookie)).role, "friend");
    // Rôle altéré (friend → owner) : signature invalide, session refusée.
    assert.equal((await me(friend.cookie.replace(".friend.", ".owner."))).authed, false);
    // Ancien cookie cg1 : refusé (reconnexion nécessaire).
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const oldSig = crypto.createHmac("sha256", "test-session").update(`cg1:${exp}`).digest("base64url");
    assert.equal((await me(`cg_session=${exp}.${oldSig}`)).authed, false);
    assert.equal((await login("mauvais-code")).status, 401);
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
// Le bundle serveur garde des sockets et minuteurs ouverts : on termine proprement le test.
process.exit(0);
