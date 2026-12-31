// Accroches et débuts de clips : chaque clip démarre sur une phrase complète.
// Lancement : npm run test:hooks
// - normalisation Whisper (« j 'ai » → « j'ai », « vas -y » → « vas-y ») ;
// - classification des ouvertures (fragment « la permettait… », « la technique surtout… ») ;
// - analyse extractive sur les transcriptions réelles des talks de la campagne test :
//   aucun clip ne démarre sur un fragment, accroches capitalisées et ponctuées, sans coupe « … » ;
// - réécriture du copy (recopyClip) : base = première phrase complète, jamais un fragment.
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

const dir = await mkdtemp(path.join(tmpdir(), "cg-hooks-"));
const outAi = path.join(dir, "ai.mjs");
const outSent = path.join(dir, "sentences.mjs");
const outCopy = path.join(dir, "copy.mjs");
await build({ entryPoints: [path.resolve("src/worker/ai.ts")], bundle: true, format: "esm", platform: "node", outfile: outAi, logLevel: "error" });
await build({ entryPoints: [path.resolve("src/worker/sentences.ts")], bundle: true, format: "esm", platform: "node", outfile: outSent, logLevel: "error" });
await build({ entryPoints: [path.resolve("src/worker/copy.ts")], bundle: true, format: "esm", platform: "node", outfile: outCopy, logLevel: "error" });
const { analyzeClips } = await import(pathToFileURL(outAi).href);
const S = await import(pathToFileURL(outSent).href);
const { recopyClip } = await import(pathToFileURL(outCopy).href);

