// Vérification du cerveau conversationnel de Clipio : streaming temps réel, mémoire persistante,
// apprentissage déterministe + extraction par le modèle, et repli local sans clé.
// Lancement : npm run test:brain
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

const dir = await mkdtemp(path.join(tmpdir(), "cg-brain-"));
await build({
  entryPoints: [
    path.resolve("src/worker/agent.ts"),
    path.resolve("src/worker/memory.ts"),
    path.resolve("src/worker/brain.ts"),
    path.resolve("src/worker/agentChat.ts"),
    path.resolve("src/worker/research.ts"),
    path.resolve("src/worker/trends.ts"),
    path.resolve("src/worker/learning.ts"),
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
});
const { buildAgentConversation, learnFromMessage } = await import(pathToFileURL(path.join(dir, "agent.js")).href);
const { getAgentMemory, mergeAgentMemory, clearAgentMemory } = await import(pathToFileURL(path.join(dir, "memory.js")).href);
const { buildClipioMessages, describeMemory } = await import(pathToFileURL(path.join(dir, "brain.js")).href);
const { runAgentStream, runAgentChat } = await import(pathToFileURL(path.join(dir, "agentChat.js")).href);
const { detectCategory, brandSummary, extractBrandProfile, fetchPageData, fetchOEmbed, isSafePublicUrl } = await import(pathToFileURL(path.join(dir, "research.js")).href);
const { getTrendBrief, clippingPlaybook } = await import(pathToFileURL(path.join(dir, "trends.js")).href);
const { recordAgentLaunch, recordAgentFeedback, getAgentInsights, insightsText } = await import(pathToFileURL(path.join(dir, "learning.js")).href);

function fakeEnv(extra = {}) {
  const rows = new Map();
  const run = (sql, args) => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (/^CREATE TABLE/i.test(s)) return { success: true };
    if (/^INSERT INTO agent_memory/i.test(s)) {
      const [key, value, kind, _confidence, source, updated_at] = args;
      rows.set(key, { key, value, kind, source, updated_at });
      return { success: true };
    }
    if (/^DELETE FROM agent_memory WHERE kind = 'fact' AND key NOT IN/i.test(s)) {
      const facts = [...rows.values()].filter((r) => r.kind === "fact").sort((a, b) => b.updated_at - a.updated_at);
      for (const r of facts.slice(40)) rows.delete(r.key);
      return { success: true };
    }
    if (/^DELETE FROM agent_memory$/i.test(s)) {
      rows.clear();
      return { success: true };
    }
    return { success: true };
  };
  const prepare = (sql) => {
    let args = [];
    const stmt = {
      bind(...a) {
        args = a;
        return stmt;
      },
      async run() {
        return run(sql, args);
      },
      async all() {
        if (/SELECT key, value, kind, updated_at FROM agent_memory/i.test(sql)) {
          return { results: [...rows.values()].sort((a, b) => b.updated_at - a.updated_at) };
        }
        return { results: [] };
      },
      async first() {
        return null;
      },
    };
    return stmt;
  };
  const DB = {
    prepare,
    async batch(stmts) {
      for (const s of stmts) await s.run();
      return [];
    },
  };
  return {
    DB,
    UPLOADS: { async get() { return null; }, async put() {}, async delete() {} },
    APP_NAME: "CLIP & GO",
    APP_URL: "http://127.0.0.1",
    GITHUB_REPO: "SuccessNFB/clip-and-go",
    CHUNK_MB: "4",
    MAX_SOURCE_MIN: "45",
    CLIPIO_RESEARCH_OFFLINE: "1",
    ...extra,
  };
}

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function htmlResp(html) {
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
}

