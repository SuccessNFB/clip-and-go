// Effets sonores (SFX) des clips : banque synthétisée localement avec FFmpeg (aucun réseau,
// aucun téléchargement, reproductible et rapide). Cinq effets courts : whoosh, pop, tick,
// impact, riser. Les cues sont contextuels, avec un vrai hook sonore à l'ouverture et un
// marquage des B-rolls / CTA (jamais plus de 8 par clip).

import { stat } from "node:fs/promises";
import path from "node:path";
import { run } from "./render.mjs";

const SYNTH = {
  whoosh: [
    "-f", "lavfi", "-i", "anoisesrc=d=0.55:c=pink:a=0.5:r=48000",
    "-af", "highpass=f=420,lowpass=f=3600,afade=t=in:st=0:d=0.16,afade=t=out:st=0.28:d=0.27,volume=0.75",
  ],
  pop: [
    "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*420*t)*exp(-22*t)+0.22*sin(2*PI*840*t)*exp(-34*t):d=0.16:s=48000",
    "-af", "volume=0.9",
  ],
  tick: [
    "-f", "lavfi", "-i", "aevalsrc=0.32*sin(2*PI*1500*t)*exp(-75*t):d=0.06:s=48000",
  ],
  impact: [
    "-f", "lavfi", "-i", "aevalsrc=0.65*sin(2*PI*64*t)*exp(-7*t)+0.18*sin(2*PI*150*t)*exp(-18*t):d=0.34:s=48000",
    "-af", "volume=0.95",
  ],
  riser: [
    "-f", "lavfi", "-i", "aevalsrc=0.3*sin(2*PI*160*t+820*t*t)*(t/0.7)*exp(-1.2*t):d=0.7:s=48000",
    "-af", "volume=0.85",
  ],
};
export const SFX_KINDS = Object.keys(SYNTH);

async function usableAudio(file) {
  const st = await stat(file).catch(() => null);
  if (!st || st.size < 500) return false;
  const res = await run("ffmpeg", ["-v", "error", "-i", file, "-t", "2", "-f", "null", "-"], { allowFail: true, timeoutMs: 15000 });
  return res.code === 0;
}

async function synthSfx(kind, outDir) {
  const file = path.join(outDir, `sfx-${kind}.wav`);
  const args = ["-y", "-hide_banner", "-loglevel", "error", ...SYNTH[kind], "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", file];
  const res = await run("ffmpeg", args, { allowFail: true, timeoutMs: 30000 });
  if (res.code !== 0 || !(await usableAudio(file))) return null;
  return { path: file, source: "synth", kind };
}

/** Banque SFX locale (synthèse FFmpeg, sans réseau). */
export async function buildSfxBank(workDir, log = () => {}) {
  const bank = {};
  for (const kind of SFX_KINDS) {
    try {
      const hit = await synthSfx(kind, workDir);
      if (hit) bank[kind] = hit;
    } catch (e) {
      log(`SFX ${kind} ignoré : ${String(e?.message || e).slice(0, 140)}`);
    }
  }
  const ok = Object.keys(bank);
  log(`SFX locaux : ${ok.length}/${SFX_KINDS.length} (${ok.join(", ")})`);
  return bank;
}

/**
 * Cues SFX d'un clip, limités et discrets :
 * - whoosh très court à l'ouverture, pop quand l'accroche se pose ;
 * - tick sur les coupes B-roll (option brollAt) ;
 * - riser avant le CTA et impact à l'arrivée du CTA (option ctaAt).
 * options : { keywordAt, brollAt: number[], ctaAt }
 */
export function sfxCuesForClip(bank, duration, opts = {}) {
  const dur = Math.max(0.5, Number(duration) || 1);
  const cues = [];
  const used = [];
  const push = (kind, at, gain) => {
    const b = bank?.[kind];
    if (!b?.path) return;
    const t = Math.round(Math.max(0.04, Math.min(dur - 0.12, Number(at) || 0)) * 100) / 100;
    // Pas deux effets à moins de 0,09 s pour garder un mix propre sans écraser le hook.
    if (used.some((u) => Math.abs(u - t) < 0.09)) return;
    used.push(t);
    cues.push({ path: b.path, at: t, gain, kind });
  };
  // Hook sonore marqué dès l'ouverture : impact + whoosh + pop sur l'arrivée du titre.
  push("impact", 0.08, 0.5);
  push("whoosh", 0.2, 0.44);
  push("pop", Math.min(1.4, Math.max(0.42, dur * 0.28)), 0.4);
  // Tick sur le premier chiffre ou mot-clé porteur.
  const kw = Number(opts.keywordAt);
  if (Number.isFinite(kw) && kw > 0.55 && kw < dur - 0.5) push("tick", kw, 0.3);
  // Riser puis impact à l'arrivée du CTA.
  const ctaAt = Number(opts.ctaAt);
  if (Number.isFinite(ctaAt) && ctaAt > 0.8 && ctaAt < dur - 0.2) {
    push("riser", Math.max(0.3, ctaAt - 0.74), 0.3);
    push("impact", ctaAt, 0.48);
  }
  // Tick / whoosh sur chaque entrée de B-roll (coupes longues et lisibles).
  const brolls = Array.isArray(opts.brollAt) ? opts.brollAt.slice(0, 3) : [];
  for (let i = 0; i < brolls.length; i++) {
    const t = Number(brolls[i]);
    if (Number.isFinite(t) && t > 0.35 && t < dur - 0.4) push(i === 0 ? "whoosh" : "tick", t, i === 0 ? 0.34 : 0.28);
  }
  return cues.slice(0, 8);
}
