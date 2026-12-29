// Montage photos des projets : zoom lent (Ken Burns) sur chaque photo + captions issues du brief.
// Le rendu de l'habillage reste fait par renderClip (Remotion / HyperFrames / FFmpeg).

import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { run } from "./render.mjs";

function r2(n) {
  return Math.round(n * 100) / 100;
}

/** Durée visée par photo (secondes) et nombre maximum de montages photos par génération. */
export const PHOTO_SEC = 3.4;
export const MAX_PHOTO_CLIPS = 5;

/**
 * Découpe le brief en groupes de mots courts (≤ 4 mots, ≤ 22 caractères — mêmes seuils que
 * buildCaptionGroups dans render.mjs) et les répartit sans chevauchement sur la durée du clip.
 * Un brief plus long que ce que la durée permet est tronqué (les premières phrases sont gardées).
 */
export function photoCaptionWords(text, duration) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return { hook: "", words: [], truncated: false };
  const chunks = [];
  let cur = [];
  for (const tok of clean.split(" ")) {
    const len = cur.join(" ").length + (cur.length ? 1 : 0) + tok.length;
    if (cur.length >= 4 || (cur.length && len > 22)) {
      chunks.push(cur.join(" "));
      cur = [];
    }
    cur.push(tok);
  }
  if (cur.length) chunks.push(cur.join(" "));
  const dur = Math.max(1, Number(duration) || 8);
  // Un groupe de captions dure au moins ~0,9 s (lisibilité + écart > 0,6 s entre groupes).
  const maxChunks = Math.max(1, Math.floor(dur / 0.9));
  const capped = chunks.slice(0, Math.min(40, maxChunks));
  const slot = dur / capped.length;
  const words = [];
  capped.forEach((chunk, i) => {
    const parts = chunk.split(" ").filter(Boolean);
    const start = i * slot + 0.1;
    const span = Math.max(0.25, slot - 0.62);
    const each = span / Math.max(1, parts.length);
    parts.forEach((p, k) => {
      const s = Math.min(dur - 0.05, start + k * each);
      const e = Math.min(dur, Math.max(s + 0.05, start + (k + 1) * each - 0.02));
      words.push({ w: p, s: r2(s), e: r2(e) });
    });
  });
  const sentence = clean.match(/^[^.!?…]{2,60}[.!?…]/)?.[0] || "";
  const head = sentence || clean.match(/^.{2,50}(?=[\s.!?…]|$)/)?.[0] || clean.slice(0, 50);
  return { hook: head.trim(), words, truncated: chunks.length > capped.length };
}

/** Montage vertical 1080×1920 : zoom lent sur chaque photo, puis concaténation + piste silencieuse. */
export async function buildPhotoSlideshow({ photos, out, perPhoto, dir, log = () => {} }) {
  const segDir = path.join(dir, `slides-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  await mkdir(segDir, { recursive: true });
  const list = [];
  const sec = Math.max(0.5, Number(perPhoto.toFixed(2)));
  for (let i = 0; i < photos.length; i++) {
    const seg = path.join(segDir, `seg-${String(i).padStart(2, "0")}.mp4`);
    const drift = i % 2 === 0 ? 1 : -1;
    const vf = [
      "scale=2160:3840:force_original_aspect_ratio=increase",
      "crop=2160:3840",
      `zoompan=z='min(1.0+on*0.0007,1.16)':x='(iw-iw/zoom)/2+(iw/zoom)*0.035*sin(on/36)*${drift}':y='(ih-ih/zoom)/2':d=1:s=1080x1920:fps=30`,
      "format=yuv420p",
    ].join(",");
    await run("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error",
      "-loop", "1", "-framerate", "30", "-t", String(sec), "-i", photos[i],
      "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", "30", seg,
    ]);
    list.push(`file '${seg.replace(/'/g, "'\\''")}'`);
  }
  const listFile = path.join(segDir, "list.txt");
  await writeFile(listFile, `${list.join("\n")}\n`, "utf8");
  await run("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "concat", "-safe", "0", "-i", listFile,
    "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", out,
  ]);
  await rm(segDir, { recursive: true, force: true }).catch(() => {});
  log(`montage photos : ${photos.length} photo(s) × ${sec.toFixed(1)} s`);
}
