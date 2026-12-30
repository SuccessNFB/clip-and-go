// Vérification de l'extraction des briefs en fichiers (DOCX, .txt/.md, PDF et règles communes).
// Lancement : npm run test:briefs
// Le PDF est lu côté serveur (pdf.js) : ici on vérifie l'envoi par morceaux à l'API, les
// messages d'erreur et le nettoyage ; le parseur DOCX (fflate), les limites 3 500 / 6 000
// caractères, les doublons et la gestion d'erreur sont testés avec le même module.
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";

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

const pdfjsExternal = {
  name: "pdfjs-external",
  setup(b) {
    b.onResolve({ filter: /^pdfjs-dist/ }, (a) => ({ path: a.path, external: true }));
  },
};
const dir = await mkdtemp(path.join(tmpdir(), "cg-briefs-"));
const outfile = path.join(dir, "files.mjs");
await build({
  entryPoints: [path.resolve("src/lib/files.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "error",
  plugins: [pdfjsExternal],
});
const mod = await import(pathToFileURL(outfile).href);

function makeDocx(paragraphs, name = "brief-test.docx") {
  const body = paragraphs
    .map((p) => (p.startsWith("<w:p") ? p : `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`))
    .join("");
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
  const zip = zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types/>'),
    "word/document.xml": strToU8(xml),
  });
  return new File([zip], name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

try {
  await check("extensions prises en charge : txt, md, markdown, pdf, docx (pas doc, rtf, odt, image)", () => {
    for (const n of ["brief.txt", "brief.MD", "notes.markdown", "brief.pdf", "brief.docx"]) {
      assert.equal(mod.isBriefTextExtractable(n), true, n);
    }
    for (const n of ["brief.doc", "brief.rtf", "brief.odt", "logo.png", "video.mp4"]) {
      assert.equal(mod.isBriefTextExtractable(n), false, n);
    }
  });

  await check("DOCX : paragraphes, accents, entités XML et tabulation extraits", async () => {
    const docx = makeDocx([
      "Brief client DOCX : vendre la formation",
      "Ton direct &amp; concret, sans promesse de gain facile.",
      "<w:p><w:r><w:t>Point clé</w:t><w:tab/><w:t>couper les silences</w:t></w:r></w:p>",
      "Dernière ligne : appel à l&#39;action.",
    ]);
    const text = await mod.extractDocxText(docx);
    assert.equal(
      text,
      "Brief client DOCX : vendre la formation\nTon direct & concret, sans promesse de gain facile.\nPoint clé couper les silences\nDernière ligne : appel à l'action.",
    );
    const block = await mod.addBriefFilesToNotes("Consignes existantes.", [{ file: docx }]);
    assert.equal(block.added, 1);
    assert.ok(block.notes.startsWith("Consignes existantes.\n\nBrief joint (brief-test.docx) :\n"));
    assert.ok(block.notes.includes("Ton direct & concret"));
  });

  await check("fichiers .txt et .md lus, fichiers non gérés ignorés", async () => {
    const txt = new File(["Ligne 1\r\nLigne 2"], "brief.txt", { type: "text/plain" });
    assert.equal(await mod.extractBriefText(txt), "Ligne 1\nLigne 2");
    const md = new File(["# Titre\n\n- point"], "brief.md");
    assert.equal(await mod.extractBriefText(md), "# Titre\n\n- point");
    const png = new File([new Uint8Array([1, 2, 3])], "logo.png");
    assert.equal(await mod.extractBriefText(png), "");
    const res = await mod.addBriefFilesToNotes("Base", [{ file: png }]);
    assert.equal(res.added, 0);
    assert.equal(res.notes, "Base");
  });

  await check("PDF : texte extrait côté serveur, envoi par morceaux sous la limite Vercel", async () => {
    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const body = init.body;
      calls.push({
        url: String(url),
        method: init.method || "GET",
        size: body && typeof body.size === "number" ? body.size : 0,
        auth: Boolean(init.credentials === "same-origin"),
      });
      if (String(url).endsWith("/api/briefs/pdf/complete")) {
        return new Response(JSON.stringify({ text: "Brief PDF : vendre la formation" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
      const bytes = new Uint8Array(7 * 1024 * 1024);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
      const pdf = new File([bytes], "brief.pdf", { type: "application/pdf" });
      const text = await mod.extractBriefText(pdf);
      assert.equal(text, "Brief PDF : vendre la formation");
      const puts = calls.filter((c) => c.method === "PUT");
      assert.equal(puts.length, 3, "7 Mo découpés en 3 morceaux");
      for (const p of puts) {
        assert.ok(p.size > 0 && p.size <= 3 * 1024 * 1024, "morceau sous la limite de requête Vercel");
        assert.match(p.url, /\/api\/briefs\/pdf\/[a-f0-9]{24}\/chunks\/\d+$/);
      }
      const done = calls.find((c) => c.method === "POST");
      assert.ok(done && done.url.endsWith("/api/briefs/pdf/complete"));
      assert.ok(calls.every((c) => c.auth), "envoi avec le cookie de session");
      const notes = await mod.addBriefFilesToNotes("Base", [{ file: pdf }]);
      assert.equal(notes.added, 1);
      assert.ok(notes.notes.includes("Brief joint (brief.pdf) :\nBrief PDF : vendre la formation"));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await check("PDF : refus immédiat au-delà de 25 Mo, sans aucun envoi", async () => {
    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      calls.push(String(url));
      return new Response("{}", { status: 200 });
    };
    try {
      const big = new File([new Uint8Array(4)], "enorme.pdf");
      Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
      await assert.rejects(() => mod.extractBriefText(big), /PDF trop lourd \(25 Mo maximum\)/);
      assert.equal(calls.length, 0, "aucune requête pour un PDF trop lourd");
      const errors = [];
      const res = await mod.addBriefFilesToNotes("Base", [{ file: big }], (label, err) => errors.push(`${label}: ${err.message}`));
      assert.equal(res.added, 0);
      assert.deepEqual(errors, ["enorme.pdf: PDF trop lourd (25 Mo maximum)"]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await check("PDF : erreur du serveur remontée et morceaux nettoyés", async () => {
    const calls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || "GET" });
      if (String(url).endsWith("/api/briefs/pdf/complete")) {
        return new Response(JSON.stringify({ error: "PDF protégé par mot de passe" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
      const pdf = new File([new Uint8Array(1024)], "brief.pdf");
      await assert.rejects(() => mod.extractBriefText(pdf), /PDF protégé par mot de passe/);
      const cleanup = calls.find((c) => c.method === "DELETE");
      assert.ok(cleanup, "morceaux supprimés après un échec");
      assert.match(cleanup.url, /\/api\/briefs\/pdf\/[a-f0-9]{24}\?count=1$/);
      const errors = [];
      const res = await mod.addBriefFilesToNotes("Base", [{ file: pdf }], (label, err) => errors.push(`${label}: ${err.message}`));
      assert.equal(res.added, 0);
      assert.equal(res.notes, "Base");
      assert.deepEqual(errors, ["brief.pdf: PDF protégé par mot de passe"]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await check("pas de doublon quand le même brief est relu", async () => {
    const docx = makeDocx(["Contenu unique à ne pas dupliquer."]);
    const first = await mod.addBriefFilesToNotes("Base", [{ file: docx }]);
    const second = await mod.addBriefFilesToNotes(first.notes, [{ file: docx }]);
    assert.equal(first.added, 1);
    assert.equal(second.added, 0);
    assert.equal(second.notes, first.notes);
  });

  await check("brief supprimé : son texte est retiré des consignes, les autres restent", async () => {
    const a = new File(["Contenu A"], "a.txt", { type: "text/plain" });
    const b = new File(["Contenu B"], "b.md");
    const both = await mod.addBriefFilesToNotes("Consignes existantes.", [{ file: a }, { file: b }]);
    const cleaned = mod.removeBriefTextBlock(both.notes, "a.txt");
    assert.equal(cleaned.removed, true);
    assert.ok(!cleaned.notes.includes("Brief joint (a.txt)"));
    assert.ok(!cleaned.notes.includes("Contenu A"));
    assert.ok(cleaned.notes.startsWith("Consignes existantes.\n\nBrief joint (b.md) :\nContenu B"));
    assert.equal(mod.removeBriefTextBlock(cleaned.notes, "absent.pdf").removed, false);
  });

  await check("brief remplacé : même nom met à jour le bloc sans l'empiler", async () => {
    const v1 = new File(["Version 1"], "brief.txt", { type: "text/plain" });
    const v2 = new File(["Version 2"], "brief.txt", { type: "text/plain" });
    const first = await mod.addBriefFilesToNotes("", [{ file: v1 }]);
    const second = await mod.addBriefFilesToNotes(first.notes, [{ file: v2 }]);
    assert.equal(second.added, 1);
    assert.ok(second.notes.includes("Version 2"));
    assert.ok(!second.notes.includes("Version 1"));
    assert.equal(second.notes.split("Brief joint (brief.txt) :").length - 1, 1);
    const third = await mod.addBriefFilesToNotes(second.notes, [{ file: v2 }]);
    assert.equal(third.added, 0);
    assert.equal(third.notes, second.notes);
  });

  await check("limites : 3 500 caractères par brief et 6 000 au total", async () => {
    const long = makeDocx(["A".repeat(5000)], "long.docx");
    const res = await mod.addBriefFilesToNotes("", [{ file: long }]);
    assert.equal(res.added, 1);
    assert.ok(res.notes.length < 3600, `attendu ≤ 3 600, reçu ${res.notes.length}`);
    assert.ok(res.notes.length <= mod.BRIEF_NOTES_MAX);
    const base = "B".repeat(5900);
    const res2 = await mod.addBriefFilesToNotes(base, [{ file: makeDocx(["Texte ajouté."]) }]);
    assert.ok(res2.notes.length <= mod.BRIEF_NOTES_MAX);
  });

  await check("erreurs : DOCX corrompu signalé, fichier valide suivant quand même traité", async () => {
    const bad = new File([new Uint8Array([1, 2, 3, 4])], "corrompu.docx");
    await assert.rejects(() => mod.extractDocxText(bad), /DOCX illisible/);
    const errors = [];
    const good = makeDocx(["Brief valide."], "valide.docx");
    const res = await mod.addBriefFilesToNotes(
      "",
      [{ file: bad }, { file: good }],
      (label, err) => errors.push(`${label}:${err.message}`),
    );
    assert.equal(res.added, 1);
    assert.ok(res.notes.includes("Brief valide."));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^corrompu\.docx:DOCX illisible/);
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} vérification(s) en échec : ${failures.join(" ; ")}`);
  process.exit(1);
}
console.log("\nExtraction des briefs en fichiers : toutes les vérifications passent.");
