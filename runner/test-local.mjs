// Test local rapide du pipeline de rendu (sans Worker ni GitHub).
// Usage : node runner/test-local.mjs /tmp/cg-test/source.mp4 /tmp/cg-test/words.json [style] [engine] [workDir] [logo.png]
// engine : remotion (défaut, habillage 4K) | hyperframes | ffmpeg

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { probe, renderClip } from "./lib/render.mjs";

const source = process.argv[2] || "/tmp/cg-test/source.mp4";
const wordsFile = process.argv[3] || "/tmp/cg-test/words.json";
const style = process.argv[4] || "neon";
const engine = process.argv[5] || "remotion";
const workDir = process.argv[6] || "/tmp/cg-test/out";
const logoFile = process.argv[7] || "";
await mkdir(workDir, { recursive: true });
const logoDataUrl = logoFile
  ? `data:image/${logoFile.toLowerCase().endsWith(".png") ? "png" : "jpeg"};base64,${(await readFile(logoFile)).toString("base64")}`
  : null;

const meta = await probe(source);
const { words } = JSON.parse(await readFile(wordsFile, "utf8"));
const clip = {
  idx: 0,
  startSec: 20.2,
  endSec: 47.8,
  title: "3 clients en une semaine",
  hook: "3 CLIENTS EN UNE SEMAINE",
  words,
};
const t0 = Date.now();
const res = await renderClip({
  source,
  meta,
  clip,
  workDir,
  styleId: style,
  options: { captions: true, hook: true, progress: true, watermark: true },
  engine,
  quality: process.env.HYPERFRAMES_QUALITY || "looks",
  logoDataUrl,
  log: (m) => console.log("[render]", m),
});
console.log("RESULT", JSON.stringify(res), "in", ((Date.now() - t0) / 1000).toFixed(1) + "s");
