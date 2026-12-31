// Vérifie le classement de la médiathèque : rôles Drive, types, captures, consignes, choix manuel.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dir = await mkdtemp(path.join(tmpdir(), "cg-media-"));
const outfile = path.join(dir, "media.mjs");
await build({
  entryPoints: [path.resolve("src/shared/mediaLibrary.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  logLevel: "error",
});
const {
  MEDIA_CATEGORIES,
  categorizeCampaignFiles,
  categorizeFile,
  driveDownloadUrl,
  driveFileId,
  driveThumbnailUrl,
  driveViewUrl,
  mediaCategoryLabel,
} = await import(pathToFileURL(outfile).href);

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

await rm(dir, { recursive: true, force: true });
console.log("Médiathèque : toutes les vérifications passent.");
