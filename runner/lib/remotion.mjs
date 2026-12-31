// Habillage motion design Remotion — rendu transparent 4K puis composition FFmpeg en 4K.
//
// 1. La composition « ClipOverlay » (runner/remotion/) dessine l'habillage seul :
//    titre cinétique, sous-titres, motifs de marque, filigrane, progression.
// 2. Remotion rend chaque image en PNG transparent (canal alpha) à 1080×1920 (scale 1)
//    ou 2160×3840 (scale 2), puis FFmpeg la compose sur la vidéo de base de même taille.
// 3. Le bundle Webpack est créé une seule fois par processus (réutilisé pour tous les clips).
//
// Variables : REMOTION_SCALE (défaut 1 → 1080×1920), REMOTION_CONCURRENCY (défaut 1).

import { existsSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { copyFile, link, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderFrames, renderMedia, selectComposition } from "@remotion/renderer";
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
  const n = Number(process.env.REMOTION_SCALE || 1);
  return Number.isFinite(n) && n >= 1 && n <= 4 ? Math.round(n) : 1;
}

/** Dimensions de sortie pour un facteur d'échelle donné (1 = 1080×1920, 2 = 2160×3840). */
export function outputSize(scale = remotionScale()) {
  const s = Math.max(1, Math.min(4, Math.round(Number(scale) || 1)));
  return { width: 1080 * s, height: 1920 * s, scale: s };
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
    ["@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff2", "bebas.woff2"],
    ["@fontsource/playfair-display/files/playfair-display-latin-800-normal.woff2", "playfair-800.woff2"],
    ["@fontsource/dm-serif-display/files/dm-serif-display-latin-400-normal.woff2", "dmserif.woff2"],
    ["@fontsource/caveat/files/caveat-latin-700-normal.woff2", "caveat-700.woff2"],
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
 * @param {string} opts.base  vidéo de base 2160×3840 (avec audio)
 * @param {string} opts.out   MP4 final
 * @param {number} opts.duration durée en secondes
 * @param {object} opts.props props de la composition ClipOverlay
 */
function remotionConcurrency() {
  const conc = Number(process.env.REMOTION_CONCURRENCY || 0);
  return Number.isFinite(conc) && conc > 0 ? Math.round(conc) : null;
}

/**
 * Rendu complet en UN passage : la vidéo de base (avec audio, CTA et mixage) est lue par
 * <OffthreadVideo> sous l'habillage, puis encodée directement en H.264/AAC. Plus de milliers
 * de PNG transparents sur disque ni de second encodage FFmpeg : même qualité 1080×1920.
 */
async function renderSinglePass({ serveUrl, base, out, duration, props, fps, log, scale }) {
  const jobId = randomUUID();
  const jobDir = path.join(bundleDir, "public", "jobs", jobId);
  await mkdir(jobDir, { recursive: true });
  const jobFile = path.join(jobDir, "base.mp4");
  const t0 = Date.now();
  try {
    try {
      await link(base, jobFile);
    } catch {
      await copyFile(base, jobFile);
    }
    const inputProps = { ...props, duration, fps, baseVideo: `jobs/${jobId}/base.mp4` };
    const composition = await selectComposition({
      serveUrl,
      id: "ClipFull",
      inputProps,
      logLevel: "warn",
    });
    const total = Math.max(1, composition.durationInFrames);
    let lastPct = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      outputLocation: out,
      inputProps,
      imageFormat: "jpeg",
      jpegQuality: 96,
      scale,
      crf: 18,
      x264Preset: "veryfast",
      pixelFormat: "yuv420p",
      audioCodec: "aac",
      audioBitrate: "192k",
      concurrency: remotionConcurrency(),
      logLevel: "warn",
      timeoutInMilliseconds: 120000,
      onProgress: ({ renderedFrames }) => {
        const pct = Math.floor((Math.min(total, Number(renderedFrames) || 0) / total) * 100);
        if (pct >= lastPct + 25) {
          lastPct = pct;
          log(`habillage Remotion ${outputSize(scale).width}×${outputSize(scale).height} : ${Math.min(100, pct)} % (${renderedFrames}/${total} images)`);
        }
      },
    });
    const { width: outW, height: outH } = outputSize(scale);
    log(`habillage Remotion ${outW}×${outH} : rendu complet en un passage en ${((Date.now() - t0) / 1000).toFixed(1)} s (${total} images, H.264/AAC)`);
    return { frames: total, scale, singlePass: true };
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function renderOverlayWithRemotion({ base, out, duration, props, fps = 30, log = () => {}, scale = remotionScale() }) {
  const serveUrl = await getRemotionBundle(log);
  if (process.env.REMOTION_SINGLE_PASS !== "0") {
    try {
      return await renderSinglePass({ serveUrl, base, out, duration, props, fps, log, scale });
    } catch (e) {
      log(`Remotion en un passage indisponible, repli transparent : ${String(e?.message || e).slice(0, 220)}`);
      await rm(out, { force: true }).catch(() => {});
    }
  }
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
    let lastPct = -1;
    const rendered = await renderFrames({
      composition,
      serveUrl,
      inputProps,
      outputDir: framesDir,
      imageFormat: "png",
      scale,
      imageSequencePattern: "overlay-[frame].[ext]",
      concurrency: remotionConcurrency(),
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
    const { width: outW, height: outH } = outputSize(scale);
    const filter = `[1:v]scale=${outW}:${outH}:flags=lanczos[ov];[0:v][ov]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]`;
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
      { timeoutMs: 20 * 60 * 1000 },
    );
    log(
      `habillage Remotion ${outW}×${outH} : ${rendered.frameCount} images rendues en ${((tRender - t0) / 1000).toFixed(1)} s, composées en ${((Date.now() - tRender) / 1000).toFixed(1)} s`,
    );
    return { frames: rendered.frameCount, scale };
  } finally {
    await rm(framesDir, { recursive: true, force: true }).catch(() => {});
  }
}
