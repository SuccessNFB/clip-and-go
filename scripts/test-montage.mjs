// Montage 2026 : lot rapide 10 clips, copy anti-slop, données virales, style appris sur
// vidéos de référence, B-rolls pertinents, SFX locaux et pipeline ffmpeg (B-roll + CTA + ducking).
// Lancement : npm run test:montage — hors ligne (ffmpeg local pour un essai court).
import { build } from "esbuild";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import {
  normalizeBrief,
  roleFromFileName,
  buildCutPlan,
  applyCutPlan,
  remapWords,
  unmapTime,
} from "../runner/lib/campaign.mjs";
import {
  OUT_W,
  OUT_H,
  probe,
  run,
  rankBrollFiles,
  referencePacing,
  buildBrollContext,
  buildBrollWindows,
  resolveReferenceTokens,
  applyClipLook,
  contrastRatio,
  buildCaptionGroups,
  mergeCaptionWords,
  buildCompositionHtml,
  buildUtterances,
  buildTitleData,
  applyEnergy,
  ENERGY,
  buildAss,
  resolveCaptionsEnabled,
  looksLikeSubtitleLine,
  hyperframesRenderArgs,
  prepareBaseClip,
  joinCtaToBase,
  applyAudioMix,
} from "../runner/lib/render.mjs";
import { SFX_KINDS, buildSfxBank, sfxCuesForClip } from "../runner/lib/sfx.mjs";
import { OPUSCAR_STYLES, buildOpuscarLayer, pickOpuscarDa } from "../runner/lib/opuscar.mjs";
import { normalizeReferenceUrl, platformFromReference, mergeReferenceProfiles } from "../runner/lib/reference.mjs";
import { remotionScale, outputSize } from "../runner/lib/remotion.mjs";
import {
  campaignMusicNames,
  loadMusicItems,
  probeCampaignAssets,
  clipTextWithWords,
  planFastAssetSelection,
  resolveFastAssets,
  initCampaignCheckpoint,
  checkpointSnapshot,
  buildPublishedClipPayload,
  buildClipMetaEntries,
} from "../runner/lib/pipeline.mjs";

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

const dir = await mkdtemp(path.join(tmpdir(), "cg-montage-"));
await build({
  entryPoints: {
    ai: path.resolve("src/worker/ai.ts"),
    copy: path.resolve("src/worker/copy.ts"),
    copyos: path.resolve("src/worker/copyos.ts"),
    copyRules: path.resolve("src/worker/copyRules.ts"),
    humanizer: path.resolve("src/worker/humanizer.ts"),
    opuscar: path.resolve("src/worker/opuscar.ts"),
    viral: path.resolve("src/shared/viralEvidence.ts"),
    campaigns: path.resolve("src/worker/campaigns.ts"),
    edits: path.resolve("src/worker/clipEditRules.ts"),
  },
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
  external: ["pdfjs-dist", "pdfjs-dist/*", "fflate", "cloudflare:*", "hono", "hono/*"],
});
const mod = (n) => import(pathToFileURL(path.join(dir, `${n}.js`)).href);
const AI = await mod("ai");
const COPY = await mod("copy");
const COPYOS = await mod("copyos");
const RULES = await mod("copyRules");
const HUM = await mod("humanizer");
const OPUS = await mod("opuscar");
const VIRAL = await mod("viral");
const CAMP = await mod("campaigns");
const CLIPEDITS = await mod("edits");

const WORK = path.join(dir, "work");
await (await import("node:fs/promises")).mkdir(WORK, { recursive: true });

// ---------------------------------------------------------------------------
// Copy anti-slop
// ---------------------------------------------------------------------------
await check("copyRules retire les tics IA (tirets cadratins, formules creuses) et polit les labels", () => {
  const raw = "— Voici pourquoi c'est crucial : il faut absolument comprendre ça.";
  const out = RULES.stripAiTells(raw);
  assert.ok(!out.includes("—"), "aucun tiret cadratin");
  assert.ok(!/voici pourquoi|il faut absolument/i.test(out), `formules creuses retirées : ${out}`);
  const title = RULES.polishTitle("un titre  avec   des espaces et un point final.");
  assert.ok(title.length > 0 && title.length <= 60);
  assert.ok(!title.endsWith("."), "pas de point final dans un titre");
  assert.equal(RULES.stripSpokenFillers("euh bah le vrai sujet"), "le vrai sujet");
  assert.equal(RULES.stripAiTells("Un vrai — truc").includes("—"), false);
  assert.deepEqual(RULES.cleanTopicHashtags(["#fyp", "#pourtoi", "#tiktok", "#cpm", "#conversion"]), ["#cpm", "#conversion"]);
  assert.ok(RULES.antiSlopIssues("Voici pourquoi il faut absolument changer.").length > 0);
  assert.equal(RULES.antiSlopIssues("Le CPM monte à 40 dollars sur ce marché.", { hashtags: ["#cpm", "#publicite"] }).length, 0);
});

