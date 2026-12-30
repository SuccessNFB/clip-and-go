// Vérification du dossier Google Drive de Clipio : lecture d'un dossier public sans clé API,
// classement des fichiers (CTA, B-roll, vidéos à clipper, briefs, logo, musique), lecture des
// briefs, rôles côté moteur (CTA en fin de clip, B-roll en coupes pendant la voix) et
// conversation avec un lien Drive (jamais confondu avec un lien vidéo).
// Lancement : npm run test:drive — 100 % hors ligne (réponses Google simulées).
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import {
  looksLikeCtaText,
  normalizeBrief,
  resolveVideoRole,
  roleFromFileName,
} from "../runner/lib/campaign.mjs";
import { buildBrollWindows, pickRotating } from "../runner/lib/render.mjs";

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

const dir = await mkdtemp(path.join(tmpdir(), "cg-drive-"));
await build({
  entryPoints: {
    drive: path.resolve("src/worker/drive.ts"),
    agent: path.resolve("src/worker/agent.ts"),
    agentChat: path.resolve("src/worker/agentChat.ts"),
    driveImport: path.resolve("src/lib/driveImport.ts"),
  },
  outdir: dir,
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
  external: ["pdfjs-dist", "pdfjs-dist/*", "fflate"],
});
const drive = await import(pathToFileURL(path.join(dir, "drive.js")).href);
const { buildAgentConversation } = await import(pathToFileURL(path.join(dir, "agent.js")).href);
const { runAgentChat } = await import(pathToFileURL(path.join(dir, "agentChat.js")).href);
const driveImport = await import(pathToFileURL(path.join(dir, "driveImport.js")).href);

// ---------------------------------------------------------------------------
// Dossier Drive simulé (mêmes structures que la page publique Google Drive)
// ---------------------------------------------------------------------------
const FOLDER_MIME = "application/vnd.google-apps.folder";
const ROOT_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz";
const LINK = `https://drive.google.com/drive/folders/${ROOT_ID}?usp=sharing`;

