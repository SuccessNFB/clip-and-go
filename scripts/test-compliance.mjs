// Vérification automatique de la conformité anti-IA des campagnes strictes.
// Lancement : npm run test:compliance
// - règle « campagne stricte » (brief normalisé, ancien brief Sans voix-off) ;
// - voix-off IA retirée : la route /tts n'existe plus (404) et aucun appel IA n'est fait ;
// - analyse : aucun appel LLM en campagne stricte (même si le corps de la requête ne le dit pas),
//   textes extractifs + hashtags du brief ; le LLM reste appelé pour une campagne non stricte.
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { applyProjectRunSettings, normalizeBrief } from "../runner/lib/campaign.mjs";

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

// 1. Règle « campagne stricte » côté runner.
await check("normalizeBrief : nouveau brief vocal → non strict, moteur hyperframes par défaut", () => {
  const b = normalizeBrief({ voiceover: true }, "test");
  assert.equal(b.strict, false);
  assert.equal(b.voiceover, true);
  assert.equal(b.engine, "hyperframes");
});
await check("normalizeBrief : ancien brief « Sans voix-off » → strict", () => {
  const b = normalizeBrief({ voiceover: false }, "test");
  assert.equal(b.strict, true);
  assert.equal(b.voiceover, false);
});
await check("normalizeBrief : strict force voiceover=false", () => {
  const b = normalizeBrief({ strict: true, voiceover: true, engine: "remotion" }, "test");
  assert.equal(b.strict, true);
  assert.equal(b.voiceover, false);
});
await check("normalizeBrief : consignes longues conservées jusqu'à 6 000 caractères (briefs en fichiers)", () => {
  const notes = "x".repeat(9000);
  const b = normalizeBrief({ notes, strict: true }, "test");
  assert.equal(b.notes.length, 6000);
  assert.equal(b.notes, "x".repeat(6000));
});
await check("Réglages du projet (style, moteur, langue, durées) prioritaires sur le brief", () => {
  const base = normalizeBrief({ style: "neon", engine: "remotion", language: "fr", minDur: 15, maxDur: 30 }, "test");
  const merged = applyProjectRunSettings(base, {
    style: "comic",
    engine: "ffmpeg",
    platform: "shorts",
    language: "en",
    minDur: 30,
    maxDur: 60,
  });
  assert.equal(merged.style, "comic");
  assert.equal(merged.engine, "ffmpeg");
  assert.equal(merged.platform, "shorts");
  assert.equal(merged.language, "en");
  assert.equal(merged.minDur, 30);
  assert.equal(merged.maxDur, 60);
  assert.equal(base.style, "neon", "le brief de campagne n'est pas muté");
  // Valeurs invalides : on garde le brief.
  const kept = applyProjectRunSettings(base, { style: "inconnu", engine: "x", minDur: "nope" });
  assert.equal(kept.style, "neon");
  assert.equal(kept.engine, "remotion");
  assert.equal(kept.minDur, 15);
});

// 2. Worker compilé à la volée (esbuild) pour tester les routes réelles (analyse, voix-off retirée).
// @vercel/sandbox est remplacé par un stub : le SDK tire des dépendances natives inutiles ici.
const sandboxStubPlugin = {
  name: "sandbox-stub",
  setup(b) {
    b.onResolve({ filter: /^@vercel\/sandbox$/ }, () => ({ path: "sandbox-stub", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: `
        export class Sandbox {
          static async getOrCreate() { return new Sandbox(); }
          static async get() { return new Sandbox(); }
          async runCommand() { return { exitCode: 0, stdout: async () => "", stderr: async () => "" }; }
          async extendTimeout() {}
          async stop() {}
        }
      `,
      loader: "js",
    }));
  },
};
const dir = await mkdtemp(path.join(tmpdir(), "cg-compliance-"));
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

function makeEnv(brief, aiImpl) {
  const row = {
    id: "prj_test",
    title: "Test",
    source_type: "campaign",
    campaign_id: "cmp_test",
    platform: "tiktok",
    style: "neon",
    language: "fr",
    clip_count: 3,
    min_dur: 10,
    max_dur: 30,
    status: "queued",
    created_at: 1,
    updated_at: 1,
  };
  const stmt = (sql) => ({
    bind() {
      return stmt(sql);
    },
    async first() {
      if (sql.includes("FROM projects")) return row;
      if (sql.includes("FROM campaigns")) return brief === null ? null : { brief: JSON.stringify(brief) };
      return null;
    },
    async run() {
      return { success: true };
    },
  });
  return {
    RUNNER_SECRET: "test-secret",
    APP_URL: "https://example.test",
    DB: { prepare: (sql) => stmt(sql), batch: async () => [] },
    KV: { get: async () => null, put: async () => {}, delete: async () => {} },
    AI: {
      async run(model, inputs, opts) {
        if (!aiImpl) throw new Error("AI ne doit pas être appelée");
        return aiImpl(model, inputs, opts);
      },
    },
  };
}

