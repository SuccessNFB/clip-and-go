// Montage 2026 : lot rapide 10 clips, copy anti-slop, données virales, style appris sur
// vidéos de référence, B-rolls pertinents, SFX locaux et pipeline ffmpeg (B-roll + CTA + ducking).
// Lancement : npm run test:montage — hors ligne (ffmpeg local pour un essai court).
import { build } from "esbuild";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import {
  normalizeBrief,
  roleFromFileName,
} from "../runner/lib/campaign.mjs";
import {
  OUT_W,
  OUT_H,
  probe,
  run,
  rankBrollFiles,
  buildBrollWindows,
  resolveReferenceTokens,
  prepareBaseClip,
  joinCtaToBase,
  applyAudioMix,
} from "../runner/lib/render.mjs";
import { SFX_KINDS, buildSfxBank, sfxCuesForClip } from "../runner/lib/sfx.mjs";
import { normalizeReferenceUrl, platformFromReference, mergeReferenceProfiles } from "../runner/lib/reference.mjs";
import { remotionScale, outputSize } from "../runner/lib/remotion.mjs";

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
    copyRules: path.resolve("src/worker/copyRules.ts"),
    viral: path.resolve("src/shared/viralEvidence.ts"),
    campaigns: path.resolve("src/worker/campaigns.ts"),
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
const RULES = await mod("copyRules");
const VIRAL = await mod("viral");
const CAMP = await mod("campaigns");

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
await check("B-rolls : seuls les fichiers en lien avec le clip sont retenus, coupes courtes alignées", () => {
  const files = [
    { path: "/b/chantier.mp4", name: "broll_chantier_beton.mp4", meta: { duration: 8 } },
    { path: "/b/cuisine.mp4", name: "broll_cuisine_chef.mp4", meta: { duration: 8 } },
    { path: "/b/plage.mp4", name: "broll_plage_ete.mp4", meta: { duration: 8 } },
  ];
  const ranked = rankBrollFiles("On coule le béton du chantier avant la pluie.", files);
  assert.ok(ranked.length >= 1);
  assert.equal(ranked[0].file.name, "broll_chantier_beton.mp4");
  const words = Array.from({ length: 24 }, (_, i) => ({ w: "mot", s: i * 0.9, e: i * 0.9 + 0.6 }));
  const wins = buildBrollWindows(26, 0, files, {
    relevantOnly: true,
    clipText: "On coule le béton du chantier avant la pluie.",
    words,
    maxBrollLen: 1.9,
  });
  assert.ok(wins.length >= 1 && wins.length <= 2);
  for (const w of wins) {
    assert.equal(w.name, "broll_chantier_beton.mp4");
    assert.ok(w.len >= 0.9 && w.len <= 1.9, `durée de coupe ${w.len}`);
    assert.ok(w.at >= words[1].s - 0.01 || w.at >= 1.4, "coupe alignée sur un mot");
    assert.ok(w.at + w.len < 26, "coupe dans le clip");
    assert.ok(w.fade >= 0.08 && w.fade <= 0.18, "fondu alpha");
  }
  const none = buildBrollWindows(26, 0, files, {
    relevantOnly: true,
    clipText: "On parle de musique et de voyages sans rapport.",
    words,
  });
  assert.equal(none.length, 0, "aucun B-roll hors sujet");
  const legacy = buildBrollWindows(26, 0, files.slice(0, 1).map((f) => ({ ...f, meta: { duration: 8 } })));
  assert.equal(legacy.length, 2, "ancienne rotation conservée sans contexte (2 emplacements sur 26 s)");
  assert.ok(legacy.every((w) => w.path === "/b/chantier.mp4" && w.len >= 1.5));
});

await check("SFX : 5 effets synthétisés localement, cues contextuels max 5, CTA prioritaire", async () => {
  assert.deepEqual([...SFX_KINDS].sort(), ["impact", "pop", "riser", "tick", "whoosh"]);
  const bank = await buildSfxBank(WORK, () => {});
  assert.equal(Object.keys(bank).length, 5, `banque complète (reçu ${Object.keys(bank).join(",")})`);
  const cues = sfxCuesForClip(bank, 22, {
    keywordAt: 4,
    brollAt: [6, 12, 14],
    ctaAt: 16,
  });
  assert.ok(cues.length <= 5 && cues.length >= 4);
  const kinds = cues.map((c) => c.kind);
  assert.ok(kinds.includes("whoosh") && kinds.includes("pop"));
  assert.ok(kinds.includes("riser") && kinds.includes("impact"), "riser + impact au CTA");
  assert.ok(kinds.indexOf("impact") < cues.length, "impact présent malgré les ticks B-roll");
  assert.ok(cues.every((c) => c.at >= 0 && c.at < 22));
  const early = sfxCuesForClip(bank, 8, {});
  assert.ok(early.every((c) => c.kind === "whoosh" || c.kind === "pop"));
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

await rm(dir, { recursive: true, force: true }).catch(() => {});
if (failures.length) {
  console.error(`\n${failures.length} échec(s) : ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nMontage : tous les contrôles passent.");
