// Vérification de l'agent Clipio : plan d'exécution depuis le prompt + réécriture du copy.
// Lancement : npm run test:agent
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const failures = [];
async function check(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL  ${name} — ${e.message}`);
  }
}

const dir = await mkdtemp(path.join(tmpdir(), "cg-agent-"));
await build({
  entryPoints: [path.resolve("src/worker/agent.ts"), path.resolve("src/worker/copy.ts")],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
});
const { buildAgentPlan } = await import(pathToFileURL(path.join(dir, "agent.js")).href);
const { recopyClip, extractKeywords } = await import(pathToFileURL(path.join(dir, "copy.js")).href);

const camp = (id, name) => ({ id, slug: name.toLowerCase().replace(/\s+/g, "-"), name, status: "done", generationId: "prj_1", folder: "campaigns/x", createdAt: 1, updatedAt: 1 });

try {
  await check("aucune campagne + prompt générique → création d'un projet avec les réglages par défaut", () => {
    const plan = buildAgentPlan({ prompt: "créer des clips viraux pour ces vidéos", hasFiles: true }, []);
    assert.equal(plan.action, "create");
    assert.ok(plan.create.name.startsWith("Projet "));
    assert.equal(plan.clipCount, 0);
    assert.equal(plan.platform, "tiktok");
    assert.equal(plan.style, "neon");
    assert.deepEqual(plan.steps, ["Lecture du brief", "Inspection des vidéos", "Transcription Whisper", "Repérage des meilleurs moments", "Montage 4K", "Contrôle qualité"]);
    assert.match(plan.summary, /Nouveau projet/);
  });

  await check("nom de projet + style + plateforme + durée extraits du prompt (nombre de clips ignoré)", () => {
    const plan = buildAgentPlan(
      { prompt: "fais 3 clips de 30 à 60 secondes en style podcast pour le projet Interview de Julie sur Instagram", hasFiles: true },
      [],
    );
    assert.equal(plan.action, "create");
    assert.equal(plan.createName, "Interview de Julie");
    assert.equal(plan.style, "clean");
    assert.equal(plan.platform, "reels");
    assert.equal(plan.clipCount, 0);
    assert.equal(plan.minDur, 30);
    assert.equal(plan.maxDur, 60);
  });

  await check("campagne existante nommée dans le prompt → action existing", () => {
    const plan = buildAgentPlan({ prompt: "crée 2 clips pour Interview de Julie, style street" }, [camp("c1", "Interview de Julie"), camp("c2", "Autre")]);
    assert.equal(plan.action, "existing");
    assert.equal(plan.campaignId, "c1");
    assert.equal(plan.clipCount, 0);
    assert.equal(plan.style, "street");
    assert.equal(plan.createName, undefined);
  });

  await check("projet nommé inconnu → création avec ce nom", () => {
    const plan = buildAgentPlan({ prompt: "fais des clips pour le projet Lancement été" }, [camp("c1", "Autre")]);
    assert.equal(plan.action, "create");
    assert.equal(plan.createName, "Lancement été");
  });

  await check("prompt sans nom avec campagnes existantes → l'utilisateur choisit (choose)", () => {
    const plan = buildAgentPlan({ prompt: "crée des clips pour ces vidéos" }, [camp("c1", "A"), camp("c2", "B")]);
    assert.equal(plan.action, "choose");
    assert.equal(plan.candidates.length, 2);
  });

  await check("campagne présélectionnée → existing ; un seul projet + attachToCampaign → existing", () => {
    const a = buildAgentPlan({ prompt: "clips viraux", campaignId: "c2" }, [camp("c1", "A"), camp("c2", "B")]);
    assert.equal(a.action, "existing");
    assert.equal(a.campaignId, "c2");
    const b = buildAgentPlan({ prompt: "clips viraux", attachToCampaign: true }, [camp("c1", "A")]);
    assert.equal(b.action, "existing");
    assert.equal(b.campaignId, "c1");
  });

  await check("mode auto : les sélecteurs manuels sont ignorés, le prompt décide", () => {
    const manual = buildAgentPlan({ prompt: "clips pour le projet X", style: "cinema", platform: "shorts", clipCount: 9, auto: false }, []);
    assert.equal(manual.style, "cinema");
    assert.equal(manual.platform, "shorts");
    assert.equal(manual.clipCount, 0, "aucun nombre de clips imposé");
    const auto = buildAgentPlan({ prompt: "clips pour le projet X en style comic sur YouTube", style: "cinema", platform: "reels", clipCount: 9, auto: true }, []);
    assert.equal(auto.auto, true);
    assert.equal(auto.style, "comic");
    assert.equal(auto.platform, "shorts");
    assert.equal(auto.clipCount, 0);
    assert.match(auto.summary, /mode auto/);
  });

  await check("langue détectée dans le prompt", () => {
    assert.equal(buildAgentPlan({ prompt: "clips en anglais pour le projet X" }, []).language, "en");
    assert.equal(buildAgentPlan({ prompt: "clips pour le projet X" }, []).language, "auto");
  });

  const clip = {
    idx: 0,
    title: "Le secret des vidéos virales",
    hook: "« Tu dois accrocher dès la première seconde »",
    description: "Accroche immédiate.",
    caption: "old",
    quote: "Tu dois accrocher dès la première seconde. Sinon personne ne reste regarder ta vidéo. C'est la règle numéro un des vidéos virales.",
    hashtags: ["#viral", "#astuce"],
    score: 80,
  };
  const project = { platform: "tiktok", language: "fr" };

  await check("recopy : nouveau copy différent à chaque passage, hashtags et légende valides", () => {
    const a = recopyClip({ clip, project, round: 101 });
    const b = recopyClip({ clip, project, round: 102 });
    assert.ok(a.title.length > 0 && a.title.length <= 95, `titre ${a.title.length}`);
    assert.ok(a.hook.length > 0);
    assert.ok(a.hashtags.length >= 3, "hashtags");
    assert.ok(a.hashtags.includes("#fyp"));
    assert.ok(a.caption.length <= 2000);
    assert.notEqual(a.title, clip.title);
    assert.ok(b.title !== a.title || b.hook !== a.hook, "le second passage change le copy");
    assert.ok(a.hashtags.every((h) => /^#[a-z0-9]+$/.test(h)), "hashtags normalisés");
  });

  await check("extractKeywords ignore les mots vides et garde les mots forts", () => {
    const kw = extractKeywords("les vidéos virales et la stratégie de contenu pour les créateurs");
    assert.ok(kw.includes("videos"));
    assert.ok(kw.includes("strategie"));
    assert.ok(!kw.includes("les"));
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nAgent Clipio : toutes les vérifications passent.");
