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
  entryPoints: [
    path.resolve("src/worker/agent.ts"),
    path.resolve("src/worker/copy.ts"),
    path.resolve("src/worker/campaigns.ts"),
    path.resolve("src/worker/assist.ts"),
  ],
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
});
const { buildAgentPlan, buildAgentConversation } = await import(pathToFileURL(path.join(dir, "agent.js")).href);
const { recopyClip, extractKeywords } = await import(pathToFileURL(path.join(dir, "copy.js")).href);
const { parseGenerateOverrides } = await import(pathToFileURL(path.join(dir, "campaigns.js")).href);
const { planClipAssist } = await import(pathToFileURL(path.join(dir, "assist.js")).href);
const { buildCompositionHtml, buildAss, resolveBrandTokens } = await import(pathToFileURL(path.resolve("runner/lib/render.mjs")).href);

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
    assert.ok(a.hashtags.every((h) => !/^#(fyp|pourtoi|viral|virales|tiktok|reels|shorts)$/i.test(h)), "aucun hashtag générique (anti-slop)");
    assert.ok(!/[—–]/.test(`${a.title} ${a.hook} ${a.description} ${a.caption}`), "aucun tiret cadratin");
    assert.ok(!/à retenir|le point clé|ce qui compte/i.test(`${a.title} ${a.hook} ${a.caption}`), "aucun gabarit");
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

  // --- Agent conversationnel : mémoire, questions, ajustements, confirmation ---
  await check("conversation : demande initiale avec média → plan proposé, attend « go »", () => {
    const res = buildAgentConversation(
      { message: "fais des clips style podcast sur Instagram de 30 à 60 s", hasFiles: true, auto: true },
      [],
    );
    assert.equal(res.action, "clarify");
    assert.equal(res.state.started, true);
    assert.equal(res.plan.style, "clean");
    assert.equal(res.plan.platform, "reels");
    assert.equal(res.plan.minDur, 30);
    assert.equal(res.plan.maxDur, 60);
    assert.ok(res.choices?.some((c) => c.value === "Oui, lance les clips"));
    assert.match(res.reply, /Je lance \?/);
  });

  await check("conversation : ajustement au tour suivant sans relancer, puis « go » lance", () => {
    const first = buildAgentConversation(
      { message: "fais des clips style podcast sur Instagram de 30 à 60 s", hasFiles: true, auto: true },
      [],
    );
    const second = buildAgentConversation(
      { message: "plutôt style street, 20 à 30 s sur YouTube", state: first.state, hasFiles: true, auto: true },
      [],
    );
    assert.equal(second.action, "clarify");
    assert.equal(second.plan.style, "street");
    assert.equal(second.plan.platform, "shorts");
    assert.equal(second.plan.minDur, 20);
    assert.equal(second.plan.maxDur, 30);
    assert.equal(second.state.createName, first.state.createName);
    assert.match(second.state.request, /style podcast/);
    assert.match(second.state.request, /style street/);

    const third = buildAgentConversation({ message: "go", state: second.state, hasFiles: true, auto: true }, []);
    assert.equal(third.action, "launch");
    assert.equal(third.launch.mode, "create");
    assert.equal(third.launch.createName, first.state.createName);
    assert.equal(third.plan.style, "street");
    assert.equal(third.plan.platform, "shorts");
    assert.doesNotMatch(third.state.request, /\bgo\b/);
  });

  await check("conversation : « le style est pas bon vu que c'est un jeu » → style corrigé, réponse différente, jamais la même réponse", () => {
    const ask = "crée un nouveau projet pour https://youtu.be/KRWhgaK8REg, style podcast, 20 à 45 s";
    const first = buildAgentConversation({ message: ask, hasFiles: false, auto: true }, []);
    assert.equal(first.action, "clarify");
    assert.equal(first.plan.style, "clean");
    assert.ok(!/TikTok|Instagram|Reels|Shorts|YouTube/i.test(first.reply), "aucune allusion de plateforme");
    const feedback = "Le style est pas bon vu que c'est un jeu";
    const second = buildAgentConversation(
      {
        message: feedback,
        state: first.state,
        history: [{ role: "user", text: ask }, { role: "assistant", text: first.reply }],
        hasFiles: false,
        auto: true,
      },
      [],
    );
    assert.equal(second.action, "clarify");
    assert.equal(second.state.style, "comic", "thème jeu → style BD (Comic Pop)");
    assert.notEqual(second.reply, first.reply, "la réponse change après un retour négatif");
    assert.match(second.reply, /Compris, je corrige/);
    assert.ok((second.state.rejectedStyles || []).includes("clean"), "le style refusé est mémorisé");
    assert.match(second.state.feedback || "", /c'est un jeu/);
    assert.ok(!/TikTok|Instagram|Reels|Shorts|YouTube/i.test(second.reply), "aucune allusion de plateforme");
    assert.equal(second.state.sourceUrl, "https://youtu.be/KRWhgaK8REg");

    const third = buildAgentConversation(
      {
        message: "non, le style est toujours pas bon",
        state: second.state,
        history: [
          { role: "user", text: ask },
          { role: "assistant", text: first.reply },
          { role: "user", text: feedback },
          { role: "assistant", text: second.reply },
        ],
        hasFiles: false,
        auto: true,
      },
      [],
    );
    assert.notEqual(third.state.style, second.state.style, "un autre retour change encore de style");
    assert.ok(!(third.state.rejectedStyles || []).includes(third.state.style), "jamais un style déjà refusé");
    assert.ok((third.state.rejectedStyles || []).includes("comic"));
    assert.notEqual(third.reply, second.reply, "pas de boucle de réponse");

    // Même situation que le tour précédent : Clipio ne répète pas mot pour mot sa réponse.
    const dup = buildAgentConversation(
      {
        message: "fais des clips pour cette vidéo",
        state: first.state,
        history: [{ role: "assistant", text: first.reply }],
        hasFiles: false,
        auto: true,
      },
      [],
    );
    assert.equal(dup.action, "clarify");
    assert.notEqual(dup.reply, first.reply);
    assert.match(dup.reply, /Le plan est prêt/);
  });

  await check("conversation : plusieurs projets → choix en chat puis lancement sur le projet choisi", () => {
    const campaigns = [camp("c1", "Interview de Julie"), camp("c2", "Autre")];
    const first = buildAgentConversation({ message: "fais des clips pour ces vidéos", hasFiles: true, auto: true }, campaigns);
    assert.equal(first.action, "choose");
    assert.ok(first.choices.some((c) => /Interview de Julie/.test(c.value)));
    const second = buildAgentConversation(
      { message: "Utilise le projet « Interview de Julie »", state: first.state, hasFiles: true, auto: true },
      campaigns,
    );
    assert.equal(second.action, "clarify");
    assert.equal(second.state.campaignId, "c1");
    assert.match(second.reply, /projet « Interview de Julie »/);
    const third = buildAgentConversation({ message: "Oui, lance les clips", state: second.state, hasFiles: true, auto: true }, campaigns);
    assert.equal(third.action, "launch");
    assert.equal(third.launch.mode, "existing");
    assert.equal(third.launch.campaignId, "c1");
  });

  await check("conversation : demande les vidéos, mémorise le lien collé, puis lance depuis ce lien", () => {
    const first = buildAgentConversation({ message: "crée des clips style podcast", auto: true }, []);
    assert.notEqual(first.action, "launch");
    assert.match(first.reply, /Il me manque juste les vidéos/);
    const second = buildAgentConversation(
      { message: "https://www.youtube.com/watch?v=jUF8uR6Z6KLc", state: first.state, auto: true },
      [],
    );
    assert.equal(second.action, "clarify");
    assert.equal(second.state.sourceUrl, "https://www.youtube.com/watch?v=jUF8uR6Z6KLc");
    assert.match(second.reply, /depuis ton lien/);
    const third = buildAgentConversation({ message: "go", state: second.state, auto: true }, []);
    assert.equal(third.action, "launch");
    assert.equal(third.launch.mode, "create");
    assert.equal(third.state.sourceUrl, "https://www.youtube.com/watch?v=jUF8uR6Z6KLc");
  });

  await check("conversation : réglage manuel « nouveau projet » + nom, reset et aide", () => {
    const manual = buildAgentConversation(
      { message: "fais des clips pour ces vidéos", hasFiles: true, auto: false, newProject: true, createName: "Ma série", style: "cinema", platform: "shorts" },
      [camp("c1", "Autre")],
    );
    assert.equal(manual.state.createName, "Ma série");
    assert.equal(manual.plan.style, "cinema");
    assert.equal(manual.plan.platform, "shorts");
    const reset = buildAgentConversation({ message: "annule", state: manual.state, auto: true }, []);
    assert.equal(reset.action, "reset");
    assert.equal(reset.state.started, false);
    const help = buildAgentConversation({ message: "salut", auto: true }, []);
    assert.equal(help.action, "answer");
    assert.match(help.reply, /Je suis Clipio/);
  });

  await check("conversation : changement manuel de projet, nouveau projet et réponse rapide sur nom court", () => {
    const campaigns = [camp("c1", "A"), camp("c2", "B")];
    const first = buildAgentConversation({ message: "fais des clips pour ces vidéos", hasFiles: true, auto: true }, campaigns);
    assert.equal(first.action, "choose");
    const chosen = buildAgentConversation(
      { message: "Utilise le projet « A »", state: first.state, hasFiles: true, auto: true },
      campaigns,
    );
    assert.equal(chosen.state.target, "existing");
    assert.equal(chosen.state.campaignId, "c1");
    const switched = buildAgentConversation(
      { message: "plutôt style podcast", state: chosen.state, hasFiles: true, auto: false, campaignId: "c2" },
      campaigns,
    );
    assert.equal(switched.state.campaignId, "c2");
    assert.equal(switched.plan.style, "clean");
    const fresh = buildAgentConversation(
      { message: "change de style", state: switched.state, hasFiles: true, auto: false, newProject: true, createName: "Ma série" },
      campaigns,
    );
    assert.equal(fresh.state.target, "create");
    assert.equal(fresh.state.createName, "Ma série");
  });

  await check("conversation : un projet en cours de génération n'est pas relancé", () => {
    const busy = { ...camp("c1", "Interview"), status: "generating" };
    const res = buildAgentConversation(
      { message: "fais des clips pour le projet Interview", hasFiles: true, auto: true },
      [busy],
    );
    assert.notEqual(res.action, "launch");
    assert.equal(res.action, "clarify");
    assert.match(res.reply, /déjà une génération en cours/);
    assert.ok(res.choices?.some((c) => c.value === "Crée un nouveau projet"));
  });

  await check("conversation : un fichier non vidéo (hasFiles=false) ne compte pas comme source vidéo", () => {
    const res = buildAgentConversation({ message: "fais des clips avec ce brief", hasFiles: false, auto: true }, []);
    assert.notEqual(res.action, "launch");
    assert.match(res.reply, /Il me manque juste les vidéos/);
  });

  await check("parseGenerateOverrides accepte et valide sourceUrl", () => {
    const ok = parseGenerateOverrides({ style: "clean", platform: "reels", engine: "ffmpeg", sourceUrl: " https://youtu.be/abc123 ", minDur: 30, maxDur: 60 });
    assert.equal(ok.ok, true);
    assert.equal(ok.value.sourceUrl, "https://youtu.be/abc123");
    assert.equal(ok.value.engine, "ffmpeg");
    assert.equal(ok.value.style, "clean");
    assert.equal(ok.value.platform, "reels");
    const blank = parseGenerateOverrides({ sourceUrl: "   " });
    assert.equal(blank.ok, true);
    assert.equal(blank.value.sourceUrl, undefined);
    const bad = parseGenerateOverrides({ sourceUrl: "javascript:alert(1)" });
    assert.equal(bad.ok, false);
    const badProto = parseGenerateOverrides({ sourceUrl: "ftp://example.com/video.mp4" });
    assert.equal(badProto.ok, false);
  });

  // --- Palette de marque dans le moteur de rendu ---
  await check("Palette de marque : accents, carte de titre et encre appliqués aux tokens du layout", () => {
    const brand = { colors: { accent: "#1c7c6b", bg: "#fbf5ec", ink: "#1f2d2a" } };
    const tok = resolveBrandTokens("clean", brand);
    assert.equal(tok.accent, "#1c7c6b");
    assert.equal(tok.hl, "#1c7c6b");
    assert.equal(tok.activeBg, "#1c7c6b");
    assert.equal(tok.titleCard, "#fbf5ec");
    assert.equal(tok.titleText, "#1f2d2a");
    assert.equal(tok.capCard, "#fbf5ec");
    assert.equal(tok.capInk, "#1f2d2a");
    assert.ok(tok.onAccent === "#ffffff" || tok.onAccent === "#15130f");
    // Tous les layouts (streamer, jeu vidéo, vidéaste, finance, fitness…) reçoivent la palette complète.
    for (const sid of ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"]) {
      const t = resolveBrandTokens(sid, brand);
      assert.equal(t.accent, "#1c7c6b", `${sid} accent`);
      assert.equal(t.titleCard, "#fbf5ec", `${sid} fond de titre`);
      assert.equal(t.titleText, "#1f2d2a", `${sid} encre de titre`);
      assert.equal(t.capCard, "#fbf5ec", `${sid} fond de sous-titres`);
      assert.equal(t.capInk, "#1f2d2a", `${sid} encre de sous-titres`);
      assert.notEqual(t.titleCard, null);
      assert.notEqual(t.capCard, null);
    }
    // La police de marque (display ou sans) pilote titre et sous-titres.
    const sans = resolveBrandTokens("clean", { colors: brand.colors, font: "sans" });
    assert.equal(sans.titleFamily, "sans");
    assert.equal(sans.capFont, "sans");
    assert.equal(sans.titleWeight, 900);
    const display = resolveBrandTokens("affiche", { colors: brand.colors, font: "display" });
    assert.equal(display.titleFamily, "display");
    assert.equal(display.capFont, "display");
    assert.equal(display.titleWeight, 400);
    const html = buildCompositionHtml({
      duration: 30,
      hook: "Accroche fidèle",
      groups: [],
      options: { captions: true, hook: true, progress: true, watermark: true },
      styleId: "clean",
      layout: "tiktok",
      tokens: tok,
    });
    assert.ok(html.includes("#1c7c6b"), "couleur d'accent de marque présente dans la composition");
    assert.ok(html.includes("#fbf5ec"), "fond de marque présent dans la carte de titre");
    const fallback = resolveBrandTokens("clean", { colors: { accent: "pas-une-couleur", bg: "#fff", ink: "#000" } });
    assert.equal(fallback.accent, resolveBrandTokens("clean", null).accent, "palette invalide → tokens d'origine");
  });

  // --- Clip propre : ni filigrane, ni barre de progression (même si un ancien brief les demandait) ---
  const comp = (extra = {}) =>
    buildCompositionHtml({
      duration: 5,
      hook: "Test logo",
      groups: [],
      options: { captions: true, hook: true, progress: true, watermark: true },
      styleId: "neon",
      layout: "tiktok",
      ...extra,
    });

  await check("HyperFrames : aucun filigrane ni barre de progression (clip propre)", () => {
    const html = comp({ logoDataUrl: "data:image/png;base64,AAAA" });
    assert.ok(!html.includes('id="wm"'), "pas de filigrane");
    assert.ok(!html.includes("wmText") && !html.includes("wmSub"), "pas de texte de marque incrusté");
    assert.ok(!html.includes("wmMark") && !html.includes("wmLogo"), "pas de pastille logo");
    assert.ok(!html.includes('id="progress"') && !html.includes("progFill"), "pas de barre de progression");
  });

  await check("HyperFrames : style neon sans barre verte sous le titre", () => {
    const html = comp({ options: { captions: true, hook: true } });
    assert.ok(html.includes("#titleBar{display:none;}"), "barre du titre retirée pour neon");
  });

  // --- FFmpeg/ASS : script réellement rendu par libass, sans filigrane ---
  const assFor = (extra = {}) =>
    buildAss({
      duration: 5,
      hook: "Test logo",
      groups: [],
      options: { captions: true, hook: true, progress: true, watermark: true },
      styleId: "neon",
      ...extra,
    });

  await check("FFmpeg/ASS : aucun filigrane dans le script de sous-titres", () => {
    const ass = assFor({ logoDataUrl: "data:image/png;base64,AAAA" });
    assert.ok(ass.includes("Style: Title,"), "style du titre présent");
    assert.ok(!ass.includes("CLIP & GO"), "pas de texte de marque");
    assert.ok(!ass.includes("by SuccessNFB"), "pas de signature");
    assert.ok(!ass.includes("Style: Wm,"), "pas de style filigrane");
    assert.ok(!ass.includes("\\p1"), "aucune pastille dessinée");
  });

  await check("chat Clipio : sous-titres, moteur, typo, énergie et habillage pilotent le montage du clip", () => {
    const clip = { id: "c1", title: "Titre test", hook: "Accroche test", caption: "Légende test", description: "", hashtags: ["#test"], duration: 20, transcript: "Bonjour tout le monde" };
    const edit = (msg) => planClipAssist(msg, clip, "tiktok").action;
    const of = (msg) => {
      const a = edit(msg);
      assert.ok(a && a.type === "edit", `« ${msg} » doit relancer le montage`);
      return a.edits;
    };
    assert.equal(of("enlève les sous-titres").captions, "off");
    assert.equal(of("sous-titres auto").captions, "auto");
    assert.equal(of("remets les sous-titres").captions, "on");
    assert.equal(of("passe en Remotion").engine, "remotion");
    assert.equal(of("moteur HyperFrames").engine, "hyperframes");
    assert.equal(of("moteur auto").engine, "auto");
    assert.equal(of("typo Playfair").typography, "editorial");
    assert.equal(of("police Caveat").typography, "script");
    assert.equal(of("typo auto").typography, "auto");
    assert.equal(of("plus punchy").energy, "punchy");
    assert.equal(of("plus calme").energy, "calm");
    assert.equal(of("énergie normale").energy, "auto");
    assert.equal(of("enlève l'habillage").da, "none");
    assert.equal(of("habillage auto").da, "auto");
    // Un champ du copy cité (« accroche plus punchy ») reste une réécriture de copy, pas un réglage d'énergie.
    const copy = edit("accroche plus punchy");
    assert.ok(!copy || copy.type !== "edit" || copy.edits.energy === undefined, "pas de réglage énergie sur le copy");
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nAgent Clipio : toutes les vérifications passent.");
