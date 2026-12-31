// Analyse légère et locale des médias avant usage (aucun réseau, aucun modèle externe).
// - vidéo : durée, résolution, audio, luminosité, saturation, mouvement, couleur dominante,
//   détection de média noir/vide et niveau sonore ;
// - audio : durée, niveau RMS, loudness, brillance (taux de passages par zéro), énergie.
// Ces mesures servent à écarter les médias inutilisables et à choisir les B-rolls et
// musiques les plus adaptés au clip.

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { run } from "./render.mjs";

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const round3 = (x) => Math.round(x * 1000) / 1000;
const slug = (s) => String(s || "asset").replace(/[^a-z0-9]+/gi, "-").slice(0, 40).toLowerCase();

async function readProbe(file) {
  const res = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], {
    allowFail: true,
    timeoutMs: 20000,
  });
  if (res.code !== 0) return null;
  try {
    const data = JSON.parse(res.stdout || "{}");
    const v = (data.streams || []).find((s) => s.codec_type === "video");
    const a = (data.streams || []).find((s) => s.codec_type === "audio");
    return {
      duration: Number(data.format?.duration || v?.duration || a?.duration || 0),
      width: Number(v?.width || 0),
      height: Number(v?.height || 0),
      hasAudio: Boolean(a),
    };
  } catch {
    return null;
  }
}

async function meanVolumeDb(file, seconds = 8) {
  const res = await run(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-t", String(seconds), "-i", file, "-vn", "-af", "volumedetect", "-f", "null", "-"],
    { allowFail: true, timeoutMs: 20000 },
  );
  const text = `${res.stderr || ""}`;
  const m = text.match(/mean_volume:\s*(-?[0-9.]+)\s*dB/i);
  return m ? Number(m[1]) : null;
}

/** Analyse visuelle et sonore d'une vidéo (B-roll, CTA) avant de l'utiliser dans un clip. */
export async function analyzeVideoMedia({ file, meta = null, workDir, name = "" } = {}) {
  if (!file) return null;
  const st = await stat(file).catch(() => null);
  if (!st || st.size < 512) return { playable: false, reason: "fichier vide" };
  const probed = meta?.width && meta?.height && Number(meta?.duration) > 0 ? meta : await readProbe(file);
  if (!probed || !(Number(probed.duration) > 0)) return { playable: false, reason: "média illisible" };
  const duration = Number(probed.duration) || 0;
  const sampleSec = Math.max(0.5, Math.min(14, duration));
  const W = 24;
  const H = 32;
  const FPS = 2;
  const rawFile = path.join(workDir, `analysis-v-${slug(name || path.basename(file))}.raw`);
  let frames = 0;
  let brightness = 0.4;
  let saturation = 0.35;
  let motion = 0;
  let accent = "#b8875a";
  let blank = false;
  try {
    const res = await run(
      "ffmpeg",
      [
        "-y", "-hide_banner", "-loglevel", "error", "-t", String(sampleSec), "-i", file,
        "-vf", `fps=${FPS},scale=${W}:${H},format=rgb24`, "-frames:v", "28", "-f", "rawvideo", rawFile,
      ],
      { allowFail: true, timeoutMs: 30000 },
    );
    if (res.code === 0) {
      const buf = await readFile(rawFile).catch(() => null);
      const frameSize = W * H * 3;
      if (buf && buf.length >= frameSize) {
        frames = Math.min(28, Math.floor(buf.length / frameSize));
        let sumLum = 0;
        let sumSat = 0;
        let sumDiff = 0;
        const buckets = Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, w: 0 }));
        for (let f = 0; f < frames; f++) {
          const off = f * frameSize;
          const prevOff = f > 0 ? (f - 1) * frameSize : -1;
          for (let i = 0; i < W * H; i++) {
            const r = buf[off + i * 3];
            const g = buf[off + i * 3 + 1];
            const b = buf[off + i * 3 + 2];
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            const sat = max === 0 ? 0 : (max - min) / max;
            sumLum += lum;
            sumSat += sat;
            if (prevOff >= 0) {
              sumDiff += (Math.abs(r - buf[prevOff + i * 3]) + Math.abs(g - buf[prevOff + i * 3 + 1]) + Math.abs(b - buf[prevOff + i * 3 + 2])) / (3 * 255);
            }
            if (sat > 0.22 && lum > 0.12 && lum < 0.95) {
              const h = rgbHue(r, g, b);
              const k = Math.min(11, Math.floor(h / 30));
              buckets[k].r += r;
              buckets[k].g += g;
              buckets[k].b += b;
              buckets[k].w += sat;
            }
          }
        }
        const n = frames * W * H;
        brightness = clamp01(sumLum / Math.max(1, n));
        saturation = clamp01(sumSat / Math.max(1, n));
        motion = clamp01((sumDiff / Math.max(1, (frames - 1) * W * H)) * 3.4);
        const best = buckets.slice().sort((a, b) => b.w - a.w)[0];
        if (best && best.w > 0) {
          accent = `#${[best.r, best.g, best.b]
            .map((v) => Math.max(0, Math.min(255, Math.round(v / best.w))).toString(16).padStart(2, "0"))
            .join("")}`;
        }
        blank = brightness < 0.035 || saturation < 0.015;
      }
    }
  } catch {
    // Analyse visuelle incomplète : le probe suffit pour décider.
  } finally {
    await import("node:fs/promises").then((m) => m.rm(rawFile, { force: true })).catch(() => {});
  }
  const volumeDb = probed.hasAudio ? await meanVolumeDb(file, 8).catch(() => null) : null;
  const brightLabel = brightness < 0.2 ? "sombre" : brightness > 0.7 ? "claire" : "équilibrée";
  const motionLabel = motion > 0.5 ? "dynamique" : motion > 0.2 ? "animée" : "posée";
  return {
    kind: "video",
    playable: true,
    name: name || path.basename(file),
    durationSec: round3(duration),
    width: probed.width || 0,
    height: probed.height || 0,
    hasAudio: Boolean(probed.hasAudio),
    brightness: round3(brightness),
    saturation: round3(saturation),
    motion: round3(motion),
    frames,
    accent,
    meanVolumeDb: volumeDb == null ? null : Math.round(volumeDb * 10) / 10,
    blank,
    note: frames
      ? `image ${brightLabel}, ${motionLabel}${volumeDb != null ? `, son ${Math.round(volumeDb)} dB` : ", sans audio"}`
      : "analyse visuelle limitée",
  };
}