// Transcriptions réelles (Whisper local) des talks de la campagne « Test Drive Bryan RGT ».
// Talk A : commence par un fragment « la permettait d 'avoir l 'action. » avant la première phrase complète.
const TALK_A = [
  [0.00, 1.84, "la permettait d 'avoir l 'action."],
  [2.22, 8.50, "Si tu n 'y crois pas à la base, si tu penses que le feu va te brûler et te tuer et que tu es dans le feu, tu vas faire quoi ?"],
  [8.50, 10.66, "Tu vas rester dedans ou tu vas te barrer?"],
  [10.66, 14.20, "Si tu restes dans le feu, c'est que tu penses que le feu ne va pas te tuer, tu vas avancer."],
  [14.20, 18.50, "Les gens qui réussissent ont tous cru qu'ils pouvaient y arriver avant les autres."],
  [18.50, 23.10, "Donc si tu veux changer ta vie, commence par changer ce que tu regardes chaque jour."],
  [23.10, 27.40, "Tu dois protéger ton attention comme tu protèges ton argent."],
  [27.40, 33.10, "Chaque matin tu choisis si tu avances ou si tu recules, et personne ne le fera pour toi."],
  [33.10, 39.80, "Alors fais le premier pas aujourd'hui, même petit, parce que c'est ce pas qui change tout."],
];
// Talk A bis : transcription réelle du talk « 10 pas et 10 millions t'attendent » (projet prod).
const TALK_A_REAL = [
  [0.00, 1.84, "la permettait d 'avoir l 'action."],
  [2.22, 6.16, "Si tu n 'y crois pas à la base, si tu penses que le feu va"],
  [6.16, 8.42, "te brûler et te tuer et que tu es dans le feu, tu vas faire quoi"],
  [8.42, 8.50, "?"],
  [8.50, 10.66, "Tu vas rester dedans ou tu vas te barrer?"],
  [10.66, 12.55, "Si tu restes dans le feu, c 'est que tu penses que le feu ne va"],
  [12.54, 13.22, "pas te tuer."],
  [13.38, 16.78, "Mais tu agis que si tu as la conviction que ce que tu vas faire va"],
  [16.78, 19.34, "te permettre d 'atteindre un certain résultat, persuadé que tu fais semblant."],
  [19.76, 22.86, "Tu dis oui, j 'ai confiance, mais en fait, tu pas confiance, tu passes pas à"],
  [22.86, 23.08, "l 'action."],
  [23.66, 27.88, "Si je ne sais pas, tu marches, là, tu fais 10 pas et il a 10"],
  [27.88, 28.88, "millions qui t 'attendent."],
  [28.98, 31.08, "Et que tu restes sur place, 'est qu 'en fait, tu ne crois pas."],
  [31.22, 33.72, "Si tu sais que les 10 millions sont là, tu vas les prendre, tu fais dis"],
  [33.72, 34.42, "pas et tu vas les chercher."],
  [34.70, 36.72, "Si tu ne le fais pas, c quelque part, tu n 'y crois pas."],
  [36.88, 38.90, "Tiens, il y 10 millions là -derrière et tu attendes."],
  [39.10, 39.56, "Vas -y, lève -toi."],
  [39.72, 41.26, "Si tu ne le fais pas, c 'est que tu te dis en train de se"],
  [41.26, 42.84, "foutre de ma gueule et il n pas vraiment 10 millions."],
];
// Talk B : « ceux qui te critiquent » (transcription réelle du projet).
const TALK_B = [
  [0.00, 3.14, "c pas le milliardaire qui va venir te dire que tu réussiras à jamais ta Les"],
  [3.14, 5.76, "gens qui te critiquent et qui te disent que tu ne pas y arriver, 'est toujours"],
  [5.76, 8.98, "des gens qui sont derrière toi, ce n pas des gens qui sont devant toi, le"],
  [8.98, 12.50, "qui est devant toi, il va t 'encourager, va te dire « vas -y »."],
  [12.50, 17.42, "Là, on parlait avec un mec qui pèse plusieurs dizaines de millions, le mec est là"],
  [17.42, 18.36, "à nous donner des conseils."],
  [18.62, 20.96, "Il n pas là à me dire « c 'est de la grosse merde ce que"],
  [20.96, 21.44, "tu fais »."],
  [21.44, 24.70, "Par contre, le mec qui n rien compris, est sur TikTok et qui s 'arrête, lui"],
  [24.70, 25.76, "va se permettre de te critiquer."],
  [26.22, 28.24, "En fait, tu dois être hermétique à ce truc -là et te dire,"],
  [29.08, 33.84, "j 'emmerde tout le monde, vous emmerde tous, allez vous faire enculer, je vais réussir, moi"],
  [33.84, 34.32, "je vais réussir."],
  [34.56, 38.92, "Toi tu m 'as dit ça, 'est faux, vais te prouver exactement l 'inverse, juste parce"],
  [38.92, 40.24, "que tu m 'as dit ça, je vais te prouver l 'inverse."],
  [40.58, 42.70, "Moi je suis persuadé que je vais réussir et je vais le faire."],
  [43.36, 44.88, "Et il n aucun monde où ça ne marche pas."],
];
// Talk C : « supprime toutes les distractions » (transcription réelle, quasi sans ponctuation).
const TALK_C = [
  [0.00, 4.16, "la technique surtout quand j 'ai des grosses phases où je dois travailler je dois faire"],
  [4.16, 9.22, "plein de choses en simultané je m 'enferme et j 'adopte une routine ultra strict je"],
  [9.22, 12.61, "retire toutes les distractions j 'ai pas le choix je suis comme ça si je suis"],
  [12.60, 16.06, "pas comme ça je suis pas focus donc si je veux être focus j 'enlève tous"],
  [16.06, 19.82, "les obstacles qui m 'empêche d 'être focus la play ça m 'empêche je supprime la"],
  [19.82, 23.76, "play si un mec il est célibataire il capte des meufs ça t 'empêche les meufs"],
  [23.76, 28.14, "ça t 'empêche de réussir supprimer les si sortir en boîte ça t 'empêche, supprime les"],
  [28.14, 31.46, "boîtes de nuit, si l 'alcool, oui mais justement, et c 'est ça en fait le"],
  [31.46, 36.30, "focus, si l 'alcool ça t 'empêche, si la fumée ça t 'empêche, tu arrêtes, focus"],
  [36.30, 41.28, "c 'est pour ça que moi je suis radical, je supprime toute possible distraction, play, tout"],
  [41.28, 41.83, "tout tout tout"],
];

