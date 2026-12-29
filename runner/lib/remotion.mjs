// Habillage motion design Remotion — rendu transparent 4K puis composition FFmpeg.
//
// 1. La composition « ClipOverlay » (runner/remotion/) dessine l'habillage seul :
//    titre cinétique, sous-titres, motifs de marque, filigrane, progression.
// 2. Remotion rend chaque image en PNG transparent (canal alpha) à 2160×3840
//    (scale 2 = qualité graphique 4K), puis FFmpeg la réduit en 1080×1920 (lanczos)
//    et la compose sur la vidéo de base : la vidéo source n'est jamais suréchantillonnée.
// 3. Le bundle Webpack est créé une seule fois par processus (réutilisé pour tous les clips).
//
// Variables : REMOTION_SCALE (défaut 2 → 2160×3840), REMOTION_CONCURRENCY (défaut auto).

import { existsSync, rmSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderFrames, selectComposition } from "@remotion/renderer";
import { run } from "./proc.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RUNNER_DIR = path.resolve(__dirname, "..");
export const REMOTION_ENTRY = path.join(RUNNER_DIR, "remotion", "index.tsx");
const PUBLIC_DIR = path.join(RUNNER_DIR, ".cache", "remotion-public");

let bundlePromise = null;
let bundleDir = null;

process.once("exit", () => {
  if (bundleDir) {
    try {
      rmSync(bundleDir, { recursive: true, force: true });
    } catch {}
  }
});

/** Facteur de suréchantillonnage de l'habillage (2 = 2160×3840, soit le 4K vertical). */
export function remotionScale() {
  const n = Number(process.env.REMOTION_SCALE || 2);
  return Number.isFinite(n) && n >= 1 && n <= 4 ? n : 2;
}

export function isRemotionAvailable() {
  return existsSync(path.join(RUNNER_DIR, "node_modules", "remotion")) && existsSync(path.join(RUNNER_DIR, "node_modules", "@remotion", "renderer"));
}

/** Prépare le dossier public du bundle : polices Anton et Inter (fichiers locaux, aucun réseau). */
async function ensurePublicDir() {
  await mkdir(PUBLIC_DIR, { recursive: true });
  const fonts = [
    ["@fontsource/anton/files/anton-latin-400-normal.woff2", "anton.woff2"],
    ["@fontsource/inter/files/inter-latin-600-normal.woff2", "inter-600.woff2"],
    ["@fontsource/inter/files/inter-latin-800-normal.woff2", "inter-800.woff2"],
    ["@fontsource/inter/files/inter-latin-900-normal.woff2", "inter-900.woff2"],
  ];
  for (const [src, dst] of fonts) {
    const dest = path.join(PUBLIC_DIR, dst);
    if (!existsSync(dest)) await copyFile(path.join(RUNNER_DIR, "node_modules", src), dest);
  }
  return PUBLIC_DIR;
}

/** Bundle Remotion (une seule fois par processus) : réutilisable pour tous les clips. */
export async function getRemotionBundle(log = () => {}) {
  if (!bundlePromise) {
    bundlePromise = (async () => {
      const publicDir = await ensurePublicDir();
      log("Remotion : préparation du bundle de la composition ClipOverlay…");
      const serveUrl = await bundle({
        entryPoint: REMOTION_ENTRY,
        publicDir,
        rootDir: RUNNER_DIR,
      });
      bundleDir = serveUrl;
      return serveUrl;
    })().catch((e) => {
      bundlePromise = null;
      throw e;
    });
  }
  return bundlePromise;
}

/**
 * Rend l'habillage Remotion et le compose sur la vidéo de base (audio de base conservé tel quel).
 * @param {object} opts
 * @param {string} opts.base  vidéo de base 1080×1920 (avec audio)
 * @param {string} opts.out   MP4 final
 * @param {number} opts.duration durée en secondes
 * @param {object} opts.props props de la composition ClipOverlay
 */
export async function renderOverlayWithRemotion({ base, out, duration, props, fps = 30, log = () => {}, scale = remotionScale() }) {
  const serveUrl = await getRemotionBundle(log);
  const framesDir = await mkdtemp(path.join(os.tmpdir(), "cg-remotion-frames-"));
  try {
    const inputProps = { ...props, duration, fps };
    const t0 = Date.now();
    const composition = await selectComposition({
      serveUrl,
      id: "ClipOverlay",
      inputProps,
      logLevel: "warn",
    });
    const total = Math.max(1, composition.durationInFrames);
    const conc = Number(process.env.REMOTION_CONCURRENCY || 0);
    let lastPct = -1;
    const rendered = await renderFrames({
      composition,
      serveUrl,
      inputProps,
      outputDir: framesDir,
      imageFormat: "png",
      scale,
      imageSequencePattern: "overlay-[frame].[ext]",
      concurrency: Number.isFinite(conc) && conc > 0 ? conc : null,
      logLevel: "warn",
      timeoutInMilliseconds: 120000,
      onFrameUpdate: (done) => {
        const pct = Math.floor((done / total) * 100);
        if (pct >= lastPct + 25) {
          lastPct = pct;
          log(`habillage Remotion 4K : ${Math.min(100, pct)} % (${done}/${total} images)`);
        }
      },
    });
    const tRender = Date.now();
    const files = (await readdir(framesDir)).filter((f) => f.endsWith(".png")).sort();
    if (!files.length) throw new Error("Remotion n'a produit aucune image d'habillage");
    const pad = String(Math.max(0, files.length - 1)).length;
    const pattern = path.join(framesDir, `overlay-%0${pad}d.png`);
    const dur = Math.max(0.2, Number(duration) || 1);
    const filter = "[1:v]scale=1080:1920:flags=lanczos[ov];[0:v][ov]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]";
    await run(
      "ffmpeg",
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        base,
        "-framerate",
        String(fps),
        "-start_number",
        "0",
        "-i",
        pattern,
        "-filter_complex",
        filter,
        "-map",
        "[v]",
        "-map",
        "0:a:0?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "copy",
        "-t",
        dur.toFixed(3),
        "-movflags",
        "+faststart",
        out,
      ],
      { timeoutMs: 15 * 60 * 1000 },
    );
    log(
      `habillage Remotion ${scale > 1 ? `${scale * 1080}×${scale * 1920} → 1080×1920` : "1080×1920"} : ${rendered.frameCount} images rendues en ${((tRender - t0) / 1000).toFixed(1)} s, composées en ${((Date.now() - tRender) / 1000).toFixed(1)} s (lanczos)`,
    );
    return { frames: rendered.frameCount, scale };
  } finally {
    await rm(framesDir, { recursive: true, force: true }).catch(() => {});
  }
}
