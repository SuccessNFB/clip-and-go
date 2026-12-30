// Vérification de l'agent automatique quotidien : interrupteur ON/OFF, plusieurs campagnes
// actives, idempotence du cron, seuil qualité 90, messages « X clips prêts pour Y campagnes »
// (studio + email Resend simulé) et chaînage de sandbox.
// Lancement : npm run test:automation
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const ACTIVE = ["queued", "claimed", "downloading", "transcribing", "analyzing", "rendering"];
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

const dir = await mkdtemp(path.join(tmpdir(), "cg-auto-"));
const outAuto = path.join(dir, "automation.mjs");
const outAi = path.join(dir, "ai.mjs");
const outSent = path.join(dir, "sentences.mjs");
const outCp = path.join(dir, "checkpoint.mjs");
await build({ entryPoints: [path.resolve("src/worker/automation.ts")], bundle: true, format: "esm", platform: "node", outfile: outAuto, logLevel: "error" });
await build({ entryPoints: [path.resolve("src/worker/ai.ts")], bundle: true, format: "esm", platform: "node", outfile: outAi, logLevel: "error" });
await build({ entryPoints: [path.resolve("src/worker/sentences.ts")], bundle: true, format: "esm", platform: "node", outfile: outSent, logLevel: "error" });
await build({ entryPoints: [path.resolve("src/worker/checkpoint.ts")], bundle: true, format: "esm", platform: "node", outfile: outCp, logLevel: "error" });
const A = await import(pathToFileURL(outAuto).href);
const CP = await import(pathToFileURL(outCp).href);
const { analyzeClips } = await import(pathToFileURL(outAi).href);
const S = await import(pathToFileURL(outSent).href);

function makeState() {
  return {
    settings: {},
    campaigns: [],
    files: [],
    projects: [],
    fetched: [],
    clips: [],
    dispatch: { ok: true, detail: "Rendu lancé dans le cloud Vercel." },
    dispatchCalls: 0,
    nextId: 1,
  };
}

function brief(over = {}) {
  return {
    name: "Campagne",
    style: "terracotta",
    platform: "tiktok",
    engine: "remotion",
    language: "fr",
    minDur: 15,
    maxDur: 60,
    voiceover: false,
    strict: true,
    ...over,
  };
}

function addCampaign(state, id, over = {}) {
  const c = {
    id,
    slug: id,
    name: over.name || `Campagne ${id}`,
    brief: JSON.stringify(brief({ name: over.name || `Campagne ${id}` })),
    status: "draft",
    created_at: 1000 + state.campaigns.length,
    updated_at: 1000,
    ...over,
  };
  state.campaigns.push(c);
  return c;
}

function addRawVideo(state, campaignId, n = 1) {
  for (let i = 0; i < n; i++) {
    state.files.push({
      id: `fil_${state.files.length + 1}`,
      campaign_id: campaignId,
      folder: "raw",
      kind: "video",
      status: "ready",
      name: `video${i}.mov`,
    });
  }
}

