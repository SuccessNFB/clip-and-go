// Rendu d'un clip : base 1080x1920 (FFmpeg) + habillage :
// - Remotion (motion design sur mesure, rendu 4K supersamplé → 1080x1920) — moteur recommandé ;
// - HyperFrames (HTML/CSS/GSAP) — moteur Signature historique ;
// - secours FFmpeg/ASS. Utilisé par runner/worker.mjs et test-local.mjs.

import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./proc.mjs";
import { remotionScale, renderOverlayWithRemotion } from "./remotion.mjs";

export { run };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RUNNER_DIR = path.resolve(__dirname, "..");
const HF_BIN = path.join(RUNNER_DIR, "node_modules", ".bin", "hyperframes");

export const STYLE_TOKENS = {
  neon: {
    accent: "#d4ff3f",
    titleText: "#ffffff",
    titleCard: null,
    hl: "#d4ff3f",
    activeBg: "#d4ff3f",
    activeText: "#08090c",
    bar: "#d4ff3f",
    skew: 0,
    shadeTop: 0.45,
    shadeBottom: 0.72,
    titleShadow: true,
    watermark: "dark",
  },
  clean: {
    accent: "#ff5a36",
    titleText: "#15130f",
    titleCard: "#f4ead8",
    hl: "#ff5a36",
    activeBg: "#f4ead8",
    activeText: "#15130f",
    bar: null,
    skew: 0,
    shadeTop: 0.22,
    shadeBottom: 0.58,
    titleShadow: false,
    watermark: "cream",
  },
  emerald: {
    accent: "#34e3a0",
    titleText: "#ffffff",
    titleCard: null,
    hl: "#34e3a0",
    activeBg: "#34e3a0",
    activeText: "#04140f",
    bar: "#34e3a0",
    skew: 0,
    shadeTop: 0.48,
    shadeBottom: 0.72,
    titleShadow: true,
    watermark: "dark",
  },
  street: {
    accent: "#ff8a1f",
    titleText: "#fff6ea",
    titleCard: null,
    hl: "#ff8a1f",
    activeBg: "#ff8a1f",
    activeText: "#120b06",
    bar: "#ff8a1f",
    skew: -3,
    shadeTop: 0.5,
    shadeBottom: 0.74,
    titleShadow: true,
    watermark: "dark",
  },
};

export async function probe(file) {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  const data = JSON.parse(stdout);
  const v = (data.streams || []).find((s) => s.codec_type === "video");
  const a = (data.streams || []).find((s) => s.codec_type === "audio");
  if (!v) throw new Error("Le fichier ne contient aucune piste vidéo.");
  const duration = Number(data.format?.duration || v.duration || 0);
  return {
    duration,
    width: Number(v.width || 1080),
    height: Number(v.height || 1920),
    fps: v.avg_frame_rate || "30/1",
    hasAudio: Boolean(a),
    videoCodec: v.codec_name,
    audioCodec: a?.codec_name || null,
  };
}

// ---------------------------------------------------------------------------
// Découpage + recadrage 1080x1920
// ---------------------------------------------------------------------------

export async function prepareBaseClip({ source, meta, start, end, out, log = () => {} }) {
  const duration = Math.max(1, end - start);
  const ratio = meta.width / meta.height;
  const layout = ratio < 0.85 ? "cover" : "blur";

  let filter;
  if (layout === "cover") {
    filter =
      "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,setsar=1,format=yuv420p[v]";
  } else {
    filter =
      "[0:v]split=2[bgsrc][fgsrc];" +
      "[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=30:2,eq=brightness=-0.2:saturation=0.92[bgt];" +
      "[fgsrc]scale=1080:1240:force_original_aspect_ratio=decrease:force_divisible_by=2[fgt];" +
      "[bgt][fgt]overlay=x=(W-w)/2:y=(H-h)/2-60,fps=30,setsar=1,format=yuv420p[v]";
  }

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(start),
    "-i",
    source,
    "-t",
    String(duration),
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
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-af",
    "apad",
    "-t",
    String(duration),
    "-movflags",
    "+faststart",
    out,
  ];
  log(`base clip ${start.toFixed(2)}→${end.toFixed(2)} (${layout})`);
  await run("ffmpeg", args);
  return { layout, duration };
}