function rgbHue(r, g, b) {
  const rr = r / 255, gg = g / 255, bb = b / 255;
  const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === rr) h = ((gg - bb) / d) % 6;
  else if (max === gg) h = (bb - rr) / d + 2;
  else h = (rr - gg) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

/** Analyse d'une musique / piste audio avant de l'assigner à un clip. */
export async function analyzeAudioMedia({ file, workDir, name = "" } = {}) {
  if (!file) return null;
  const st = await stat(file).catch(() => null);
  if (!st || st.size < 512) return { playable: false, reason: "fichier vide" };
  const probed = await readProbe(file);
  const duration = Number(probed?.duration || 0);
  if (!(duration > 0.3)) return { playable: false, reason: "audio illisible" };
  const sampleSec = Math.max(0.5, Math.min(16, duration));
  const rawFile = path.join(workDir, `analysis-a-${slug(name || path.basename(file))}.pcm`);
  let rms = 0;
  let zcr = 0;
  try {
    const res = await run(
      "ffmpeg",
      [
        "-y", "-hide_banner", "-loglevel", "error", "-t", String(sampleSec), "-i", file,
        "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", rawFile,
      ],
      { allowFail: true, timeoutMs: 25000 },
    );
    if (res.code === 0) {
      const buf = await readFile(rawFile).catch(() => null);
      if (buf && buf.length >= 320) {
        const samples = Math.floor(buf.length / 2);
        let sumSq = 0;
        let crossings = 0;
        let prev = 0;
        for (let i = 0; i < samples; i++) {
          const v = buf.readInt16LE(i * 2) / 32768;
          sumSq += v * v;
          if (i > 0 && ((v >= 0 && prev < 0) || (v < 0 && prev >= 0))) crossings++;
          prev = v;
        }
        rms = Math.sqrt(sumSq / Math.max(1, samples));
        zcr = crossings / Math.max(1, samples - 1);
      }
    }
  } catch {
    // Analyse audio partielle : le probe suffit.
  } finally {
    await import("node:fs/promises").then((m) => m.rm(rawFile, { force: true })).catch(() => {});
  }
  const loudnessDb = rms > 0.00001 ? Math.round(20 * Math.log10(rms) * 10) / 10 : -90;
  const silence = rms < 0.004;
  const energy = rms > 0.16 ? "élevée" : rms > 0.06 ? "moyenne" : "douce";
  const tone = zcr > 0.11 ? "claire" : zcr > 0.04 ? "équilibrée" : "grave";
  return {
    kind: "audio",
    playable: !silence,
    name: name || path.basename(file),
    durationSec: round3(duration),
    loudnessDb,
    rms: round3(rms),
    brightness: round3(clamp01(zcr * 5)),
    zcr: round3(zcr),
    energy,
    tone,
    silent: silence,
    note: silence ? "piste quasi silencieuse" : `énergie ${energy}, timbre ${tone}, ${loudnessDb} dB`,
  };
}
