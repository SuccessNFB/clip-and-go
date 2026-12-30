// Vérification des visuels SaaS : agent Clipio sur un clip (assist.ts), contrôles de montage partagés (montage.ts) et bande de montage (assembly.ts).
// Lancement : npm run test:studio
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

const dir = await mkdtemp(path.join(tmpdir(), "cg-studio-"));
await build({
  entryPoints: {
    assist: path.resolve("src/worker/assist.ts"),
    assembly: path.resolve("src/worker/assembly.ts"),
    montage: path.resolve("src/lib/montage.ts"),
    eta: path.resolve("src/lib/eta.ts"),
  },
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
});
const { planClipAssist } = await import(pathToFileURL(path.join(dir, "assist.js")).href);
const { brollWindowsFor, titleSecondsFor, buildProjectAssembly } = await import(pathToFileURL(path.join(dir, "assembly.js")).href);
const { montageActions } = await import(pathToFileURL(path.join(dir, "montage.js")).href);
const { estimateDuration, formatEta } = await import(pathToFileURL(path.join(dir, "eta.js")).href);

const baseClip = {
  id: "clp_1",
  projectId: "prj_1",
  idx: 0,
  title: "la technique surtout quand j'ai des grosses phases ou je dois travailler",
  hook: "la technique surtout quand j'ai des grosses phases",
  description: "plein de choses en simultané je m'enferme et j'adopte une routine ultra stricte",
  caption: "la technique surtout quand j'ai des grosses phases\n\nplein de choses\n\n#pourtoi #fyp",
  hashtags: ["#pourtoi", "#fyp", "#tiktok", "#technique", "#surtout"],
  quote: "la technique surtout quand j'ai des grosses phases ou je dois travailler je dois faire plein de choses en simultané",
  reason: "",
  startSec: 0,
  endSec: 36,
  score: 62,
  scores: {},
  createdAt: 1,
};