export async function extractCover(clipPath, out, duration) {
  const at = Math.max(0.15, Math.min(1.4, duration * 0.28));
  await run("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    at.toFixed(2),
    "-i",
    clipPath,
    "-frames:v",
    "1",
    "-q:v",
    "3",
    out,
  ]);
}

// ---------------------------------------------------------------------------
// Mixage audio optionnel : musique d'ambiance, voix-off IA, SFX
// ---------------------------------------------------------------------------

export async function audioDuration(file) {
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
    const d = parseFloat(stdout.trim());
    return Number.isFinite(d) && d > 0 ? d : 0;
  } catch {
    return 0;
  }
}

export function hasAudioMix(mix) {
  if (!mix) return false;
  if (mix.music?.path || mix.voiceover?.path) return true;
  return Array.isArray(mix.sfx) && mix.sfx.some((s) => s && s.path);
}

/**
 * Mixe des pistes sur l'audio du clip de base (vidéo copiée telle quelle) :
 * - music : boucle, volume bas, fondu entrée/sortie ;
 * - voiceover : voix-off IA au début, audio original baissé (ducking) le temps de la voix ;
 * - sfx : effets ponctuels retardés à leur position.
 */
export async function applyAudioMix({ base, out, duration, mix, log = () => {} }) {
  if (!hasAudioMix(mix)) return base;
  const extras = [];
  if (mix.music?.path) extras.push({ type: "music", gain: mix.music.gain ?? 0.12, ...mix.music });
  if (mix.voiceover?.path) extras.push({ type: "voiceover", gain: mix.voiceover.gain ?? 1, duck: mix.voiceover.duck ?? 0.16, ...mix.voiceover });
  for (const s of mix.sfx || []) if (s && s.path) extras.push({ type: "sfx", gain: s.gain ?? 0.3, at: s.at ?? 0, ...s });
  if (!extras.length) return base;

  const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", base];
  for (const ex of extras) {
    if (ex.type === "music") args.push("-stream_loop", "-1", "-i", ex.path);
    else args.push("-i", ex.path);
  }

  const parts = [];
  const labels = [];
  const vo = extras.find((e) => e.type === "voiceover");
  if (vo) {
    const voDur = Math.min(duration, Math.max(0.3, await audioDuration(vo.path) || 3));
    const duckEnd = Math.min(duration, voDur + 0.35);
    parts.push(`[0:a]volume='if(lt(t,${duckEnd.toFixed(2)}),${Number(vo.duck).toFixed(2)},1)':eval=frame[a0]`);
  } else {
    parts.push("[0:a]anull[a0]");
  }
  labels.push("[a0]");
  let inputIdx = 1;
  extras.forEach((ex, k) => {
    const L = `[m${k}]`;
    if (ex.type === "music") {
      const fadeOut = Math.max(0, duration - 0.6);
      parts.push(
        `[${inputIdx}:a]atrim=0:${duration.toFixed(3)},volume=${Number(ex.gain).toFixed(3)},afade=t=in:st=0:d=0.3,afade=t=out:st=${fadeOut.toFixed(3)}:d=0.6${L}`,
      );
    } else if (ex.type === "voiceover") {
      parts.push(`[${inputIdx}:a]volume=${Number(ex.gain).toFixed(3)},adelay=120|120${L}`);
    } else {
      const ms = Math.max(0, Math.round(Number(ex.at) * 1000));
      parts.push(`[${inputIdx}:a]volume=${Number(ex.gain).toFixed(3)},adelay=${ms}|${ms}${L}`);
    }
    labels.push(L);
    inputIdx++;
  });
  parts.push(`${labels.join("")}amix=inputs=${labels.length}:duration=first:normalize=0,alimiter=limit=0.95:level=0[aout]`);

  args.push(
    "-filter_complex", parts.join(";"),
    "-map", "0:v:0", "-map", "[aout]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
    "-t", String(duration), "-movflags", "+faststart",
    out,
  );
  log(`mixage audio : ${extras.map((e) => e.type).join(", ")}`);
  await run("ffmpeg", args);
  return out;
}