const uttsOf = (rows) => rows.map(([s, e, text]) => ({ s, e, text }));
async function analyzeTalk(rows) {
  const utterances = uttsOf(rows);
  const words = S.utterancesToWords(utterances);
  const total = rows[rows.length - 1][1];
  const ctx = { utterances, words, duration: total, minDur: 15, maxDur: 60, platform: "tiktok", language: "fr", videoTitle: "Test", strict: true };
  const res = await analyzeClips({}, ctx);
  const sentences = S.buildSentencesFromWords(words);
  return { res, sentences, total };
}
function assertCleanLabels(clip) {
  for (const [name, v] of [["hook", clip.hook], ["title", clip.title]]) {
    assert.ok(v && /^[A-ZÀ-Ý]/.test(v), `${name} commence par une majuscule : « ${v} »`);
    if (name === "hook") assert.ok(/[.!?…]$/.test(v), `hook est ponctué : « ${v} »`);
    else assert.ok(!/[.!?…]$/.test(v), `title n'a pas de point final (anti-slop) : « ${v} »`);
    assert.ok(!v.includes("…"), `${name} n'est pas coupé en milieu de phrase : « ${v} »`);
    assert.ok(!/\s['’]|['’]\s/.test(v), `${name} sans espace parasite : « ${v} »`);
    assert.ok(!/^La permettait|^La technique surtout|^te brûler/i.test(v), `${name} ne commence pas sur un fragment : « ${v} »`);
  }
}
function assertStartsOnSentence(clip, sentences) {
  const starts = sentences.filter((s) => s.kind !== "fragment" && Math.abs(s.s - clip.startSec) < 0.06);
  assert.ok(starts.length > 0, `le clip [${clip.startSec}-${clip.endSec}] démarre sur un début de phrase complète`);
  const ends = sentences.filter((s) => Math.abs(s.e - clip.endSec) < 0.06 || Math.abs(s.e - (clip.endSec - 0.01)) < 0.06);
  assert.ok(ends.length > 0, `le clip [${clip.startSec}-${clip.endSec}] finit sur une fin de phrase`);
}

