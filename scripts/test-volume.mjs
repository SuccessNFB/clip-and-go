// Vérification du rendu multi-sessions des campagnes (volume : au-delà de 4 talks) :
// - POST /api/runner/projects/:id/checkpoint : clips du talk + point de reprise + liste des
//   talks clippés enregistrés dans le MÊME batch atomique ;
// - POST /api/runner/projects/:id/yield : le projet retourne en file (attempts=0) pour une
//   nouvelle session, la campagne reste en génération ;
// - GET /api/runner/projects/:id/checkpoint : reprise avec talks clippés et prochain index ;
// - POST /api/runner/projects/:id/complete final:true : finalise sans renvoyer les clips,
//   écrit le manifeste avec tous les clips publiés, supprime le point de reprise, un seul digest ;
// - cas qualité vide (0 clip au-dessus du seuil) et refus d'un final sans aucun clip.
// Lancement : npm run test:volume
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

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

const sandboxStubPlugin = {
  name: "sandbox-stub",
  setup(b) {
    b.onResolve({ filter: /^@vercel\/sandbox$/ }, () => ({ path: "sandbox-stub", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: `
        export class Sandbox {
          constructor(name) { this.name = name; }
          static async getOrCreate(params) { return new Sandbox(params?.name); }
          static async get(params) { return new Sandbox(params?.name); }
          async runCommand() { return { exitCode: 0, stdout: async () => "", stderr: async () => "" }; }
          async extendTimeout() {}
          async stop() {}
          async delete() {}
        }
      `,
      loader: "js",
    }));
  },
};

const dir = await mkdtemp(path.join(tmpdir(), "cg-volume-"));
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

const BRIEF = JSON.stringify({
  strict: true,
  platform: "tiktok",
  style: "terracotta",
  engine: "remotion",
  clipCount: 4,
  sfx: true,
  cutSilences: true,
  music: "",
});

function makeState() {
  return {
    settings: {},
    campaigns: [],
    projects: [],
    clips: [],
    uploads: {},
    batches: [],
  };
}