// rows : [id, nom, mime, taille]
const folders = {
  [ROOT_ID]: {
    title: "Campagne Été – Google Drive",
    rows: [
      ["fldVideos", "Vidéos", FOLDER_MIME],
      ["fldCTA", "CTA", FOLDER_MIME],
      ["fldBroll", "B-Roll", FOLDER_MIME],
      ["fldBriefs", "Briefs", FOLDER_MIME],
      ["fldLogo", "Logo", FOLDER_MIME],
      ["fldMusic", "Musique", FOLDER_MIME],
      ["fldVideos2", "Vidéos bis", FOLDER_MIME],
      ["imgRef", "ambiance.jpg", "image/jpeg", 50000],
      ["xlsx", "budget.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 12000],
    ],
  },
  fldVideos: { title: "Vidéos", rows: [["vid1", "interview-1.mp4", "video/mp4", 120000000]] },
  fldVideos2: { title: "Vidéos bis", rows: [["vid2", "interview-1.mp4", "video/mp4", 90000000]] },
  fldCTA: { title: "CTA", rows: [["cta1", "cta-fin.mp4", "video/mp4", 5000000]] },
  fldBroll: {
    title: "B-Roll",
    rows: [
      ["br1", "b-roll-plage.mov", "video/quicktime", 9000000],
      // pas de « b-roll » dans le nom : c'est le dossier qui donne le rôle
      ["br2", "drone-plage.mp4", "video/mp4", 7000000],
    ],
  },
  fldBriefs: {
    title: "Briefs",
    rows: [
      ["doc1", "brief-campagne.txt", "text/plain", 500],
      ["doc2", "consignes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 9000],
    ],
  },
  fldLogo: { title: "Logo", rows: [["logo1", "logo-principal.png", "image/png", 40000]] },
  fldMusic: { title: "Musique", rows: [["mus1", "musique-fond.mp3", "audio/mpeg", 3000000]] },
};

function ivdHtml(title, rows, parentId) {
  const arr = rows.map(([id, name, mime, size]) => [
    id,
    [parentId],
    name,
    mime,
    "opaque",
    "opaque",
    "opaque",
    "opaque",
    "opaque",
    "opaque",
    "opaque",
    "opaque",
    null,
    size ?? null,
  ]);
  const json = JSON.stringify([arr]).replace(/'/g, "\\x27");
  return `<!DOCTYPE html><html><head><title>${title}</title></head><body><script>window['_DRIVE_ivd']='${json}';</script></body></html>`;
}

function driveFetch(counter = { n: 0 }) {
  const fn = async (input) => {
    const url = String(input);
    counter.n++;
    const m = url.match(/drive\.google\.com\/drive\/folders\/([^/?#]+)/);
    if (m) {
      const folder = folders[decodeURIComponent(m[1])];
      if (!folder) return new Response("<title>Error 404 (Not Found)</title>", { status: 404 });
      return new Response(ivdHtml(folder.title, folder.rows, m[1]), { status: 200 });
    }
    if (url.startsWith("https://drive.usercontent.google.com/download")) {
      if (url.includes("id=doc1")) {
        return new Response("Brief été : CTA = cta-fin.mp4, B-roll = b-roll-plage.mov, ton = punchy.", {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      return new Response("PK-contenu-factice", { status: 200 });
    }
    if (url.startsWith("https://docs.google.com/document/d/")) {
      return new Response("Texte du Google Doc", { status: 200, headers: { "content-type": "text/plain" } });
    }
    throw new Error(`requête inattendue : ${url}`);
  };
  fn.counter = counter;
  return fn;
}

// ---------------------------------------------------------------------------
// 1. Liens Drive
// ---------------------------------------------------------------------------
await check("liens de dossier Drive reconnus (partage, mobile, open?id), liens vidéo exclus", () => {
  assert.equal(drive.parseDriveFolderId(LINK), ROOT_ID);
  assert.equal(drive.parseDriveFolderId(`https://drive.google.com/drive/u/0/folders/${ROOT_ID}`), ROOT_ID);
  assert.equal(drive.parseDriveFolderId(`https://drive.google.com/folderview?id=${ROOT_ID}`), ROOT_ID);
  assert.equal(drive.parseDriveFolderId("https://drive.google.com/drive/my-drive"), null);
  assert.equal(drive.parseDriveFolderId("https://www.youtube.com/watch?v=abc"), null);
  assert.equal(drive.parseDriveFolderId("https://docs.google.com/document/d/abc1234567890/edit"), null);
  assert.equal(drive.canonicalDriveUrl(ROOT_ID), `https://drive.google.com/drive/folders/${ROOT_ID}`);
  const urls = drive.extractDriveUrls(
    `Voici mon drive : ${LINK}. Et une vidéo https://youtu.be/xyz, puis ${LINK}`,
  );
  assert.deepEqual(urls, [LINK]);
});

await check("_DRIVE_ivd : échappements \\xNN décodés, dossiers et fichiers lus", () => {
  const html = ivdHtml("Mon dossier – Google Drive", [
    ["f1", "L'été & nous", FOLDER_MIME],
    ["v1", "clip 1.mp4", "video/mp4", 123456],
  ], ROOT_ID).replace(/\\x27/g, "\\x27");
  const rows = drive.parseDriveIvd(html);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "L'été & nous");
  assert.equal(rows[0].mime, FOLDER_MIME);
  assert.equal(rows[1].name, "clip 1.mp4");
  assert.equal(rows[1].size, 123456);
  assert.deepEqual(rows[1].parents, [ROOT_ID]);
  assert.equal(drive.parseDriveIvd("<html>rien</html>"), null);
});

await check("repli embeddedfolderview : liste HTML lue sans _DRIVE_ivd", async () => {
  const embedded = `
    <title>Dossier secours - Google Drive</title>
    <div class="flip-entry" id="entry-vidX"><a href="https://drive.google.com/file/d/vidX/view"><div class="flip-entry-title">video&amp;test.mp4</div></a></div>`;
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.includes("embeddedfolderview")) return new Response(embedded, { status: 200 });
    return new Response("<title>Dossier secours</title><body>sans données</body>", { status: 200 });
  };
  const scan = await drive.scanDriveFolder(`https://drive.google.com/drive/folders/${ROOT_ID}`, { fetchImpl });
  assert.equal(scan.name, "Dossier secours");
  assert.equal(scan.entries.length, 1);
  assert.equal(scan.entries[0].name, "video&test.mp4");
  assert.equal(scan.entries[0].role, "auto");
  assert.equal(scan.counts.mains, 1);
});

await check("dossier introuvable / non partagé : message clair en français", async () => {
  const notFound = async () => new Response("<title>Error 404 (Not Found)</title>", { status: 404 });
  await assert.rejects(() => drive.scanDriveFolder(LINK, { fetchImpl: notFound }), /inaccessible|introuvable/i);
  const offline = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(() => drive.scanDriveFolder(LINK, { fetchImpl: offline }), /injoignable/i);
  await assert.rejects(() => drive.scanDriveFolder("https://example.com/x"), /Lien Drive invalide/);
});

// ---------------------------------------------------------------------------
// 2. Scan complet + classement + briefs
// ---------------------------------------------------------------------------
let scan;
await check("scan complet : sous-dossiers parcourus, rôles CTA / B-roll / vidéo / brief / logo / musique", async () => {
  const fetchImpl = driveFetch();
  scan = await drive.scanDriveFolder(LINK, { fetchImpl });
  assert.equal(scan.name, "Campagne Été");
  assert.equal(scan.url, `https://drive.google.com/drive/folders/${ROOT_ID}`);
  assert.deepEqual(scan.counts, {
    files: 11,
    videos: 5,
    mains: 2,
    cta: 1,
    broll: 2,
    briefs: 2,
    logos: 1,
    music: 1,
    ignored: 2,
  });
  const byPath = new Map(scan.entries.map((e) => [e.path, e]));
  assert.equal(byPath.get("CTA/cta-fin.mp4").role, "cta");
  assert.equal(byPath.get("B-Roll/b-roll-plage.mov").role, "broll");
  assert.equal(byPath.get("B-Roll/drone-plage.mp4").role, "broll");
  assert.equal(byPath.get("Vidéos/interview-1.mp4").role, "auto");
  assert.equal(byPath.get("Vidéos/interview-1.mp4").folder, "raw");
  assert.equal(byPath.get("Vidéos/interview-1.mp4").exportName, "interview-1.mp4");
  // Deux « interview-1.mp4 » dans deux dossiers : pas d'écrasement.
  assert.equal(byPath.get("Vidéos bis/interview-1.mp4").exportName, "interview-1-2.mp4");
  assert.equal(byPath.get("Briefs/brief-campagne.txt").role, "brief");
  assert.equal(byPath.get("Briefs/brief-campagne.txt").folder, "refs");
  assert.equal(byPath.get("Logo/logo-principal.png").role, "logo");
  assert.equal(byPath.get("Logo/logo-principal.png").folder, "raw");
  assert.equal(byPath.get("Musique/musique-fond.mp3").role, "music");
  const xlsx = byPath.get("budget.xlsx");
  assert.equal(xlsx.importable, false);
  assert.match(xlsx.reason, /Format non pris en charge/);
  // Google Docs exportés en .txt, images non logo -> refs/
  assert.equal(drive.classifyDriveRole("", "brief.docx", "doc"), "brief");
  assert.equal(drive.classifyDriveRole("Ressources", "photo.jpg", "image"), "ref");
  assert.equal(drive.classifyDriveRole("Musiques 2/Musiques Edits", "edit.mp4", "video"), "music", "vidéo d'un dossier de musiques = musique, pas vidéo à clipper");
  assert.equal(drive.classifyDriveRole("1. Talks/Motivation", "talk.mov", "video"), "auto");
  assert.equal(drive.sanitizeDriveName("Mon Brief Été (final).PDF"), "mon-brief-ete-final.pdf");
  assert.match(drive.driveCountsLine(scan.counts), /2 vidéos à clipper · 1 CTA · 2 B-roll · 2 briefs · 1 logo · 1 musique/);
});

await check("lecture des briefs : texte réel extrait (txt), docx factice ignoré proprement", async () => {
  const fetchImpl = driveFetch();
  const withBriefs = await drive.scanDriveFolder(LINK, { fetchImpl });
  const texts = await drive.readDriveBriefTexts(withBriefs, 3, fetchImpl);
  assert.equal(texts.length, 1);
  assert.equal(texts[0].name, "brief-campagne.txt");
  assert.match(texts[0].text, /CTA = cta-fin\.mp4/);
  const summary = drive.summarizeDriveScan(withBriefs, texts);
  assert.equal(summary.counts.mains, 2);
  assert.equal(summary.briefTexts.length, 1);
  const brainText = drive.driveTextForBrain(summary);
  assert.match(brainText, /Dossier Drive « Campagne Été »/);
  assert.match(brainText, /CTA \(ajouté à la fin de chaque clip\) : CTA\/cta-fin\.mp4/);
  assert.match(brainText, /B-roll \(insérés en coupes pendant la voix/);
  assert.match(brainText, /\[brief-campagne\.txt\] Brief été/);
  assert.match(drive.driveTextForBrain(null, "Dossier Drive inaccessible."), /illisible : Dossier Drive inaccessible/);
});

await check("briefs : .txt / .md extraits, formats non extractibles renvoyés vides", async () => {
  const enc = new TextEncoder();
  assert.equal(await drive.extractBriefBytes("note.txt", enc.encode("  Ton punchy\r\n\r\n\r\nCTA en fin  ")), "Ton punchy\n\nCTA en fin");
  assert.equal(await drive.extractBriefBytes("note.md", enc.encode("# Titre\n\nContenu")), "# Titre\n\nContenu");
  assert.equal(await drive.extractBriefBytes("feuille.xlsx", enc.encode("abc")), "");
  const long = await drive.extractBriefBytes("long.txt", enc.encode("a".repeat(20000)));
  assert.equal(long.length, 12000);
});

await check("cache court : le dossier n'est pas relu à chaque message, « fresh » force la relecture", async () => {
  const kv = new Map();
  const env = {
    CHUNK_MB: "4",
    UPLOADS: {
      async get(k, type) {
        if (!kv.has(k)) return null;
        const v = kv.get(k);
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(k, v) {
        kv.set(k, String(v));
      },
      async delete(k) {
        kv.delete(k);
      },
    },
  };
  const fetchImpl = driveFetch();
  const first = await drive.scanDriveFolderCached(env, LINK, { readBriefs: true, fetchImpl });
  assert.ok(kv.has(`dscan/${ROOT_ID}/briefs`), "cache écrit");
  assert.equal(first.briefTexts.length, 1);
  const down = async () => {
    throw new Error("réseau coupé");
  };
  const cached = await drive.scanDriveFolderCached(env, LINK, { readBriefs: true, fetchImpl: down });
  assert.equal(cached.counts.mains, 2, "relu depuis le cache");
  await assert.rejects(() => drive.scanDriveFolderCached(env, LINK, { fresh: true, fetchImpl: down }), /injoignable/);
});

await check("scan : dossiers de ressources visités en dernier (vidéos principales trouvées malgré la limite)", async () => {
  const bigRoot = "1BigRootFolderId000001";
  const big = {
    [bigRoot]: {
      title: "Gros drive – Google Drive",
      rows: [
        ["fldRes", "⚙️ Ressources", FOLDER_MIME],
        ["fldMain", "1. Talks", FOLDER_MIME],
      ],
    },
    fldRes: {
      title: "Ressources",
      rows: [
        ["fldBr", "💰B-Rolls", FOLDER_MIME],
        ["fldMus", "Musiques", FOLDER_MIME],
      ],
    },
    fldBr: {
      title: "B-Rolls",
      rows: [
        ["br1", "plan-1.mp4", "video/mp4", 9000000],
        ["br2", "plan-2.mp4", "video/mp4", 9000000],
      ],
    },
    fldMus: { title: "Musiques", rows: [["mus1", "fond.mp3", "audio/mpeg", 3000000]] },
    fldMain: {
      title: "Talks",
      rows: [
        ["vid1", "talk-1.mp4", "video/mp4", 8000000],
        ["cta1", "CTA.mp4", "video/mp4", 5000000],
      ],
    },
  };
  const fetchImpl = async (input) => {
    const m = String(input).match(/drive\.google\.com\/drive\/folders\/([^/?#]+)/);
    if (m && big[m[1]]) return new Response(ivdHtml(big[m[1]].title, big[m[1]].rows, m[1]), { status: 200 });
    return new Response("<title>Error 404</title>", { status: 404 });
  };
  const limited = await drive.scanDriveFolder(`https://drive.google.com/drive/folders/${bigRoot}`, { fetchImpl, maxFiles: 2 });
  assert.equal(limited.entries.length, 2);
  assert.equal(limited.entries[0].name, "talk-1.mp4");
  assert.equal(limited.entries[0].role, "auto");
  assert.equal(limited.entries[1].role, "cta");
  assert.ok(limited.warnings.some((w) => /premiers fichiers/i.test(w)));
});

await check("import Drive : plafonds par rôle (4 vidéos, 2 CTA, 12 B-rolls, 3 briefs, 1 logo, 5 musiques), légers d'abord, doublons écartés", () => {
  const mk = (id, role, size, kind = "video", folder = "raw") => ({
    id,
    name: `${id}.${kind === "video" ? "mp4" : kind === "image" ? "jpg" : kind === "audio" ? "mp3" : "txt"}`,
    path: id,
    mime: "",
    size,
    kind,
    role,
    folder,
    exportName: `${id}.${kind === "video" ? "mp4" : kind === "image" ? "jpg" : kind === "audio" ? "mp3" : "txt"}`,
    importable: true,
  });
  const entries = [
    mk("a1", "auto", 30000000),
    mk("a2", "auto", 8000000),
    mk("a3", "auto", 9000000),
    mk("a4", "auto", 9000000),
    mk("a5", "auto", 10000000),
    // Copie exacte d'un talk (même nom d'origine et même taille) : écartée.
    { ...mk("a4copy", "auto", 9000000), name: "a4.mp4", exportName: "a4.mp4" },
    mk("b1", "broll", 5000000),
    // Copie d'un B-roll (même nom d'origine, taille différente) : écartée par son nom.
    { ...mk("b1copy", "broll", 5500000), name: "b1.mp4", exportName: "b1.mp4" },
    mk("b2", "broll", 3000000),
    mk("b3", "broll", 4000000),
    mk("b4", "broll", 6000000),
    mk("b5", "broll", 2000000),
    ...Array.from({ length: 8 }, (_, i) => mk(`b${i + 6}`, "broll", (i + 7) * 1000000)),
    mk("b2copy", "broll", 3000000),
    mk("c1", "cta", 44000000),
    mk("c2", "cta", 162000000),
    mk("c3", "cta", 200000000),
    mk("d1", "brief", 100, "doc", "refs"),
    mk("d2", "brief", 100, "doc", "refs"),
    mk("d3", "brief", 100, "doc", "refs"),
    mk("d4", "brief", 100, "doc", "refs"),
    mk("e1", "logo", 4000, "image"),
    mk("f1", "music", 1500000, "audio"),
    mk("f2", "music", 3000000, "audio"),
    mk("f3", "music", 1200000, "audio"),
    mk("f4", "music", 4000000, "audio"),
    mk("f5", "music", 5000000, "audio"),
    mk("f6", "music", 6000000, "audio"),
    // Copie d'une musique (même nom d'origine) : écartée.
    { ...mk("f1copy", "music", 1600000, "audio"), name: "f1.mp3", exportName: "f1.mp3" },
    mk("r1", "ref", 500000, "image", "refs"),
  ];
  const bigDrive = { url: LINK, folderId: ROOT_ID, name: "Grand", scannedAt: 0, entries, counts: {}, warnings: [] };
  const sel = driveImport.selectDriveImportEntries(bigDrive);
  const ids = sel.entries.map((e) => e.id).sort();
  // auto : a2(8), a3(9), a4(9,5), a5(10) — a1(30) écarté.
  // B-roll : les 12 tailles uniques les plus légères (b13 = 14 Mo écarté), la copie b2copy ignorée.
  // CTA : c1, c2 — c3 écarté. Musique : f3(1,2), f1(1,5), f2(3), f4(4), f5(5) — f6 écarté.
  assert.deepEqual(
    ids,
    [
      "a2", "a3", "a4", "a5",
      "b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8", "b9", "b10", "b11", "b12",
      "c1", "c2",
      "d1", "d2", "d3",
      "e1",
      "f1", "f2", "f3", "f4", "f5",
    ].sort(),
  );
  assert.equal(sel.entries.length, 4 + 12 + 2 + 3 + 1 + 5);
  assert.ok(!ids.includes("b2copy"), "doublon identique (même taille) non importé");
  assert.ok(!ids.includes("b1copy") && !ids.includes("f1copy"), "copies de même nom non importées");
  assert.ok(!ids.includes("a4copy"), "copie de talk non importée");
  assert.ok(ids.includes("a3") && ids.includes("a4"), "deux talks distincts de même taille restent candidats");
  // Un talk et un autre du même nom dans un autre dossier mais de taille différente restent distincts.
  const sameName = {
    ...scan,
    entries: [
      ...scan.entries.filter((e) => e.role !== "auto"),
      { ...mk("v1", "auto", 120000000), name: "interview-1.mp4", exportName: "interview-1.mp4" },
      { ...mk("v2", "auto", 90000000), name: "interview-1.mp4", exportName: "interview-1-2.mp4" },
    ],
  };
  assert.equal(driveImport.selectDriveImportEntries(sameName).entries.filter((e) => e.role === "auto").length, 2);
  assert.equal(sel.warnings.length, 1);
  assert.match(sel.warnings[0], /4 vidéos à clipper sur 5/);
  assert.match(sel.warnings[0], /12 B-roll sur 13/);
  assert.match(sel.warnings[0], /2 CTA sur 3/);
  assert.match(sel.warnings[0], /3 briefs sur 4/);
  assert.match(sel.warnings[0], /5 musiques sur 6/);
  // Petit dossier : tout est importé, aucun avertissement (les photos de référence restent exclues).
  const small = driveImport.selectDriveImportEntries(scan);
  assert.equal(small.entries.length, 9, "les deux interviews de même nom mais de tailles différentes restent importées");
  assert.equal(small.warnings.length, 0);
  assert.ok(small.entries.every((e) => e.role !== "ref"));
  // Pluriel des musiques.
  const manyMusic = {
    ...scan,
    entries: [
      ...scan.entries.filter((e) => e.role !== "music"),
      ...Array.from({ length: 6 }, (_, i) => ({
        ...scan.entries.find((e) => e.role === "music"),
        id: `mu${i}`,
        name: `m${i}.mp3`,
        exportName: `m${i}.mp3`,
        size: (i + 1) * 1000000,
      })),
    ],
  };
  const manySel = driveImport.selectDriveImportEntries(manyMusic);
  assert.match(manySel.warnings.join(" "), /5 musiques sur 6/);
});

await check("résumé pour le cerveau : échantillon par rôle (CTA, B-roll et briefs visibles avec beaucoup de vidéos)", () => {
  const auto = scan.entries.find((e) => e.role === "auto");
  const manyMains = Array.from({ length: 120 }, (_, i) => ({
    ...auto,
    id: `m${i}`,
    name: `talk-${i}.mp4`,
    path: `Vidéos/talk-${i}.mp4`,
    exportName: `talk-${i}.mp4`,
  }));
  const big = { ...scan, entries: [...manyMains, ...scan.entries.filter((e) => e.role === "cta" || e.role === "broll" || e.role === "brief")] };
  const summary = drive.summarizeDriveScan(big);
  assert.ok(summary.entries.length <= 80);
  assert.ok(summary.entries.filter((e) => e.role === "auto").length <= 10);
  assert.ok(summary.entries.some((e) => e.role === "cta"));
  assert.ok(summary.entries.some((e) => e.role === "broll"));
  assert.ok(summary.entries.some((e) => e.role === "brief"));
  const txt = drive.driveTextForBrain(summary);
  assert.match(txt, /CTA \(ajouté à la fin de chaque clip\)/);
  assert.match(txt, /B-roll \(insérés en coupes pendant la voix/);
});

// ---------------------------------------------------------------------------
// 3. Rôles & mixage côté moteur
// ---------------------------------------------------------------------------
await check("normalizeBrief : plusieurs musiques conservées pour la rotation entre clips", () => {
  const b = normalizeBrief({ music: "a.mp3", musics: ["a.mp3", "b.mp3", "../rep/c.mp3", "b.mp3"] });
  assert.equal(b.music, "a.mp3");
  assert.deepEqual(b.musics, ["a.mp3", "b.mp3", "c.mp3"]);
  assert.deepEqual(normalizeBrief({}).musics, []);
});

await check("normalizeBrief : rôles Drive conservés (valeurs invalides retirées) + lien Drive", () => {
  const b = normalizeBrief({
    mediaRoles: { "cta-fin.mp4": "cta", "drone.mp4": "broll", "x.mp4": "zzz", "logo.png": "logo", "musique.mp3": "music" },
    driveUrl: LINK,
  });
  assert.deepEqual(b.mediaRoles, { "cta-fin.mp4": "cta", "drone.mp4": "broll", "logo.png": "logo", "musique.mp3": "music" });
  assert.equal(b.driveUrl, LINK);
  assert.deepEqual(normalizeBrief({ mediaRoles: "nope", driveUrl: "javascript:alert(1)" }).mediaRoles, {});
  assert.equal(normalizeBrief({}).driveUrl, "");
});

await check("rôles des vidéos : Drive prioritaire, sinon nom du fichier, sinon auto", () => {
  assert.equal(roleFromFileName("CTA-outro.mp4"), "cta");
  assert.equal(roleFromFileName("call-to-action-v2.mp4"), "cta");
  assert.equal(roleFromFileName("b-roll-plage.mov"), "broll");
  assert.equal(roleFromFileName("Broll_01.mp4"), "broll");
  assert.equal(roleFromFileName("plan de coupe 3.mp4"), "broll");
  assert.equal(roleFromFileName("interview-1.mp4"), "auto");
  assert.equal(roleFromFileName("fractal.mp4"), "auto", "« cta » collé à d'autres lettres ne compte pas");
  assert.equal(resolveVideoRole("drone.mp4", { "drone.mp4": "broll" }), "broll");
  assert.equal(resolveVideoRole("cta.mp4", { "cta.mp4": "auto" }), "auto", "le rôle déclaré par le Drive prime sur le nom");
  assert.equal(resolveVideoRole("logo.png", { "logo.png": "logo" }), "asset");
  assert.equal(resolveVideoRole("edit.mp4", { "edit.mp4": "music" }), "asset", "musique vidéo : jamais clippée, sert de musique");
  assert.equal(resolveVideoRole("outro-interview.mp4", {}, false), "auto", "projet classique : le nom ne change pas le rôle");
  assert.equal(resolveVideoRole("insert-plateau.mov", {}, false), "auto");
  assert.equal(resolveVideoRole("outro-interview.mp4", {}, true), "cta", "fichier du Drive : le nom donne le rôle");
  assert.equal(resolveVideoRole("drone-plage.mp4", {}, true), "auto");
});

await check("CTA repéré dans la transcription : vidéo courte avec formulations d'appel à l'action", () => {
  assert.equal(looksLikeCtaText("Abonne-toi et clique sur le lien en bio !", 12, 10), true);
  assert.equal(looksLikeCtaText("Rejoins-moi sur Instagram, lien en bio, et abonne-toi.", 18, 40), true);
  assert.equal(looksLikeCtaText("Abonne-toi et clique sur le lien en bio.", 30, 10), false, "trop long pour un CTA");
  assert.equal(looksLikeCtaText("Voici comment j'ai gagné 10 000 euros en 30 jours.", 15, 45), false);
  assert.equal(looksLikeCtaText("Abonne-toi !", 8, 2), false, "un seul indice ne suffit pas");
  assert.equal(looksLikeCtaText("", 10, 0), false);
});

await check("fenêtres B-roll : 1 coupe (18 %) ou 2 coupes (≥ 26 s), rotation entre clips", () => {
  const files = [
    { path: "/tmp/b1.mp4", name: "b1.mp4", meta: { duration: 4 } },
    { path: "/tmp/b2.mp4", name: "b2.mp4", meta: { duration: 6 } },
  ];
  assert.deepEqual(buildBrollWindows(8, 0, files), [], "clip trop court");
  assert.deepEqual(buildBrollWindows(20, 0, []), [], "aucun B-roll");
  const one = buildBrollWindows(15, 0, files);
  assert.equal(one.length, 1);
  assert.equal(one[0].path, "/tmp/b1.mp4");
  assert.equal(one[0].len, 2.2);
  assert.ok(one[0].at > 2 && one[0].at < 3.5);
  assert.equal(one[0].offset, 0);
  const two = buildBrollWindows(30, 0, files);
  assert.equal(two.length, 2);
  assert.equal(two[0].path, "/tmp/b1.mp4");
  assert.equal(two[1].path, "/tmp/b2.mp4");
  assert.ok(two[0].at + two[0].len < two[1].at, "les coupes ne se chevauchent pas");
  assert.ok(two[1].offset > 0, "la 2ème coupe avance dans le B-roll");
  assert.ok(two[1].at + two[1].len <= 30);
  const rotated = buildBrollWindows(30, 1, files);
  assert.equal(rotated[0].path, "/tmp/b2.mp4");
  assert.equal(rotated[1].path, "/tmp/b1.mp4");
  // B-roll court : la coupe est raccourcie, jamais au-delà de sa durée.
  const short = buildBrollWindows(12, 0, [{ path: "/tmp/b3.mp4", name: "b3.mp4", meta: { duration: 1.1 } }]);
  assert.equal(short.length, 1);
  assert.ok(short[0].len <= 1.1);
  // B-roll sans piste audio ou 0,5 s : ignoré.
  assert.deepEqual(buildBrollWindows(12, 0, [{ path: "/tmp/b4.mp4", name: "b4.mp4", meta: { duration: 0.5 } }]), []);
  // Avec 4 B-rolls, les clips successifs prennent les suivants sans reprendre ceux du clip précédent.
  const pool4 = ["b1", "b2", "b3", "b4"].map((n) => ({ path: `/tmp/${n}.mp4`, name: `${n}.mp4`, meta: { duration: 4 } }));
  assert.deepEqual(buildBrollWindows(30, 0, pool4).map((w) => w.name), ["b1.mp4", "b2.mp4"]);
  assert.deepEqual(buildBrollWindows(30, 1, pool4).map((w) => w.name), ["b3.mp4", "b4.mp4"]);
  assert.deepEqual(buildBrollWindows(30, 2, pool4).map((w) => w.name), ["b1.mp4", "b2.mp4"]);
  // Clip court (1 coupe) après un clip long : il prend le B-roll suivant (b3), pas celui du clip précédent.
  assert.deepEqual(buildBrollWindows(20, 1, pool4).map((w) => w.name), ["b3.mp4"]);
});

await check("rotation CTA et musiques : un élément différent par clip, retour au début après le pool", () => {
  assert.equal(pickRotating([], 0), null);
  const ctas = ["cta1.mp4", "cta2.mp4"];
  assert.deepEqual([0, 1, 2, 3].map((i) => pickRotating(ctas, i)), ["cta1.mp4", "cta2.mp4", "cta1.mp4", "cta2.mp4"]);
  const musics = ["m1.mp3", "m2.mp3", "m3.mp3"];
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => pickRotating(musics, i)), ["m1.mp3", "m2.mp3", "m3.mp3", "m1.mp3", "m2.mp3"]);
});

// ---------------------------------------------------------------------------
// 4. Agent : lien Drive = source, jamais un lien vidéo
// ---------------------------------------------------------------------------
await check("agent : le lien Drive est retenu comme dossier, pas comme source vidéo", () => {
  const conv = buildAgentConversation(
    { message: `Voici mon drive : ${LINK} fais-moi des clips punchy`, hasFiles: false, auto: true },
    [],
  );
  assert.equal(conv.state.driveUrl, LINK);
  assert.equal(conv.state.sourceUrl, null);
  assert.equal(conv.action, "clarify", "il manque le style ou la plateforme : question, pas d'erreur");
  // Tour suivant : un lien Drive donné remplace l'ancien lien vidéo (et inversement).
  const followUp = buildAgentConversation(
    {
      message: `Finalement prends mon drive : ${LINK}`,
      state: { sourceUrl: "https://youtu.be/ancienne", request: "fais des clips de https://youtu.be/ancienne" },
      hasFiles: false,
      auto: true,
    },
    [],
  );
  assert.equal(followUp.state.driveUrl, LINK);
  assert.equal(followUp.state.sourceUrl, null, "le Drive remplace l'ancien lien vidéo");
  const switchBack = buildAgentConversation(
    {
      message: "Finalement prends plutôt https://youtu.be/nouvelle",
      state: { driveUrl: LINK, request: `mon drive ${LINK}` },
      hasFiles: false,
      auto: true,
    },
    [],
  );
  assert.equal(switchBack.state.sourceUrl, "https://youtu.be/nouvelle");
  assert.equal(switchBack.state.driveUrl, null, "un nouveau lien vidéo remplace le Drive");
});

function fakeEnv(extra = {}) {
  const kv = new Map();
  const rows = new Map();
  const prepare = (sql) => {
    let args = [];
    const stmt = {
      bind(...a) {
        args = a;
        return stmt;
      },
      async run() {
        const s = sql.replace(/\s+/g, " ").trim();
        if (/^INSERT INTO agent_memory/i.test(s)) {
          const [key, value, kind, _confidence, source, updated_at] = args;
          rows.set(key, { key, value, kind, source, updated_at });
        }
        return { success: true };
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
  return {
    DB: { prepare, async batch() { return []; } },
    UPLOADS: {
      async get(k, type) {
        if (!kv.has(k)) return null;
        return type === "json" ? JSON.parse(kv.get(k)) : kv.get(k);
      },
      async put(k, v) {
        kv.set(k, String(v));
      },
      async delete(k) {
        kv.delete(k);
      },
    },
    APP_NAME: "CLIP & GO",
    APP_URL: "http://127.0.0.1",
    GITHUB_REPO: "SuccessNFB/clip-and-go",
    CHUNK_MB: "4",
    MAX_SOURCE_MIN: "45",
    CLIPIO_RESEARCH_OFFLINE: "1",
    ...extra,
  };
}

const origFetch = globalThis.fetch;
try {
  await check("talks suivants : au-delà de 4, ordre du dossier, copies et talks déjà importés écartés, 4 par lot", () => {
    const mk = (id, name, size) => ({
      id, name, path: `Talks/${name}`, mime: "video/mp4", size, kind: "video", role: "auto", folder: "raw", exportName: name, importable: true,
    });
    const entries = [
      mk("t1", "talk-1.mp4", 1000),
      mk("t2", "talk-2.mp4", 2000),
      // Copie exacte de t1 (même nom + même taille) : écartée.
      mk("t1copy", "talk-1.mp4", 1000),
      mk("t3", "talk-3.mp4", 3000),
      mk("t4", "talk-4.mp4", 4000),
      mk("t5", "talk-5.mp4", 5000),
      mk("t6", "talk-6.mp4", 6000),
      mk("t7", "talk-7.mp4", 7000),
      mk("t8", "talk-8.mp4", 8000),
      { ...mk("cta1", "cta-fin.mp4", 900), role: "cta" },
    ];
    const d = { url: LINK, folderId: ROOT_ID, name: "Talks", scannedAt: 0, entries, counts: {}, warnings: [] };
    const first = driveImport.selectNextDriveTalks(d, ["t1", "t2", "t3", "t4"]);
    assert.deepEqual(first.entries.map((e) => e.id), ["t5", "t6", "t7", "t8"], "les 4 talks suivants, dans l'ordre du Drive (copie et CTA exclus)");
    assert.equal(first.remaining, 4);
    assert.equal(first.remainingAfter, 0);
    const ten = { ...d, entries: [...entries, mk("t9", "talk-9.mp4", 9000), mk("t10", "talk-10.mp4", 10000)] };
    const lot = driveImport.selectNextDriveTalks(ten, ["t1", "t2", "t3", "t4"]);
    assert.equal(lot.entries.length, 4);
    assert.equal(lot.remaining, 6);
    assert.equal(lot.remainingAfter, 2, "2 talks encore dans le Drive après le lot");
    const end = driveImport.selectNextDriveTalks(ten, ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
    assert.equal(end.entries.length, 0);
    assert.equal(end.remaining, 0);
  });

  await check("talks suivants : import réel via l'API (scan frais + fichiers Drive un par un au-delà des 4 premiers)", async () => {
    const mk = (id, name, size) => ({
      id, name, path: `Talks/${name}`, mime: "video/mp4", size, kind: "video", role: "auto", folder: "raw", exportName: name, importable: true,
    });
    const bigDrive = {
      url: LINK,
      folderId: ROOT_ID,
      name: "Talks",
      scannedAt: 0,
      entries: [
        mk("t1", "talk-1.mp4", 1000),
        mk("t2", "talk-2.mp4", 2000),
        mk("t3", "talk-3.mp4", 3000),
        mk("t4", "talk-4.mp4", 4000),
        mk("t5", "talk-5.mp4", 5000),
        mk("t6", "talk-6.mp4", 6000),
      ],
      counts: {},
      warnings: [],
    };
    const calls = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      const body = init.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });
      if (url === "/api/drive/scan") {
        assert.equal(body.fresh, true, "scan frais pour voir les nouveaux talks du Drive");
        return new Response(JSON.stringify({ drive: bigDrive }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (/\/drive\/import$/.test(url)) {
        return new Response(JSON.stringify({ done: true, fileId: body.fileId }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`requête inattendue : ${url}`);
    };
    const progress = [];
    const res = await driveImport.importNextDriveTalks("cmp_1", LINK, ["t1", "t2", "t3", "t4"], (p) => progress.push(p.message), 4);
    assert.equal(res.imported, 2, "les talks 5 et 6 sont importés dans la même campagne");
    assert.deepEqual(res.names, ["talk-5.mp4", "talk-6.mp4"]);
    assert.equal(res.remaining, 0);
    const imports = calls.filter((c) => /\/drive\/import$/.test(c.url)).map((c) => c.body.fileId);
    assert.deepEqual(imports, ["t5", "t6"], "les 4 premiers talks ne sont pas réimportés");
    // Tout est déjà importé : aucun appel d'import, message clair.
    calls.length = 0;
    const none = await driveImport.importNextDriveTalks("cmp_1", LINK, ["t1", "t2", "t3", "t4", "t5", "t6"], undefined, 4);
    assert.equal(none.imported, 0);
    assert.equal(calls.filter((c) => /\/drive\/import$/.test(c.url)).length, 0);
  });

  await check("chat : dossier Drive ouvert pour de vrai, briefs lus, proposition prête sans lien vidéo", async () => {
    const env = fakeEnv();
    globalThis.fetch = async (input) => {
      const url = String(input);
      const m = url.match(/drive\.google\.com\/drive\/folders\/([^/?#]+)/);
      if (m) {
        const folder = folders[decodeURIComponent(m[1])];
        return folder
          ? new Response(ivdHtml(folder.title, folder.rows, m[1]), { status: 200 })
          : new Response("<title>Error 404</title>", { status: 404 });
      }
      if (url.startsWith("https://drive.usercontent.google.com/download")) {
        if (url.includes("id=doc1")) {
          return new Response("Brief été : CTA = cta-fin.mp4, B-roll = b-roll-plage.mov, ton punchy.", {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }
        return new Response("PK-contenu-factice", { status: 200 });
      }
      throw new Error(`requête réseau inattendue : ${url}`);
    };
    const events = [];
    const res = await runAgentChat(
      env,
      {
        message: `Voici mon drive en entier : ${LINK} fais-moi des clips punchy pour TikTok`,
        // Ancien lien vidéo d'un tour précédent : le Drive le remplace, il n'est pas envoyé au rendu.
        state: { sourceUrl: "https://youtu.be/ancienne-video", request: "fais des clips de https://youtu.be/ancienne-video" },
        hasFiles: false,
        auto: true,
      },
      [],
    );
    assert.equal(res.proposal.driveUrl, `https://drive.google.com/drive/folders/${ROOT_ID}`);
    assert.equal(res.proposal.sourceUrl ?? null, null, "le lien Drive n'est jamais une source vidéo");
    assert.equal(res.proposal.ready, true);
    assert.equal(res.proposal.drive.counts.mains, 2);
    assert.equal(res.proposal.drive.counts.cta, 1);
    assert.equal(res.proposal.drive.counts.broll, 2);
    assert.equal(res.proposal.drive.briefTexts.length, 1);
    assert.match(res.proposal.drive.briefTexts[0].text, /CTA = cta-fin\.mp4/);
    assert.ok(res.drive && res.drive.counts.videos === 5, "résumé Drive renvoyé à l'interface");
    assert.match(res.reply, /Drive/);
  });

  await check("chat : dossier Drive sans vidéo principale → proposition non prête avec raison claire", async () => {
    const env = fakeEnv();
    const ctaOnly = {
      [ROOT_ID]: {
        title: "Que des bonus - Google Drive",
        rows: [
          ["fldCTA", "CTA", FOLDER_MIME],
          ["fldBroll", "B-Roll", FOLDER_MIME],
        ],
      },
      fldCTA: { title: "CTA", rows: [["cta1", "cta-fin.mp4", "video/mp4", 5000000]] },
      fldBroll: { title: "B-Roll", rows: [["br1", "b-roll.mp4", "video/mp4", 7000000]] },
    };
    globalThis.fetch = async (input) => {
      const m = String(input).match(/drive\.google\.com\/drive\/folders\/([^/?#]+)/);
      if (m && ctaOnly[m[1]]) {
        return new Response(ivdHtml(ctaOnly[m[1]].title, ctaOnly[m[1]].rows, m[1]), { status: 200 });
      }
      return new Response("<title>Error 404</title>", { status: 404 });
    };
    const res = await runAgentChat(
      env,
      { message: `Mon drive : ${LINK} fais des clips`, hasFiles: false, auto: true },
      [],
    );
    assert.equal(res.proposal.driveUrl, `https://drive.google.com/drive/folders/${ROOT_ID}`);
    assert.equal(res.proposal.ready, false);
    assert.match(res.proposal.missing || "", /CTA \/ B-roll|vidéo à clipper/);
    assert.ok(res.proposal.drive, "le dossier reste affiché (CTA et B-roll détectés)");
    assert.equal(res.proposal.drive.counts.mains, 0);
  });

  await check("chat : dossier Drive illisible → raison claire, pas de crash", async () => {
    const env = fakeEnv();
    globalThis.fetch = async () => new Response("<title>Error 404 (Not Found)</title>", { status: 404 });
    const res = await runAgentChat(
      env,
      { message: `Mon drive : ${LINK}`, hasFiles: false, auto: true },
      [],
    );
    assert.equal(res.proposal.ready, false);
    assert.match(res.proposal.missing || "", /inaccessible|introuvable/i);
    assert.equal(res.proposal.drive ?? null, null);
  });
} finally {
  globalThis.fetch = origFetch;
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

if (failures.length) {
  console.error(`\n${failures.length} test(s) en échec : ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nDrive : tous les tests passent.");