function makeEnv(state, over = {}) {
  const settings = state.settings;
  const stmt = (sql) => {
    let binds = [];
    const api = {
      bind(...args) {
        binds = args;
        return api;
      },
      async all() {
        if (/SELECT key, value FROM settings/.test(sql)) {
          return { results: Object.entries(settings).map(([key, value]) => ({ key, value: String(value) })) };
        }
        if (sql.includes("SELECT id, name, status, created_at FROM campaigns")) {
          return { results: state.campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, created_at: c.created_at })) };
        }
        if (sql.includes("SELECT name FROM campaign_files WHERE campaign_id = ?") && sql.includes("created_at <= ?")) {
          const rows = state.files
            .filter(
              (f) =>
                f.campaign_id === binds[0] &&
                f.folder === "raw" &&
                f.kind === "video" &&
                f.status === "ready" &&
                Number(f.created_at ?? 0) <= Number(binds[1]),
            )
            .map((f) => ({ name: f.name || `${f.id}.mov` }));
          return { results: rows };
        }
        if (sql.includes("SELECT name FROM campaign_files WHERE campaign_id = ?")) {
          const rows = state.files
            .filter((f) => f.campaign_id === binds[0] && f.folder === "raw" && f.kind === "video" && f.status === "ready")
            .map((f) => ({ name: f.name || `${f.id}.mov` }));
          return { results: rows };
        }
        if (sql.includes("FROM campaign_files") && sql.includes("GROUP BY campaign_id")) {
          const map = new Map();
          for (const f of state.files) {
            if (f.folder === "raw" && f.kind === "video" && f.status === "ready") {
              map.set(f.campaign_id, (map.get(f.campaign_id) || 0) + 1);
            }
          }
          return { results: [...map].map(([campaign_id, n]) => ({ campaign_id, n })) };
        }
        if (sql.includes("SELECT id, campaign_id, status, created_at FROM projects WHERE campaign_id IS NOT NULL")) {
          return {
            results: state.projects
              .filter((p) => p.campaign_id)
              .map((p) => ({ id: p.id, campaign_id: p.campaign_id, status: p.status, created_at: p.created_at })),
          };
        }
        if (/SELECT \* FROM campaigns WHERE id IN/.test(sql)) {
          return { results: state.campaigns.filter((c) => binds.includes(c.id)).map((c) => ({ ...c })) };
        }
        return { results: [] };
      },
      async first() {
        if (sql.includes("SELECT COUNT(*) AS n FROM campaign_files WHERE campaign_id = ?")) {
          return {
            n: state.files.filter(
              (f) => f.campaign_id === binds[0] && f.folder === "raw" && f.kind === "video" && f.status === "ready",
            ).length,
          };
        }
        if (sql.includes("SELECT p.updated_at AS updated_at FROM projects p")) {
          const done = state.projects
            .filter(
              (p) =>
                p.campaign_id === binds[0] &&
                p.status === "done" &&
                state.clips.some((c) => c.project_id === p.id && c.video_url),
            )
            .sort((a, b) => Number(b.updated_at || 0) - Number(a.updated_at || 0));
          return done.length ? { updated_at: done[0].updated_at } : null;
        }
        if (sql.includes("SELECT id FROM campaign_files WHERE campaign_id = ?")) {
          const f = state.files.find(
            (x) => x.campaign_id === binds[0] && x.folder === "raw" && x.kind === "video" && x.status === "ready",
          );
          return f ? { id: f.id } : null;
        }
        if (sql.includes("SELECT id FROM projects WHERE campaign_id = ? AND status IN")) {
          const p = state.projects.find((x) => x.campaign_id === binds[0] && binds.slice(1).includes(x.status));
          return p ? { id: p.id } : null;
        }
        if (sql.includes("SELECT id FROM projects WHERE campaign_id = ? AND created_at >= ?")) {
          const p = state.projects.find((x) => x.campaign_id === binds[0] && Number(x.created_at) >= Number(binds[1]));
          return p ? { id: p.id } : null;
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE campaign_id IS NOT NULL AND status IN")) {
          return { n: state.projects.filter((p) => p.campaign_id && binds.includes(p.status)).length };
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE status='queued' AND source_type='campaign'")) {
          return { n: state.projects.filter((p) => p.status === "queued" && p.source_type === "campaign").length };
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE status='queued'")) {
          return { n: state.projects.filter((p) => p.status === "queued").length };
        }
        if (sql.includes("SELECT value FROM settings WHERE key = ?")) {
          return binds[0] in settings ? { value: String(settings[binds[0]]) } : null;
        }
        if (sql.includes("SELECT COUNT(*) AS n FROM projects WHERE status IN")) {
          return { n: state.projects.filter((p) => binds.includes(p.status)).length };
        }
        if (sql.includes("SELECT id FROM campaigns WHERE id = ?")) {
          const c = state.campaigns.find((x) => x.id === binds[0]);
          return c ? { id: c.id } : null;
        }
        return null;
      },
      async run() {
        if (sql.includes("INSERT INTO settings")) {
          settings[binds[0]] = String(binds[1]);
        } else if (sql.includes("INSERT INTO projects")) {
          state.projects.push({
            id: binds[0],
            title: binds[1],
            source_url: binds[2],
            platform: binds[3],
            style: binds[4],
            language: binds[5],
            min_dur: binds[7],
            max_dur: binds[8],
            options: binds[10],
            campaign_id: binds[11],
            status: "queued",
            created_at: binds[12],
            updated_at: binds[13],
            attempts: 0,
          });
        } else if (sql.includes("UPDATE campaigns SET status = 'generating'")) {
          const c = state.campaigns.find((x) => x.id === binds[2]);
          if (c) {
            c.status = "generating";
            c.generation_id = binds[0];
          }
        } else if (sql.includes("DELETE FROM projects WHERE id = ?")) {
          state.projects = state.projects.filter((p) => p.id !== binds[0]);
        } else if (sql.includes("UPDATE campaigns SET status='draft'")) {
          const c = state.campaigns.find((x) => x.id === binds[1]);
          if (c && c.generation_id === binds[2]) {
            c.status = "draft";
            c.generation_id = null;
          }
        }
        return { success: true };
      },
    };
    return api;
  };
  return {
    DB: { prepare: stmt, batch: async () => [] },
    UPLOADS: { put: async () => {}, get: async () => null, delete: async () => {} },
    APP_NAME: "CLIP & GO",
    APP_URL: "http://localhost",
    GITHUB_REPO: "SuccessNFB/clip-and-go",
    CHUNK_MB: "4",
    MAX_SOURCE_MIN: "45",
    RESEND_API_KEY: "re_test_key",
    NOTIFICATION_EMAIL: "contact@icekey.shop",
    NOTIFICATION_FROM: "CLIP & GO <notifications@icekey.shop>",
    ...over,
  };
}