// ---------------------------------------------------------------------------
// Texte : titres, groupes de sous-titres
// ---------------------------------------------------------------------------

export function clock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function buildUtterances(words) {
  const out = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur
      .map((w) => String(w.w || "").trim())
      .join(" ")
      .replace(/\s+([,.!?;:])/g, "$1")
      .trim();
    if (text) out.push({ s: round2(cur[0].s), e: round2(cur[cur.length - 1].e), text });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = cur[cur.length - 1];
    if (prev && w.s - prev.e > 0.75) flush();
    cur.push(w);
    const endsSentence = /[.!?…]$/.test(String(w.w || "").trim());
    const next = words[i + 1];
    const nextGap = next ? next.s - w.e : 0;
    if (endsSentence || cur.length >= 16 || nextGap > 0.75) flush();
  }
  flush();
  return out;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function buildCaptionGroups(words, duration) {
  const clean = words
    .map((w) => ({
      t: String(w.w || "").trim(),
      s: Math.max(0, Math.min(duration, Number(w.s) || 0)),
      e: Math.max(0.05, Math.min(duration, Number(w.e) || 0)),
    }))
    .filter((w) => w.t && w.e > 0 && w.s < duration)
    .map((w) => ({ ...w, e: Math.max(w.e, w.s + 0.08) }))
    .sort((a, b) => a.s - b.s);

  const groups = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    groups.push({
      start: cur[0].s,
      end: Math.max(cur[cur.length - 1].e, cur[0].s + 0.2),
      words: cur.slice(),
    });
    cur = [];
  };
  for (const w of clean) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = w.s - prev.e;
      const chars = cur.reduce((n, x) => n + x.t.length, 0) + w.t.length;
      const sentenceEnd = /[.!?…]$/.test(prev.t) && cur.length >= 2;
      if (gap > 0.6 || cur.length >= 4 || chars > 22 || sentenceEnd) flush();
    }
    cur.push(w);
  }
  flush();
  // Étend légèrement les groupes pour éviter les clignotements dans les micro-silences.
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    g.start = Math.max(0, g.start - 0.04);
    const next = groups[i + 1];
    if (next && next.start - g.end < 0.22) g.end = next.start;
  }
  return groups;
}

const HL_RE =
  /\b(actually|truth|secret|never|always|mistake|money|million|billion|free|fast|easy|why|how|stop|best|worst|vrai|v[eé]rit[eé]|secret|jamais|toujours|erreur|argent|million|milliard|gratuit|rapide|facile|pourquoi|comment|meilleur|pire|incroyable|personne)\b|\d/i;

export function wrapTitle(text, maxLines = 3) {
  const raw = String(text || "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  const words = raw.split(" ").filter(Boolean);
  const total = raw.length;
  let fontSize = total <= 14 ? 132 : total <= 24 ? 114 : total <= 36 ? 98 : total <= 52 ? 84 : 72;
  const maxChars = total <= 14 ? 11 : total <= 24 ? 15 : total <= 36 ? 18 : 21;
  let lines = [];
  let cur = [];
  for (const w of words) {
    const candidate = [...cur, w].join(" ");
    if (!cur.length || candidate.length <= maxChars) cur.push(w);
    else {
      lines.push(cur);
      cur = [w];
    }
  }
  if (cur.length) lines.push(cur);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines - 1).concat([lines.slice(maxLines - 1).flat()]);
    fontSize = Math.min(fontSize, 70);
  }
  // Mot mis en avant : mot-clé fort, chiffre, ou mot le plus long.
  let hl = { line: -1, word: -1 };
  const strip = (w) => w.replace(/[^\p{L}\p{N}]/gu, "");
  outer: for (let li = 0; li < lines.length; li++) {
    for (let wi = 0; wi < lines[li].length; wi++) {
      if (HL_RE.test(lines[li][wi]) && strip(lines[li][wi]).length >= 4) {
        hl = { line: li, word: wi };
        break outer;
      }
    }
  }
  if (hl.line === -1) {
    let best = 0;
    for (let li = 0; li < lines.length; li++) {
      for (let wi = 0; wi < lines[li].length; wi++) {
        const len = strip(lines[li][wi]).length;
        if (len > best && len >= 4) {
          best = len;
          hl = { line: li, word: wi };
        }
      }
    }
  }
  return { fontSize, lines, hl };
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Titre structuré (mots + surlignage) partagé par Remotion, HyperFrames et ASS. */
export function buildTitleData(hook) {
  const wrapped = wrapTitle(hook, 3);
  return {
    fontSize: wrapped.fontSize,
    lines: wrapped.lines.map((line, li) =>
      line.map((text, wi) => ({ text, hl: li === wrapped.hl.line && wi === wrapped.hl.word })),
    ),
  };
}

