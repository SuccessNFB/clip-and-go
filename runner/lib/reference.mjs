// Apprentissage du montage depuis une vidéo de référence (YouTube, TikTok, Shorts, Reels…).
// Téléchargement via yt-dlp (déjà dans le workflow), puis analyse ffmpeg :
// - rythme : détection des coupes (filtre scene), cuts/min, durée médiane des plans, 1re coupe ;
// - palette : luminosité, saturation, couleur d'accent dominante, fond et encre lisibles ;
// - mouvement : différence moyenne entre images consécutives ;
// - densité de texte estimée d'après le rythme des coupes.
// Le profil obtenu pilote l'habillage (style « ref »), les coupes B-roll et les sous-titres.

import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { run } from "./render.mjs";
import { ytdlpExtraArgs } from "./ytdlp.mjs";

const ALLOWED_HOSTS = [
  "youtube.com", "youtu.be", "tiktok.com", "instagram.com", "facebook.com", "fb.watch",
  "vimeo.com", "snapchat.com", "x.com", "twitter.com", "twitch.tv", "dailymotion.com",
];

/** Valide et normalise une URL de référence (https public uniquement, hôtes vidéo connus). */
export function normalizeReferenceUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (s.length > 600) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const ok = ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  if (!ok) return null;
  u.protocol = "https:";
  return u.toString();
}