await check("copy.ts : titres extractifs différents, sans citation inventée, hashtags propres", () => {
  const input = {
    clip: {
      idx: 0,
      title: "La discipline bat le talent",
      hook: "La discipline bat le talent.",
      caption: "La discipline bat le talent. Tu construis tes habitudes chaque jour.",
      description: "La discipline bat le talent.",
      quote: "La discipline bat le talent. Tu construis tes habitudes chaque jour.",
      hashtags: ["#discipline"],
      score: 90,
    },
    project: { platform: "tiktok", language: "fr" },
    round: 1,
  };
  const seen = new Set();
  for (let r = 0; r < 4; r++) {
    const out = COPY.recopyClip({ ...input, round: r + 1 });
    seen.add(out.title.toLowerCase());
    assert.ok(out.title.length > 0);
    assert.ok(out.hashtags.length >= 1 && out.hashtags.length <= 8);
    assert.ok(out.hashtags.every((h) => /^#[a-z0-9_]+$/i.test(h)));
    assert.ok(out.title.includes("La discipline") || out.hook.length > 0, "titre ou accroche extractif");
  }
  assert.ok(seen.size >= 2, "les variantes changent le titre");
});

await check("Copyos : copy extractif anti-slop, sans gabarit, CTA ni hashtag générique", () => {
  const out = COPY.recopyClip({
    clip: {
      idx: 3,
      title: "Le secret des vidéos virales",
      hook: "« Tu dois accrocher dès la première seconde »",
      caption: "old",
      description: "Accroche immédiate.",
      quote: "Tu dois accrocher dès la première seconde. Sinon personne ne reste regarder ta vidéo. C'est la règle numéro un des vidéos virales.",
      hashtags: ["#viral", "#astuce"],
      score: 80,
    },
    project: { platform: "tiktok", language: "fr" },
    round: 7,
  });
  assert.ok(out.title.length > 0 && out.title.length <= 60);
  assert.ok(out.hook.length > 0 && out.hook.length <= 60);
  assert.ok(out.hashtags.length >= 3 && out.hashtags.length <= 5);
  assert.ok(!out.hashtags.some((h) => /^#(fyp|pourtoi|viral|virales|tiktok|reels|shorts)$/i.test(h)));
  assert.ok(!/à retenir|le point clé|ce qui compte|enregistre ce clip|abonne-toi/i.test(`${out.title} ${out.hook} ${out.caption}`));
  assert.equal(RULES.antiSlopIssues(`${out.title} ${out.hook} ${out.description}`, { hashtags: out.hashtags }).length, 0);
});

await check("Copyos : une phrase unique reste propre, sans titre dupliqué ni description-gabarit", () => {
  const out = COPYOS.copyosExtractCopy({
    clip: { idx: 0, title: "", hook: "", caption: "", description: "", quote: "Une phrase concrète et seule.", hashtags: [], score: 70 },
    project: { platform: "tiktok", language: "fr" },
    round: 0,
  });
  assert.notEqual(out.title.toLowerCase(), out.hook.toLowerCase().replace(/[.!?]+$/, ""));
  assert.ok(!/Le passage revient sur/i.test(out.description));
  assert.ok(out.hashtags.length >= 3 && out.hashtags.length <= 5);
  assert.ok(!out.caption.includes("Une phrase concrète et seule. Une phrase concrète et seule."), "pas de phrase dupliquée");
  assert.equal(RULES.antiSlopIssues(`${out.title} ${out.hook} ${out.description}`, { hashtags: out.hashtags }).length, 0);
});

await check("Copyos : une transcription étrangère à la plage du clip est ignorée", () => {
  const foreign = [{ s: 0, e: 10, text: "Le salariat commence à 8h et il y a un patron." }];
  const out = COPYOS.copyosExtractCopy({
    clip: {
      idx: 0,
      title: "Ciblage précis ou full broad : le vrai calcul",
      hook: "220 visites par jour, et pas 50 commandes.",
      caption: "",
      description: "Avec 220 à 250 visites par jour et des CPM élevés, le volume ne suit pas jusqu'à 50 commandes quotidiennes.",
      quote: "",
      hashtags: ["#ecommerce", "#publicite", "#cpm"],
      score: 80,
      startSec: 0,
      endSec: 39.66,
    },
    project: { platform: "tiktok", language: "fr", title: "la RGT" },
    round: 1,
    transcript: foreign,
  });
  assert.ok(!/salariat|patron/i.test(`${out.title} ${out.hook} ${out.description}`), "pas de fuite d'un autre talk");
  assert.match(`${out.hook} ${out.description}`, /220|visites|commandes/i);
  assert.equal(RULES.antiSlopIssues(`${out.title} ${out.hook} ${out.description}`, { hashtags: out.hashtags }).length, 0);
});

await check("Copyos : les sigles comme ROAS ne sont pas pris pour des majuscules d'insistance", () => {
  assert.deepEqual(RULES.antiSlopIssues("Le ROAS monte à 3 sur cette campagne.", { hashtags: ["#roas", "#publicite", "#metaads"] }), []);
});

// ---------------------------------------------------------------------------
// Données virales sourcées
// ---------------------------------------------------------------------------
await check("données virales : 7 études réelles avec URLs https exactes et résumé", () => {
  assert.ok(Array.isArray(VIRAL.VIRAL_STUDIES));
  assert.equal(VIRAL.VIRAL_STUDIES.length, 7);
  for (const s of VIRAL.VIRAL_STUDIES) {
    assert.ok(/^https:\/\//.test(s.url), `URL https pour ${s.source}`);
    assert.ok(s.id && s.title && s.source && s.published, "identité et source");
    assert.ok(typeof s.sample === "string" && s.sample.length > 3, "échantillon décrit");
    assert.ok(Array.isArray(s.findings) && s.findings.length > 0, "constats présents");
    assert.ok(s.findings.every((f) => typeof f === "string" && f.length > 12));
  }
  const block = VIRAL.viralPromptBlock();
  assert.ok(block.includes("2026") || block.includes("1 272") || block.length > 300);
  const summary = VIRAL.viralEvidenceSummary();
  assert.ok(Array.isArray(summary) && summary.length >= 5);
  assert.ok(summary.every((l) => typeof l === "string" && l.length > 20 && /\(/.test(l)), "source citée entre parenthèses");
});

// ---------------------------------------------------------------------------
// Lot rapide : options serveur, refs, style
// ---------------------------------------------------------------------------
await check("parseGenerateOverrides : 10 clips + lot rapide par défaut, bornes strictes", () => {
  const def = CAMP.parseGenerateOverrides({});
  assert.equal(def.ok, true);
  assert.equal(def.value.targetClips, undefined, "non forcé côté serveur sans demande");
  const fast = CAMP.parseGenerateOverrides({ targetClips: 10, fastBatch: true });
  assert.equal(fast.ok, true);
  assert.equal(fast.value.targetClips, 10);
  assert.equal(fast.value.fastBatch, true);
  const off = CAMP.parseGenerateOverrides({ targetClips: 3, fastBatch: false });
  assert.equal(off.value.targetClips, 3);
  assert.equal(off.value.fastBatch, false);
  const clamp = CAMP.parseGenerateOverrides({ targetClips: 999 });
  assert.equal(clamp.value.targetClips, 50);
  const bad = CAMP.parseGenerateOverrides({ targetClips: "abc" });
  assert.equal(bad.ok, false);
});

await check("sanitizeReferenceUrls : 3 max, dédupliquées, hôtes vidéo uniquement", () => {
  const urls = CAMP.sanitizeReferenceUrls([
    "https://www.youtube.com/shorts/abc123",
    "https://www.tiktok.com/@studio/video/123456789",
    "https://youtu.be/xyz",
    "https://youtu.be/xyz",
    "https://example.com/evil.mp4",
  ]);
  assert.equal(urls.length, 3);
  assert.ok(urls.every((u) => u.startsWith("https://")));
  assert.ok(urls.some((u) => u.includes("youtube.com/shorts/abc123")));
  assert.ok(urls.some((u) => u.includes("tiktok.com/@studio/video/")));
  assert.throws(() => CAMP.sanitizeReferenceUrls(["https://example.com/video"]));
  assert.throws(() => CAMP.sanitizeReferenceUrls(["javascript:alert(1)"]));
});

await check("sanitizeReferenceStyle : profil borné, palette hex, sourceUrls conservées", () => {
  const clean = CAMP.sanitizeReferenceStyle({
    version: 1,
    sourceUrl: "https://youtu.be/abc",
    sourceUrls: ["https://youtu.be/abc", "https://www.tiktok.com/@a/video/1"],
    analyzedSec: 999,
    cutCount: 120,
    cutTimes: [1, 2.3, -5, 400],
    cutsPerMin: 42,
    firstCutSec: 0.8,
    shotLengthSec: 0.4,
    motion: 3,
    textDensity: "extreme",
    accentHex: "#AABBCC",
    bgHex: "not-a-color",
    inkHex: "#ffffff",
    notes: Array.from({ length: 20 }, (_, i) => `note ${i}`),
    analyzedAt: "2026-12-31T10:00:00.000Z",
  });
  assert.ok(clean);
  assert.equal(clean.sourceUrl, "https://youtu.be/abc");
  assert.equal(clean.sourceUrls.length, 2);
  assert.equal(clean.analyzedSec, 60);
  assert.equal(clean.motion, 1);
  assert.equal(clean.textDensity, "medium");
  assert.equal(clean.accentHex, "#aabbcc");
  assert.equal(clean.bgHex, "#141210");
  assert.equal(clean.cutTimes.length, 2);
  assert.ok(clean.notes.length <= 6);
  assert.equal(CAMP.sanitizeReferenceStyle({ sourceUrl: "https://example.com/x" }), null);
});

await check("profil de référence : tokens lisibles AA, accent du profil appliqué", () => {
  const tok = resolveReferenceTokens({
    accentHex: "#ffe066",
    bgHex: "#0b0b0f",
    inkHex: "#f7f5ef",
    textDensity: "high",
    motion: 0.8,
  });
  assert.equal(tok.accent, "#ffe066");
  assert.equal(tok.titleCard, "#0b0b0f");
  assert.equal(tok.activeBg, "#ffe066");
  const lum = (hex) => {
    const c = hex.replace("#", "").match(/../g).map((h) => parseInt(h, 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  assert.ok(contrast(tok.activeText, tok.activeBg) >= 4.5, "texte actif lisible sur l'accent");
  assert.ok(contrast(tok.titleText, tok.titleCard) >= 4.5, "titre lisible sur le fond");
  assert.ok(tok.capScale >= 0.8);
});

await check("normalizeBrief conserve driveFiles, referenceUrls et referenceStyle", () => {
  const profile = { version: 1, sourceUrl: "https://youtu.be/abc", cutsPerMin: 18, accentHex: "#b8491e" };
  const b = normalizeBrief({
    name: "Test",
    driveFiles: { "talk.mp4": "id123" },
    referenceUrls: ["https://youtu.be/abc"],
    referenceStyle: profile,
    music: "ambiance.mp3",
  });
  assert.equal(b.driveFiles["talk.mp4"], "id123");
  assert.deepEqual(b.referenceUrls, ["https://youtu.be/abc"]);
  assert.equal(b.referenceStyle.accentHex, "#b8491e");
});

await check("rôles des fichiers : CTA, B-roll et talk reconnus", () => {
  assert.equal(roleFromFileName("cta_fin.mp4"), "cta");
  assert.equal(roleFromFileName("broll_chantier.mp4"), "broll");
  assert.equal(roleFromFileName("talk_principal.mp4"), "auto");
  assert.equal(roleFromFileName("interview_plateau.mp4"), "auto");
});

// ---------------------------------------------------------------------------
// Analyse : cap targetClips sans casser le chemin strict
// ---------------------------------------------------------------------------
await check("analyzeClips : targetClips plafonne la sélection, le mode strict garde ses clips", async () => {
  const utterances = [];
  const themes = [
    "Le chiffre est clair : 80 % des gens abandonnent avant la troisième semaine.",
    "Tu dois mesurer chaque jour ce que tu fais pour progresser vraiment.",
    "La méthode est simple : une priorité, un bloc de temps, zéro notification.",
    "J'ai testé trois semaines et voici exactement ce qui a changé dans mes journées.",
    "Les données montrent que les habitudes courtes tiennent plus longtemps que les grandes.",
  ];
  let t = 0;
  for (let i = 0; i < 16; i++) {
    const text = themes[i % themes.length];
    const dur = Math.max(3.5, text.length / 15);
    utterances.push({ s: t, e: t + dur, text });
    t += dur + 0.2;
  }
  const ctx = {
    utterances,
    duration: t,
    minDur: 15,
    maxDur: 30,
    platform: "tiktok",
    language: "fr",
    videoTitle: "Test",
    strict: true,
    targetClips: 3,
  };
  const res = await AI.analyzeClips({}, ctx);
  assert.ok(res.clips.length >= 1 && res.clips.length <= 3, `≤ 3 clips (reçu ${res.clips.length})`);
  for (let i = 1; i < res.clips.length; i++) {
    assert.ok(res.clips[i - 1].score >= res.clips[i].score, "tri par score décroissant");
  }
  const full = await AI.analyzeClips({}, { ...ctx, targetClips: undefined });
  assert.ok(full.clips.length >= res.clips.length);
});

// ---------------------------------------------------------------------------
// B-rolls pertinents et SFX
// ---------------------------------------------------------------------------
await check("B-rolls : image calée sur le mot réellement dit, noms opaques et mots courants ignorés", () => {
  const files = [
    { path: "/b/chantier.mp4", name: "broll_chantier_beton.mp4", meta: { duration: 8 } },
    { path: "/b/cuisine.mp4", name: "broll_cuisine_chef.mp4", meta: { duration: 8 } },
    { path: "/b/plage.mp4", name: "broll_plage_ete.mp4", meta: { duration: 8 } },
    { path: "/b/avant.mp4", name: "avant-2.mov", meta: { duration: 8 } },
    { path: "/b/uuid.mp4", name: "50b24fe7-5169-47dd-af89-3c1aca09b2aa.mp4", meta: { duration: 8 } },
  ];
  const ranked = rankBrollFiles("On coule le béton du chantier avant la pluie.", files);
  assert.ok(ranked.length >= 1);
  assert.equal(ranked[0].file.name, "broll_chantier_beton.mp4");
  assert.equal(ranked.some((x) => x.file.name === "avant-2.mov"), false, "un mot courant (« avant ») ne déclenche aucun B-roll");
  // Mots courants au pluriel apparent (« cours », « toujours ») : écartés avant le pluriel.
  assert.equal(rankBrollFiles("le cours de la chose", [{ path: "/b/x.mov", name: "bryan-en-cours.mov", meta: { duration: 8 } }]).length, 0);
  assert.equal(rankBrollFiles("on parle de toujours", [{ path: "/b/t.mp4", name: "toujours.mp4", meta: { duration: 8 } }]).length, 0);
  // Pluriel dans le nom du fichier rapproché du singulier dit.
  const pluralFile = [{ path: "/b/ch.mp4", name: "broll_chantiers_beton.mp4", meta: { duration: 8 } }];
  assert.equal(rankBrollFiles("le chantier avance", pluralFile).length, 1, "pluriel du nom rapproché du singulier");
  // Un simple préfixe ou un mot hors sujet ne suffit plus : pertinence stricte (score >= 2).
  assert.equal(rankBrollFiles("On parle de chantiers lointains.", files).some((x) => x.file.name === "broll_cuisine_chef.mp4"), false);
  const words = [
    { w: "On", s: 0.2, e: 0.35 }, { w: "coule", s: 0.4, e: 0.65 }, { w: "le", s: 0.7, e: 0.8 },
    { w: "béton", s: 0.85, e: 1.2 }, { w: "du", s: 1.25, e: 1.35 }, { w: "chantier", s: 1.4, e: 1.9 },
    { w: "avant", s: 2.0, e: 2.3 }, { w: "la", s: 2.4, e: 2.5 }, { w: "pluie", s: 2.6, e: 3.0 },
    ...Array.from({ length: 20 }, (_, i) => ({ w: "mot", s: 4 + i * 1.05, e: 4.4 + i * 1.05 })),
  ];
  const coursWins = buildBrollWindows(
    26,
    0,
    [{ path: "/b/x.mov", name: "bryan-en-cours.mov", meta: { duration: 8 } }],
    { relevantOnly: true, clipText: "le cours", words: [{ w: "cours", s: 1.2, e: 1.5 }, ...words] },
  );
  assert.equal(coursWins.length, 0, "« cours » ne déclenche pas bryan-en-cours.mov");
  const pluralWins = buildBrollWindows(26, 0, pluralFile, {
    relevantOnly: true,
    clipText: "le chantier avance",
    words: [{ w: "chantier", s: 2, e: 2.4 }, ...words],
  });
  assert.equal(pluralWins.length, 1, "fenêtre posée sur « chantier » dit, B-roll au pluriel");
  assert.equal(pluralWins[0].name, "broll_chantiers_beton.mp4");
  const wins = buildBrollWindows(26, 0, files, {
    relevantOnly: true,
    clipText: "On coule le béton du chantier avant la pluie.",
    words,
    maxBrollLen: 4.2,
  });
  assert.equal(wins.length, 1, `un seul B-roll pertinent (reçu ${wins.map((w) => w.name).join(", ")})`);
  for (const w of wins) {
    assert.equal(w.name, "broll_chantier_beton.mp4");
    assert.ok(w.len >= 2.4 && w.len <= 4.2, `durée de coupe longue ${w.len}`);
    // L'image arrive 0,25 s avant le mot dit (béton à 0,85 s ou chantier à 1,4 s) qui l'a fait choisir.
    assert.ok(Math.abs(w.at - (w.keyword - 0.25)) < 0.011, `coupe calée sur le mot dit (${w.at} pour ${w.keyword})`);
    assert.ok(w.keyword === 0.85 || w.keyword === 1.4);
    assert.ok(w.at + w.len < 26, "coupe dans le clip");
    assert.ok(w.fade >= 0.08 && w.fade <= 0.18, "fondu alpha");
  }
  // Le mot n'est pas prononcé dans ce clip : aucune image, même si le texte du titre le contient.
  const notSaid = buildBrollWindows(26, 0, files, {
    relevantOnly: true,
    clipText: "On coule le béton du chantier.",
    words: words.map((w) => (/béton|chantier/i.test(w.w) ? { ...w, w: "mot" } : w)),
  });
  assert.equal(notSaid.length, 0, "aucun B-roll si le mot-clé n'est pas dit");
  const none = buildBrollWindows(26, 0, files, {
    relevantOnly: true,
    clipText: "On parle de musique et de voyages sans rapport.",
    words: words.map((w) => ({ ...w, w: "musique" })),
  });
  assert.equal(none.length, 0, "aucun B-roll hors sujet");
  const legacy = buildBrollWindows(26, 0, files.slice(0, 1).map((f) => ({ ...f, meta: { duration: 8 } })));
  assert.equal(legacy.length, 2, "ancienne rotation conservée sans contexte (2 emplacements sur 26 s)");
  assert.ok(legacy.every((w) => w.path === "/b/chantier.mp4" && w.len >= 2.4), "B-rolls longs aussi sans contexte");
  // Un B-roll de moins de 2,4 s n'est jamais utilisé.
  const tiny = buildBrollWindows(26, 0, [{ path: "/b/t.mp4", name: "t.mp4", meta: { duration: 1.8 } }]);
  assert.equal(tiny.length, 0);
});

await check("SFX : 5 effets synthétisés localement, hook sonore + cues contextuels max 8, CTA prioritaire", async () => {
  assert.deepEqual([...SFX_KINDS].sort(), ["impact", "pop", "riser", "tick", "whoosh"]);
  const bank = await buildSfxBank(WORK, () => {});
  assert.equal(Object.keys(bank).length, 5, `banque complète (reçu ${Object.keys(bank).join(",")})`);
  const cues = sfxCuesForClip(bank, 22, {
    keywordAt: 4,
    brollAt: [6, 12, 14],
    ctaAt: 16,
  });
  assert.ok(cues.length <= 8 && cues.length >= 5, `hook sonore complet (reçu ${cues.length})`);
  const kinds = cues.map((c) => c.kind);
  assert.ok(kinds.includes("whoosh") && kinds.includes("pop"));
  assert.ok(kinds.includes("riser") && kinds.includes("impact"), "riser + impact au CTA");
  const hookImpact = cues.find((c) => c.kind === "impact" && c.at < 0.2);
  assert.ok(hookImpact && hookImpact.gain >= 0.4, "impact marqué dès le hook");
  assert.ok(cues.filter((c) => c.at < 1.5).length >= 2, "plusieurs effets sur l'ouverture");
  assert.ok(cues.every((c) => c.at >= 0 && c.at < 22));
  const early = sfxCuesForClip(bank, 8, {});
  assert.ok(early.some((c) => c.kind === "impact" && c.at < 0.2), "hook sonore même sans B-roll ni CTA");
  assert.ok(early.every((c) => c.at >= 0 && c.at < 8));
});

// ---------------------------------------------------------------------------
// Référence vidéo : URL + fusion multi-références
// ---------------------------------------------------------------------------
await check("références : normalisation d'URL et fusion pondérée de 2 profils", () => {
  assert.equal(normalizeReferenceUrl("https://www.tiktok.com/@studio/video/123"), "https://www.tiktok.com/@studio/video/123");
  assert.equal(normalizeReferenceUrl("http://youtu.be/abc"), "https://youtu.be/abc");
  assert.equal(normalizeReferenceUrl("https://example.com/video"), null);
  assert.equal(normalizeReferenceUrl("javascript:alert(1)"), null);
  assert.equal(platformFromReference("https://youtu.be/abc"), "youtube");
  assert.equal(platformFromReference("https://www.tiktok.com/@a/video/1"), "tiktok");
  const a = {
    version: 1, sourceUrl: "https://youtu.be/a", platform: "youtube", durationSec: 60, analyzedSec: 20,
    cutCount: 10, cutTimes: [2, 4], cutsPerMin: 30, firstCutSec: 2, shotLengthSec: 2, motion: 0.6,
    textDensity: "high", accentHex: "#112233", bgHex: "#000000", inkHex: "#ffffff",
    avgBrightness: 0.3, avgSaturation: 0.4, notes: ["a"], analyzedAt: new Date().toISOString(),
  };
  const b = {
    ...a, sourceUrl: "https://www.tiktok.com/@x/video/2", platform: "tiktok", analyzedSec: 10,
    cutCount: 5, cutsPerMin: 30, shotLengthSec: 1, motion: 0.3, accentHex: "#ff0000",
  };
  const merged = mergeReferenceProfiles([a, b]);
  assert.equal(merged.sourceUrl, a.sourceUrl);
  assert.deepEqual(merged.sourceUrls, [a.sourceUrl, b.sourceUrl]);
  assert.equal(merged.cutCount, 15);
  assert.ok(merged.cutsPerMin >= 20 && merged.cutsPerMin <= 40);
  assert.ok(merged.shotLengthSec > 1 && merged.shotLengthSec < 2);
  assert.equal(merged.bgHex, a.bgHex);
  assert.ok(merged.notes.length >= 4);
  assert.equal(mergeReferenceProfiles([]), null);
});

// ---------------------------------------------------------------------------
// Pipeline ffmpeg court : B-roll fondu alpha + CTA fusionné + ducking musique/SFX
// ---------------------------------------------------------------------------
await check("sans Remotion : sortie par défaut 1080×1920", () => {
  const prev = process.env.REMOTION_SCALE;
  delete process.env.REMOTION_SCALE;
  assert.equal(remotionScale(), 1);
  assert.deepEqual(outputSize(1), { width: 1080, height: 1920, scale: 1 });
  assert.equal(OUT_W, 1080);
  assert.equal(OUT_H, 1920);
  if (prev !== undefined) process.env.REMOTION_SCALE = prev;
});

await check("pipeline ffmpeg : B-roll fondu, CTA intégré avant habillage, mix musique duckée + SFX", async () => {
  const source = path.join(WORK, "source.mp4");
  const cta = path.join(WORK, "cta.mp4");
  const broll = path.join(WORK, "broll.mp4");
  const music = path.join(WORK, "music.wav");
  const mk = async (args, out) => {
    const res = await run("ffmpeg", args);
    assert.equal(res.code, 0, `ffmpeg a échoué pour ${path.basename(out)}`);
    assert.ok((await stat(out)).size > 1000, `${path.basename(out)} non vide`);
  };
  await mk(["-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc2=size=360x640:rate=30",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", "2.4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-shortest", source], source);
  await mk(["-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "color=c=0x224466:s=360x640:r=30",
    "-t", "1.1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", cta], cta);
  await mk(["-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "color=c=0xaa3311:s=360x640:r=30",
    "-t", "1.2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", broll], broll);
  await mk(["-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000",
    "-t", "1.5", "-c:a", "pcm_s16le", music], music);

  const base = path.join(WORK, "base.mp4");
  const prep = await prepareBaseClip({
    source,
    meta: { width: 360, height: 640, hasAudio: true, duration: 2.4 },
    start: 0,
    end: 2,
    out: base,
    scale: 1,
    broll: [{ path: broll, at: 0.5, len: 0.8, offset: 0.1, fade: 0.14 }],
  });
  assert.equal(prep.broll, 1);
  const baseMeta = await probe(base);
  assert.equal(Number(baseMeta.width), 1080);
  assert.equal(Number(baseMeta.height), 1920);
  assert.ok(Math.abs(baseMeta.duration - 2) < 0.2, `durée base ${baseMeta.duration}`);

  const joined = await joinCtaToBase({
    base,
    cta,
    ctaMeta: { width: 360, height: 640, hasAudio: false, duration: 1.1 },
    workDir: WORK,
    idx: 0,
    maxCta: 6,
  });
  assert.notEqual(joined.path, base, "CTA fusionné à la base");
  assert.ok(joined.ctaDuration > 0.5 && joined.ctaDuration <= 1.1, `CTA ${joined.ctaDuration} s`);
  const joinedMeta = await probe(joined.path);
  assert.ok(Math.abs(joinedMeta.duration - joined.total) < 0.25, `total ${joinedMeta.duration} vs ${joined.total}`);
  assert.ok(joinedMeta.duration > 2.4, "clip + CTA vont jusqu'au bout");
  assert.equal(Number(joinedMeta.width), 1080);

  const bank = await buildSfxBank(WORK, () => {});
  const mixed = path.join(WORK, "mixed.mp4");
  const out = await applyAudioMix({
    base: joined.path,
    out: mixed,
    duration: joined.total,
    mix: {
      music: { path: music, gain: 0.28 },
      sfx: [{ path: bank.pop.path, at: 0.4, gain: 0.2 }],
    },
  });
  assert.equal(out, mixed);
  const mixMeta = await probe(mixed);
  assert.ok(mixMeta.hasAudio, "piste audio mixée");
  assert.ok(Math.abs(mixMeta.duration - joined.total) < 0.25, "durée conservée après mixage");
});

// ---------------------------------------------------------------------------
// Rythme appris : cutsPerMin, firstCutSec, densité de texte
// ---------------------------------------------------------------------------
await check("referencePacing : cadence, première coupe et densité pilotent le rythme", () => {
  const vide = referencePacing(null);
  assert.equal(vide.hasRhythm, false);
  assert.equal(vide.titleInSec, 0.42);
  assert.equal(vide.decorFactor, 1);
  assert.equal(vide.captionMaxWords, 4);
  const dense = referencePacing({ cutsPerMin: 36, firstCutSec: 0.8, textDensity: "high", shotLengthSec: 1.6 });
  assert.equal(dense.hasRhythm, true);
  assert.equal(dense.cutIntervalSec, 1.67);
  assert.equal(dense.titleInSec, 0.8);
  assert.ok(dense.decorFactor >= 0.45 && dense.decorFactor < 1, `décor resserré ${dense.decorFactor}`);
  assert.equal(dense.captionMaxWords, 3);
  assert.equal(dense.captionMaxChars, 16);
  assert.equal(dense.captionGap, 0.45);
  const lent = referencePacing({ cutsPerMin: 5, firstCutSec: 3, textDensity: "low", shotLengthSec: 2.4 });
  assert.equal(lent.cutIntervalSec, 8);
  assert.equal(lent.titleInSec, 0.9);
  assert.equal(lent.decorFactor, 1.15);
  assert.equal(lent.captionMaxWords, 5);
  assert.equal(lent.captionMaxChars, 28);
  assert.equal(lent.captionGap, 0.7);
  const tok = resolveReferenceTokens({ cutsPerMin: 36, firstCutSec: 0.8, textDensity: "high", accentHex: "#ffe066" });
  assert.equal(tok.titleInSec, 0.8);
  assert.equal(tok.cutIntervalSec, 1.67);
  assert.equal(tok.textDensity, "high");
  assert.equal(tok.captionMaxWords, 3);
  const html = buildCompositionHtml({
    duration: 20,
    hook: "Titre test",
    groups: [{ start: 0, end: 1, words: [{ t: "Titre", s: 0, e: 1 }] }],
    options: { hook: true, captions: true },
    styleId: "neon",
    layout: "cover",
    tokens: tok,
  });
  assert.ok(html.includes('"titleIn":0.3'), "entrée du titre rapide pour le hook (plafonnée à 0,3 s)");
  assert.ok(html.includes('"decorFactor":'), "décor calé sur la cadence");
  assert.ok(html.includes('"textDensity":"high"'), "densité de texte transmise à la composition");
});

await check("B-rolls calés sur le rythme : firstCutSec, cutsPerMin et densité", () => {
  const files = [
    { path: "/b/chantier.mp4", name: "broll_chantier_beton.mp4", meta: { duration: 8 } },
    { path: "/b/cuisine.mp4", name: "broll_cuisine_chef.mp4", meta: { duration: 8 } },
    { path: "/b/plage.mp4", name: "broll_plage_ete.mp4", meta: { duration: 8 } },
  ];
  // Les mots-clés sont réellement prononcés (le B-roll n'est posé que sur un mot dit).
  const kwAt = { 0: "On", 1: "coule", 2: "le", 3: "béton", 4: "du", 5: "chantier", 6: "la", 7: "cuisine", 8: "du", 9: "chef", 10: "et", 11: "la", 12: "plage", 13: "en", 14: "été" };
  const words = Array.from({ length: 40 }, (_, i) => ({ w: kwAt[i] || "mot", s: i * 0.65, e: i * 0.65 + 0.4 }));
  const text = "On coule le béton du chantier, la cuisine du chef et la plage en été.";
  const denseCtx = buildBrollContext({
    clipText: text,
    words,
    styleProfile: { cutsPerMin: 36, firstCutSec: 0.9, shotLengthSec: 1.6, textDensity: "high" },
  });
  assert.equal(denseCtx.firstCutSec, 0.9);
  assert.equal(denseCtx.maxBrollLen, 2.6, "plancher de 2,6 s même sur référence rapide");
  const dense = buildBrollWindows(26, 0, files, denseCtx);
  assert.ok(dense.length >= 1 && dense.length <= 2, `coupes lisibles à 36/min (reçu ${dense.length})`);
  assert.ok(dense[0].at <= 2.4, `premier B-roll près de firstCutSec (${dense[0].at})`);
  assert.ok(dense.every((w) => Math.abs(w.at - (w.keyword - 0.25)) < 0.011), "chaque coupe est calée sur son mot-clé dit");
  assert.ok(dense.every((w) => w.len >= 2.4 && w.len <= 2.6 + 0.001), "longueur lisible, jamais écourtée sous 2,4 s");
  assert.ok(dense.every((w) => w.rhythm && w.rhythm.cutsPerMin === 36 && w.rhythm.firstCutSec === 0.9));
  const slowCtx = buildBrollContext({
    clipText: text,
    words,
    styleProfile: { cutsPerMin: 5, firstCutSec: 0.9, shotLengthSec: 2.4, textDensity: "low" },
  });
  const slow = buildBrollWindows(26, 0, files, slowCtx);
  assert.equal(slow.length, 1, "cadence lente : une seule coupe");
  assert.ok(dense.length > slow.length, "la cadence augmente le nombre de B-rolls");
  const defaultWins = buildBrollWindows(26, 0, files, buildBrollContext({ clipText: text, words }));
  assert.ok(defaultWins.length >= 1 && defaultWins.length <= 2, "sans style : comportement sobre conservé");
  const onlyCuisine = words.map((w) => (/cuisine|chef/i.test(w.w) ? w : { ...w, w: "mot" }));
  const oneBest = buildBrollWindows(
    26,
    1,
    files,
    buildBrollContext({ clipText: "cuisine du chef", words: onlyCuisine }),
  );
  assert.ok(oneBest.length >= 1 && oneBest.every((w) => w.name === "broll_cuisine_chef.mp4"), "seul le B-roll du mot dit est posé");
  // « Changer un B-roll » (retouche) : le décalage écarte le choix naturel et pose un autre B-roll pertinent.
  const shifted = buildBrollWindows(26, 0, files, { ...buildBrollContext({ clipText: text, words }), brollShift: 1 });
  assert.ok(shifted.length >= 1, "B-roll suivant disponible");
  assert.ok(shifted.every((w) => w.name !== defaultWins[0].name), "« Changer un B-roll » propose un autre B-roll pertinent");
  assert.ok(shifted.every((w) => files.some((f) => f.name === w.name && f.path === w.path)), "toujours un fichier du pool");
});

await check("look des clips : présentation différente d'un clip à l'autre, palette de marque conservée", () => {
  const base = resolveReferenceTokens(null, { colors: { accent: "#ff4d2e", bg: "#101418", ink: "#f5f5f5" } });
  const looks = Array.from({ length: 7 }, (_, i) => applyClipLook(base, i));
  assert.ok(looks.every((t) => t.accent === "#ff4d2e"), "accent de marque conservé sur tous les clips");
  assert.ok(new Set(looks.slice(0, 4).map((t) => t.capCard)).size >= 3, "cartes de sous-titres variées");
  assert.ok(new Set(looks.slice(0, 3).map((t) => t.titleCard)).size >= 2, "cartes de titre variées");
  assert.equal(new Set(looks.slice(0, 3).map((t) => t.decorVariant)).size, 3, "trois décors différents");
  for (let i = 1; i < looks.length; i++) {
    const a = looks[i - 1];
    const b = looks[i];
    assert.ok(
      a.capCard !== b.capCard || a.titleCard !== b.titleCard || a.decorVariant !== b.decorVariant,
      `les clips ${i - 1} et ${i} ne se ressemblent pas`,
    );
  }
  // Déterministe : un clip retouché garde exactement le même look.
  assert.deepEqual(applyClipLook(base, 3), applyClipLook(base, 3));
  // Contraste réel (WCAG) sur 12 clips et 3 palettes : texte et mots-clés lisibles sur chaque carte.
  const palettes = [
    { accent: "#ff4d2e", bg: "#101418", ink: "#f5f5f5" },
    { accent: "#ffd23f", bg: "#141210", ink: "#f5f5f5" },
    { accent: "#1f7a5a", bg: "#f4efe6", ink: "#15130f" },
  ];
  for (const colors of palettes) {
    const baseTok = resolveReferenceTokens(null, { colors });
    for (let i = 0; i < 12; i++) {
      const t = applyClipLook(baseTok, i);
      assert.ok(Boolean(t.titleHl) && Boolean(t.capHl), "couleurs de mots-clés définies");
      const titleBg = t.titleCard || "#141210";
      const capBg = t.capCard || "#141210";
      assert.ok(contrastRatio(t.titleText, titleBg) >= 4.5, `titre ${i} : contraste ${contrastRatio(t.titleText, titleBg).toFixed(2)}`);
      assert.ok(contrastRatio(t.titleHl || t.hl, titleBg) >= 3, `mot-clé du titre ${i} : contraste ${contrastRatio(t.titleHl || t.hl, titleBg).toFixed(2)}`);
      assert.ok(contrastRatio(t.capInk, capBg) >= 4.5, `sous-titres ${i} : contraste ${contrastRatio(t.capInk, capBg).toFixed(2)}`);
      assert.ok(contrastRatio(t.capHl || t.hl, capBg) >= 3, `mot-clé des sous-titres ${i} : contraste ${contrastRatio(t.capHl || t.hl, capBg).toFixed(2)}`);
      assert.ok(contrastRatio(t.activeText, t.activeBg) >= 3, `mot actif ${i} : contraste ${contrastRatio(t.activeText, t.activeBg).toFixed(2)}`);
    }
  }
});

await check("sous-titres : la densité de texte pilote la taille des groupes", () => {
  const words = Array.from({ length: 8 }, (_, i) => ({ w: i % 2 ? "mot" : "phrase", s: i * 0.3, e: i * 0.3 + 0.22 }));
  const high = resolveReferenceTokens({ textDensity: "high", accentHex: "#ffe066" });
  const low = resolveReferenceTokens({ textDensity: "low", accentHex: "#ffe066" });
  const gh = buildCaptionGroups(words, 4, { maxWords: high.captionMaxWords, maxChars: high.captionMaxChars, gap: high.capGap });
  const gl = buildCaptionGroups(words, 4, { maxWords: low.captionMaxWords, maxChars: low.captionMaxChars, gap: low.capGap });
  assert.ok(gh.length > gl.length, `high = ${gh.length} groupes, low = ${gl.length}`);
  assert.ok(gh.every((g) => g.words.length <= 3), "groupes courts en densité haute");
  assert.ok(gl.some((g) => g.words.length >= 4), "groupes plus longs en densité basse");
});

await check("sous-titres : jamais de mot coupé, d'apostrophe isolée ni de ponctuation séparée", () => {
  const raw = [
    { w: "j", s: 0, e: 0.2 }, { w: "'ai", s: 0.22, e: 0.4 }, { w: "pas", s: 0.42, e: 0.6 },
    { w: "l'", s: 0.62, e: 0.7 }, { w: "image", s: 0.72, e: 1.0 }, { w: "?", s: 1.02, e: 1.1 },
    { w: "vas", s: 1.4, e: 1.6 }, { w: "-y", s: 1.62, e: 1.8 },
    { w: "lève", s: 2.0, e: 2.2 }, { w: "-toi", s: 2.22, e: 2.4 },
    { w: "l", s: 2.6, e: 2.7 }, { w: "'action", s: 2.72, e: 3.0 },
    { w: "qu", s: 3.2, e: 3.3 }, { w: "'on", s: 3.32, e: 3.5 }, { w: "10", s: 3.52, e: 3.7 }, { w: "millions", s: 3.72, e: 4.0 },
  ];
  const merged = mergeCaptionWords(raw);
  assert.deepEqual(
    merged.map((w) => w.t),
    ["j'ai", "pas", "l'image?", "vas-y", "lève-toi", "l'action", "qu'on", "10", "millions"],
  );
  // La ponctuation recollée ne crée pas de mot plus long que nécessaire et garde la fin du mot.
  assert.equal(merged[2].e, 1.1);
  const groups = buildCaptionGroups(raw, 4.2, { maxWords: 4, maxChars: 22, gap: 0.6 });
  const tokens = groups.flatMap((g) => g.words.map((w) => w.t));
  assert.ok(!tokens.some((t) => /^['’\-–]/.test(t)), `aucun groupe ne commence par apostrophe ou tiret : ${tokens.join(" | ")}`);
  assert.ok(!tokens.some((t) => /^[.,!?;:…»]+$/.test(t)), "aucune ponctuation seule");
  for (let i = 0; i < groups.length; i++) {
    for (const w of groups[i].words) {
      assert.ok(groups[i].start <= w.s + 0.001 && w.e <= groups[i].end + 0.001, "mot contenu dans son groupe");
    }
  }
});

// ---------------------------------------------------------------------------
// Coupe des passages vides : plan, application ffmpeg et remappage des mots
// ---------------------------------------------------------------------------
await check("coupe des passages vides : audio/vidéo coupés ensemble, mots remappés synchro", async () => {
  const talk = Array.from({ length: 10 }, (_, i) => ({ s: 1.2 + i * 0.8, e: 1.9 + i * 0.8, w: `mot${i + 1}` }));
  const plan = buildCutPlan(talk, 12, { minGap: 0.55 });
  assert.equal(plan.applied, true, `plan appliqué (${plan.skipped || "ok"})`);
  assert.ok(plan.removedSec >= 0.8);
  const mapped = remapWords(talk, plan);
  assert.equal(mapped.length, 10);
  const compactDur = 12 - plan.removedSec;
  assert.ok(mapped.every((w) => w.s >= 0 && w.e <= compactDur + 0.1 && w.e > w.s), "mots dans la timeline compactée");
  assert.ok(mapped[0].s < talk[0].s - 0.1, "premier mot avancé après suppression du silence de tête");
  assert.ok(mapped[9].e < talk[9].e - 1, "dernier mot avancé");
  assert.ok(unmapTime(mapped[4].s, plan) >= 1.2 && unmapTime(mapped[4].s, plan) <= 12, "retour à la plage brute");
  const src = path.join(WORK, "cut-source.mp4");
  const out = path.join(WORK, "cut-out.mp4");
  const res = await run("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc2=size=360x640:rate=24",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-t", "12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-shortest", src]);
  assert.equal(res.code, 0, "source de coupe générée");
  await applyCutPlan({ source: src, plan, out });
  const meta = await probe(out);
  assert.ok(meta.hasAudio, "audio conservé");
  assert.ok(Math.abs(meta.duration - compactDur) < 0.35, `durée coupée ${meta.duration} vs ${compactDur.toFixed(2)}`);
  assert.ok(meta.duration < 10, "silence retiré de la vidéo");
  const groups = buildCaptionGroups(mapped, meta.duration, { maxWords: 4, maxChars: 22, gap: 0.6 });
  assert.ok(groups.length >= 1 && groups[groups.length - 1].end <= meta.duration + 0.2, "sous-titres dans la durée coupée");
});

await check("pipeline.mjs : checkpoint, payload, méta et sélection des assets partagés", async () => {
  const cp = initCampaignCheckpoint(
    {
      doneVideos: ["a.mp4"],
      treatedVideos: ["b.mp4"],
      nextIdx: 3,
      totalClips: 2,
      sessions: 1,
      clipMetas: [{ idx: 0 }],
      anyCut: true,
      qualityEmpty: { minScore: 85, raws: 2 },
    },
    { campaignClipped: ["c.mp4"], skipClipped: true, fastBatch: true },
  );
  assert.deepEqual([...cp.doneSet].sort(), ["a.mp4", "c.mp4"]);
  assert.deepEqual([...cp.treatedSet].sort(), ["a.mp4", "b.mp4", "c.mp4"]);
  assert.equal(cp.idxOffset, 3);
  assert.equal(cp.publishedBefore, 2);
  assert.equal(cp.sessions, 2);
  assert.equal(cp.anyCut, true);
  assert.equal(cp.qualityEmpty.minScore, 85);
  const fastSnap = checkpointSnapshot({ ...cp, totalClips: 5 }, { fastBatch: true });
  assert.equal(fastSnap.totalClips, 5);
  assert.equal(fastSnap.fastBatch, true);
  assert.ok(fastSnap.treatedVideos.includes("b.mp4"));
  const classic = initCampaignCheckpoint({ doneVideos: ["a.mp4"], treatedVideos: ["x.mp4"] }, { fastBatch: false });
  const classicSnap = checkpointSnapshot({ ...classic, totalClips: 1 }, { fastBatch: false });
  assert.equal(classicSnap.fastBatch, undefined);
  assert.equal(classicSnap.treatedVideos, undefined);
  assert.deepEqual(classicSnap.doneVideos, ["a.mp4"]);

  const rendered = [
    {
      idx: 4, engine: "hyperframes", width: 2160, height: 3840, durationSec: 22, sizeBytes: 1000,
      title: "T", hook: "H", description: "D", caption: "C", hashtags: ["#a"], quote: "Q",
      reason: "R", startSec: 1, endSec: 23, score: 91, broll: 2, cta: true, ctaName: "cta.mp4",
      musicName: "m.mp3", sourceFile: "talk.mp4", rawStart: 1.2, rawEnd: 25.4, cutApplied: true,
      rhythm: { cutsPerMin: 30 }, layout: "cover", overlayScale: 0.96,
    },
  ];
  const payload = buildPublishedClipPayload(rendered, [{ idx: 4, videoUrl: "https://v/4.mp4", coverUrl: "https://v/4.jpg" }]);
  assert.equal(payload[0].videoUrl, "https://v/4.mp4");
  assert.equal(payload[0].renderEngine, "hyperframes");
  assert.equal(payload[0].width, 2160);
  const metas = buildClipMetaEntries(rendered);
  assert.equal(metas[0].cutApplied, true);
  assert.equal(metas[0].rhythm.cutsPerMin, 30);
  assert.equal(metas[0].engine, "hyperframes");
  const fallbackMeta = buildClipMetaEntries([{ idx: 1 }]);
  assert.equal(fallbackMeta[0].engine, "hyperframes");
  assert.equal(fallbackMeta[0].width, 1080);
  assert.equal(fallbackMeta[0].height, 1920);
  const fastFallback = buildClipMetaEntries([{ idx: 2 }], { defaultWidth: 1080, defaultHeight: 1920 });
  assert.equal(fastFallback[0].width, 1080);

  const rawDir = path.join(WORK, "raw");
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(rawDir, { recursive: true });
  for (const n of ["cta1.mp4", "cta2.mp4", "cta3.mp4", "m1.mp3", "m2.mp3", "m3.mp3", "b_chantier_beton.mp4", "b_cuisine_chef.mp4", "b_plage_ete.mp4"]) {
    await writeFile(path.join(rawDir, n), "x");
  }
  const brief = { music: "m1.mp3", musics: ["m1.mp3", "m2.mp3", "m3.mp3"] };
  assert.deepEqual(campaignMusicNames(brief), ["m1.mp3", "m2.mp3", "m3.mp3"]);
  const missing = [];
  const loaded = loadMusicItems(["m1.mp3", "absent.mp3"], WORK, (n) => missing.push(n));
  assert.equal(loaded.length, 1);
  assert.deepEqual(missing, ["absent.mp3"]);
  const planned = planFastAssetSelection({
    sets: {
      ctas: [{ name: "cta1.mp4" }, { name: "cta2.mp4" }, { name: "cta3.mp4" }],
      brolls: [
        { name: "b_chantier_beton.mp4" },
        { name: "b_cuisine_chef.mp4" },
        { name: "b_plage_ete.mp4" },
      ],
    },
    selected: [
      { sourceName: "t1.mp4", title: "Chantier béton", startSec: 0, endSec: 5 },
      { sourceName: "t1.mp4", title: "Cuisine du chef", startSec: 5, endSec: 9 },
      { sourceName: "t1.mp4", title: "Plage été", startSec: 9, endSec: 12 },
      { sourceName: "t1.mp4", title: "Chantier béton", startSec: 12, endSec: 15 },
    ],
    talksByName: new Map([["t1.mp4", { words: [] }]]),
    brief,
    campDir: WORK,
  });
  assert.deepEqual(planned.ctaNames, ["cta1.mp4", "cta2.mp4"]);
  assert.deepEqual(planned.musicNames, ["m1.mp3", "m2.mp3", "m3.mp3"], "toutes les musiques restent candidates");
  assert.equal(planned.brollNames.length, 3);
  assert.equal(new Set(planned.brollNames).size, 3);
  assert.equal(planned.brollNames[0], "b_chantier_beton.mp4");
  const probed = await probeCampaignAssets(WORK, ["cta1.mp4", "absent.mp4", "cta2.mp4"], async (p) => ({
    duration: p.endsWith("cta2.mp4") ? 0.4 : 2,
  }));
  assert.equal(probed.length, 1);
  assert.equal(probed[0].name, "cta1.mp4");
  assert.ok(clipTextWithWords({ title: "Béton", startSec: 0, endSec: 3 }, { words: [{ w: "chantier", s: 0.5, e: 1 }] }).includes("chantier"));

  // Le lot rapide parcourt les musiques jusqu'à 2 téléchargements réussis et ignore les échecs.
  const errors = [];
  const ensured = [];
  const resolved = await resolveFastAssets({
    plan: {
      ctaNames: ["cta_ok.mp4", "cta_court.mp4", "cta_ko.mp4", "cta_trop.mp4"],
      musicNames: ["missing1.mp3", "missing2.mp3", "valid3.mp3", "valid4.mp3", "valid5.mp3"],
      brollNames: ["b_chantier_beton.mp4", "absent.mp4", "b_plage_ete.mp4"],
    },
    hasRaw: (n) => !n.startsWith("absent"),
    ensureRaw: async (name) => {
      ensured.push(name);
      if (name.startsWith("missing") || name === "cta_ko.mp4") throw new Error("téléchargement interrompu");
      return `/raw/${name}`;
    },
    probe: async (p) => ({ duration: p.endsWith("cta_court.mp4") ? 0.5 : 3 }),
    maxCta: 2,
    maxMusic: 2,
    maxBroll: 8,
    onError: (label, name, e) => errors.push(`${label}:${name}:${e.message}`),
  });
  assert.deepEqual(resolved.ctaAssets.map((c) => c.name), ["cta_ok.mp4"], "CTA trop court ou en échec ignoré");
  assert.deepEqual(resolved.musicItems.map((m) => m.name), ["valid3.mp3", "valid4.mp3"], "musiques valides prises après les absentes");
  assert.deepEqual(resolved.brollAssets.map((b) => b.name), ["b_chantier_beton.mp4", "b_plage_ete.mp4"]);
  assert.ok(errors.some((e) => e.startsWith("musique:missing1.mp3")));
  assert.ok(!ensured.includes("absent.mp4"), "fichier sans source brute non tenté");
  assert.ok(!ensured.includes("valid5.mp3"), "arrêt après 2 musiques chargées");
});

await check("HyperFrames full boost : 4K natif, qualité livraison et frames PNG", () => {
  const prevFmt = process.env.HYPERFRAMES_FRAME_FORMAT;
  delete process.env.HYPERFRAMES_FRAME_FORMAT;
  const a4k = hyperframesRenderArgs({ compDir: "/tmp/comp", out: "/tmp/out.mp4", quality: "delivery", scale: 2 });
  assert.ok(a4k.includes("render"));
  assert.equal(a4k[a4k.indexOf("--resolution") + 1], "portrait-4k");
  assert.equal(a4k[a4k.indexOf("--quality") + 1], "delivery");
  assert.equal(a4k[a4k.indexOf("--video-frame-format") + 1], "png");
  assert.equal(a4k[a4k.indexOf("--workers") + 1], "auto");
  const legacy = hyperframesRenderArgs({ compDir: "/tmp/comp", out: "/tmp/out.mp4", quality: "looks", scale: 1 });
  assert.equal(legacy[legacy.indexOf("--resolution") + 1], "portrait");
  assert.equal(legacy[legacy.indexOf("--quality") + 1], "delivery", "qualité livraison même si looks est transmis");
  if (prevFmt !== undefined) process.env.HYPERFRAMES_FRAME_FORMAT = prevFmt;
});

await check("repli sandbox : HyperFrames HD et navigateur préparés aussi hors GitHub Actions", async () => {
  const src = await readFile("src/worker/sandboxRunner.ts", "utf8");
  assert.ok(src.includes('REMOTION_SCALE: "1"'), "1080×1920 actif dans la sandbox");
  assert.ok(src.includes('HYPERFRAMES_QUALITY: "delivery"'), "qualité livraison dans la sandbox");
  assert.ok(src.includes("hyperframes browser ensure"), "navigateur HyperFrames préparé");
});

await check("Humanizer (blader/humanizer) : 26 patterns, détecte les tics IA et nettoie sans casser les faits", () => {
  assert.equal(HUM.HUMANIZER_PATTERNS.length, 26);
  assert.equal(HUM.HUMANIZER_AGENT.patterns, 26);
  assert.equal(HUM.HUMANIZER_AGENT.license, "MIT");
  assert.ok(HUM.HUMANIZER_PATTERNS.every((p) => p.id >= 1 && p.id <= 26 && p.title && p.key));
  assert.ok(HUM.humanizerIssues("Ce n'est pas juste un outil, c'est une révolution.").some((x) => /contraste binaire/.test(x)));
  assert.ok(HUM.humanizerIssues("Excellente question ! Voici ce qu'il faut savoir : le CPM monte.").length >= 2);
  assert.ok(HUM.humanizerIssues("L'IA est la monnaie du futur.").some((x) => /métaphore/.test(x)));
  assert.equal(HUM.humanizerIssues("Le CPM monte à 40 dollars sur ce marché.").length, 0);
  assert.equal(
    HUM.humanizeText("Excellente question ! Le CPM monte à 40 dollars sur ce marché. J'espère que ça t'aide."),
    "Le CPM monte à 40 dollars sur ce marché.",
  );
  const clean = HUM.humanizeText("Il pourrait potentiellement changer la donne, mais voici ce qu'il faut savoir : le CPM monte à 40 dollars.");
  assert.ok(!/potentiellement|voici ce qu'il faut savoir/i.test(clean), clean);
  assert.ok(clean.includes("40 dollars"), "les chiffres sont intacts");
  assert.ok(RULES.COPYOS_AGENT.version === "1.1" && RULES.COPYOS_AGENT.humanizer, "Copyos déclare Humanizer");
  assert.ok(RULES.ANTI_SLOP_COPY_RULES.includes("HUMANIZER"), "règles Humanizer dans le prompt Copyos");
  assert.ok(RULES.antiSlopIssues("L'IA est la monnaie du futur.").some((x) => /humanizer/.test(x)), "anti-slop Copyos = anti-slop + Humanizer");
});

await check("Lemo-Opuscar : 99 DA, 15 catégories, sélection par marque et couche injectée en complément", () => {
  assert.equal(OPUSCAR_STYLES.length, 99);
  assert.equal(new Set(OPUSCAR_STYLES.map((s) => s.category)).size, 15);
  assert.equal(pickOpuscarDa("Yomi Denzel — finance / business"), "swiss-motion");
  assert.equal(pickOpuscarDa("streaming gaming pixel"), "pixel-rpg");
  assert.equal(OPUS.pickOpuscarDa("marque de luxe premium"), "art-deco");
  assert.equal(OPUS.resolveOpuscarDa("swiss-motion"), "swiss-motion");
  assert.equal(OPUS.resolveOpuscarDa("style-inconnu-xyz"), null);
  assert.equal(normalizeBrief({ da: "swiss-motion" }).da, "swiss-motion", "le brief campagne conserve la DA");
  assert.equal(normalizeBrief({ da: "style-inconnu-xyz" }).da, undefined, "un slug inconnu est ignoré");
  const layer = buildOpuscarLayer("swiss-motion", { brandAccent: "#ff5a00" });
  assert.ok(layer && layer.slug === "swiss-motion", "couche DA construite");
  assert.ok(layer.css.includes(".da-root") && layer.html.includes("da-root"), "CSS + HTML de la couche");
  const tok = resolveReferenceTokens({ cutsPerMin: 36, firstCutSec: 0.8, textDensity: "high", accentHex: "#ffe066" });
  const base = {
    duration: 20,
    hook: "Titre test",
    groups: [{ start: 0, end: 1, words: [{ t: "Titre", s: 0, e: 1 }] }],
    options: { hook: true, captions: true },
    styleId: "neon",
    layout: "cover",
    tokens: tok,
  };
  const without = buildCompositionHtml(base);
  const withDa = buildCompositionHtml({ ...base, daLayer: layer });
  assert.ok(!without.includes("da-root"), "aucune couche DA sans slug");
  assert.ok(withDa.includes("da-root"), "couche DA Lemo-Opuscar dans la composition");
  // Complément, pas remplacement : les tokens et réglages existants (titre, sous-titres, décor) restent identiques.
  assert.ok(withDa.includes('"titleIn":0.3'));
  assert.ok(withDa.includes('"textDensity":"high"'));
  assert.ok(withDa.includes('"decorFactor":'));
  for (const marker of ["hookIn", "captions", "title"]) assert.ok(without.includes(marker) === withDa.includes(marker), `réglage ${marker} inchangé`);
  assert.ok(withDa.length > without.length + 800, "la DA enrichit la composition sans l'amputer");
});

await check("transcript : élisions recollées dans les phrases (plus de « C l'habitude »)", () => {
  const utt = buildUtterances([
    { w: "C", s: 0, e: 0.1 },
    { w: "l'", s: 0.1, e: 0.2 },
    { w: "habitude", s: 0.2, e: 0.4 },
    { w: "que", s: 0.4, e: 0.5 },
    { w: "j'", s: 0.5, e: 0.6 },
    { w: "ai", s: 0.6, e: 0.7 },
    { w: "!", s: 0.7, e: 0.8 },
  ]);
  assert.equal(utt[0].text, "C l'habitude que j'ai!");
});

await check("B-roll choisi à la main : posé sans mot-clé, tôt dans le clip", () => {
  const files = [
    { path: "/b/a.mp4", name: "hotel-luxe-rire.mp4", meta: { duration: 8 } },
    { path: "/b/b.mp4", name: "avant-2-2.mp4", meta: { duration: 6 } },
  ];
  const wins = buildBrollWindows(30, 0, files, { manual: true, maxBrollLen: 4.2 });
  assert.equal(wins.length, 2);
  assert.equal(wins[0].name, "hotel-luxe-rire.mp4");
  assert.equal(wins[1].name, "avant-2-2.mp4");
  assert.ok(wins[0].at <= 5.5, "le B-roll choisi arrive tôt");
  assert.ok(wins.every((w) => w.len >= 2.4));
  assert.equal(wins[0].reason, "choix manuel");
});

await check("titre : sortie à 3,8 s max, taille réduite et punch-in sur les coupes", () => {
  const td = buildTitleData("Comment réussir à valoir plus de 10 000 euros");
  assert.ok(td.fontSize <= 92, `titre plus petit (${td.fontSize}px)`);
  const tok = resolveReferenceTokens(null, null, null);
  const html = buildCompositionHtml({
    duration: 24,
    hook: "Titre test",
    groups: [],
    options: {},
    styleId: "neon",
    layout: "cover",
    tokens: tok,
    contentDuration: 22,
    punchAt: [4.5],
  });
  const m = /"titleOut":([\d.]+)/.exec(html);
  assert.ok(m && Number(m[1]) <= 3.8 && Number(m[1]) >= 1.2, "sortie du titre entre 1,2 et 3,8 s");
  assert.ok(html.includes('titleWrap.style.display = "none"'), "le titre disparaît après sa sortie");
  assert.ok(html.includes('"punchAt":[4.5]'), "punch-in sur la coupe B-roll");
});

await check("retouche clip : B-roll choisi, DA Opuscar et variante de montage", () => {
  const norm = CLIPEDITS.normalizeClipEditInput({ brollPick: ["hotel-luxe-rire.mp4"], da: "swiss-motion", lookShift: "next" });
  assert.ok(norm.input && !norm.error);
  assert.ok(CLIPEDITS.normalizeClipEditInput({ da: "style-inconnu" }).error);
  assert.ok(CLIPEDITS.normalizeClipEditInput({ brollPick: ["a", "b", "c", "d"] }).error);
  let st = CLIPEDITS.mergeClipEdits(null, norm.input, 1000);
  assert.deepEqual(st.brollPick, ["hotel-luxe-rire.mp4"]);
  assert.equal(st.da, "swiss-motion");
  assert.equal(st.lookShift, 1);
  assert.equal(st.brollShift, 0);
  st = CLIPEDITS.mergeClipEdits(st, { brollPick: null, da: "auto", lookShift: "original" }, 2000);
  assert.equal(st.brollPick, undefined);
  assert.equal(st.da, undefined);
  assert.equal(st.lookShift, 0);
  assert.equal(CLIPEDITS.describeClipEdit(norm.input), "B-roll choisi, habillage Opuscar changé, variante de montage changée");
});

await check("sous-titres : jamais de doublon si la vidéo source en a déjà (auto / oui / non)", () => {
  assert.equal(resolveCaptionsEnabled("auto", true, true), false, "auto + sous-titres déjà incrustés → retirés");
  assert.equal(resolveCaptionsEnabled("auto", true, false), true, "auto + aucun sous-titre → ajoutés");
  assert.equal(resolveCaptionsEnabled("auto", true, null), true, "auto + détection indisponible → réglage du projet");
  assert.equal(resolveCaptionsEnabled("auto", false, false), false, "réglage projet « sans sous-titres » respecté");
  assert.equal(resolveCaptionsEnabled("on", true, true), true, "« on » force les sous-titres");
  assert.equal(resolveCaptionsEnabled("off", true, false), false, "« off » les retire");
  assert.ok(looksLikeSubtitleLine("Alors voilà ce que personne ne te dit\n"), "ligne de sous-titres reconnue");
  assert.ok(!looksLikeSubtitleLine("42 %\n"), "chiffres seuls ignorés");
  assert.ok(!looksLikeSubtitleLine(""), "texte vide ignoré");
});

await check("énergie du montage : calme / normale / punchy pilotent zoom, punch-in et tailles", () => {
  const base = resolveReferenceTokens(null, null, null);
  const calm = applyEnergy(base, "calm");
  const std = applyEnergy(base, "standard");
  const punchy = applyEnergy(base, "punchy");
  assert.ok(calm.capScale < std.capScale && std.capScale < punchy.capScale, "taille des sous-titres croissante");
  assert.ok(calm.titleScale < std.titleScale && std.titleScale < punchy.titleScale, "taille du titre croissante");
  assert.ok(ENERGY.calm.punch < ENERGY.standard.punch && ENERGY.standard.punch < ENERGY.punchy.punch);
  assert.ok(ENERGY.calm.zoom < ENERGY.standard.zoom && ENERGY.standard.zoom < ENERGY.punchy.zoom);
  assert.equal(base.capScale, resolveReferenceTokens(null, null, null).capScale, "tokens d'origine intacts");
  const html = buildCompositionHtml({
    duration: 20,
    hook: "Titre test",
    groups: [],
    options: {},
    styleId: "neon",
    layout: "cover",
    tokens: punchy,
    contentDuration: 18,
    punchAt: [4],
    punchAmp: ENERGY.punchy.punch,
    introZoom: ENERGY.punchy.zoom,
  });
  assert.ok(html.includes('"punchAmp":0.115'), "punch-in punchy dans la composition");
  assert.ok(html.includes('"introZoom":0.105'), "zoom d'entrée punchy dans la composition");
});

await check("refaire le montage : moteur, sous-titres, typographie et énergie par clip", () => {
  const norm = CLIPEDITS.normalizeClipEditInput({
    engine: "remotion",
    captions: "off",
    typography: "editorial",
    energy: "punchy",
  });
  assert.ok(norm.input && !norm.error, norm.error);
  assert.ok(CLIPEDITS.normalizeClipEditInput({ engine: "moteur-x" }).error);
  assert.ok(CLIPEDITS.normalizeClipEditInput({ typography: "comic-sans" }).error);
  assert.ok(CLIPEDITS.normalizeClipEditInput({ captions: "peut-etre" }).error);
  assert.ok(CLIPEDITS.normalizeClipEditInput({ energy: "extreme" }).error);
  let st = CLIPEDITS.mergeClipEdits(null, norm.input, 1000);
  assert.equal(st.engine, "remotion");
  assert.equal(st.captions, "off");
  assert.equal(st.typography, "editorial");
  assert.equal(st.energy, "punchy");
  st = CLIPEDITS.mergeClipEdits(st, { engine: "auto", captions: "auto", typography: "auto", energy: "auto" }, 2000);
  assert.equal(st.engine, undefined);
  assert.equal(st.captions, undefined);
  assert.equal(st.typography, undefined);
  assert.equal(st.energy, undefined);
  assert.equal(CLIPEDITS.clipEditActive(st), false, "réglages auto = montage d'origine");
  const reset = CLIPEDITS.mergeClipEdits({ engine: "ffmpeg", captions: "on" }, { reset: true }, 3000);
  assert.equal(reset.engine, undefined);
  assert.equal(reset.captions, undefined);
});

await check("FFmpeg/ASS : l'énergie et la typographie du clip s'appliquent (police, graisse, tailles)", () => {
  const groups = [{ start: 0.2, end: 1.8, words: [{ s: 0.2, e: 0.5, t: "bonjour" }] }];
  const base = resolveReferenceTokens(null, null, "editorial");
  const calm = buildAss({ duration: 20, hook: "Titre test", groups, options: {}, styleId: "ref", tokens: applyEnergy(base, "calm") });
  const punchy = buildAss({ duration: 20, hook: "Titre test", groups, options: {}, styleId: "ref", tokens: applyEnergy(base, "punchy") });
  assert.notEqual(calm, punchy, "script ASS différent selon l'énergie");
  const titleStyle = (ass) => (ass.match(/^Style: Title,([^,]+),(\d+),.*?,(-?\d+),0,0,0,100,100/m) || []).slice(1);
  const [cFont, cSize] = titleStyle(calm);
  const [pFont, pSize] = titleStyle(punchy);
  assert.equal(cFont, "Playfair Display", "police du titre reprise dans l'ASS");
  assert.equal(pFont, "Playfair Display");
  assert.ok(Number(pSize) > Number(cSize), "titre plus grand en punchy");
  const capSize = (ass) => Number((ass.match(/^Style: Caption,[^,]+,(\d+)/m) || [])[1]);
  assert.ok(capSize(punchy) > capSize(calm), "sous-titres plus grands en punchy");
  assert.ok(calm.includes("TITRE TEST"), "titre en majuscules selon la police");
});

await rm(dir, { recursive: true, force: true }).catch(() => {});
if (failures.length) {
  console.error(`\n${failures.length} échec(s) : ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nMontage : tous les contrôles passent.");