function makeEnv(state) {
  const prepare = (sql) => {
    let binds = [];
    const stmt = {
      bind(...args) {
        binds = args;
        return stmt;
      },
      async all() {
        if (/SELECT key, value FROM settings/.test(sql)) {
          return { results: Object.entries(state.settings).map(([key, value]) => ({ key, value: String(value) })) };
        }
        if (sql.includes("SELECT id, idx FROM clips WHERE project_id = ?")) {
          return { results: state.clips.filter((c) => c.project_id === binds[0]).map((c) => ({ id: c.id, idx: c.idx })) };
        }
        if (sql.includes("SELECT * FROM clips WHERE project_id = ? AND video_url IS NOT NULL ORDER BY idx ASC")) {
          return {
            results: state.clips
              .filter((c) => c.project_id === binds[0] && c.video_url)
              .sort((a, b) => a.idx - b.idx)
              .map((c) => ({ ...c })),
          };
        }
        return { results: [] };
      },
      async first() {
        if (sql.includes("SELECT * FROM projects WHERE id = ?")) {
          const p = state.projects.find((x) => x.id === binds[0]);
          return p ? { ...p } : null;
        }
        if (sql.includes("SELECT * FROM campaigns WHERE id = ?")) {
          const c = state.campaigns.find((x) => x.id === binds[0]);
          return c ? { ...c } : null;
        }
        if (sql.includes("SELECT value FROM settings WHERE key = ?")) {
          return binds[0] in state.settings ? { value: String(state.settings[binds[0]]) } : null;
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM clips WHERE project_id = ? AND video_url IS NOT NULL")) {
          return { n: state.clips.filter((c) => c.project_id === binds[0] && c.video_url).length };
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE campaign_id IS NOT NULL AND status IN")) {
          const statuses = binds;
          return { n: state.projects.filter((p) => p.campaign_id && statuses.includes(p.status)).length };
        }
        return null;
      },
      async run() {
        if (sql.includes("UPDATE clips SET video_url=?, cover_url=?")) {
          const [videoUrl, cover, engine, width, height, durationSec, sizeBytes, projectId, idx] = binds;
          for (const c of state.clips) {
            if (c.project_id === projectId && c.idx === idx) {
              Object.assign(c, {
                video_url: videoUrl,
                cover_url: cover,
                render_engine: engine,
                width,
                height,
                duration_sec: durationSec,
                size_bytes: sizeBytes,
              });
            }
          }
        } else if (sql.includes("INSERT INTO clips (")) {
          const b = binds;
          state.clips.push({
            id: b[0],
            project_id: b[1],
            idx: b[2],
            title: b[3],
            hook: b[4],
            description: b[5],
            caption: b[6],
            hashtags: b[7],
            quote: b[8],
            reason: b[9],
            start_sec: b[10],
            end_sec: b[11],
            score: b[12],
            video_url: b[13],
            cover_url: b[14],
            render_engine: b[15],
            width: b[16],
            height: b[17],
            duration_sec: b[18],
            size_bytes: b[19],
            created_at: b[20],
          });
        } else if (sql.includes("UPDATE projects SET lease_until=?, updated_at=? WHERE id=?")) {
          const p = state.projects.find((x) => x.id === binds[2]);
          if (p) Object.assign(p, { lease_until: binds[0], updated_at: binds[1] });
        } else if (sql.includes("INSERT INTO settings")) {
          state.settings[binds[0]] = String(binds[1]);
        } else if (sql.includes("DELETE FROM settings WHERE key = ?")) {
          delete state.settings[binds[0]];
        } else if (sql.includes("UPDATE projects SET status='queued'")) {
          const p = state.projects.find((x) => x.id === binds[3]);
          if (p) Object.assign(p, { status: "queued", progress: binds[0], stage: binds[1], error: null, lease_until: null, attempts: 0, updated_at: binds[2] });
        } else if (sql.includes("UPDATE projects SET status='done'")) {
          const p = state.projects.find((x) => x.id === binds[3]);
          if (p) Object.assign(p, { status: "done", progress: 100, stage: binds[0], error: null, lease_until: null, updated_at: binds[2] });
        } else if (sql.includes("UPDATE campaigns SET status='generating'")) {
          const c = state.campaigns.find((x) => x.id === binds[1]);
          if (c) Object.assign(c, { status: "generating", error: null, updated_at: binds[0] });
        } else if (sql.includes("UPDATE campaigns SET status='done'")) {
          const c = state.campaigns.find((x) => x.id === binds[1]);
          if (c) Object.assign(c, { status: "done", error: null, updated_at: binds[0] });
        }
        return { success: true };
      },
    };
    return stmt;
  };
  return {
    DB: {
      prepare,
      async batch(stmts) {
        state.batches.push({ batch: stmts.length });
        for (const s of stmts) await s.run();
        return [];
      },
    },
    UPLOADS: {
      async put(key, value) {
        state.uploads[key] = String(value);
      },
      async get() {
        return null;
      },
      async delete() {},
    },
    RUNNER_SECRET: "test-secret",
    APP_NAME: "CLIP & GO",
    APP_URL: "http://localhost",
    GITHUB_REPO: "SuccessNFB/clip-and-go",
    CHUNK_MB: "4",
    MAX_SOURCE_MIN: "45",
  };
}