try {
  // --- Agent Clipio sur un clip : assignations directes ---
  await check("assist : « titre : … » change le titre", () => {
    const plan = planClipAssist("titre : La vraie méthode", baseClip);
    assert.equal(plan.patch.title, "La vraie méthode");
    assert.ok(!plan.action);
    assert.match(plan.reply, /titre/i);
  });

  await check("assist : « change l'accroche en … » change l'accroche", () => {
    const plan = planClipAssist("change l'accroche en Tu vas adorer ça", baseClip);
    assert.equal(plan.patch.hook, "Tu vas adorer ça");
  });

  await check("assist : légende, description et hashtags : …", () => {
    assert.equal(planClipAssist("légende : Nouvelle légende courte", baseClip).patch.caption, "Nouvelle légende courte");
    assert.equal(planClipAssist("description : Interne v2", baseClip).patch.description, "Interne v2");
    const tags = planClipAssist("hashtags : #Alpha #beta gamma", baseClip).patch.hashtags;
    assert.deepEqual(tags, ["#alpha", "#beta", "#gamma"]);
  });

  await check("assist : « enlève les hashtags » vide les hashtags, « ajoute des hashtags » en ajoute", () => {
    assert.deepEqual(planClipAssist("enlève les hashtags", baseClip).patch.hashtags, []);
    const add = planClipAssist("ajoute des hashtags", baseClip);
    assert.ok(Array.isArray(add.patch.hashtags));
    assert.ok(add.patch.hashtags.length > baseClip.hashtags.length, "de nouveaux hashtags sont ajoutés");
    assert.ok(add.patch.hashtags.length <= 10, "10 hashtags maximum");
    assert.ok(add.patch.hashtags.includes("#pourtoi"), "les hashtags existants sont gardés");
    assert.match(add.reply, /ajouté/i);
  });

  await check("assist : « Titre plus court » raccourcit le titre (et pas l'accroche)", () => {
    const plan = planClipAssist("Titre plus court", baseClip);
    assert.ok(plan.patch.title && plan.patch.title.length <= 42, "titre court");
    assert.ok(plan.patch.title.endsWith("…"), "ellipse de coupe");
    assert.equal(plan.patch.hook, undefined, "accroche intacte");
  });

  await check("assist : « Accroche plus courte » raccourcit l'accroche", () => {
    const plan = planClipAssist("Accroche plus courte", baseClip);
    assert.ok(plan.patch.hook && plan.patch.hook.length <= 42);
    assert.equal(plan.patch.title, undefined);
  });

  await check("assist : « mets le titre en majuscules » passe le titre en majuscules", () => {
    const plan = planClipAssist("mets le titre en majuscules", baseClip);
    assert.equal(plan.patch.title, baseClip.title.toUpperCase());
  });

  await check("assist : « mets l'accroche à jour » n'écrit pas une valeur absurde", () => {
    const plan = planClipAssist("mets l'accroche à jour", baseClip);
    assert.equal(plan.patch.hook, undefined, "l'accroche n'est pas écrasée");
    assert.equal(Object.keys(plan.patch).length, 0);
    assert.ok(!plan.action);
  });

  // --- Actions : style et copy ---
  await check("assist : changer de style renvoie l'action restyle", () => {
    const plan = planClipAssist("passe en style clean", baseClip);
    assert.deepEqual(plan.action, { type: "restyle", style: "clean" });
    assert.equal(planClipAssist("Change de style pour Neon Punch", baseClip).action.style, "neon");
  });

  await check("assist : refaire le copy renvoie l'action recopy", () => {
    assert.deepEqual(planClipAssist("refais le copy", baseClip).action, { type: "recopy" });
    assert.deepEqual(planClipAssist("change le titre", baseClip).action, { type: "recopy" });
  });

  // --- Actions sur le montage : musique, CTA, B-roll, silences ---
  await check("assist : actions montage (musique, CTA, B-roll, silences) → relance du rendu", () => {
    assert.deepEqual(planClipAssist("enlève la musique", baseClip).action, { type: "edit", edits: { music: "off" } });
    assert.deepEqual(planClipAssist("Change la musique", baseClip).action, { type: "edit", edits: { music: "next" } });
    assert.deepEqual(planClipAssist("remets la musique", baseClip).action, { type: "edit", edits: { music: "original" } });
    assert.deepEqual(planClipAssist("retire le CTA", baseClip).action, { type: "edit", edits: { cta: "off" } });
    assert.deepEqual(planClipAssist("remets le CTA", baseClip).action, { type: "edit", edits: { cta: "original" } });
    assert.deepEqual(planClipAssist("change le B-roll", baseClip).action, { type: "edit", edits: { broll: "next" } });
    assert.deepEqual(planClipAssist("coupe les silences", baseClip).action, { type: "edit", edits: { cutSilences: true } });
    assert.deepEqual(planClipAssist("ne coupe pas les silences", baseClip).action, { type: "edit", edits: { cutSilences: false } });
    assert.deepEqual(planClipAssist("remets le montage d'origine", baseClip).action, { type: "edit", edits: { reset: true } });
  });

  // --- Contrôles de montage partagés (fiche clip + panneau Clipio) ---
  const montageDefault = [
    { key: "music-toggle", label: "Enlever la musique", message: "Enlève la musique", edit: { music: "off" } },
    { key: "music-next", label: "Changer la musique", message: "Change la musique", edit: { music: "next" } },
    { key: "cta-toggle", label: "Retirer le CTA", message: "Retire le CTA", edit: { cta: "off" } },
    { key: "broll-toggle", label: "Changer un B-roll", message: "Change le B-roll", edit: { broll: "next" } },
    { key: "cut-toggle", label: "Couper les silences", message: "Coupe les silences", edit: { cutSilences: true } },
  ];
  const montageFlipped = [
    { key: "music-toggle", label: "Remettre la musique", message: "Remets la musique", edit: { music: "original" } },
    { key: "music-next", label: "Changer la musique", message: "Change la musique", edit: { music: "next" } },
    { key: "cta-toggle", label: "Remettre le CTA", message: "Remets le CTA", edit: { cta: "original" } },
    { key: "broll-toggle", label: "Remettre le B-roll", message: "Remets les B-rolls", edit: { broll: "original" } },
    { key: "cut-toggle", label: "Ne plus couper les silences", message: "Ne coupe pas les silences", edit: { cutSilences: false } },
  ];
  const montageView = (edit) =>
    montageActions(edit).map(({ key, label, message, edit: patch }) => ({ key, label, message, edit: patch }));

  await check("montage : 5 actions par défaut (ordre, libellés, messages, réglages)", () => {
    assert.deepEqual(montageView(), montageDefault);
    assert.deepEqual(montageView(null), montageDefault);
    assert.deepEqual(montageView({ music: "next", cutSilences: false }), montageDefault, "état neutre = mêmes actions");
    assert.deepEqual(montageView({ cutSilences: null }), montageDefault, "coupe non précisée = coupe activée");
  });

  await check("montage : actions inversées quand musique, CTA, B-roll et coupe sont déjà modifiés", () => {
    assert.deepEqual(montageView({ music: "off", cta: "off", brollOff: true, cutSilences: true }), montageFlipped);
  });

  await check("montage : un seul réglage modifié → seule son action bascule", () => {
    const singles = [
      { edit: { music: "off" }, index: 0 },
      { edit: { cta: "off" }, index: 2 },
      { edit: { brollOff: true }, index: 3 },
      { edit: { cutSilences: true }, index: 4 },
    ];
    for (const { edit, index } of singles) {
      const expected = montageDefault.map((a, i) => (i === index ? montageFlipped[index] : a));
      assert.deepEqual(montageView(edit), expected, JSON.stringify(edit));
    }
  });

  await check("montage : clés uniques et icône présente pour chaque action", () => {
    const actions = montageActions();
    assert.equal(new Set(actions.map((a) => a.key)).size, actions.length, "clés React uniques");
    for (const a of actions) assert.ok(a.icon, `icône présente pour ${a.key}`);
    assert.notEqual(actions[0].icon, montageActions({ music: "off" })[0].icon, "icône musique différente à l'état coupé");
  });

  await check("montage : chaque message Clipio déclenche le même réglage que la fiche clip", () => {
    for (const a of [...montageDefault, ...montageFlipped]) {
      assert.deepEqual(planClipAssist(a.message, baseClip).action, { type: "edit", edits: a.edit }, a.message);
    }
  });

  // --- Temps estimé de la session ---
  await check("eta : 19 talks → ~57 min en file, temps restant selon l'avancement", () => {
    const queued = estimateDuration({ status: "queued", progress: 0, rawVideos: 19 });
    assert.deepEqual(queued, { totalSec: 3420, remainingSec: null });
    assert.equal(formatEta(queued.totalSec), "57 min");
    const half = estimateDuration({ status: "rendering", progress: 50, rawVideos: 19 });
    assert.equal(half.remainingSec, 1710);
    assert.equal(formatEta(half.remainingSec), "29 min");
    assert.equal(estimateDuration({ status: "transcribing", progress: 0, rawVideos: 2 }).remainingSec, 360);
  });

  await check("eta : durée source, formats et états terminés", () => {
    assert.equal(estimateDuration({ status: "queued", progress: 0, rawVideos: 0, durationSec: 300 }).totalSec, 450);
    assert.equal(estimateDuration({ status: "done", progress: 100, rawVideos: 19 }), null);
    assert.equal(estimateDuration({ status: "error", progress: 40, rawVideos: 19 }), null);
    assert.equal(formatEta(30), "< 1 min");
    assert.equal(formatEta(3600), "1 h");
    assert.equal(formatEta(3900), "1 h 05");
  });

  // --- Demandes sans action ---
  await check("assist : filigrane / barre verte → réponse « déjà retirés », aucun changement", () => {
    const plan = planClipAssist("retire le filigrane et la barre verte", baseClip);
    assert.match(plan.reply, /sans filigrane/i);
    assert.equal(Object.keys(plan.patch).length, 0);
    assert.ok(!plan.action);
  });

  await check("assist : demande incomprise → aide avec les commandes possibles", () => {
    const plan = planClipAssist("fais un truc stylé", baseClip);
    assert.match(plan.reply, /titre :/);
    assert.equal(Object.keys(plan.patch).length, 0);
  });

  // --- Bande de montage : fenêtres B-roll identiques au moteur ---
  await check("assembly : fenêtres B-roll (2 coupes si ≥ 26 s, rotation du pool par clip)", () => {
    const pool = ["b1.mp4", "b2.mp4", "b3.mp4", "b4.mp4"];
    const c0 = brollWindowsFor(36, 0, pool);
    assert.equal(c0.length, 2);
    assert.equal(c0[0].name, "b1.mp4");
    assert.equal(c0[1].name, "b2.mp4");
    assert.ok(Math.abs(c0[0].start - 6.48) < 0.01);
    assert.ok(Math.abs(c0[0].end - 8.68) < 0.01);
    assert.ok(Math.abs(c0[1].start - 22.32) < 0.01);
    assert.equal(c0[1].end, 24.32);
    const c1 = brollWindowsFor(36, 1, pool);
    assert.deepEqual(c1.map((w) => w.name), ["b3.mp4", "b4.mp4"]);
    const short = brollWindowsFor(20, 1, ["a.mp4", "b.mp4"]);
    assert.equal(short.length, 1, "une seule coupe sous 26 s");
    assert.equal(short[0].name, "b.mp4", "rotation simple quand moins de 4 B-rolls");
    assert.equal(brollWindowsFor(8, 0, pool).length, 0, "aucune coupe sous 10 s");
    assert.equal(brollWindowsFor(36, 0, []).length, 0);
  });

  await check("assembly : durée d'affichage du titre (sortie vers 3,6 s max)", () => {
    assert.equal(titleSecondsFor(36.5), 4);
    assert.equal(titleSecondsFor(2), 1.9, "titre borné à la durée du clip");
  });

  // --- Assemblage complet depuis le manifeste privé ---
  const manifest = {
    render: {
      mixing: {
        broll: ["b1.mp4", "b2.mp4", "b3.mp4", "b4.mp4"],
        ctas: ["cta-1.mp4", "cta-2.mp4"],
        musics: ["m1.mp3", "m2.mp3"],
        byClip: [
          { idx: 0, cta: "cta-1.mp4", music: "m1.mp3" },
          { idx: 1, cta: null, music: "m2.mp3" },
        ],
      },
      inventory: [
        { file: "talk.mp4", role: "talk", use: "source" },
        { file: "b1.mp4", role: "broll", use: "b-roll" },
        { file: "cta-1.mp4", role: "cta", use: "cta" },
      ],
      transcript: [
        { file: "talk.mp4", transcript: "whisper-local" },
        { file: "talk2.mp4", transcript: "whisper-local" },
      ],
      cutSilences: { applied: true },
    },
  };
  const env = {
    DB: {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    },
    UPLOADS: { async get() { return JSON.stringify(manifest); } },
  };
  const projectRow = { id: "prj_1", style: "neon", platform: "tiktok", engine: "remotion", status: "done", campaign_id: "cmp_1" };
  const clipRows = [
    // 36,5 s de passage parlé + 15 s de CTA = 51,5 s publiées.
    { idx: 0, start_sec: 10, end_sec: 46.5, duration_sec: 51.5, quote: "citation du clip 1" },
    { idx: 1, start_sec: 60, end_sec: 100, duration_sec: 40, quote: "citation du clip 2" },
  ];

  await check("assembly : manifeste privé → pools, inventaire, transcription, CTA et musique par clip", async () => {
    const asm = await buildProjectAssembly(env, projectRow, clipRows);
    assert.equal(asm.hasManifest, true);
    assert.equal(asm.projectId, "prj_1");
    assert.deepEqual(asm.pools, { brolls: manifest.render.mixing.broll, ctas: ["cta-1.mp4", "cta-2.mp4"], musics: ["m1.mp3", "m2.mp3"] });
    assert.equal(asm.inventory.length, 3);
    assert.deepEqual(asm.transcription, { engine: "whisper-local", files: 2 });
    assert.equal(asm.cutSilences, true);

    const c0 = asm.clips[0];
    assert.equal(c0.ctaSec, 15, "CTA de 15 s (différence durée publiée − passage parlé)");
    assert.equal(c0.baseSec, 36.5, "rush parlé hors CTA");
    assert.equal(c0.totalSec, 51.5);
    assert.equal(c0.ctaName, "cta-1.mp4");
    assert.equal(c0.musicName, "m1.mp3");
    assert.deepEqual(c0.brolls.map((b) => b.name), ["b1.mp4", "b2.mp4"]);
    assert.equal(c0.titleSec, 4);
    assert.equal(c0.quote, "citation du clip 1");

    const c1 = asm.clips[1];
    assert.equal(c1.ctaSec, 0, "pas de CTA");
    assert.equal(c1.baseSec, 40);
    assert.equal(c1.ctaName, null);
    assert.equal(c1.musicName, "m2.mp3", "musique du manifeste");
    assert.deepEqual(c1.brolls.map((b) => b.name), ["b3.mp4", "b4.mp4"], "rotation du pool avec le clip");
  });

  await check("assembly : sans manifeste → pools reconstruits depuis le brief + fichiers de la campagne", async () => {
    const brief = {
      mediaRoles: { "a-broll.mp4": "broll", "z-cta.mp4": "cta", "b-roll2.mp4": "broll", "talk.mp4": "talk" },
      musics: ["m1.mp3", "m2.mp3"],
    };
    const files = [
      { name: "z-cta.mp4" },
      { name: "a-broll.mp4" },
      { name: "b-roll2.mp4" },
      { name: "talk.mp4" },
    ];
    const env2 = {
      DB: {
        prepare(sql) {
          return {
            bind() {
              return this;
            },
            async first() {
              return sql.includes("FROM campaigns") ? { brief: JSON.stringify(brief) } : null;
            },
            async all() {
              return { results: files };
            },
          };
        },
      },
      UPLOADS: { async get() { return null; } },
    };
    const rows = [{ idx: 0, start_sec: 0, end_sec: 30, duration_sec: 35, quote: "q" }];
    const asm = await buildProjectAssembly(env2, { ...projectRow }, rows);
    assert.equal(asm.hasManifest, false);
    assert.deepEqual(asm.pools.brolls, ["a-broll.mp4", "b-roll2.mp4"]);
    assert.deepEqual(asm.pools.ctas, ["z-cta.mp4"]);
    assert.deepEqual(asm.pools.musics, ["m1.mp3", "m2.mp3"]);
    const c = asm.clips[0];
    assert.equal(c.ctaSec, 5);
    assert.equal(c.baseSec, 30);
    assert.equal(c.ctaName, "z-cta.mp4");
    assert.equal(c.musicName, "m1.mp3");
    assert.deepEqual(c.brolls.map((b) => b.name), ["a-broll.mp4", "b-roll2.mp4"]);
    assert.equal(asm.inventory.length, 0);
    assert.equal(asm.transcription.files, 0);
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nStudio visuel : toutes les vérifications passent.");