function makeDeps(state, dispatchOverride) {
  return {
    activeStatuses: ACTIVE,
    triggerRunner: async () => {
      state.dispatchCalls += 1;
      return dispatchOverride || state.dispatch;
    },
  };
}

const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(String(init.body)) : null;
  stateRef.fetched.push({ url: String(url), method: init.method || "GET", headers: init.headers || {}, body });
  const next = stateFetchResult;
  return {
    ok: next.ok,
    status: next.status,
    text: async () => next.text || "",
  };
};
let stateRef = null;
let stateFetchResult = { ok: true, status: 200, text: "" };
function useState(state) {
  stateRef = state;
  stateFetchResult = { ok: true, status: 200, text: "" };
  return state;
}

try {
  await check("interrupteur OFF par défaut : le cron ne lance rien", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addRawVideo(state, "cmp1", 2);
    const st = await A.getAutomationState(env);
    assert.equal(st.enabled, false);
    assert.equal(st.qualityMin, 90);
    assert.equal(st.emailConfigured, true);
    const res = await A.runAutomation(env, makeDeps(state), { reason: "cron" });
    assert.equal(res.ok, false);
    assert.equal(res.skipped, "disabled");
    assert.equal(state.projects.length, 0);
    assert.equal(state.dispatchCalls, 0);
  });

  await check("réglages : ON/OFF, seuil 90, email et campagnes actives", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addCampaign(state, "cmp2", { name: "Beta" });
    let st = await A.updateAutomationConfig(env, { enabled: true, qualityMin: 92, notifyEmail: "boss@example.com" });
    assert.equal(st.enabled, true);
    assert.equal(st.qualityMin, 92);
    assert.equal(st.notifyEmail, "boss@example.com");
    st = await A.setCampaignAutomation(env, "cmp1", true);
    st = await A.setCampaignAutomation(env, "cmp2", true);
    st = await A.setCampaignAutomation(env, "cmp2", false);
    assert.equal(st.activeCampaigns, 1);
    assert.equal(st.campaigns.find((c) => c.id === "cmp1").active, true);
    assert.equal(st.campaigns.find((c) => c.id === "cmp2").active, false);
    st = await A.updateAutomationConfig(env, { enabled: false });
    assert.equal(st.enabled, false);
  });

  await check("cron multi-campagnes : lance toutes les campagnes actives prêtes, ignore les vides, seuil 90 dans le projet", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addCampaign(state, "cmp2", { name: "Beta" });
    addCampaign(state, "cmp3", { name: "Vide" });
    addRawVideo(state, "cmp1", 1);
    addRawVideo(state, "cmp2", 2);
    await A.updateAutomationConfig(env, { enabled: true });
    for (const id of ["cmp1", "cmp2", "cmp3"]) await A.setCampaignAutomation(env, id, true);
    const deps = makeDeps(state);
    const res = await A.runAutomation(env, deps, { reason: "cron" });
    assert.equal(res.ok, true);
    assert.equal(res.launched.length, 2, `2 campagnes lancées (reçu ${res.launched.length})`);
    assert.deepEqual(res.launched.map((l) => l.id).sort(), ["cmp1", "cmp2"]);
    assert.equal(res.skippedCampaigns.length, 1);
    assert.equal(res.skippedCampaigns[0].id, "cmp3");
    assert.match(res.skippedCampaigns[0].reason, /aucune vidéo/);
    assert.equal(state.projects.length, 2);
    for (const p of state.projects) {
      const opts = JSON.parse(p.options);
      assert.equal(opts.qualityMin, 90);
      assert.equal(opts.auto, true);
    }
    assert.ok(state.dispatchCalls >= 1, "sandbox déclenchée");
    const st = await A.getAutomationState(env);
    assert.equal(st.lastRun.reason, "cron");
    assert.equal(st.lastRun.launched.length, 2);
    assert.equal(st.campaigns.find((c) => c.id === "cmp1").hasActiveGeneration, true);
    // Le même jour, le cron ne repasse pas (idempotence).
    const again = await A.runAutomation(env, deps, { reason: "cron" });
    assert.equal(again.skipped, "already-ran");
    assert.equal(state.projects.length, 2);
    // Relance manuelle : les campagnes déjà en cours sont ignorées.
    const manual = await A.runAutomation(env, deps, { reason: "manual", force: true });
    assert.equal(manual.launched.length, 0);
    assert.equal(manual.skippedCampaigns.filter((s) => /déjà en cours/.test(s.reason)).length, 2);
  });

  await check("plusieurs campagnes en parallèle : la file accepte jusqu'à 6 projets actifs", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    await A.updateAutomationConfig(env, { enabled: true });
    const ids = ["c1", "c2", "c3", "c4", "c5", "c6", "c7"];
    for (const id of ids) {
      addCampaign(state, id, { name: `Camp ${id}` });
      addRawVideo(state, id, 1);
      await A.setCampaignAutomation(env, id, true);
    }
    const res = await A.runAutomation(env, makeDeps(state), { reason: "cron" });
    assert.equal(res.launched.length, 6, `6 campagnes lancées en parallèle (reçu ${res.launched.length})`);
    assert.equal(res.skippedCampaigns.length, 1);
    assert.match(res.skippedCampaigns[0].reason, /file de rendu pleine/);
  });

  await check("agent quotidien : campagne dont tous les talks sont déjà clippés → ignorée, rien relancé", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addRawVideo(state, "cmp1", 1);
    await A.updateAutomationConfig(env, { enabled: true });
    await A.setCampaignAutomation(env, "cmp1", true);
    state.settings["campaign_clipped_cmp1"] = JSON.stringify(["video0.mov"]);
    const res = await A.runAutomation(env, makeDeps(state), { reason: "manual", force: true });
    assert.equal(res.launched.length, 0, "aucun nouveau rendu inutile");
    assert.equal(state.projects.length, 0);
    assert.ok(res.skippedCampaigns.some((s) => /aucun nouveau talk/.test(s.reason)));
    // Un talk suivant ajouté (non clippé) relance bien la campagne.
    addRawVideo(state, "cmp1", 1);
    state.files[1].name = "video1.mov";
    const res2 = await A.runAutomation(env, makeDeps(state), { reason: "manual", force: true });
    assert.equal(res2.launched.length, 1);
  });

  await check("point de reprise : talks clippés conservés par campagne, sanitize des champs, talks principaux seuls", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addRawVideo(state, "cmp1", 3);
    // Rôle déclaré : video2.mov est un B-roll, pas un talk.
    state.campaigns[0].brief = JSON.stringify(brief({ name: "Alpha", driveFiles: { "video0.mov": "d0", "video1.mov": "d1" }, mediaRoles: { "video2.mov": "broll" } }));
    assert.deepEqual(await CP.getCampaignClipped(env, "cmp1"), []);
    await CP.addCampaignClipped(env, "cmp1", "video0.mov");
    await CP.addCampaignClipped(env, "cmp1", "video0.mov");
    assert.deepEqual(await CP.getCampaignClipped(env, "cmp1"), ["video0.mov"], "pas de doublon");
    const unclipped = await CP.unclippedCampaignMainVideos(env, "cmp1", JSON.parse(state.campaigns[0].brief));
    assert.deepEqual(unclipped, ["video1.mov"], "talk restant uniquement (B-roll exclu, talk clippé exclu)");
    const prev = CP.emptyCheckpoint();
    const merged = CP.sanitizeCheckpoint(
      { nextIdx: 7, totalClips: 3, doneVideos: ["video0.mov", "video0.mov"], anyCut: true, qualityEmpty: { minScore: 92, raws: 2 }, sessions: 2 },
      prev,
    );
    assert.equal(merged.nextIdx, 7);
    assert.equal(merged.totalClips, 3);
    assert.deepEqual(merged.doneVideos, ["video0.mov"]);
    assert.equal(merged.anyCut, true);
    assert.deepEqual(merged.qualityEmpty, { minScore: 92, raws: 2 });
    // Champs absents : valeurs précédentes conservées.
    const kept = CP.sanitizeCheckpoint({ nextIdx: 8 }, merged);
    assert.equal(kept.totalClips, 3);
    assert.deepEqual(kept.doneVideos, ["video0.mov"]);
  });

  await check("campagne déjà clippée avant le point de reprise : les anciens talks sont marqués clippés, seuls les nouveaux sont rendus", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addRawVideo(state, "cmp1", 2);
    state.files[0].created_at = 1000; // talk 1-4 déjà là avant la génération précédente
    state.files[1].created_at = 5000; // talk suivant importé du Drive après
    state.files[0].name = "talk-1.mov";
    state.files[1].name = "talk-5.mov";
    state.projects.push({ id: "prj_old", campaign_id: "cmp1", status: "done", updated_at: 2000 });
    state.clips.push({ id: "clip_old", project_id: "prj_old", idx: 0, video_url: "https://exemple.test/clip.mp4" });
    await A.updateAutomationConfig(env, { enabled: true });
    await A.setCampaignAutomation(env, "cmp1", true);
    const res = await A.runAutomation(env, makeDeps(state), { reason: "manual", force: true });
    assert.equal(res.launched.length, 1);
    assert.deepEqual(JSON.parse(state.settings.campaign_clipped_cmp1), ["talk-1.mov"], "seul l'ancien talk (présent avant la génération terminée) est marqué clippé");
    const newProject = state.projects.find((p) => p.status === "queued");
    assert.equal(JSON.parse(newProject.options).skipClipped, true);
  });

  await check("seuil qualité personnalisé : transmis au projet, seuil 0 = comportement historique", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addRawVideo(state, "cmp1", 1);
    await A.updateAutomationConfig(env, { enabled: true, qualityMin: 95 });
    await A.setCampaignAutomation(env, "cmp1", true);
    const res = await A.runAutomation(env, makeDeps(state), { reason: "manual", force: true });
    assert.equal(res.launched.length, 1);
    assert.equal(JSON.parse(state.projects[0].options).qualityMin, 95);
    // Seuil 0 : le projet n'a pas de seuil imposé (comportement historique, filets de secours).
    state.projects[0].status = "done";
    await A.updateAutomationConfig(env, { qualityMin: 0 });
    const res0 = await A.runAutomation(env, makeDeps(state), { reason: "manual", force: true });
    assert.equal(res0.launched.length, 1);
    assert.equal("qualityMin" in JSON.parse(state.projects[1].options), false);
  });

  await check("digest : un seul message « 3 clips prêts pour 2 campagnes » quand toutes les campagnes sont finies", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    await A.updateAutomationConfig(env, { enabled: true, notifyEmail: "" });
    // Une autre campagne est encore en cours : le message attend.
    state.projects.push({ id: "prj_busy", campaign_id: "cmp2", status: "rendering", created_at: 5000 });
    const first = await A.recordCampaignCompletion(env, {
      projectId: "prj1",
      campaignId: "cmp1",
      campaignName: "Alpha",
      at: Date.now(),
      clips: [
        { title: "Tu vas rester dedans?", hook: "Tu vas rester dedans?", score: 96 },
        { title: "Le feu ne va pas te tuer", hook: "Si tu restes dans le feu", score: 92 },
      ],
      minScore: 90,
    });
    assert.equal(first, null, "pas d'envoi tant qu'une campagne tourne");
    assert.equal(state.fetched.length, 0);
    assert.equal((await A.getAutomationState(env)).notifications.length, 0);
    // La dernière campagne se termine : digest complet envoyé une seule fois.
    state.projects[0].status = "done";
    const note = await A.recordCampaignCompletion(env, {
      projectId: "prj2",
      campaignId: "cmp2",
      campaignName: "Beta",
      at: Date.now(),
      clips: [{ title: "C pas le milliardaire.", hook: "C pas le milliardaire.", score: 91 }],
      minScore: 90,
    });
    assert.ok(note, "message envoyé à la fin de la dernière campagne");
    assert.equal(note.kind, "clips_ready");
    assert.equal(note.title, "3 clips prêts pour 2 campagnes");
    assert.match(note.body, /Alpha/);
    assert.match(note.body, /Beta/);
    assert.match(note.body, /Tu vas rester dedans\? \(score 96\/100\)/);
    assert.equal(note.email.status, "sent");
    assert.equal(note.email.to, "contact@icekey.shop", "email par défaut si champ vide");
    assert.equal(state.fetched.length, 1);
    const mail = state.fetched[0];
    assert.equal(mail.url, "https://api.resend.com/emails");
    assert.equal(mail.method, "POST");
    assert.equal(mail.headers.authorization, "Bearer re_test_key");
    assert.deepEqual(mail.body.to, ["contact@icekey.shop"]);
    assert.equal(mail.body.from, "CLIP & GO <notifications@icekey.shop>");
    assert.equal(mail.body.subject, "3 clips prêts pour 2 campagnes — CLIP & GO");
    assert.match(mail.body.text, /3 clips prêts pour 2 campagnes/);
    assert.match(mail.body.text, /Alpha/);
    assert.match(mail.body.text, /Beta/);
    assert.match(mail.body.html, /CLIP &amp; GO/);
    const st = await A.getAutomationState(env);
    assert.equal(st.notifications.length, 1);
    assert.equal(st.notifications[0].id, note.id);
    assert.equal(st.notifications[0].campaigns.length, 2);
    assert.equal(JSON.parse(state.settings.automation_pending).length, 0);
  });

  await check("digest : aucun clip au-dessus de 90 → message clair, rien n'est publié", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    const note = await A.recordCampaignCompletion(env, {
      projectId: "prj1",
      campaignId: "cmp1",
      campaignName: "Alpha",
      at: Date.now(),
      clips: [],
      minScore: 90,
    });
    assert.ok(note);
    assert.equal(note.kind, "quality_empty");
    assert.equal(note.title, "Aucun clip au-dessus de 90/100");
    assert.match(note.body, /Aucun clip au-dessus de 90\/100 — rien publié/);
    assert.equal(note.email.status, "sent");
    assert.equal(state.fetched.length, 1);
  });

  await check("email : échec Resend ou clé absente → message quand même enregistré dans le studio", async () => {
    const state = useState(makeState());
    let env = makeEnv(state);
    stateFetchResult = { ok: false, status: 500, text: "boom" };
    let note = await A.recordCampaignCompletion(env, {
      projectId: "p1",
      campaignId: "c1",
      campaignName: "Alpha",
      at: Date.now(),
      clips: [{ title: "Clip A", hook: "Clip A", score: 93 }],
      minScore: 90,
    });
    assert.equal(note.email.status, "failed");
    assert.match(note.email.error, /Resend 500/);
    assert.match(note.email.error, /boom/);
    // Sans clé Resend : pas d'appel réseau, notification conservée.
    const before = state.fetched.length;
    env = makeEnv(state, { RESEND_API_KEY: "" });
    stateFetchResult = { ok: true, status: 200 };
    note = await A.recordCampaignCompletion(env, {
      projectId: "p2",
      campaignId: "c2",
      campaignName: "Beta",
      at: Date.now(),
      clips: [{ title: "Clip B", hook: "Clip B", score: 94 }],
      minScore: 90,
    });
    assert.equal(note.email.status, "skipped");
    assert.equal(state.fetched.length, before, "aucun appel Resend sans clé");
    const st = await A.getAutomationState(env);
    assert.equal(st.emailConfigured, false);
    assert.equal(st.notifications.length, 2);
  });

  await check("Tuile moteur : lancement impossible → alerte studio + email", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    addCampaign(state, "cmp1", { name: "Alpha" });
    addRawVideo(state, "cmp1", 1);
    await A.updateAutomationConfig(env, { enabled: true });
    await A.setCampaignAutomation(env, "cmp1", true);
    const res = await A.runAutomation(env, makeDeps(state, { ok: false, detail: "Sandbox Vercel : quota Hobby atteint" }), {
      reason: "cron",
    });
    assert.equal(res.ok, false);
    assert.match(res.detail, /quota Hobby atteint/);
    // Le projet en file est annulé : la campagne redevient un brouillon actif pour être retentée.
    assert.equal(res.launched.length, 0);
    assert.equal(res.skippedCampaigns.length, 1);
    assert.match(res.skippedCampaigns[0].reason, /moteur de rendu indisponible/);
    assert.equal(state.projects.length, 0, "aucun projet bloqué en file");
    assert.equal(state.campaigns[0].status, "draft");
    assert.equal(state.campaigns[0].generation_id, null);
    const st = await A.getAutomationState(env);
    assert.equal(st.campaigns[0].active, true, "la campagne reste active pour le prochain passage");
    assert.equal(st.notifications.length, 1);
    assert.equal(st.notifications[0].kind, "automation_error");
    assert.match(st.notifications[0].title, /lancement impossible/);
    assert.match(st.notifications[0].body, /retentée au prochain passage/);
    assert.equal(st.notifications[0].email.status, "sent");
    assert.equal(state.fetched.length, 1);
    assert.equal(st.lastRun.ok, false);
    // Le passage manuel suivant peut relancer la campagne (rien n'est resté bloqué).
    const retry = await A.runAutomation(env, makeDeps(state), { reason: "manual", force: true });
    assert.equal(retry.ok, true);
    assert.equal(retry.launched.length, 1);
  });

  await check("message de test : envoyé par email et journalisé", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    const note = await A.sendTestNotification(env);
    assert.equal(note.kind, "test");
    assert.equal(note.email.status, "sent");
    assert.equal(state.fetched.length, 1);
    assert.match(state.fetched[0].body.subject, /Message de test — CLIP & GO/);
    const st = await A.getAutomationState(env);
    assert.equal(st.notifications.length, 1);
  });

  await check("chaînage après sleep : relance la sandbox si la file contient encore des campagnes (plafonné)", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    await A.updateAutomationConfig(env, { enabled: true });
    state.projects.push({ id: "prj_q", campaign_id: "cmp1", status: "queued", created_at: 1 });
    const r1 = await A.chainAfterSleep(env, { triggerRunner: makeDeps(state).triggerRunner });
    assert.equal(r1.chained, true);
    assert.equal(r1.queued, 1);
    assert.equal(state.dispatchCalls, 1);
    // Plafond quotidien : 12 relances max.
    for (let i = 0; i < 11; i++) await A.chainAfterSleep(env, { triggerRunner: makeDeps(state).triggerRunner });
    const capped = await A.chainAfterSleep(env, { triggerRunner: makeDeps(state).triggerRunner });
    assert.equal(capped.chained, false);
    assert.match(capped.detail, /Limite de relances/);
    // File vide : rien à relancer.
    state.projects[0].status = "done";
    const empty = await A.chainAfterSleep(env, { triggerRunner: makeDeps(state).triggerRunner });
    assert.equal(empty.chained, false);
    assert.equal(empty.queued, 0);
    // Agent OFF : jamais de relance automatique.
    state.projects[0].status = "queued";
    await A.updateAutomationConfig(env, { enabled: false });
    const off = await A.chainAfterSleep(env, { triggerRunner: makeDeps(state).triggerRunner });
    assert.equal(off.chained, false);
  });

  await check("chaînage après sleep : agent OFF mais campagne multi-sessions en file → nouvelle session quand même", async () => {
    const state = useState(makeState());
    const env = makeEnv(state);
    state.projects.push({ id: "prj_multi", campaign_id: "cmp1", source_type: "campaign", status: "queued", created_at: 1 });
    const res = await A.chainAfterSleep(env, { triggerRunner: makeDeps(state).triggerRunner });
    assert.equal(res.chained, true, "la campagne multi-sessions reprend sans attendre");
    assert.equal(res.queued, 1);
    assert.equal(state.dispatchCalls, 1);
  });

  await check("seuil qualité analyse : seuls les clips ≥ 90 sont retenus, aucun filet de secours sous le seuil", async () => {
    const rows = [
      [0.0, 1.84, "la permettait d 'avoir l 'action."],
      [2.22, 6.16, "Si tu n 'y crois pas à la base, si tu penses que le feu va"],
      [6.16, 8.42, "te brûler et te tuer et que tu es dans le feu, tu vas faire quoi"],
      [8.42, 8.5, "?"],
      [8.5, 10.66, "Tu vas rester dedans ou tu vas te barrer?"],
      [10.66, 14.2, "Si tu restes dans le feu, c 'est que tu penses que le feu ne va pas te tuer, tu vas avancer."],
      [14.2, 18.5, "Les gens qui réussissent ont tous cru qu'ils pouvaient y arriver avant les autres."],
      [18.5, 23.1, "Donc si tu veux changer ta vie, commence par changer ce que tu regardes chaque jour."],
      [23.1, 27.4, "Tu dois protéger ton attention comme tu protèges ton argent."],
      [27.4, 33.1, "Chaque matin tu choisis si tu avances ou si tu recules, et personne ne le fera pour toi."],
      [33.1, 39.8, "Alors fais le premier pas aujourd'hui, même petit, parce que c'est ce pas qui change tout."],
    ];
    const utterances = rows.map(([s, e, text]) => ({ s, e, text }));
    const words = S.utterancesToWords(utterances);
    const base = { utterances, words, duration: 39.8, minDur: 15, maxDur: 60, platform: "tiktok", language: "fr", videoTitle: "Test", strict: true };
    const strictRes = await analyzeClips({}, { ...base, minScore: 90 });
    assert.equal(strictRes.minScore, 90);
    assert.ok(strictRes.clips.length >= 1, "un excellent passage est retenu");
    for (const c of strictRes.clips) assert.ok(c.score >= 90, `clip retenu ≥ 90 (score ${c.score})`);
    // Un talk moyen (meilleur score ~84) ne produit aucun clip à 90, contrairement au seuil historique.
    const talkB = [
      [0.0, 3.14, "c pas le milliardaire qui va venir te dire que tu réussiras à jamais ta Les"],
      [3.14, 5.76, "gens qui te critiquent et qui te disent que tu ne pas y arriver, 'est toujours"],
      [5.76, 8.98, "des gens qui sont derrière toi, ce n pas des gens qui sont devant toi, le"],
      [8.98, 12.5, "qui est devant toi, il va t 'encourager, va te dire « vas -y »."],
      [12.5, 17.42, "Là, on parlait avec un mec qui pèse plusieurs dizaines de millions, le mec est là"],
      [17.42, 18.36, "à nous donner des conseils."],
      [18.62, 20.96, "Il n pas là à me dire « c 'est de la grosse merde ce que"],
      [20.96, 21.44, "tu fais »."],
      [21.44, 24.7, "Par contre, le mec qui n rien compris, est sur TikTok et qui s 'arrête, lui"],
      [24.7, 25.76, "va se permettre de te critiquer."],
      [26.22, 28.24, "En fait, tu dois être hermétique à ce truc -là et te dire,"],
      [29.08, 33.84, "j 'emmerde tout le monde, vous emmerde tous, allez vous faire enculer, je vais réussir, moi"],
      [33.84, 34.32, "je vais réussir."],
      [34.56, 38.92, "Toi tu m 'as dit ça, 'est faux, vais te prouver exactement l 'inverse, juste parce"],
      [38.92, 40.24, "que tu m 'as dit ça, je vais te prouver l 'inverse."],
      [40.58, 42.7, "Moi je suis persuadé que je vais réussir et je vais le faire."],
      [43.36, 44.88, "Et il n aucun monde où ça ne marche pas."],
    ];
    const bUtts = talkB.map(([s, e, text]) => ({ s, e, text }));
    const bCtx = {
      utterances: bUtts,
      words: S.utterancesToWords(bUtts),
      duration: 44.88,
      minDur: 15,
      maxDur: 60,
      platform: "tiktok",
      language: "fr",
      videoTitle: "Test",
      strict: true,
    };
    const noThreshold = await analyzeClips({}, bCtx);
    assert.equal(noThreshold.minScore, null);
    assert.ok(noThreshold.clips.length >= 1, "seuil historique : le meilleur passage est gardé");
    const at90 = await analyzeClips({}, { ...bCtx, minScore: 90 });
    assert.equal(at90.clips.length, 0, "aucun clip moyen sous 90 n'est retenu");
    assert.equal(at90.minScore, 90);
    // Un talk avec hésitations reste sous 90.
    const weak = "Euh, bah, genre, en fait, tu vois, bon, ben, voilà quoi, euh, hum, c'est comme ça.";
    const weakUtts = [{ s: 0, e: 6, text: weak }];
    const weakRes = await analyzeClips({}, {
      utterances: weakUtts,
      words: S.utterancesToWords(weakUtts),
      duration: 20,
      minDur: 15,
      maxDur: 30,
      platform: "tiktok",
      language: "fr",
      videoTitle: "Test",
      strict: true,
      minScore: 90,
    });
    assert.equal(weakRes.clips.length, 0, "aucun clip médiocre retenu");
  });
} finally {
  globalThis.fetch = origFetch;
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nAgent automatique quotidien : toutes les vérifications passent.");