async function call(env, route, body) {
  const res = await worker.fetch(
    new Request(`https://example.test${route}`, {
      method: "POST",
      headers: { authorization: "Bearer test-secret", "content-type": "application/json" },
      body: JSON.stringify(body || {}),
    }),
    env,
    { waitUntil() {} },
  );
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

const sentences = [
  "Trois clients en une semaine sans publicité, voici exactement la méthode que j ai utilisée.",
  "La première étape consiste à clarifier son offre pour que le client comprenne la valeur immédiate.",
  "Ensuite il faut publier chaque jour et répondre à tous les commentaires pour créer de la confiance.",
  "La troisième étape est de mesurer les résultats et de garder seulement ce qui fonctionne vraiment.",
  "Enfin demandez une recommandation à chaque client satisfait pour amplifier votre visibilité.",
  "Le résultat est immédiat quand vous appliquez ces quatre étapes avec régularité et patience.",
];
const utterances = sentences.map((text, i) => ({ s: i * 10, e: i * 10 + 8, text }));

try {
  await check("Voix-off IA retirée : /tts → 404, aucun appel IA (campagne stricte ou non)", async () => {
    let calls = 0;
    const ai = async () => {
      calls++;
      return new Response(new Uint8Array(600));
    };
    for (const brief of [{ strict: true, voiceover: false }, { strict: false, voiceover: true }]) {
      const env = makeEnv(brief, ai);
      const r = await call(env, "/api/runner/projects/prj_test/tts", { text: "hello world", lang: "en" });
      assert.equal(r.status, 404);
    }
    assert.equal(calls, 0);
  });

  await check("Analyse : brief strict en base, corps sans strict → extractif forcé, 0 appel LLM", async () => {
    let calls = 0;
    const env = makeEnv({ strict: true, voiceover: false, tags: ["#test"], forbidden: ["interdit"] }, async () => {
      calls++;
      throw new Error("LLM interdit en campagne stricte");
    });
    const r = await call(env, "/api/runner/projects/prj_test/analyze", {
      duration: 60,
      utterances,
      brief: { name: "Test", tags: ["#test"], forbidden: ["interdit"] },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.strict, true);
    assert.equal(r.json.source, "heuristique");
    assert.equal(calls, 0);
    assert.ok(r.json.clips.length >= 1);
    const transcript = sentences.join(" ").toLowerCase();
    for (const c of r.json.clips) {
      assert.ok(c.hashtags.includes("#test"), "hashtag du brief présent");
      const words = c.title.toLowerCase().replace(/…/g, "").replace(/[^a-z0-9àâçéèêëîïôûùüÿñæœ ]/g, "").split(/\s+/).filter(Boolean);
      assert.ok(words.length > 0 && words.every((w) => transcript.includes(w)), "titre extrait mot pour mot de la transcription");
    }
  });

  await check("Analyse : tous les passages viraux sont retenus, sans plafond (clip_count ignoré)", async () => {
    const strong = "Voici pourquoi tout le monde se trompe sur cette méthode incroyable et gratuite surprenante.";
    const many = Array.from({ length: 20 }, (_, i) => ({ s: i * 40, e: i * 40 + 8, text: strong }));
    const env = makeEnv({ strict: true, voiceover: false, tags: [] }, null);
    const r = await call(env, "/api/runner/projects/prj_test/analyze", { duration: 800, utterances: many, brief: { name: "Test" } });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.clips.length > 10, `attendu > 10 clips viraux, reçu ${r.json.clips.length}`);
  });

  await check("Analyse : campagne non stricte → le LLM est bien appelé (non-régression)", async () => {
    let calls = 0;
    const env = makeEnv({ strict: false, voiceover: true, tags: [] }, async () => {
      calls++;
      return {
        response: JSON.stringify({
          clips: [{
            start: 10, end: 30, title: "Titre LLM", hook: "Accroche LLM", caption: "Légende LLM", description: "Desc",
            hashtags: ["#llm"], quote: sentences[0], reason: "Pourquoi",
            scores: { hook: 8, clarity: 8, emotion: 7, share: 8, overall: 80 },
          }],
        }),
      };
    });
    const r = await call(env, "/api/runner/projects/prj_test/analyze", {
      duration: 60,
      utterances,
      brief: { name: "Test" },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.strict, false);
    assert.ok(calls > 0, "le chemin non strict doit appeler le LLM");
    assert.equal(r.json.clips[0].title, "Titre LLM");
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nConformité campagne stricte : toutes les vérifications passent.");