try {
  await check("normalisation Whisper : élisions et tirets recollés, ponctuation sans espace", () => {
    assert.equal(S.normalizeFrSpacing("j 'ai pas l 'action, qu 'on vas -y ?"), "j'ai pas l'action, qu'on vas-y?");
    assert.equal(S.normalizeFrSpacing("c 'est  ça   en fait"), "c'est ça en fait");
    assert.equal(S.normalizeFrSpacing("vas -y"), "vas-y");
  });

  await check("classement des ouvertures : fragments, marqueurs faibles, phrases complètes", () => {
    assert.equal(S.classifyOpening("la permettait d'avoir l'action."), "fragment");
    assert.equal(S.classifyOpening("la technique surtout quand j'ai des grosses phases"), "fragment");
    assert.equal(S.classifyOpening("te brûler et te tuer"), "fragment");
    assert.equal(S.classifyOpening("d'avoir l'action"), "fragment");
    assert.equal(S.classifyOpening("que tu réussisses"), "fragment");
    assert.equal(S.classifyOpening("En fait, tu dois être hermétique"), "weak");
    assert.equal(S.classifyOpening("Et il n aucun monde où ça ne marche pas."), "weak");
    assert.equal(S.classifyOpening("c pas le milliardaire qui va venir"), "clean");
    assert.equal(S.classifyOpening("la play ça m'empêche"), "clean");
    assert.equal(S.classifyOpening("les gens qui te critiquent"), "clean");
    assert.equal(S.classifyOpening("Si tu n'y crois pas à la base"), "clean");
    assert.equal(S.classifyOpening("Tu vas rester dedans ou tu vas te barrer?"), "clean");
  });

  await check("classement : « T'as pas le choix » est une phrase complète", () => {
    assert.equal(S.classifyOpening("T'as pas le choix"), "clean");
    assert.equal(S.classifyOpening("T'es pas obligé de suivre les autres."), "clean");
    // « Et que… » / « Mais qu'… » : suite de phrase, jamais un début de clip.
    assert.equal(S.classifyOpening("Et que tu restes sur place, 'est qu'en fait, tu ne crois pas."), "fragment");
    assert.equal(S.classifyOpening("Mais qu'il parte maintenant."), "fragment");
    // On ne retire pas « Et » si cela exposait « Que… ».
    assert.equal(S.formatSentence("Et que tu restes sur place, 'est qu 'en fait, tu ne crois pas."), "Et que tu restes sur place, c'est qu'en fait, tu ne crois pas.");
    assert.equal(S.normalizeFrSpacing("tu m 'as dit ça, 'est faux"), "tu m'as dit ça, c'est faux");
  });

  await check("découpage : « ce qu'il faut » n'est jamais coupé en deux phrases", () => {
    const text = "Je pense que tu dois faire tout ce qu il faut chaque jour pour réussir dans ta vie.";
    const words = S.utterancesToWords([{ s: 0, e: 6, text }]);
    const sents = S.buildSentencesFromWords(words);
    assert.equal(sents.length, 1, `une seule phrase attendue, reçu : ${sents.map((x) => x.text).join(" | ")}`);
    assert.match(sents[0].text, /ce qu[ ']?il faut chaque jour/);
  });

  await check("formatage d'affichage : majuscule, ponctuation finale, marqueur faible retiré", () => {
    assert.equal(S.formatSentence("Ensuite il faut publier chaque jour"), "Il faut publier chaque jour.");
    assert.equal(S.formatSentence("tu vas rester dedans, "), "Tu vas rester dedans.");
    assert.equal(S.formatSentence("il va t 'encourager, va te dire « vas -y »"), "Il va t'encourager, va te dire « vas-y ».");
  });

  await check("accroche travaillée : « {créateur} explique comment {bénéfice} », jamais coupée ni réduite aux premiers mots", async () => {
    const rows = [
      [0, 4, "La plupart des gens pensent que pour augmenter son ROAS il faut dépenser plus en publicité."],
      [4, 9, "En réalité, tu dois d abord améliorer ton offre et ton taux de conversion."],
      [9, 14, "Si tu fais ça, ton ROAS double sans dépenser un euro de plus."],
      [14, 20, "Regarde tes chiffres chaque semaine et coupe ce qui ne marche pas."],
      [20, 27, "Tu peux réussir à tripler ton chiffre d affaires avec cette méthode simple."],
    ];
    const utterances = uttsOf(rows);
    const words = S.utterancesToWords(utterances);
    const res = await analyzeClips({}, {
      utterances,
      words,
      duration: 27,
      minDur: 10,
      maxDur: 35,
      platform: "tiktok",
      language: "fr",
      videoTitle: "Test",
      strict: true,
      minScore: 70,
      campaign: { name: "Test", strict: true, brandName: "Yomi Denzel", brandCategory: "Finance / business" },
    });
    assert.ok(res.clips.length >= 1, "au moins un clip au seuil 70");
    const c = res.clips[0];
    assert.equal(c.hook, "Yomi Denzel explique comment augmenter son ROAS.", "bénéfice expliqué avec le créateur, sans virgule ni bouts de phrase");
    assert.equal(c.title, "Comment augmenter son ROAS");
    assert.ok(!c.hook.includes("…") && !c.hook.includes("il faut"), "accroche complète");
    assert.ok(c.score >= 70, `score ≥ 70 (reçu ${c.score})`);
    // Sans nom de créateur : l'accroche reste la phrase complète du talk (pas les premiers mots).
    const plain = await analyzeTalk(rows);
    assert.ok(plain.res.clips.length >= 1);
    assert.ok(plain.res.clips.every((x) => !x.hook.includes("…") && /^[A-ZÀ-Ý]/.test(x.hook)));
  });

  await check("talk A : le fragment « la permettait… » est ignoré, le clip démarre sur la phrase complète", async () => {
    const { res, sentences } = await analyzeTalk(TALK_A);
    assert.ok(res.clips.length >= 1, "au moins un clip");
    const sents = S.buildSentencesFromWords(S.utterancesToWords(uttsOf(TALK_A)));
    assert.equal(sents[0].kind, "fragment", "le premier segment est bien un fragment");
    const c = res.clips[0];
    assert.ok(c.startSec >= 2.2, `début après le fragment (reçu ${c.startSec})`);
    assert.equal(c.hook, "Tu vas rester dedans ou tu vas te barrer?");
    assertCleanLabels(c);
    assertStartsOnSentence(c, sentences);
  });

  await check("talk A réel (prod) : fragment « la permettait… » écarté, accroche « Tu vas rester dedans… »", async () => {
    const { res, sentences } = await analyzeTalk(TALK_A_REAL);
    assert.equal(res.clips.length, 1, `un clip attendu, reçu ${res.clips.length}`);
    const c = res.clips[0];
    assert.ok(Math.abs(c.startSec - 2.22) < 0.05, `début à 2.22 (reçu ${c.startSec})`);
    assert.equal(c.hook, "Tu vas rester dedans ou tu vas te barrer?");
    assertCleanLabels(c);
    assertStartsOnSentence(c, sentences);
    // La phrase « Et que tu restes… » est bien un fragment (pas un début de clip).
    const etQue = sentences.find((x) => /Et que tu restes/.test(x.text));
    assert.ok(etQue && etQue.kind === "fragment", "« Et que tu restes… » classé fragment");
  });

  await check("talk B : accroche complète et lisible (pas de coupe « … » dans l'accroche)", async () => {
    const { res, sentences } = await analyzeTalk(TALK_B);
    assert.ok(res.clips.length >= 1, "au moins un clip");
    for (const c of res.clips) {
      assertCleanLabels(c);
      assertStartsOnSentence(c, sentences);
    }
    assert.equal(res.clips[0].hook, "C'est pas le milliardaire.");
  });

  await check("talk C : le run-on « la technique surtout… » est écarté, le clip démarre sur « Si je suis pas comme ça… »", async () => {
    const { res, sentences } = await analyzeTalk(TALK_C);
    assert.ok(res.clips.length >= 1, "au moins un clip");
    for (const c of res.clips) {
      assertCleanLabels(c);
      assertStartsOnSentence(c, sentences);
      assert.ok(c.startSec >= 12, `début après le fragment initial (reçu ${c.startSec})`);
    }
    assert.equal(res.clips[0].hook, "Si je suis pas comme ça je suis pas focus.");
  });

  await check("sans mots horodatés (utterances seules), les accroches restent des phrases complètes", async () => {
    const utterances = uttsOf(TALK_A);
    const res = await analyzeClips({}, { utterances, duration: 39.8, minDur: 15, maxDur: 60, platform: "tiktok", language: "fr", videoTitle: "Test", strict: true });
    assert.ok(res.clips.length >= 1);
    for (const c of res.clips) {
      assert.ok(c.startSec >= 2.2, `début après le fragment (reçu ${c.startSec})`);
      assertCleanLabels(c);
    }
  });

  await check("dernier filet : un talk sans phrase complète produit quand même un clip sans accroche tronquée", async () => {
    // Un seul run-on fragmentaire, sans ponctuation forte ni phrase autonome.
    const utterances = [{ s: 0, e: 6, text: "la technique surtout quand j ai des grosses phases où je dois travailler" }];
    const res = await analyzeClips({}, { utterances, duration: 6, minDur: 5, maxDur: 20, platform: "tiktok", language: "fr", videoTitle: "Test", strict: true });
    assert.equal(res.clips.length, 1, "un clip de secours");
    const c = res.clips[0];
    assert.ok(!c.hook.includes("…"), `accroche sans coupe « … » : ${c.hook}`);
    assert.ok(/^[A-ZÀ-Ý]/.test(c.hook) && /[.!?…]$/.test(c.hook), `accroche propre : ${c.hook}`);
    assert.ok(c.startSec >= 0 && c.endSec <= 6, "bornes valides");
  });

  await check("recopyClip : la base est la première phrase complète, jamais le fragment", () => {
    const clip = {
      idx: 0,
      title: "la technique surtout quand j 'ai des grosses phases",
      hook: "la technique surtout quand j 'ai des",
      description: "",
      caption: "",
      quote: "la technique surtout quand j 'ai des grosses phases. Si je suis pas comme ça je suis pas focus. Donc si je veux être focus j 'enlève tous les obstacles.",
      hashtags: ["#focus"],
      score: 70,
    };
    for (let round = 0; round < 3; round++) {
      const out = recopyClip({ clip, project: { platform: "tiktok", language: "fr" }, round });
      assert.ok(!/technique surtout/i.test(out.hook), `accroche sans fragment : ${out.hook}`);
      assert.match(out.hook, /Si je suis pas comme ça je suis pas focus/);
      assert.ok(/^[«"]?\s*[A-ZÀ-Ý]/.test(out.hook) && /[.!?…]/.test(out.hook), `accroche capitalisée et ponctuée : ${out.hook}`);
      assert.ok(!/\s['’]|['’]\s/.test(out.hook), `accroche sans espace parasite : ${out.hook}`);
    }
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nAccroches sur phrases complètes : toutes les vérifications passent.");