async function call(env, method, url, body, bearer = "test-secret") {
  const headers = { "content-type": "application/json" };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  const res = await worker.fetch(
    new Request(`https://example.test${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined }),
    env,
    { waitUntil() {} },
  );
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const state = makeState();
state.campaigns.push({ id: "cmp_1", slug: "alpha", name: "Alpha", status: "generating", brief: BRIEF, generation_id: "prj_1" });
state.projects.push({
  id: "prj_1",
  title: "Alpha — clips",
  source_type: "campaign",
  campaign_id: "cmp_1",
  status: "rendering",
  progress: 30,
  stage: "Talk 1",
  options: JSON.stringify({ qualityMin: 90, skipClipped: true }),
  attempts: 1,
  created_at: 1000,
  updated_at: 1000,
});
// Lignes créées par l'analyse (sans vidéo tant que le talk n'est pas publié).
state.clips.push({ id: "clip_a", project_id: "prj_1", idx: 0, title: "T1", hook: "T1", score: 95, video_url: null });
state.clips.push({ id: "clip_b", project_id: "prj_1", idx: 1, title: "T2", hook: "T2", score: 93, video_url: null });
const env = makeEnv(state);

await check("routes runner checkpoint / yield protégées par RUNNER_SECRET", async () => {
  const a = await call(env, "GET", "/api/runner/projects/prj_1/checkpoint", null, "");
  const b = await call(env, "POST", "/api/runner/projects/prj_1/yield", {}, "mauvais");
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
});

await check("checkpoint talk 1 : clips publiés + point de reprise + talks clippés dans le même batch atomique", async () => {
  state.batches.length = 0;
  const res = await call(env, "POST", "/api/runner/projects/prj_1/checkpoint", {
    doneVideo: "talk-1.mp4",
    clips: [
      {
        idx: 0,
        videoUrl: "https://github.com/SuccessNFB/clip-and-go/releases/download/media-prj_1/clip-1-prj_1.mp4",
        coverUrl: "https://github.com/SuccessNFB/clip-and-go/releases/download/media-prj_1/cover-1-prj_1.jpg",
        renderEngine: "remotion",
        width: 2160,
        height: 3840,
        durationSec: 21,
        sizeBytes: 5000000,
      },
    ],
    checkpoint: {
      doneVideos: ["talk-1.mp4"],
      nextIdx: 1,
      totalClips: 1,
      clipMetas: [{ idx: 0, engine: "remotion", width: 2160, height: 3840, durationSec: 21 }],
      sessions: 1,
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.clips, 1);
  const clip = state.clips.find((c) => c.idx === 0 && c.project_id === "prj_1");
  assert.match(clip.video_url, /clip-1-prj_1\.mp4$/);
  assert.equal(clip.cover_url.includes("cover-1-prj_1.jpg"), true);
  const cp = JSON.parse(state.settings["campaign_checkpoint_prj_1"]);
  assert.deepEqual(cp.doneVideos, ["talk-1.mp4"]);
  assert.equal(cp.nextIdx, 1);
  assert.equal(cp.totalClips, 1);
  assert.equal(cp.clipMetas.length, 1);
  assert.deepEqual(JSON.parse(state.settings["campaign_clipped_cmp_1"]), ["talk-1.mp4"]);
  // Un seul batch : mise à jour du clip + bail projet + point de reprise + talks clippés.
  assert.equal(state.batches.length, 1, "un seul batch atomique");
  assert.equal(state.batches[0].batch, 4, "clip + bail + checkpoint + campagne clippée");
  assert.equal(state.projects[0].lease_until > Date.now(), true, "bail prolongé");
});

await check("yield : le projet retourne en file (attempts=0), la campagne reste en génération, reprise intacte", async () => {
  const res = await call(env, "POST", "/api/runner/projects/prj_1/yield", {
    stage: "Suite au prochain passage — 1/2 talk(s) traité(s), 1 clip(s) prêt(s)",
    progress: 48,
  });
  assert.equal(res.status, 200);
  const p = state.projects[0];
  assert.equal(p.status, "queued");
  assert.equal(p.attempts, 0);
  assert.equal(p.lease_until, null);
  assert.match(p.stage, /Suite au prochain passage/);
  assert.equal(p.progress, 48);
  assert.equal(state.campaigns[0].status, "generating");
  const rep = await call(env, "GET", "/api/runner/projects/prj_1/checkpoint");
  assert.equal(rep.status, 200);
  assert.deepEqual(rep.data.checkpoint.doneVideos, ["talk-1.mp4"]);
  assert.equal(rep.data.checkpoint.nextIdx, 1);
  assert.deepEqual(rep.data.campaignClipped, ["talk-1.mp4"]);
});

await check("session 2 : talk 2 publié puis finalisation sans renvoyer les clips (manifeste complet, 1 digest, checkpoint supprimé)", async () => {
  state.projects[0].status = "rendering";
  const ck = await call(env, "POST", "/api/runner/projects/prj_1/checkpoint", {
    doneVideo: "talk-2.mp4",
    clips: [
      {
        idx: 1,
        videoUrl: "https://github.com/SuccessNFB/clip-and-go/releases/download/media-prj_1/clip-2-prj_1.mp4",
        coverUrl: "https://github.com/SuccessNFB/clip-and-go/releases/download/media-prj_1/cover-2-prj_1.jpg",
        renderEngine: "remotion",
        width: 2160,
        height: 3840,
        durationSec: 18,
        sizeBytes: 4200000,
      },
    ],
    checkpoint: {
      doneVideos: ["talk-1.mp4", "talk-2.mp4"],
      nextIdx: 2,
      totalClips: 2,
      clipMetas: [
        { idx: 0, engine: "remotion", width: 2160, height: 3840, durationSec: 21 },
        { idx: 1, engine: "remotion", width: 2160, height: 3840, durationSec: 18 },
      ],
      sessions: 2,
    },
  });
  assert.equal(ck.status, 200);
  assert.deepEqual(JSON.parse(state.settings["campaign_clipped_cmp_1"]), ["talk-1.mp4", "talk-2.mp4"]);
  const done = await call(env, "POST", "/api/runner/projects/prj_1/complete", {
    final: true,
    clips: [],
    durationSec: 60,
    meta: { sessions: 2, clips: [] },
  });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.clips, 0);
  const p = state.projects[0];
  assert.equal(p.status, "done");
  assert.equal(p.stage, "Clips prêts");
  assert.equal(state.campaigns[0].status, "done");
  assert.equal("campaign_checkpoint_prj_1" in state.settings, false, "point de reprise supprimé après finalisation");
  const manifest = JSON.parse(state.uploads["manifest/prj_1"]);
  assert.equal(manifest.clips.length, 2, "manifeste : les 2 clips publiés en 2 sessions");
  assert.match(manifest.clips[0].videoUrl, /clip-1-prj_1\.mp4$/);
  assert.match(manifest.clips[1].videoUrl, /clip-2-prj_1\.mp4$/);
  assert.equal(manifest.render.sessions, 2);
  const notes = JSON.parse(state.settings.automation_notifications || "[]");
  assert.equal(notes.length, 1, "un seul message de fin");
  assert.equal(notes[0].title, "2 clips prêts pour 1 campagne");
  assert.deepEqual(JSON.parse(state.settings.automation_pending || "[]"), []);
});

await check("qualité vide : final emptyOk sans clip → « Aucun clip au-dessus de 90/100 », rien publié", async () => {
  const s2 = makeState();
  s2.campaigns.push({ id: "cmp_2", slug: "beta", name: "Beta", status: "generating", brief: BRIEF, generation_id: "prj_2" });
  s2.projects.push({
    id: "prj_2",
    title: "Beta — clips",
    source_type: "campaign",
    campaign_id: "cmp_2",
    status: "rendering",
    progress: 90,
    stage: "Talk 2",
    options: JSON.stringify({ qualityMin: 90 }),
    attempts: 0,
    created_at: 1000,
    updated_at: 1000,
  });
  const e2 = makeEnv(s2);
  const res = await call(e2, "POST", "/api/runner/projects/prj_2/complete", {
    final: true,
    clips: [],
    emptyOk: true,
    minScore: 90,
    meta: { sessions: 2 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(s2.projects[0].status, "done");
  assert.equal(s2.projects[0].stage, "Aucun clip au-dessus de 90/100");
  assert.equal(JSON.parse(s2.uploads["manifest/prj_2"]).clips.length, 0);
  const notes = JSON.parse(s2.settings.automation_notifications || "[]");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].kind, "quality_empty");
});

await check("final sans aucun clip publié et sans emptyOk → refusé (400)", async () => {
  const s3 = makeState();
  s3.campaigns.push({ id: "cmp_3", slug: "gamma", name: "Gamma", status: "generating", brief: BRIEF, generation_id: "prj_3" });
  s3.projects.push({
    id: "prj_3",
    title: "Gamma — clips",
    source_type: "campaign",
    campaign_id: "cmp_3",
    status: "rendering",
    progress: 50,
    stage: "Talk 1",
    options: "{}",
    attempts: 0,
    created_at: 1000,
    updated_at: 1000,
  });
  const e3 = makeEnv(s3);
  const res = await call(e3, "POST", "/api/runner/projects/prj_3/complete", { final: true, clips: [], meta: {} });
  assert.equal(res.status, 400);
  assert.equal(s3.projects[0].status, "rendering", "le projet n'est pas marqué terminé");
  // Un projet déjà terminé n'est pas remis en file par /yield.
  s3.projects[0].status = "done";
  const y = await call(e3, "POST", "/api/runner/projects/prj_3/yield", {});
  assert.equal(y.status, 200);
  assert.equal(y.data.ignored, true);
});

await rm(dir, { recursive: true, force: true }).catch(() => {});
if (failures.length) {
  console.error(`\n${failures.length} test(s) en échec : ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nVolume (multi-sessions) : tous les tests passent.");