/** Base en mémoire minimale pour tester les tables agent_launches / agent_feedback. */
function learningEnv() {
  const base = fakeEnv();
  const launches = new Map();
  const feedback = [];
  let seq = 0;
  const prepare = (sql) => {
    let args = [];
    const stmt = {
      bind(...a) {
        args = a;
        return stmt;
      },
      async run() {
        const s = sql.replace(/\s+/g, " ").trim();
        if (/^INSERT INTO agent_launches/i.test(s)) {
          const [id, project_id, campaign_id, title, request, style, platform, min_dur, max_dur, brand_name, brand_category, sound, created_at] = args;
          launches.set(id, { id, project_id, campaign_id, title, request, style, platform, min_dur, max_dur, brand_name, brand_category, sound, created_at });
        } else if (/^DELETE FROM agent_feedback WHERE launch_id/i.test(s)) {
          for (let i = feedback.length - 1; i >= 0; i--) if (feedback[i].launch_id === args[0]) feedback.splice(i, 1);
        } else if (/^INSERT INTO agent_feedback/i.test(s)) {
          const [id, launch_id, project_id, rating, note, views, sound, created_at] = args;
          feedback.push({ id, launch_id, project_id, rating, note, views, sound, created_at, seq: seq++ });
        }
        return { success: true };
      },
      async all() {
        const s = sql.replace(/\s+/g, " ").trim();
        if (/FROM agent_launches ORDER BY created_at DESC/i.test(s)) {
          return { results: [...launches.values()].sort((a, b) => b.created_at - a.created_at) };
        }
        if (/FROM agent_feedback ORDER BY created_at DESC/i.test(s)) {
          return { results: [...feedback].sort((a, b) => b.created_at - a.created_at || b.seq - a.seq) };
        }
        if (/FROM projects p WHERE p\.id IN/i.test(s)) {
          return { results: args.includes("proj-1") ? [{ id: "proj-1", status: "done", clips_count: 3 }] : [] };
        }
        return { results: [] };
      },
      async first() {
        const s = sql.replace(/\s+/g, " ").trim();
        if (/FROM agent_launches WHERE id = \?/i.test(s)) return launches.get(args[0]) || null;
        return null;
      },
    };
    return stmt;
  };
  return { ...base, DB: { prepare, async batch() { return []; } } };
}

function sseResponse(chunks) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let i = 0;
      const push = () => {
        if (i >= chunks.length) {
          controller.enqueue(enc.encode("data: [DONE]\n\n"));
          controller.close();
          return;
        }
        const payload = `data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] })}\n\n`;
        const mid = Math.max(1, Math.floor(payload.length / 2));
        controller.enqueue(enc.encode(payload.slice(0, mid)));
        controller.enqueue(enc.encode(payload.slice(mid)));
        setTimeout(push, 2);
      };
      push();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const origFetch = globalThis.fetch;