export function platformFromReference(url) {
  const host = (() => {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  if (host.includes("youtube") || host.includes("youtu.be")) return "youtube";
  if (host.includes("tiktok")) return "tiktok";
  if (host.includes("instagram")) return "instagram";
  if (host.includes("facebook") || host.includes("fb.watch")) return "facebook";
  return "other";
}

function median(values) {
  const arr = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function clamp01(x) {
  return Math.max(0, Math.min(1, x));
}

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;

function rgbToHsl(r, g, b) {
  const rr = r / 255, gg = g / 255, bb = b / 255;
  const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
  let h = 0;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === rr) h = ((gg - bb) / d) % 6;
    else if (max === gg) h = (bb - rr) / d + 2;
    else h = (rr - gg) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let [r1, g1, b1] = [0, 0, 0];
  if (hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = l - c / 2;
  return [Math.round((r1 + m) * 255), Math.round((g1 + m) * 255), Math.round((b1 + m) * 255)];
}

function toHex(rgb) {
  const [r, g, b] = rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function luminance(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

async function detectCuts(file, windowSec) {
  const res = await run(
    "ffmpeg",
    [
      "-hide_banner", "-nostats", "-loglevel", "info", "-t", String(windowSec), "-i", file,
      "-vf", "select='gt(scene,0.28)',showinfo", "-an", "-f", "null", "-",
    ],
    { allowFail: true, timeoutMs: 120000 },
  );
  const text = `${res.stderr || ""}\n${res.stdout || ""}`;
  const times = [];
  for (const m of text.matchAll(/pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const t = Number(m[1]);
    if (!Number.isFinite(t)) continue;
    if (t < 0.35 || t > windowSec - 0.25) continue;
    if (times.length && t - times[times.length - 1] < 0.3) continue;
    times.push(round2(t));
  }
  return times.slice(0, 30);
}

async function samplePalette(file, windowSec, workDir) {
  const W = 48, H = 84;
  const raw = path.join(workDir, "ref-palette.raw");
  const res = await run(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-t", String(windowSec), "-i", file, "-vf", `fps=1,scale=${W}:${H},format=rgb24`, "-frames:v", "30", "-f", "rawvideo", raw],
    { allowFail: true, timeoutMs: 60000 },
  );
  if (res.code !== 0) return null;
  const buf = await readFile(raw).catch(() => null);
  if (!buf || buf.length < W * H * 3) return null;
  const frameSize = W * H * 3;
  const frames = Math.floor(buf.length / frameSize);
  let sumLum = 0, sumSat = 0, n = 0;
  const dark = { r: 0, g: 0, b: 0, w: 0 };
  const bright = { r: 0, g: 0, b: 0, w: 0 };
  const all = { r: 0, g: 0, b: 0, w: 0 };
  const buckets = Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, w: 0 }));
  for (let f = 0; f < frames; f++) {
    const off = f * frameSize;
    for (let i = 0; i < W * H; i++) {
      const r = buf[off + i * 3], g = buf[off + i * 3 + 1], b = buf[off + i * 3 + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const lum = luminance(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      sumLum += lum;
      sumSat += sat;
      n++;
      all.r += r; all.g += g; all.b += b; all.w++;
      if (lum < 0.24) { dark.r += r; dark.g += g; dark.b += b; dark.w++; }
      if (lum > 0.68) { bright.r += r; bright.g += g; bright.b += b; bright.w++; }
      if (sat > 0.34 && lum > 0.16 && lum < 0.94) {
        const [h] = rgbToHsl(r, g, b);
        const k = Math.min(11, Math.floor(h / 30));
        buckets[k].r += r; buckets[k].g += g; buckets[k].b += b; buckets[k].w += sat;
      }
    }
  }
  if (!n) return null;
  const best = buckets.slice().sort((a, b) => b.w - a.w)[0];
  const avgAll = [all.r / all.w, all.g / all.w, all.b / all.w];
  let accentRgb;
  if (best && best.w > 0.5) {
    const base = [best.r / best.w, best.g / best.w, best.b / best.w];
    const [h, s, l] = rgbToHsl(base[0], base[1], base[2]);
    accentRgb = hslToRgb(h, Math.min(0.95, Math.max(0.6, s)), Math.min(0.62, Math.max(0.48, l)));
  } else {
    const [h, s, l] = rgbToHsl(avgAll[0], avgAll[1], avgAll[2]);
    accentRgb = hslToRgb(h, Math.max(0.58, s), Math.min(0.58, Math.max(0.46, l)));
  }
  let bgRgb = dark.w > 30 ? [dark.r / dark.w, dark.g / dark.w, dark.b / dark.w] : avgAll.map((c) => c * 0.35);
  const bgLum = luminance(bgRgb[0], bgRgb[1], bgRgb[2]);
  if (bgLum > 0.16) bgRgb = bgRgb.map((c) => c * (0.1 / bgLum));
  if (bgLum < 0.035) bgRgb = bgRgb.map((c) => Math.max(c, 16));
  let inkRgb = bright.w > 30 ? [bright.r / bright.w, bright.g / bright.w, bright.b / bright.w] : [247, 245, 239];
  if (luminance(inkRgb[0], inkRgb[1], inkRgb[2]) < 0.62) inkRgb = [247, 245, 239];
  return {
    accentHex: toHex(accentRgb),
    bgHex: toHex(bgRgb),
    inkHex: toHex(inkRgb),
    avgBrightness: round3(sumLum / n),
    avgSaturation: round3(sumSat / n),
  };
}

async function sampleMotion(file, windowSec, workDir) {
  const W = 32, H = 56, FPS = 8;
  const raw = path.join(workDir, "ref-motion.raw");
  const res = await run(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-t", String(windowSec), "-i", file, "-vf", `fps=${FPS},scale=${W}:${H},format=rgb24`, "-frames:v", "400", "-f", "rawvideo", raw],
    { allowFail: true, timeoutMs: 60000 },
  );
  if (res.code !== 0) return { motion: 0, cuts: [] };
  const buf = await readFile(raw).catch(() => null);
  if (!buf || buf.length < W * H * 3 * 2) return { motion: 0, cuts: [] };
  const px = W * H;
  const frameSize = px * 3;
  const frames = Math.min(400, Math.floor(buf.length / frameSize));
  const diffs = [];
  let sum = 0;
  for (let f = 1; f < frames; f++) {
    const a = (f - 1) * frameSize, b = f * frameSize;
    let d = 0;
    for (let i = 0; i < px; i++) {
      d += Math.abs(buf[b + i * 3] - buf[a + i * 3]) + Math.abs(buf[b + i * 3 + 1] - buf[a + i * 3 + 1]) + Math.abs(buf[b + i * 3 + 2] - buf[a + i * 3 + 2]);
    }
    const norm = d / (px * 3 * 255);
    diffs.push(norm);
    sum += norm;
  }
  const med = median(diffs);
  const thr = Math.max(0.16, med * 5);
  const cuts = [];
  diffs.forEach((d, i) => {
    const t = round2((i + 1) / FPS);
    if (d >= thr && t > 0.35 && t < windowSec - 0.25) {
      if (!cuts.length || t - cuts[cuts.length - 1] > 0.3) cuts.push(t);
    }
  });
  const motion = diffs.length ? round3(clamp01((sum / diffs.length) * 3.2)) : 0;
  return { motion, cuts: cuts.slice(0, 30) };
}

/** Analyse un fichier vidéo local déjà téléchargé et renvoie un profil de montage exploitable. */
export async function analyzeReferenceFile(file, { sourceUrl = "", workDir, log = () => {} } = {}) {
  const metaRes = await run(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
    { allowFail: true, timeoutMs: 30000 },
  );
  let durationSec = 0;
  try {
    const info = JSON.parse(metaRes.stdout || "{}");
    durationSec = Number(info.format?.duration || 0);
  } catch {}
  if (!(durationSec > 0.5)) throw new Error("Vidéo de référence illisible ou trop courte.");
  const analyzedSec = Math.min(45, round2(durationSec));
  const sceneCuts = await detectCuts(file, analyzedSec);
  const palette = await samplePalette(file, analyzedSec, workDir);
  const { motion, cuts: diffCuts } = await sampleMotion(file, analyzedSec, workDir);
  // Fusionne les coupes détectées par scene et par différence d'images (plans de couleurs proches).
  const cuts = [];
  for (const t of [...sceneCuts, ...diffCuts].sort((a, b) => a - b)) {
    if (!cuts.length || t - cuts[cuts.length - 1] >= 0.3) cuts.push(t);
  }
  const gaps = [];
  let prev = 0;
  for (const t of cuts) {
    gaps.push(t - prev);
    prev = t;
  }
  gaps.push(Math.max(0.4, analyzedSec - prev));
  const shotLengthSec = round2(Math.max(0.4, median(gaps.length ? gaps : [analyzedSec])));
  const cutsPerMin = Math.round((cuts.length / analyzedSec) * 60 * 10) / 10;
  const firstCutSec = cuts.length ? cuts[0] : analyzedSec;
  const textDensity = cutsPerMin >= 20 ? "high" : cutsPerMin >= 9 ? "medium" : "low";
  const accentHex = palette?.accentHex || "#ff5a36";
  const bgHex = palette?.bgHex || "#141210";
  const inkHex = palette?.inkHex || "#f7f5ef";
  const notes = [
    `Rythme : ${cutsPerMin} coupe(s)/min, plan médian ${shotLengthSec} s, 1re coupe à ${firstCutSec} s`,
    `Palette : accent ${accentHex}, fond ${bgHex}, encre ${inkHex}`,
    `Texte à l'écran estimé : ${textDensity === "high" ? "dense" : textDensity === "medium" ? "moyen" : "léger"} (d'après le rythme)`,
    `Mouvement : ${motion >= 0.55 ? "rapide" : motion >= 0.28 ? "modéré" : "posé"}`,
  ];
  log(`référence analysée : ${cuts.length} coupe(s)/${analyzedSec}s, accent ${accentHex}, mouvement ${motion}`);
  return {
    version: 1,
    sourceUrl: String(sourceUrl || ""),
    platform: sourceUrl ? platformFromReference(sourceUrl) : "other",
    durationSec: round2(durationSec),
    analyzedSec,
    cutCount: cuts.length,
    cutTimes: cuts,
    cutsPerMin,
    firstCutSec,
    shotLengthSec,
    motion,
    textDensity,
    accentHex,
    bgHex,
    inkHex,
    avgBrightness: palette?.avgBrightness ?? 0.4,
    avgSaturation: palette?.avgSaturation ?? 0.4,
    notes,
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Fusionne plusieurs profils de référence (1 à 3 vidéos) en un seul profil moyen :
 * rythme, durées de plan, mouvement et palette sont pondérés par la durée analysée.
 */
export function mergeReferenceProfiles(profiles) {
  const list = (Array.isArray(profiles) ? profiles : []).filter((p) => p && typeof p === "object");
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const w = (key) => {
    const pairs = list.map((p) => [Number(p[key]) || 0, Math.max(1, Number(p.analyzedSec) || 1)]);
    const total = pairs.reduce((a, b) => a + b[1], 0);
    return pairs.reduce((a, [v, wt]) => a + v * wt, 0) / total;
  };
  const totalSec = list.reduce((a, p) => a + Math.max(1, Number(p.analyzedSec) || 1), 0);
  const cutCount = list.reduce((a, p) => a + (Number(p.cutCount) || 0), 0);
  const cutsPerMin = Math.round((cutCount / totalSec) * 60 * 10) / 10;
  const palette = [...list].sort((a, b) => (Number(b.analyzedSec) || 0) - (Number(a.analyzedSec) || 0))[0];
  const shotLengthSec = round2(Math.max(0.4, w("shotLengthSec")));
  const motion = round2(Math.max(0, Math.min(1, w("motion"))));
  const firstCutSec = round2(w("firstCutSec"));
  const textDensity = cutsPerMin >= 20 ? "high" : cutsPerMin >= 9 ? "medium" : "low";
  const accentHex = palette.accentHex || "#ff5a36";
  const bgHex = palette.bgHex || "#141210";
  const inkHex = palette.inkHex || "#f7f5ef";
  return {
    version: 1,
    sourceUrl: list[0].sourceUrl || "",
    sourceUrls: list.map((p) => p.sourceUrl).filter(Boolean),
    platform: list[0].platform || "other",
    durationSec: round2(list.reduce((a, p) => a + (Number(p.durationSec) || 0), 0)),
    analyzedSec: round2(Math.min(60, totalSec)),
    cutCount,
    cutTimes: (palette.cutTimes || []).slice(0, 40),
    cutsPerMin,
    firstCutSec,
    shotLengthSec,
    motion,
    textDensity,
    accentHex,
    bgHex,
    inkHex,
    avgBrightness: round2(Math.max(0, Math.min(1, w("avgBrightness")))),
    avgSaturation: round2(Math.max(0, Math.min(1, w("avgSaturation")))),
    notes: [
      `${list.length} vidéos de référence analysées`,
      `Rythme moyen : ${cutsPerMin} coupe(s)/min, plan médian ${shotLengthSec} s, 1re coupe à ${firstCutSec} s`,
      `Palette dominante : accent ${accentHex}, fond ${bgHex}, encre ${inkHex}`,
      `Texte à l'écran estimé : ${textDensity === "high" ? "dense" : textDensity === "medium" ? "moyen" : "léger"}`,
      `Mouvement : ${motion >= 0.55 ? "rapide" : motion >= 0.28 ? "modéré" : "posé"}`,
    ],
    analyzedAt: new Date().toISOString(),
  };
}

/** Télécharge une vidéo de référence (max 720p, 45 s utiles) puis analyse son montage. */
export async function analyzeReferenceUrl(rawUrl, { dir, log = () => {} } = {}) {
  const url = normalizeReferenceUrl(rawUrl);
  if (!url) throw new Error("Lien de référence invalide : utilisez une URL TikTok, YouTube ou Instagram en https.");
  const base = path.join(dir, "ref");
  const args = [
    "--no-playlist", "--no-warnings", "--no-progress", ...ytdlpExtraArgs(url), "--max-filesize", "90M",
    "-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[height<=720]/b",
    "--merge-output-format", "mp4",
    "-o", `${base}.%(ext)s`,
    url,
  ];
  log("Téléchargement de la vidéo de référence…");
  const res = await run("yt-dlp", args, { allowFail: true, timeoutMs: 180000 });
  if (res.code !== 0) {
    const tail = String(res.stderr || "").trim().split("\n").slice(-2).join(" | ").slice(0, 260);
    throw new Error(`Téléchargement de la référence impossible (${tail || "yt-dlp a échoué"}).`);
  }
  const files = await readdir(dir);
  const hit = files.find((f) => f.startsWith("ref.") && /\.(mp4|mkv|webm|mov|m4v)$/i.test(f));
  if (!hit) throw new Error("La référence n'a pas pu être téléchargée (format non pris en charge).");
  const file = path.join(dir, hit);
  const st = await stat(file);
  if (st.size < 20000) throw new Error("Vidéo de référence vide ou inaccessible.");
  return analyzeReferenceFile(file, { sourceUrl: url, workDir: dir, log });
}
