// Vérifie le classement de la médiathèque : rôles Drive, types, captures, consignes, choix manuel.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dir = await mkdtemp(path.join(tmpdir(), "cg-media-"));
const outfile = path.join(dir, "mediaLibrary.mjs");
const inspectOut = path.join(dir, "imageInspect.mjs");
for (const [entryPoints, out] of [
  [[path.resolve("src/shared/mediaLibrary.ts")], outfile],
  [[path.resolve("src/shared/imageInspect.ts")], inspectOut],
]) {
  await build({ entryPoints, bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error" });
}
const {
  MEDIA_CATEGORIES,
  categorizeCampaignFiles,
  categorizeFile,
  driveDownloadUrl,
  driveFileId,
  driveThumbnailUrl,
  driveViewUrl,
  mediaCategoryLabel,
} = await import(pathToFileURL(path.join(dir, "mediaLibrary.mjs")).href);
const { classifyImageText, isGenericImageName, shouldInspectImageName } = await import(pathToFileURL(inspectOut).href);

function file(name, kind, folder, extra = {}) {
  return { id: `cf_${name}`, campaignId: "cmp_test", folder, name, path: `drive:${"a".repeat(20)}`, kind, size: 1000, storage: "drive", chunkCount: 0, status: "ready", createdAt: 0, updatedAt: 0, ...extra };
}

const brief = {
  mediaRoles: {
    "talk-1.mp4": "auto",
    "b-roll-1.mp4": "broll",
    "outro-cta.mp4": "cta",
    "musique-1.mp3": "music",
  },
  fileCategories: { "photo-libre.jpg": "consignes" },
};

const files = [
  file("talk-1.mp4", "video", "raw"),
  file("b-roll-1.mp4", "video", "raw"),
  file("outro-cta.mp4", "video", "raw"),
  file("musique-1.mp3", "audio", "raw"),
  file("mon-logo.png", "image", "raw"),
  file("pdf-brief.pdf", "file", "refs"),
  file("consignes-campagne.txt", "file", "refs"),
  file("capture-d-ecran-2025.png", "image", "refs"),
  file("img-2456.heic", "file", "refs"),
  file("photo-libre.jpg", "image", "refs"),
  file("inconnu.bin", "file", "refs"),
];

const { categories, counts, total } = categorizeCampaignFiles(files, brief);
assert.equal(total, files.length);
assert.equal(counts.talks, 1);
assert.equal(counts.broll, 1);
assert.equal(counts.cta, 1);
assert.equal(counts.music, 1);
assert.equal(counts.logo, 1);
assert.equal(counts.consignes, 4, "pdf, txt, capture et photo reclassée à la main");
assert.equal(counts.photos, 1, "photo HEIC du téléphone");
assert.equal(counts.other, 1);
assert.equal(categories.consignes.some((f) => f.name === "capture-d-ecran-2025.png"), true);
assert.equal(categories.photos.some((f) => f.name === "img-2456.heic"), true);
assert.equal(categories.consignes.some((f) => f.name === "photo-libre.jpg"), true, "le choix manuel passe avant les règles");
assert.equal(categories.talks[0].name, "talk-1.mp4");

const byName = { broll: "b-roll-1.mp4", cta: "outro-cta.mp4", music: "musique-1.mp3" };
assert.equal(categorizeFile(files[0], { mediaRoles: { "talk-1.mp4": "broll" } }), "broll");
assert.equal(categorizeFile(file("cta-end.mp4", "video", "raw"), {}), "cta");
assert.equal(categorizeFile(file("broll-plans.mp4", "video", "raw"), {}), "broll");
assert.equal(categorizeFile(file("note.txt", "file", "raw"), {}), "consignes");
assert.equal(categorizeFile(file("sans-role.mov", "video", "raw"), {}), "talks");
assert.equal(categorizeFile(file("session-music-broll.mp4", "video", "raw"), { mediaRoles: { "session-music-broll.mp4": "auto" } }), "talks", "un talk déclaré auto reste un talk même si son nom contient music ou broll");
assert.equal(MEDIA_CATEGORIES.length, 8);
assert.equal(MEDIA_CATEGORIES.every((c) => c.id && c.label && c.hint && c.icon), true);
assert.match(driveThumbnailUrl({ path: "drive:1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i" }), /^https:\/\/drive\.google\.com\/thumbnail\?id=1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i&sz=w480$/);
assert.equal(driveThumbnailUrl({ path: "raw/x.png" }), "");
assert.equal(driveFileId({ path: "drive:1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i" }), "1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i");
assert.match(driveViewUrl({ path: "drive:1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i" }), /^https:\/\/drive\.google\.com\/file\/d\/1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i\/view$/);
assert.match(driveDownloadUrl({ path: "drive:1071i4st1ryQmBKS80bqRLYhMZ2tPVJ3i" }), /export=download&confirm=t$/);
assert.equal(mediaCategoryLabel("consignes"), "Consignes & captures");

// Images aux noms génériques (uuid Drive) : OCR classe les captures et notes dans Consignes.
const uuidName = "4f1c2a9e-7b3d-4e8a-9c21-6d5f8a0b1c2d.png";
assert.equal(isGenericImageName(uuidName), true);
assert.equal(isGenericImageName("4F1C2A9E7B3D4E8A9C216D5F8A0B1C2D.jpg"), true);
assert.equal(isGenericImageName("capture-consignes.png"), false);
assert.equal(isGenericImageName("logo.png"), false);
assert.equal(shouldInspectImageName({ name: uuidName, kind: "image" }), true);
assert.equal(shouldInspectImageName({ name: uuidName, kind: "video" }), false);
assert.equal(categorizeFile(file(uuidName, "image", "refs"), {}), "photos", "sans OCR, une image uuid reste dans Photos");
const noteOcr = "Consigne campagne : ne pas dépasser 30 secondes.\nTitre court, ton direct.\nÉviter les citations et les hashtags génériques.";
assert.equal(classifyImageText(noteOcr), "consignes", "une note écrite est classée dans Consignes");
assert.equal(classifyImageText("Rappel : publier le clip mardi à 18 h sur TikTok et Instagram avec le CTA de fin."), "consignes");
assert.equal(classifyImageText(""), null);
assert.equal(classifyImageText("IMG 2048"), null, "bruit OCR trop court : pas une consigne");
assert.equal(classifyImageText("Soleil couchant sur la plage, ciel orange et mer calme"), null, "photo sans vocabulaire de consigne ni texte dense");
assert.equal(categorizeFile(file(uuidName, "image", "refs"), { fileCategories: { [uuidName]: "consignes" } }), "consignes", "le classement OCR est persisté dans le brief");

await rm(dir, { recursive: true, force: true });
console.log("Médiathèque : toutes les vérifications passent.");