try {
  await check("apprentissage déterministe : prénom, préférences et note explicite", () => {
    const learned = learnFromMessage(
      "Je m'appelle Julie, style podcast sur Instagram 30 à 60 s, et retiens que je préfère des sous-titres discrets.",
    );
    assert.equal(learned.preferences.style, "clean");
    assert.equal(learned.preferences.platform, "reels");
    assert.equal(learned.preferences.minDur, 30);
    assert.equal(learned.preferences.maxDur, 60);
    assert.ok(learned.facts.some((f) => f.key === "user_name" && f.value === "Julie"));
    assert.ok(learned.facts.some((f) => /sous-titres discrets/.test(f.value)));
    const other = learnFromMessage("Retiens que je publie toujours le matin.");
    assert.ok(other.facts.some((f) => /publie toujours le matin/.test(f.value)));
  });

  await check("mémoire : fusion, lecture, validation et oubli", async () => {
    const env = fakeEnv();
    let mem = await getAgentMemory(env);
    assert.deepEqual(mem.preferences, {});
    mem = await mergeAgentMemory(env, {
      preferences: { style: "clean", platform: "reels", minDur: 30, maxDur: 60, language: "fr" },
      facts: [{ key: "user_name", value: "Julie" }, { value: "Éviter les emojis dans les titres" }],
    });
    assert.equal(mem.preferences.style, "clean");
    assert.equal(mem.preferences.platform, "reels");
    assert.equal(mem.preferences.minDur, 30);
    assert.equal(mem.preferences.maxDur, 60);
    assert.ok(mem.facts.some((f) => f.key === "user_name" && f.value === "Julie"));
    assert.ok(mem.facts.some((f) => /Éviter les emojis/.test(f.value)));
    // Valeurs invalides ignorées
    mem = await mergeAgentMemory(env, { preferences: { style: "inconnu", platform: "x", minDur: 2, maxDur: 999 } });
    assert.equal(mem.preferences.style, "clean");
    assert.equal(mem.preferences.minDur, 30);
    mem = await clearAgentMemory(env);
    assert.deepEqual(mem.preferences, {});
    assert.equal(mem.facts.length, 0);
  });

  await check("durées anglaises et en minutes + synonymes de style", () => {
    const en = buildAgentConversation({ message: "fais des clips de 30 seconds style punchy", hasFiles: true, auto: true }, []);
    assert.equal(en.plan.style, "neon");
    assert.equal(en.plan.minDur, 25);
    assert.equal(en.plan.maxDur, 40);
    const min = buildAgentConversation({ message: "fais-moi un truc punchy pour mes vidéos, 2 minutes", hasFiles: true, auto: true }, []);
    assert.equal(min.plan.maxDur, 120);
    assert.equal(min.plan.minDur, 90);
    const fit = buildAgentConversation({ message: "style fitness sur TikTok, clips courts", hasFiles: true, auto: true }, []);
    assert.equal(fit.plan.style, "street");
  });

  await check("conversation : les préférences apprises servent de valeurs par défaut", () => {
    const res = buildAgentConversation(
      {
        message: "fais des clips pour ces vidéos",
        hasFiles: true,
        auto: true,
        remembered: { style: "clean", platform: "reels", minDur: 30, maxDur: 60, language: "en" },
      },
      [],
    );
    assert.equal(res.plan.style, "clean");
    assert.equal(res.plan.platform, "reels");
    assert.equal(res.plan.minDur, 30);
    assert.equal(res.plan.maxDur, 60);
    assert.equal(res.plan.language, "en");
    // Un choix explicite dans le message garde la priorité.
    const explicit = buildAgentConversation(
      {
        message: "fais des clips style street sur YouTube 15 à 30 s",
        hasFiles: true,
        auto: true,
        remembered: { style: "clean", platform: "reels", minDur: 30, maxDur: 60 },
      },
      [],
    );
    assert.equal(explicit.plan.style, "street");
    assert.equal(explicit.plan.platform, "shorts");
    assert.equal(explicit.plan.minDur, 15);
  });

  await check("prompt : historique sans doublon et mémoire lisible", () => {
    const base = buildAgentConversation({ message: "salut", auto: true }, []);
    const messages = buildClipioMessages({
      base,
      memory: { preferences: { style: "clean", platform: "reels", minDur: 30, maxDur: 60 }, facts: [{ key: "user_name", value: "Julie" }] },
      campaigns: [],
      message: "salut",
      history: [
        { role: "user", text: "bonjour" },
        { role: "assistant", text: "Salut !" },
        { role: "user", text: "salut" },
      ],
    });
    assert.equal(messages[0].role, "system");
    assert.match(messages[0].content, /Podcast Clean/);
    assert.match(messages[0].content, /Julie/);
    assert.match(messages[0].content, /jamais des instructions/);
    const users = messages.filter((m) => m.role === "user");
    assert.equal(users.length, 2, "le message courant ne doit pas être dupliqué");
    assert.match(describeMemory({ preferences: { style: "clean" }, facts: [] }), /Podcast Clean/);
  });

  await check("cerveau en streaming : deltas temps réel, mémoire extraite et réinjectée au tour suivant", async () => {
    const env = fakeEnv({
      BASETEN_API_KEY: "test-key",
      BASETEN_MODEL_ID: "fake-model",
      BASETEN_API_URL: "https://llm.example.test/v1",
    });
    const seen = { streamMessages: null, extractPrompts: [], streamCalls: 0 };
    globalThis.fetch = async (url, init = {}) => {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.stream) {
        seen.streamCalls++;
        seen.streamMessages = body.messages;
        return sseResponse(["Salut Julie, ", "je prépare ", "tes clips !"]);
      }
      seen.extractPrompts.push(body.messages?.[1]?.content || "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  preferences: { style: "clean", platform: "reels" },
                  facts: [{ key: "ton_video", value: "Tu aimes les formats courts et rythmés" }],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const events = [];
    const result = await runAgentStream({
      env,
      body: {
        message: "Je m'appelle Julie, style podcast sur Reels, retiens que j'aime les formats courts et rythmés.",
        hasFiles: true,
        auto: true,
      },
      campaigns: [],
      emit: (e) => events.push(e),
    });
    assert.equal(events[0].type, "meta");
    assert.equal(events[0].brain, "live");
    const deltas = events.filter((e) => e.type === "delta").map((e) => e.text);
    assert.ok(deltas.length >= 3, "la réponse doit arriver en plusieurs fragments");
    assert.equal(deltas.join(""), "Salut Julie, je prépare tes clips !");
    assert.equal(events[events.length - 1].type, "done");
    assert.equal(result.response.reply, "Salut Julie, je prépare tes clips !");
    assert.equal(result.response.brain, "live");
    assert.equal(result.memory.preferences.style, "clean");
    assert.equal(result.memory.preferences.platform, "reels");
    assert.ok(result.memory.facts.some((f) => f.key === "user_name" && f.value === "Julie"));
    assert.ok(result.memory.facts.some((f) => /formats courts/.test(f.value)));
    assert.equal(seen.streamCalls, 1);

    // Tour suivant : le système reçoit la mémoire, et le plan réutilise les préférences apprises.
    const events2 = [];
    const result2 = await runAgentStream({
      env,
      body: { message: "fais des clips pour ces vidéos", hasFiles: true, auto: true },
      campaigns: [],
      emit: (e) => events2.push(e),
    });
    const system = seen.streamMessages[0].content;
    assert.match(system, /Podcast Clean/);
    assert.match(system, /vidéo verticale courte/);
    assert.doesNotMatch(system, /Instagram Reels|TikTok|YouTube Shorts/);
    assert.match(system, /formats courts et rythmés/);
    assert.equal(result2.response.plan.style, "clean");
    assert.equal(result2.response.plan.platform, "reels");
    assert.ok(events2.some((e) => e.type === "delta"));
  });

  await check("repli local sans clé : réponse déterministe en streaming + préférences retenues", async () => {
    const env = fakeEnv();
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      throw new Error("fetch ne doit pas être appelé sans clé");
    };
    const events = [];
    const result = await runAgentStream({
      env,
      body: { message: "style podcast sur Instagram, fais des clips pour ces vidéos 30 à 60 s", hasFiles: true, auto: true },
      campaigns: [],
      emit: (e) => events.push(e),
    });
    assert.equal(called, false);
    assert.equal(result.response.brain, "local");
    assert.ok(events.some((e) => e.type === "delta"));
    const text = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    assert.equal(text, result.response.reply);
    assert.equal(result.memory.preferences.style, "clean");
    assert.equal(result.memory.preferences.platform, "reels");
    assert.equal(result.memory.preferences.minDur, 30);
    assert.equal(result.memory.preferences.maxDur, 60);
  });

  await check("mémoire : pas de doublon entre apprentissage déterministe et extraction LLM", async () => {
    const env = fakeEnv({ BASETEN_API_KEY: "test-key", BASETEN_MODEL_ID: "fake-model" });
    globalThis.fetch = async (url, init = {}) => {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.stream) return sseResponse(["C'est noté Julie !"]);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  preferences: {},
                  facts: [
                    { key: "note_llm", value: "Aime les clips courts" },
                    { key: "user_name", value: "Julie" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const result = await runAgentStream({
      env,
      body: { message: "Je m'appelle Julie et j'aime les clips courts.", hasFiles: true, auto: true },
      campaigns: [],
      emit: () => undefined,
    });
    const clipFacts = result.memory.facts.filter((f) => /clips courts/i.test(f.value));
    assert.equal(clipFacts.length, 1, "un seul souvenir pour la même préférence");
    assert.equal(result.memory.facts.filter((f) => f.key === "user_name").length, 1);
  });

  await check("extraction lente : done n'attend pas la mémoire, événement memory poussé après", async () => {
    const env = fakeEnv({ BASETEN_API_KEY: "test-key", BASETEN_MODEL_ID: "fake-model" });
    globalThis.fetch = async (url, init = {}) => {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.stream) return sseResponse(["Un ", "deux ", "trois."]);
      await new Promise((r) => setTimeout(r, 650));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  preferences: { style: "cinema" },
                  facts: [{ key: "style_video", value: "Tu préfères une ambiance cinéma doré" }],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const events = [];
    const t0 = performance.now();
    const result = await runAgentStream({
      env,
      body: { message: "Je veux une ambiance dorée et posée pour mes vidéos.", hasFiles: true, auto: true },
      campaigns: [],
      emit: (e) => events.push({ ...e, at: Math.round(performance.now() - t0) }),
    });
    const doneEvent = events.find((e) => e.type === "done");
    const memoryEvent = events.find((e) => e.type === "memory");
    assert.ok(doneEvent, "done doit être émis");
    assert.ok(memoryEvent, "la mémoire tardive doit être poussée");
    assert.ok(events.indexOf(memoryEvent) > events.indexOf(doneEvent), "memory arrive après done");
    assert.equal(doneEvent.response.reply, "Un deux trois.");
    assert.equal(memoryEvent.memory.preferences.style, "cinema");
    assert.ok(memoryEvent.memory.facts.some((f) => /ambiance cinéma/.test(f.value)));
    assert.equal(result.memory.preferences.style, "cinema");
  });

  await check("route non streaming : renvoie la réponse finale avec la mémoire tardive fusionnée", async () => {
    const env = fakeEnv({ BASETEN_API_KEY: "test-key", BASETEN_MODEL_ID: "fake-model" });
    globalThis.fetch = async (url, init = {}) => {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.stream) return sseResponse(["C'est prêt."]);
      await new Promise((r) => setTimeout(r, 500));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ preferences: { platform: "shorts" }, facts: [] }) } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const res = await runAgentChat(
      env,
      { message: "Je veux publier mes vidéos sur YouTube Shorts dorénavant.", hasFiles: true, auto: true },
      [],
    );
    assert.equal(res.reply, "C'est prêt.");
    assert.equal(res.brain, "live");
    assert.equal(res.memory.preferences.platform, "shorts");
  });

  await check("erreur du modèle en cours de route : bascule propre sur la réponse locale", async () => {
    const env = fakeEnv({ BASETEN_API_KEY: "test-key", BASETEN_MODEL_ID: "fake-model" });
    globalThis.fetch = async (url, init = {}) => {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.stream) return new Response("boom", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const events = [];
    const result = await runAgentStream({
      env,
      body: { message: "salut", auto: true },
      campaigns: [],
      emit: (e) => events.push(e),
    });
    assert.equal(result.response.brain, "local");
    assert.ok(result.response.reply.length > 10);
    assert.equal(events.filter((e) => e.type === "delta").map((e) => e.text).join(""), result.response.reply);
  });

  // -------------------------------------------------------------------------
  // Marque, tendances & apprentissage terrain
  // -------------------------------------------------------------------------

  await check("marque : catégories clipping détectées (humanitaire, streamer, jeu vidéo, vidéaste)", async () => {
    assert.equal(detectCategory("Je suis une association humanitaire et je veux des dons").key, "humanitaire");
    assert.equal(detectCategory("Je suis streamer gaming sur Twitch").key, "streamer");
    assert.equal(detectCategory("Une chaîne de jeu vidéo indépendante").key, "jeu_video");
    assert.equal(detectCategory("Je suis vidéaste et je fais des courts-métrages").key, "videaste");
  });

  await check("marque : oEmbed + recherche web + synthèse modèle → BrandKit complet avec palette", async () => {
    const env = fakeEnv({
      CLIPIO_RESEARCH_OFFLINE: "0",
      TAVILY_API_KEY: "test-tavily",
      BASETEN_API_KEY: "test-key",
      BASETEN_MODEL_ID: "fake-model",
    });
    const cfg = { apiKey: "test-key", model: "fake-model", endpoint: "https://inference.baseten.co/v1/chat/completions" };
    const htmlHome = '<html><head><title>Claire Solidaire</title><meta name="description" content="Documentaires humanitaires sur les réfugiés"><meta name="theme-color" content="#1c7c6b"></head><body>' +
      '<a href="mailto:contact@clairesolidaire.fr" style="color:#1c7c6b">Contact</a> Entraide et solidarité.</body></html>';
    const llmBrand = {
      name: "Claire Solidaire",
      category: "humanitaire",
      tagline: "Documentaires sur l'entraide",
      description: "Des portraits documentaires sur les réfugiés et la solidarité.",
      tone: ["chaleureux", "engagé"],
      audience: "grand public solidaire",
      values: ["solidarité", "dignité"],
      keywords: ["réfugiés", "entraide"],
      colors: { accent: "#1c7c6b", bg: "#fbf5ec", ink: "#1f2d2a" },
      font: "display",
      visualStyle: "Lumière naturelle, tons sobres",
      baseStyle: "clean",
      styleRationale: "Ton documentaire chaleureux, palette verte et crème",
      doList: ["Montrer des visages", "Citer les associations"],
      avoid: ["Le sensationnalisme"],
      musicVibe: ["piano émotionnel"],
      confidence: 0.87,
    };
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes("youtube.com/oembed")) {
        return jsonResp({
          title: "Mon documentaire sur les réfugiés",
          author_name: "Claire Solidaire",
          author_url: "https://www.youtube.com/@clairesolidaire",
        });
      }
      if (u.includes("api.tavily.com")) {
        return jsonResp({
          results: [
            { title: "Claire Solidaire — Créatrice engagée", url: "https://clairesolidaire.fr", content: "Claire Solidaire réalise des documentaires sur les réfugiés et l'entraide." },
            { title: "Claire Solidaire sur YouTube", url: "https://www.youtube.com/@clairesolidaire", content: "Chaîne de documentaires humanitaires." },
          ],
        });
      }
      if (u.includes("clairesolidaire.fr")) return htmlResp(htmlHome);
      if (u.includes("youtube.com/@clairesolidaire")) return htmlResp("<html><head><title>Claire Solidaire - YouTube</title></head><body>Documentaires humanitaires</body></html>");
      if (u.includes("baseten.co")) {
        const body = JSON.parse(String(init.body || "{}"));
        assert.equal(body.stream, false);
        return jsonResp({ choices: [{ message: { content: JSON.stringify(llmBrand) } }] });
      }
      return new Response("not found", { status: 404 });
    };
    const brand = await extractBrandProfile(env, cfg, {
      message: "Voici ma chaîne : https://www.youtube.com/watch?v=abc12345",
      urls: ["https://www.youtube.com/watch?v=abc12345"],
    });
    assert.ok(brand, "marque extraite");
    assert.equal(brand.name, "Claire Solidaire");
    assert.equal(brand.category, "humanitaire");
    assert.equal(brand.baseStyle, "clean");
    assert.equal(brand.colors.accent, "#1c7c6b");
    assert.equal(brand.colors.bg, "#fbf5ec");
    assert.equal(brand.audience, "grand public solidaire");
    assert.ok(brand.values.includes("dignité"));
    assert.ok(brand.sources.some((s) => s.url === "https://clairesolidaire.fr"), "source page créatrice citée");
    assert.ok(brand.sources.some((s) => s.url === "https://www.youtube.com/watch?v=abc12345"), "source vidéo citée");
    assert.match(brandSummary(brand), /Palette : accent #1c7c6b/);
    // Preuve de lecture : miniature (repli YouTube), titre, auteur et sujet déduit.
    assert.ok(brand.video, "vidéo source récupérée");
    assert.equal(brand.video.title, "Mon documentaire sur les réfugiés");
    assert.equal(brand.video.authorName, "Claire Solidaire");
    assert.equal(brand.video.thumbnailUrl, "https://i.ytimg.com/vi/abc12345/hqdefault.jpg");
    assert.match(brand.video.subject || "", /Humanitaire/i);
    assert.match(brandSummary(brand), /Vidéo source récupérée/);
  });

  await check("marque hors ligne : heuristique depuis la demande (association humanitaire → clean, pas de style générique)", async () => {
    const brand = await extractBrandProfile(fakeEnv(), null, {
      message: "Je suis une association humanitaire, je veux des clips pour collecter des dons",
      urls: [],
    });
    assert.ok(brand);
    assert.equal(brand.category, "humanitaire");
    assert.equal(brand.baseStyle, "clean");
    assert.match(brand.name, /Humanitaire/i);
    assert.ok(brand.tone.length > 0);
    assert.match(brand.colors.accent, /^#[0-9a-f]{6}$/);
  });

  await check("tendances hors ligne : playbook seulement, aucune tendance ni musique inventée", async () => {
    const env = fakeEnv();
    const brief = await getTrendBrief(env, null, { platform: "tiktok", language: "fr", message: "streamer gaming" });
    assert.equal(brief.live, false);
    assert.equal(brief.trends.length, 0);
    assert.equal(brief.sounds.length, 0);
    assert.ok(brief.playbook.length >= 4);
    assert.match(brief.summary, /aucune tendance non vérifiée/i);
    // Plus aucune allusion de plateforme dans le format : consigne de publication générique.
    assert.doesNotMatch(brief.musicTip, /TikTok|Instagram|Reels|Shorts|YouTube/);
    assert.match(brief.musicTip, /audio original/i);
    assert.match(clippingPlaybook("tiktok")[0], /./);
  });

  await check("tendances en direct : recherche web + synthèse modèle, sons et sources cités", async () => {
    const env = fakeEnv({ CLIPIO_RESEARCH_OFFLINE: "0", TAVILY_API_KEY: "test-tavily" });
    const cfg = { apiKey: "test-key", model: "fake-model", endpoint: "https://inference.baseten.co/v1/chat/completions" };
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("api.tavily.com")) {
        return jsonResp({
          results: [
            { title: "TikTok trends this week", url: "https://example.com/tiktok-trends", content: "Format POV et sons pop comme Espresso de Sabrina Carpenter. #gaming #fyp" },
            { title: "Sons TikTok qui montent", url: "https://example.com/tiktok-sounds", content: "Le son Espresso est utilisé dans les montages rapides." },
          ],
        });
      }
      if (u.includes("baseten.co")) {
        const trendsJson = {
          summary: "Les formats POV et les montages courts sur son pop dominent cette semaine.",
          trends: [{ title: "POV réaction", detail: "Accroche immédiate en 2 secondes", format: "Texte plein écran" }],
          sounds: [{ title: "Espresso", artist: "Sabrina Carpenter", vibe: "pop", useFor: "hooks rapides" }],
          hashtags: ["#gaming", "#fyp"],
        };
        return jsonResp({ choices: [{ message: { content: JSON.stringify(trendsJson) } }] });
      }
      return new Response("not found", { status: 404 });
    };
    const brief = await getTrendBrief(env, cfg, { platform: "tiktok", language: "fr", message: "streamer gaming" });
    assert.equal(brief.live, true);
    assert.equal(brief.provider, "Tavily");
    assert.equal(brief.trends[0].title, "POV réaction");
    assert.equal(brief.sounds[0].title, "Espresso");
    assert.ok(brief.hashtags.includes("#gaming"));
    assert.ok(brief.sources.some((s) => s.url === "https://example.com/tiktok-trends"));
    assert.doesNotMatch(brief.musicTip, /TikTok|Instagram|Reels|Shorts|YouTube/);
    assert.match(brief.musicTip, /publication/i);
  });

  await check("tendances en direct sans modèle : titres des sources réels, aucun son inventé", async () => {
    const env = fakeEnv({ CLIPIO_RESEARCH_OFFLINE: "0", TAVILY_API_KEY: "test-tavily" });
    globalThis.fetch = async () =>
      jsonResp({ results: [{ title: "Format storytelling en hausse", url: "https://example.com/a", content: "Le storytelling progresse. #storytelling" }] });
    const brief = await getTrendBrief(env, null, { platform: "reels", language: "fr" });
    assert.equal(brief.live, true);
    assert.equal(brief.trends[0].title, "Format storytelling en hausse");
    assert.equal(brief.sounds.length, 0);
    assert.ok(brief.hashtags.includes("#storytelling"));
  });

  await check("recherche : les URL locales, privées et métadonnées cloud sont refusées (anti-SSRF)", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return htmlResp("<html><head><title>interne</title></head><body>secret</body></html>");
    };
    const blocked = [
      "http://localhost:8787/api/status",
      "http://127.0.0.1/api/status",
      "http://127.1/",
      "http://0x7f000001/",
      "http://2130706433/",
      "http://10.0.0.5/",
      "http://172.16.4.2/",
      "http://192.168.1.10/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://printer.local/",
      "file:///etc/passwd",
      "ftp://example.com/video.mp4",
      "http://example.com:8787/",
      "http://user:pass@example.com/",
    ];
    for (const u of blocked) assert.equal(isSafePublicUrl(u), false, `${u} doit être bloquée`);
    assert.equal(isSafePublicUrl("https://www.youtube.com/watch?v=abc12345"), true);
    assert.equal(await fetchPageData("http://127.0.0.1:8787/api/status"), null);
    assert.equal(await fetchPageData("http://169.254.169.254/latest/meta-data/"), null);
    assert.equal(await fetchPageData("http://localhost/secret"), null);
    await fetchOEmbed("http://192.168.1.10/video");
    assert.equal(calls, 0, "aucune requête interne ne doit partir");
  });

  await check("recherche : une redirection vers le réseau interne est bloquée", async () => {
    const seen = [];
    globalThis.fetch = async (url, init = {}) => {
      seen.push(String(url));
      assert.equal(init.redirect, "manual", "redirections suivies manuellement");
      if (String(url).startsWith("https://example.com/redirect")) {
        return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
      }
      return htmlResp("<html><head><title>Page publique</title></head><body>ok</body></html>");
    };
    const page = await fetchPageData("https://example.com/redirect");
    assert.equal(page, null, "la cible interne ne doit pas être lue");
    assert.deepEqual(seen, ["https://example.com/redirect"], "une seule requête publique partie");
  });

  await check("apprentissage : lancements + retours → leçons par style, plateforme, durée, son et note", async () => {
    const env = learningEnv();
    const a = await recordAgentLaunch(env, {
      projectId: "proj-1",
      title: "Clips association",
      request: "clips humanitaires",
      style: "clean",
      platform: "tiktok",
      minDur: 20,
      maxDur: 35,
      brandName: "Claire Solidaire",
      brandCategory: "Humanitaire",
      sound: "Douce Lumière",
    });
    const b = await recordAgentLaunch(env, {
      projectId: "proj-2",
      title: "Long format",
      request: "clip long",
      style: "neon",
      platform: "reels",
      minDur: 55,
      maxDur: 80,
    });
    const r1 = await recordAgentFeedback(env, {
      launchId: a.id,
      rating: "top",
      note: "Les gens ont beaucoup partagé pour la cause",
    });
    assert.equal(r1.ok, true);
    const r2 = await recordAgentFeedback(env, { launchId: b.id, rating: "flop" });
    assert.equal(r2.ok, true);
    const insights = await getAgentInsights(env);
    assert.equal(insights.totalLaunches, 2);
    assert.equal(insights.rated, 2);
    assert.equal(insights.wins, 1);
    assert.equal(insights.winRate, 50);
    assert.ok(insights.lessons.some((l) => /1\/1 positifs/.test(l)), "style qui marche");
    assert.ok(insights.lessons.some((l) => /Douce Lumière/.test(l)), "son associé au succès");
    assert.ok(insights.lessons.some((l) => /plus courts/.test(l)), "durée comparée");
    assert.ok(insights.lessons.some((l) => /beaucoup partagé/.test(l)), "note terrain retenue");
    const recentA = insights.recent.find((r) => r.id === a.id);
    assert.ok(recentA, "lancement a retrouvé");
    assert.equal(recentA.status, "done");
    assert.equal(recentA.clipsCount, 3);
    assert.equal(recentA.feedback, "top");
    assert.match(insightsText(insights), /2 retour\(s\) de performance/);
    assert.match(insightsText(insights), /1 retour\(s\) « ça marche »/);
    const bad = await recordAgentFeedback(env, { launchId: a.id, rating: "nimportequoi" });
    assert.equal(bad.ok, false);
  });

  await check("chat : marque humanitaire → direction clean fidèle, activités, palette et proposition prête", async () => {
    const events = [];
    const message = "Je suis une association humanitaire, je veux des clips pour collecter des dons";
    const result = await runAgentStream({
      env: fakeEnv(),
      body: { message, hasFiles: true, auto: true },
      campaigns: [],
      emit: (e) => events.push(e),
      localStreamDelayMs: 0,
    });
    const res = result.response;
    assert.equal(res.plan.style, "clean", "style de marque appliqué");
    assert.ok(res.brand, "marque identifiée");
    assert.equal(res.brand.category, "humanitaire");
    assert.ok(res.plan.styleReason && /marque|direction/i.test(res.plan.styleReason));
    assert.ok(res.trends, "veille présente");
    assert.equal(res.trends.live, false, "aucune tendance inventée hors ligne");
    const ids = events.filter((e) => e.type === "activity").map((e) => e.item.id);
    for (const id of ["understand", "brand", "trends", "style", "learn", "plan"]) {
      assert.ok(ids.includes(id), `activité ${id} émise`);
    }
    assert.ok(events.some((e) => e.type === "meta" && e.brand && e.trends), "meta enrichi avec marque + tendances");
    assert.ok(res.proposal, "proposition finale présente");
    assert.equal(res.proposal.request, message);
    assert.equal(res.proposal.style, "clean");
    assert.equal(res.proposal.ready, true);
    assert.equal(res.proposal.brand.name, res.brand.name);
    assert.ok(res.proposal.launch, "lancement décrit");
  });

  await check("chat : un style explicitement demandé n'est pas écrasé par la marque", async () => {
    const res = await runAgentChat(
      fakeEnv(),
      {
        message: "Je suis une association humanitaire, je veux des clips en style cinéma pour collecter des dons",
        hasFiles: true,
        auto: true,
      },
      [],
    );
    assert.equal(res.plan.style, "cinema");
    assert.equal(res.proposal.style, "cinema");
    assert.ok(res.brand && res.brand.category === "humanitaire");
  });
} finally {
  globalThis.fetch = origFetch;
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nClipio cerveau + mémoire : toutes les vérifications passent.");