export function buildTitleHtml(hook) {
  const wrapped = wrapTitle(hook, 3);
  const linesHtml = wrapped.lines
    .map((line, li) =>
      line
        .map((w, wi) =>
          li === wrapped.hl.line && wi === wrapped.hl.word
            ? `<span class="hl">${esc(w)}</span>`
            : esc(w),
        )
        .join(" "),
    )
    .map((l) => `<span class="tl">${l}</span>`)
    .join("");
  return { fontSize: wrapped.fontSize, html: linesHtml };
}

// ---------------------------------------------------------------------------
// Composition HyperFrames
// ---------------------------------------------------------------------------

export function buildCompositionHtml({ duration, hook, groups, options, styleId, layout }) {
  const tok = STYLE_TOKENS[styleId] || STYLE_TOKENS.neon;
  const D = Number(duration.toFixed(3));
  const title = buildTitleHtml(hook || "");
  const showTitle = options.hook !== false && Boolean(hook);
  const showCaptions = options.captions !== false;
  const showProgress = options.progress !== false;
  const showWatermark = options.watermark !== false;
  const titleTop = layout === "cover" ? 176 : 118;
  const captionsBottom = layout === "cover" ? 430 : 330;
  const wmTop = layout === "cover" ? 64 : 46;

  const titleCardCss = tok.titleCard
    ? `#titleCard{display:inline-block;padding:24px 34px 32px;border-radius:22px;background:${tok.titleCard};box-shadow:0 16px 0 rgba(0,0,0,.28);transform:rotate(-1.2deg);}`
    : `#titleCard{display:inline-block;padding:0 12px;}`;
  const titleInnerCss = tok.titleCard
    ? `#titleInner{font-family:'Anton',sans-serif;font-size:${title.fontSize}px;line-height:.98;text-align:center;color:${tok.titleText};letter-spacing:.5px;}`
    : `#titleInner{font-family:'Anton',sans-serif;font-size:${title.fontSize}px;line-height:.98;text-align:center;color:${tok.titleText};letter-spacing:.5px;text-shadow:0 8px 0 rgba(0,0,0,.55),0 0 38px rgba(0,0,0,.55);transform:skewX(${tok.skew}deg);}`;
  const barCss = tok.bar
    ? `#titleBar{width:${styleId === "street" ? 230 : 150}px;height:${styleId === "street" ? 16 : 12}px;border-radius:8px;background:${tok.bar};margin:18px auto 0;box-shadow:0 6px 0 rgba(0,0,0,.35);}`
    : `#titleBar{display:none;}`;
  const wmCss =
    tok.watermark === "cream"
      ? `#wm{background:rgba(21,19,15,.86);color:#f4ead8;} #wm .wmMark{background:${tok.accent};color:#fff;}`
      : `#wm{background:rgba(0,0,0,.46);color:#fff;} #wm .wmMark{background:${tok.accent};color:#08090c;}`;

  const data = {
    duration: D,
    groups,
    titleFont: title.fontSize,
  };

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=1080, height=1920" />
<title>CLIP &amp; GO</title>
<script src="assets/gsap.min.js"></script>
<style>
@font-face{font-family:'Anton';src:url('assets/anton.woff2') format('woff2');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'Inter';src:url('assets/inter-800.woff2') format('woff2');font-weight:800;font-style:normal;font-display:block;}
*{box-sizing:border-box;}
html,body{margin:0;padding:0;width:1080px;height:1920px;overflow:hidden;background:#000;}
#cdg-root{position:relative;width:1080px;height:1920px;overflow:hidden;background:#000;font-family:'Inter',sans-serif;}
.clip{position:absolute;top:0;left:0;width:1080px;height:1920px;}
#bgvideo{object-fit:cover;z-index:0;}
#shade{z-index:1;pointer-events:none;background:linear-gradient(180deg, rgba(0,0,0,${tok.shadeTop}) 0%, rgba(0,0,0,0) 24%, rgba(0,0,0,0) 54%, rgba(0,0,0,${tok.shadeBottom}) 100%);}
#ui{z-index:2;pointer-events:none;}
#wm{position:absolute;top:${wmTop}px;left:54px;display:flex;align-items:center;gap:11px;padding:8px 18px 8px 8px;border-radius:999px;font-family:'Inter',sans-serif;font-weight:800;font-size:21px;letter-spacing:.6px;z-index:40;line-height:1;}
#wm .wmMark{display:inline-block;padding:7px 11px;border-radius:999px;font-size:18px;letter-spacing:.4px;}
#wm em{font-style:normal;font-weight:600;opacity:.74;font-size:17px;margin-left:5px;}
${wmCss}
#titleWrap{position:absolute;top:${titleTop}px;left:54px;right:54px;display:flex;justify-content:center;z-index:30;opacity:0;transform-origin:50% 50%;}
${titleCardCss}
${titleInnerCss}
#titleInner .tl{display:block;}
#titleInner .hl{color:${tok.hl};}
${barCss}
#capWrap{position:absolute;left:0;right:0;bottom:${captionsBottom}px;display:flex;justify-content:center;padding:0 40px;z-index:35;opacity:0;}
#capBox{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;font-family:'Anton',sans-serif;font-weight:400;font-size:84px;line-height:1.02;text-align:center;text-transform:uppercase;letter-spacing:.5px;max-width:1000px;}
#capBox .w{display:inline-block;color:#ffffff;-webkit-text-stroke:10px #000000;paint-order:stroke fill;text-shadow:0 10px 24px rgba(0,0,0,.55);padding:4px 10px 8px;margin:2px 3px;transform-origin:50% 60%;will-change:transform;border-radius:14px;}
#capBox .w.on{background:${tok.activeBg};color:${tok.activeText};-webkit-text-stroke:0px transparent;text-shadow:none;box-shadow:0 10px 0 rgba(0,0,0,.3);padding:4px 18px 8px;}
#progress{position:absolute;left:0;right:0;bottom:0;height:12px;background:rgba(255,255,255,.18);z-index:60;}
#progFill{display:block;height:100%;width:0;background:${tok.accent};}
#safe{display:none;}
</style>
</head>
<body>
<div id="cdg-root" data-composition-id="clip" data-start="0" data-duration="${D}" data-width="1080" data-height="1920" data-fps="30" data-root="true">
  <video id="bgvideo" class="clip" src="assets/base.mp4" playsinline data-start="0" data-duration="${D}" data-track-index="0" data-has-audio="true" data-volume="1"></video>
  <div id="shade" class="clip" data-start="0" data-duration="${D}" data-track-index="1"></div>
  <div id="ui" class="clip" data-start="0" data-duration="${D}" data-track-index="2">
    ${showWatermark ? `<div id="wm"><span class="wmMark">C&amp;G</span><span>CLIP &amp; GO <em>by SuccessNFB</em></span></div>` : ""}
    ${showTitle ? `<div id="titleWrap"><div id="titleCard"><div id="titleInner">${title.html}</div><div id="titleBar"></div></div></div>` : ""}
    ${showCaptions ? `<div id="capWrap"><div id="capBox"></div></div>` : ""}
    ${showProgress ? `<div id="progress"><i id="progFill"></i></div>` : ""}
  </div>
</div>
<script>
window.__timelines = window.__timelines || {};
(function () {
  var DATA = ${JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")};
  var TITLE_ON = ${showTitle ? "true" : "false"};
  var CAPS_ON = ${showCaptions ? "true" : "false"};
  var PROG = document.getElementById("progFill");
  var titleWrap = document.getElementById("titleWrap");
  var capWrap = document.getElementById("capWrap");
  var capBox = document.getElementById("capBox");
  var currentGroup = -2;
  var wordEls = [];

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function easeOut(x) { x = clamp01(x); return 1 - Math.pow(1 - x, 3); }

  function setGroup(gi) {
    if (gi === currentGroup) return;
    currentGroup = gi;
    capBox.innerHTML = "";
    wordEls = [];
    if (gi < 0) return;
    var g = DATA.groups[gi];
    var len = 0;
    for (var k = 0; k < g.words.length; k++) len += g.words[k].t.length;
    var fs = len > 30 ? 62 : len > 23 ? 70 : len > 16 ? 78 : 86;
    capBox.style.fontSize = fs + "px";
    for (var i = 0; i < g.words.length; i++) {
      var el = document.createElement("span");
      el.className = "w";
      el.textContent = g.words[i].t;
      capBox.appendChild(el);
      wordEls.push(el);
    }
  }

  function render(t) {
    t = Math.max(0, Math.min(DATA.duration, t));
    if (PROG) PROG.style.width = (Math.min(1, t / DATA.duration) * 100).toFixed(2) + "%";
    if (TITLE_ON && titleWrap) {
      var e = easeOut(clamp01(t / 0.42));
      titleWrap.style.opacity = String(clamp01(t / 0.24));
      titleWrap.style.transform = "translateY(" + ((1 - e) * -38).toFixed(2) + "px) scale(" + (1.1 - 0.1 * e).toFixed(4) + ")";
    }
    if (CAPS_ON && capWrap && capBox) {
      var gi = -1;
      for (var i = 0; i < DATA.groups.length; i++) {
        var g = DATA.groups[i];
        if (t >= g.start && t <= g.end) { gi = i; break; }
      }
      setGroup(gi);
      if (gi >= 0) {
        var grp = DATA.groups[gi];
        capWrap.style.opacity = String(clamp01((t - grp.start + 0.03) / 0.08));
        var active = -1;
        for (var j = 0; j < grp.words.length; j++) {
          if (t >= grp.words[j].s - 0.02) active = j;
        }
        for (var k = 0; k < wordEls.length; k++) {
          var el = wordEls[k];
          var w = grp.words[k];
          if (k === active) {
            var dur = Math.max(0.14, w.e - w.s);
            var pr = clamp01((t - w.s) / dur);
            el.className = "w on";
            el.style.transform = "scale(" + (1.08 - 0.06 * pr).toFixed(4) + ")";
          } else {
            el.className = "w";
            el.style.transform = "scale(1)";
          }
        }
      } else {
        capWrap.style.opacity = "0";
      }
    }
  }

  var state = { t: 0 };
  var tl = gsap.timeline({ paused: true, onUpdate: function () { render(state.t); } });
  tl.to(state, { t: DATA.duration, duration: DATA.duration, ease: "none" }, 0);
  window.__timelines["clip"] = tl;
  render(0);
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(function () { render(state.t); }); }
})();
</script>
</body>
</html>`;
}

async function copyFontsAndScripts(assetsDir) {
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2"), path.join(assetsDir, "anton.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/@fontsource/inter/files/inter-latin-800-normal.woff2"), path.join(assetsDir, "inter-800.woff2"));
  await copyFile(path.join(RUNNER_DIR, "node_modules/gsap/dist/gsap.min.js"), path.join(assetsDir, "gsap.min.js"));
}

export async function renderWithHyperframes({ compDir, out, log = () => {}, quality = "looks" }) {
  const env = { ...process.env };
  if (!env.PRODUCER_HEADLESS_SHELL_PATH) {
    // HyperFrames télécharge chrome-headless-shell via `hyperframes browser ensure`
    // (fait dans le workflow). En local, on laisse le défaut.
  }
  const { stdout, stderr } = await run(
    HF_BIN,
    ["render", compDir, "-o", out, "--fps", "30", "--quality", quality, "--workers", "auto"],
    { cwd: RUNNER_DIR, timeoutMs: 15 * 60 * 1000 },
  );
  log(`hyperframes ok (${(stdout + stderr).trim().split("\n").slice(-2).join(" | ").slice(0, 200)})`);
}

// ---------------------------------------------------------------------------
// Secours FFmpeg + ASS (karaoké)
// ---------------------------------------------------------------------------

function assColor(hex) {
  const h = String(hex || "#ffffff").replace("#", "");
  const r = h.slice(0, 2).padEnd(2, "f");
  const g = h.slice(2, 4).padEnd(2, "f");
  const b = h.slice(4, 6).padEnd(2, "f");
  return `&H00${b}${g}${r}`.toUpperCase();
}

function assTime(sec) {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

export function buildAss({ duration, hook, groups, options, styleId }) {
  const tok = STYLE_TOKENS[styleId] || STYLE_TOKENS.neon;
  const accent = assColor(tok.activeBg);
  const white = "&H00FFFFFF";
  const title = wrapTitle(hook || "", 3);
  const lines = title.lines.map((l) => l.join(" ").replace(/[{}\\]/g, "")).join("\\N");
  const titleSize = Math.max(58, Math.min(92, title.fontSize - 24));
  const events = [];
  if (options.hook !== false && hook) {
    events.push(
      `Dialogue: 0,${assTime(0.15)},${assTime(duration)},Title,,0,0,0,,{\\an8\\pos(540,190)\\fad(180,0)}${lines}`,
    );
  }
  if (options.captions !== false) {
    for (const g of groups) {
      let parts = "";
      for (const w of g.words) {
        const cs = Math.max(8, Math.round((w.e - w.s) * 100));
        parts += `{\\k${cs}}${w.t.replace(/[{}\\]/g, "")} `;
      }
      events.push(`Dialogue: 1,${assTime(g.start)},${assTime(g.end)},Caption,,0,0,0,,{\\an2\\pos(540,1420)}${parts.trim()}`);
    }
  }
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,DejaVu Sans,${titleSize},${white},${white},&H00000000,&H80000000,-1,0,0,0,100,100,1,0,1,7,3,8,60,60,170,1
Style: Caption,DejaVu Sans,78,${accent},${white},&H00000000,&H90000000,-1,0,0,0,100,100,1,0,1,8,3,2,50,50,330,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
}

export async function renderWithFfmpeg({ base, out, ass, tmpDir, log = () => {} }) {
  const assPath = path.join(tmpDir, "subs.ass");
  await writeFile(assPath, ass, "utf8");
  await run(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-i", base, "-vf", "ass=subs.ass", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out],
    { cwd: tmpDir },
  );
  log("ffmpeg/ass ok");
}

// ---------------------------------------------------------------------------
// Orchestration d'un clip
// ---------------------------------------------------------------------------

export async function renderClip({ source, meta, clip, workDir, styleId, options, engine, log = () => {}, quality = "looks", audioMix = null, logoDataUrl = null }) {
  const idx = clip.idx;
  const start = Number(clip.startSec);
  const end = Number(clip.endSec);
  const duration = Math.max(1, end - start);
  const base = path.join(workDir, `base-${idx}.mp4`);
  const finalOut = path.join(workDir, `clip-${idx}.mp4`);
  const coverOut = path.join(workDir, `cover-${idx}.jpg`);

  const { layout } = await prepareBaseClip({ source, meta, start, end, out: base, log });
  // Mixage éventuel (musique d'ambiance, voix-off IA si autorisée, SFX) sur l'audio du clip.
  let baseUsed = base;
  if (hasAudioMix(audioMix)) {
    const mixed = path.join(workDir, `base-mix-${idx}.mp4`);
    baseUsed = await applyAudioMix({ base, out: mixed, duration, mix: audioMix, log });
  }

  const clipWords = (clip.words || [])
    .filter((w) => w.e > start + 0.02 && w.s < end - 0.02)
    .map((w) => ({
      w: String(w.w || "").trim(),
      s: round2(Math.max(0, w.s - start)),
      e: round2(Math.min(duration, w.e - start)),
    }))
    .filter((w) => w.w && w.e > w.s);
  // Si le runner n'a pas reçu les mots (repli), on en dérive depuis les segments.
  const groups = buildCaptionGroups(clipWords, duration);

  let usedEngine = engine === "ffmpeg" ? "ffmpeg" : engine === "remotion" ? "remotion" : "hyperframes";
  let rendered = false;
  let lastError = null;
  let usedScale = null;

  if (engine === "remotion") {
    // Habillage motion design Remotion : images PNG transparentes rendues en 2160×3840
    // (scale 2 = 4K graphique), réduites en 1080×1920 (lanczos) puis composées sur la vidéo de base.
    try {
      const res = await renderOverlayWithRemotion({
        base: baseUsed,
        out: finalOut,
        duration,
        fps: 30,
        scale: remotionScale(),
        props: {
          styleId: styleId in STYLE_TOKENS ? styleId : "neon",
          tokens: STYLE_TOKENS[styleId] || STYLE_TOKENS.neon,
          layout,
          title: buildTitleData(clip.hook || clip.title || ""),
          hook: String(clip.hook || clip.title || ""),
          groups,
          options: options || {},
          logoSrc: logoDataUrl || null,
        },
        log: (m) => log(m),
      });
      usedScale = res.scale;
      if (!existsSync(finalOut)) throw new Error("Remotion n'a pas produit de fichier de sortie");
      usedEngine = "remotion";
      rendered = true;
    } catch (e) {
      lastError = e;
      log(`Remotion en échec pour le clip ${idx + 1}, bascule FFmpeg : ${String(e.message).slice(0, 400)}`);
      usedEngine = "ffmpeg-secours";
    }
  } else if (engine !== "ffmpeg") {
    try {
      const compDir = path.join(workDir, `comp-${idx}`);
      const assetsDir = path.join(compDir, "assets");
      await mkdir(assetsDir, { recursive: true });
      await copyFile(baseUsed, path.join(assetsDir, "base.mp4"));
      await copyFontsAndScripts(assetsDir);
      const html = buildCompositionHtml({
        duration,
        hook: clip.hook || clip.title,
        groups,
        options,
        styleId,
        layout,
      });
      await writeFile(path.join(compDir, "index.html"), html, "utf8");
      await renderWithHyperframes({ compDir, out: finalOut, log, quality });
      if (!existsSync(finalOut)) throw new Error("HyperFrames n'a pas produit de fichier de sortie");
      rendered = true;
    } catch (e) {
      lastError = e;
      log(`HyperFrames en échec pour le clip ${idx + 1}, bascule FFmpeg : ${String(e.message).slice(0, 400)}`);
      usedEngine = "ffmpeg-secours";
    }
  }

  if (!rendered) {
    try {
      const ass = buildAss({ duration, hook: clip.hook || clip.title, groups, options, styleId });
      await renderWithFfmpeg({ base: baseUsed, out: finalOut, ass, tmpDir: workDir, log });
      rendered = true;
    } catch (e2) {
      throw new Error(
        `Rendu impossible (${engine === "remotion" ? "Remotion" : "HyperFrames"}: ${lastError?.message || "non utilisé"} / FFmpeg: ${e2.message})`,
      );
    }
  }

  await extractCover(finalOut, coverOut, duration);
  const finalMeta = await probe(finalOut);
  const stat = await import("node:fs/promises").then((m) => m.stat(finalOut));
  return {
    idx,
    finalPath: finalOut,
    coverPath: coverOut,
    engine: usedEngine,
    layout,
    overlayScale: usedScale,
    durationSec: round2(finalMeta.duration || duration),
    width: finalMeta.width,
    height: finalMeta.height,
    sizeBytes: stat.size,
  };
}
