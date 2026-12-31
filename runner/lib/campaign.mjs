// Campagne « brief-first » : la génération lit UNIQUEMENT le brief (stockage privé)
// et les rushes du dossier raw/ de la campagne.
//
// Conformité anti-IA (campagnes strictes) : ce module n'injecte aucun résumé, aucune voix
// et aucun recadrage IA.
// - Coupe des passages vides / mots parasites : méthode adaptée de video-use (MIT,
//   https://github.com/browser-use/video-use) : coupes sur les frontières de mots,
//   silences >= 0,55 s retirés, marge 60 ms avant / 100 ms après, fondu audio 30 ms
//   à chaque raccord. Audio original conservé et coupé avec la vidéo (aucun autre traitement).
// - Sous-titres : WhisperX (https://github.com/m-bain/whisperX) pour l'alignement
//   mot-à-mot sur l'audio source ; repli Whisper Workers AI si indisponible.
//   Aucun texte n'est réécrit : les mots affichés sont ceux prononcés.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { run } from "./render.mjs";
import { opuscarInfo } from "./opuscar.mjs";

export const VIDEO_EXT_RE = /\.(mp4|mov|m4v|mkv|webm|avi)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const FILLER_RE = /^(euh+|heu+m?|hum+|hmm+|heum|um+|uh+|erm+|mm+|mmm+|ben|bah)$/i;
const PLATFORMS = ["tiktok", "reels", "shorts"];
const STYLES = ["neon", "clean", "emerald", "street", "terracotta", "affiche", "sky", "cinema", "violet", "comic"];
const ENGINES = ["remotion", "hyperframes", "ffmpeg"];

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/** Vrai si le mot est un parasite du langage parlé (euh, hum, um…). */
function isFillerToken(word) {
  const t = String(word ?? "").replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  return Boolean(t) && FILLER_RE.test(t);
}

function clampInt(v, def, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function strList(v, maxItems = 20) {
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, maxItems);
  return [];
}

function sanitizeBrand(v) {
  if (!v || typeof v !== "object") return null;
  const name = String(v.name || "").trim().slice(0, 70);
  const c = v.colors && typeof v.colors === "object" ? v.colors : {};
  const hex = (x) => {
    const s = String(x || "").trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(s) ? s : "";
  };
  const accent = hex(c.accent), bg = hex(c.bg), ink = hex(c.ink);
  if (!name || !accent || !bg || !ink) return null;
  return {
    name,
    category: String(v.category || "autre").slice(0, 40),
    baseStyle: STYLES.includes(v.baseStyle) ? v.baseStyle : "clean",
    colors: { accent, bg, ink },
    font: ["display", "sans", "condensed", "editorial", "serif", "script"].includes(String(v.font)) ? v.font : undefined,
    musicVibe: Array.isArray(v.musicVibe) ? v.musicVibe.map((x) => String(x || "").slice(0, 40)).filter(Boolean).slice(0, 6) : [],
  };
}

function rawBasename(v) {
  const base = String(v ?? "").replace(/\\/g, "/").split("/").pop() || "";
  return base.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 120);
}

const CTA_NAME_RE =
  /(?:^|[^a-z0-9])(cta|call[\s_-]*to[\s_-]*action|appel[\s_-]*a[\s_-]*l[\s_-]*action|outro|end[\s_-]*screen|end[\s_-]*card|endcard)(?=$|[^a-z0-9])/i;
const BROLL_NAME_RE =
  /(?:^|[^a-z0-9])(b[\s_-]?rolls?|brolls?|cutaways?|inserts?|illustrations?|plans?[\s_-]*de[\s_-]*coupe)(?=$|[^a-z0-9])/i;
const CTA_SPEECH_RE =
  /\b(lien (?:est )?en bio|dans la bio|abonne[- ]toi|abonnes[- ]toi|rejoins[- ]moi|suis[- ]moi|clique(?:z)? (?:sur|ici)|code promo|rendez-vous (?:sur|en)|direction (?:le lien|ma chaîne)|active la cloche|commente (?:le mot|sous))\b/gi;

// Rôle d'un fichier vidéo : indiqué par le Drive (brief.mediaRoles) ou par son nom ;
// « auto » = vidéo principale à classer par le moteur en l'ouvrant (parole, silence, CTA).
export function roleFromFileName(name) {
  const base = String(name || "");
  if (CTA_NAME_RE.test(base)) return "cta";
  if (BROLL_NAME_RE.test(base)) return "broll";
  return "auto";
}

export function resolveVideoRole(name, mediaRoles, fromDrive = false) {
  const map = mediaRoles && typeof mediaRoles === "object" ? mediaRoles : {};
  const explicit = map[name];
  if (explicit === "cta" || explicit === "broll") return explicit;
  if (explicit === "music" || explicit === "logo") return "asset";
  if (explicit === "auto") return "auto";
  // Heuristique de nom réservée aux fichiers importés du Drive : une vidéo d'un projet classique
  // (« outro-interview.mp4 », « insert-plateau.mov »…) reste toujours une vidéo à clipper.
  if (fromDrive) return roleFromFileName(name);
  return "auto";
}

/**
 * Vrai si la transcription ressemble à un appel à l'action (CTA) : vidéo courte (20 s max)
 * avec au moins deux formulations fortes (lien en bio, abonne-toi, code promo…).
 */
export function looksLikeCtaText(text, durationSec, wordCount) {
  const t = String(text || "");
  if (!t || !Number.isFinite(durationSec) || durationSec > 20 || durationSec < 1) return false;
  if (!Number.isFinite(wordCount) || wordCount > 110) return false;
  const found = new Set((t.match(CTA_SPEECH_RE) || []).map((m) => m.toLowerCase().trim()));
  return found.size >= 2;
}

function sanitizeMediaRoles(v) {
  const out = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, role] of Object.entries(v)) {
    const name = String(k || "").slice(0, 120);
    if (name && ["auto", "cta", "broll", "logo", "music"].includes(role)) out[name] = role;
  }
  return out;
}

/** Normalise le contenu de brief.json (valeurs par défaut sûres). */
export function normalizeBrief(raw, fallbackSlug = "") {
  const b = raw && typeof raw === "object" ? raw : {};
  const minDur = clampInt(b.minDur, 15, 10, 90);
  let maxDur = clampInt(b.maxDur, 60, 12, 120);
  if (maxDur <= minDur + 4) maxDur = Math.min(120, minDur + 15);
  const lang = String(b.language ?? "auto").toLowerCase();
  // Campagne stricte : zéro IA ajoutée (aucun texte réécrit par LLM, aucune voix-off IA, aucun recadrage IA).
  // - "strict": true explicite → strict ;
  // - "strict" absent + "voiceover": false (anciens briefs « Sans voix-off ») → strict ;
  // - sinon → non strict.
  const strict = b.strict === true || (b.strict === undefined && b.voiceover === false);
  return {
    slug: String(b.slug || fallbackSlug || ""),
    name: String(b.name || b.slug || fallbackSlug || "Projet").slice(0, 120),
    // Brief libre : consignes pour l'IA quand elle est autorisée.
    // Même limite que le brief côté studio (UI + Worker) : les briefs en fichiers longs ne sont pas tronqués avant l'analyse.
    notes: String(b.notes || "").replace(/\s+/g, " ").trim().slice(0, 6000),
    strict,
    // La voix-off IA a été retirée : le champ voiceover reste pour la compatibilité des anciens briefs.
    voiceover: strict ? false : b.voiceover !== false,
    cpm: b.cpm != null && Number.isFinite(Number(b.cpm)) ? Number(b.cpm) : null,
    geo: strList(b.geo, 12),
    tags: strList(b.tags, 15).map((t) => (t.startsWith("#") ? t : `#${t}`)),
    forbidden: strList(b.forbidden, 20),
    accounts: Array.isArray(b.accounts)
      ? b.accounts
          .filter((a) => a && typeof a === "object" && a.handle)
          .map((a) => ({ network: String(a.network || "compte").slice(0, 24), handle: String(a.handle).slice(0, 60) }))
          .slice(0, 12)
      : [],
    logo: rawBasename(b.logo),
    music: rawBasename(b.music),
    // Plusieurs musiques (import Drive) : le moteur en choisit une différente par clip.
    musics: Array.from(
      new Set([rawBasename(b.music), ...strList(b.musics, 12).map(rawBasename)].filter(Boolean)),
    ).slice(0, 12),
    platform: PLATFORMS.includes(b.platform) ? b.platform : "tiktok",
    style: STYLES.includes(b.style) ? b.style : "neon",
    engine: ENGINES.includes(b.engine) ? b.engine : "hyperframes",
    language: /^[a-z]{2}(-[a-z]{2})?$|^auto$/.test(lang) ? lang : "auto",
    // Champ de compatibilité : 0 = auto (tous les passages viraux, aucun plafond).
    clipCount: b.clipCount != null ? clampInt(b.clipCount, 0, 0, 10000) : 0,
    minDur,
    maxDur,
    // Base de montage toujours active : coupe des silences et SFX restent appliqués.
    sfx: true,
    cutSilences: true,
    // Rôles des fichiers importés du Drive (CTA, B-roll, vidéo à analyser) + lien du dossier.
    mediaRoles: sanitizeMediaRoles(b.mediaRoles),
    // Correspondance nom de fichier local → identifiant Drive (nécessaire pour le rôle auto/broll/cta).
    driveFiles: b.driveFiles && typeof b.driveFiles === "object" && !Array.isArray(b.driveFiles)
      ? Object.fromEntries(Object.entries(b.driveFiles).filter(([k, v]) => k && typeof v === "string").slice(0, 5000))
      : {},
    driveUrl: /^https?:\/\//i.test(String(b.driveUrl || "")) ? String(b.driveUrl).slice(0, 600) : "",
    // Vidéos de référence pour apprendre le montage (3 max) et dernier profil appris.
    referenceUrls: strList(b.referenceUrls, 3).filter((u) => /^https?:\/\/[^\s]+$/i.test(u)).slice(0, 3),
    referenceStyle: b.referenceStyle && typeof b.referenceStyle === "object" ? b.referenceStyle : null,
    brandKit: sanitizeBrand(b.brandKit),
    favorites: strList(b.favorites, 1000),
    paused: b.paused === true,
    ...(["display", "sans", "condensed", "editorial", "serif", "script"].includes(String(b.typography))
      ? { typography: String(b.typography) }
      : {}),
    // Direction artistique Lemo-Opuscar (complément du montage) : slug du catalogue sinon rien.
    ...(opuscarInfo(b.da) ? { da: String(b.da) } : {}),
  };
}

/**
 * Applique au brief normalisé les réglages portés par le projet de génération (style, moteur,
 * plateforme, langue, durées choisis au lancement ou via « Changer de style »).
 * Ils priment sur le brief : changer de style relance bien un montage dans le nouveau style.
 */
export function applyProjectRunSettings(brief, project) {
  const p = project && typeof project === "object" ? project : {};
  const out = { ...brief };
  if (STYLES.includes(p.style)) out.style = p.style;
  if (ENGINES.includes(p.engine)) out.engine = p.engine;
  if (PLATFORMS.includes(p.platform)) out.platform = p.platform;
  const lang = String(p.language ?? "").toLowerCase();
  if (/^[a-z]{2}(-[a-z]{2})?$|^auto$/.test(lang)) out.language = lang;
  const minDur = clampInt(p.minDur, NaN, 10, 90);
  const maxDur = clampInt(p.maxDur, NaN, 12, 120);
  if (Number.isFinite(minDur)) out.minDur = minDur;
  if (Number.isFinite(maxDur)) out.maxDur = maxDur;
  if (out.maxDur <= out.minDur + 4) out.maxDur = Math.min(120, out.minDur + 15);
  return out;
}

/** Liste les vidéos du dossier raw/ de la campagne (et rien d'autre). */
export async function listRawVideos(campaignDir) {
  const rawDir = path.join(campaignDir, "raw");
  if (!existsSync(rawDir)) return [];
  const names = await readdir(rawDir);
  const out = [];
  for (const name of names.sort((a, b) => a.localeCompare(b, "fr"))) {
    if (name.startsWith(".") || !VIDEO_EXT_RE.test(name)) continue;
    const p = path.join(rawDir, name);
    const st = await stat(p).catch(() => null);
    if (st && st.isFile() && st.size > 1024) out.push({ name, path: p, size: st.size });
  }
  return out;
}

/** Fichier du dossier raw/ (musique d'ambiance par ex.) ; aucun autre dossier n'est lu. */
export function resolveRawFile(campaignDir, relName, kind = "any") {
  const base = rawBasename(relName);
  if (!base) return null;
  if (kind === "audio" && !AUDIO_EXT_RE.test(base) && !VIDEO_EXT_RE.test(base)) return null;
  const p = path.join(campaignDir, "raw", base);
  return existsSync(p) ? p : null;
}

// ---------------------------------------------------------------------------
// Coupe des passages vides (adapté de video-use)
// ---------------------------------------------------------------------------

/**
 * Construit le plan de coupe : enlève les mots parasites (euh, hum, um…) et les
 * silences entre les mots (>= minGap), avec marges et sans jamais couper un mot.
 */
export function buildCutPlan(words, duration, opts = {}) {
  const minGap = opts.minGap ?? 0.55;
  const padStart = opts.padStart ?? 0.06;
  const padEnd = opts.padEnd ?? 0.1;
  const clean = (words || [])
    .filter((w) => w && w.w && Number.isFinite(w.s) && Number.isFinite(w.e) && w.e > w.s && w.s < duration)
    .sort((a, b) => a.s - b.s);
  const full = { applied: false, segments: [{ start: 0, end: duration }], removedSec: 0, fillerRemoved: 0, gapsCut: 0 };
  if (clean.length < 4) return full;

  const fillers = [];
  const kept = [];
  for (const w of clean) {
    if (isFillerToken(w.w)) {
      fillers.push(w);
      continue;
    }
    kept.push(w);
  }
  if (kept.length < 4) return full;

  const segments = [];
  let cur = null;
  for (const w of kept) {
    const s = Math.max(0, w.s - padStart);
    const e = Math.min(duration, w.e + padEnd);
    if (!cur) cur = { start: s, end: e };
    else if (s - cur.end >= minGap) {
      segments.push(cur);
      cur = { start: s, end: e };
    } else cur.end = Math.max(cur.end, e);
  }
  if (cur) segments.push(cur);

  // Colle les micro-segments (< 0,45 s) au voisin pour éviter des raccords hachés.
  const merged = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (prev && (seg.end - seg.start < 0.45 || prev.end - prev.start < 0.45)) prev.end = Math.max(prev.end, seg.end);
    else merged.push({ ...seg });
  }
  if (merged.length) {
    if (merged[0].start < 0.35) merged[0].start = 0;
    if (duration - merged[merged.length - 1].end < 0.45) merged[merged.length - 1].end = duration;
  }

  // Mots parasites restés À L'INTÉRIEUR d'un segment (entourés de mots à moins de 0,55 s) :
  // on excise leur plage audio (marge 30 ms de part et d'autre) pour qu'ils disparaissent vraiment.
  const holePad = 0.03;
  const hasWord = (a, b) => kept.some((k) => k.s >= a - 0.08 && k.e <= b + 0.12);
  const segs = [];
  for (const seg of merged) {
    const inside = fillers.filter((f) => f.e > seg.start + 0.15 && f.s < seg.end - 0.15).sort((a, b) => a.s - b.s);
    if (!inside.length) {
      segs.push({ ...seg });
      continue;
    }
    const pieces = [];
    let cursor = seg.start;
    for (const f of inside) {
      const holeS = Math.max(cursor, f.s - holePad);
      const holeE = Math.min(seg.end, f.e + holePad);
      if (holeS - cursor >= 0.2 || hasWord(cursor, holeS)) pieces.push({ start: cursor, end: holeS });
      cursor = Math.max(cursor, holeE);
    }
    if (seg.end - cursor >= 0.2 || hasWord(cursor, seg.end)) pieces.push({ start: cursor, end: seg.end });
    // Segment trop court pour être coupé proprement : on le garde tel quel (le filler y reste).
    if (pieces.length) segs.push(...pieces);
    else segs.push({ ...seg });
  }
  const keptDur = segs.reduce((n, s) => n + Math.max(0, s.end - s.start), 0);
  const removedSec = Math.max(0, duration - keptDur);
  if (!segs.length || removedSec < 0.8) return full;
  // Trop agressif (plus de 60 segments ou moins de 35 % conservé) : on ne coupe pas.
  if (segs.length > 60 || keptDur < Math.max(6, duration * 0.35)) {
    return { ...full, fillerRemoved: 0, skipped: "coupe trop agressive" };
  }
  // Ne compte comme retirés que les parasites réellement absents des segments conservés.
  const fillerLeft = fillers.filter((f) => segs.some((s) => f.s >= s.start - 0.02 && f.e <= s.end + 0.02));
  return {
    applied: true,
    segments: segs.map((s) => ({ start: round3(s.start), end: round3(s.end) })),
    removedSec: Math.round(removedSec * 100) / 100,
    fillerRemoved: fillers.length - fillerLeft.length,
    gapsCut: Math.max(0, segs.length - 1),
  };
}

/** Temps d'origine → temps du montage compacté. */
export function remapTime(t, plan) {
  if (!plan || !plan.applied) return t;
  let base = 0;
  for (const seg of plan.segments) {
    if (t < seg.start) return base;
    if (t <= seg.end) return base + (t - seg.start);
    base += seg.end - seg.start;
  }
  return base;
}

/** Temps du montage compacté → temps d'origine du rush (pour retrouver la plage d'un clip). */
export function unmapTime(t, plan) {
  if (!plan || !plan.applied) return t;
  let base = 0;
  for (const seg of plan.segments) {
    const len = Math.max(0, seg.end - seg.start);
    if (t <= base + len) return seg.start + Math.max(0, t - base);
    base += len;
  }
  const last = plan.segments[plan.segments.length - 1];
  return last ? last.end : t;
}

/** Décale les mots (horodatages WhisperX/Whisper) sur la timeline compactée. */
export function remapWords(words, plan) {
  if (!plan || !plan.applied) return words || [];
  const out = [];
  const dropFillers = Number(plan.fillerRemoved || 0) > 0;
  for (const w of words || []) {
    // Mots parasites retirés de l'audio : pas de sous-titre non plus.
    if (dropFillers && isFillerToken(w.w)) continue;
    let base = 0;
    let hit = null;
    for (const seg of plan.segments) {
      if (w.s >= seg.start - 0.03 && w.e <= seg.end + 0.08 && w.e > seg.start) {
        hit = { base, seg };
        break;
      }
      base += seg.end - seg.start;
    }
    if (!hit) continue;
    const s = Math.max(0, hit.base + Math.max(0, w.s - hit.seg.start));
    const e = Math.max(s + 0.05, hit.base + Math.min(hit.seg.end - hit.seg.start, w.e - hit.seg.start));
    out.push({ w: w.w, s: round3(s), e: round3(e) });
  }
  return out;
}

/** Applique le plan de coupe : coupe vidéo + audio original ensemble (fondu 30 ms aux raccords). */
export async function applyCutPlan({ source, plan, out, log = () => {} }) {
  const segs = plan.segments;
  const parts = [];
  const concatIn = [];
  segs.forEach((seg, i) => {
    const s = seg.start.toFixed(3);
    const e = seg.end.toFixed(3);
    const len = Math.max(0.1, seg.end - seg.start);
    parts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${i}]`);
    parts.push(
      `[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.03,afade=t=out:st=${Math.max(0, len - 0.03).toFixed(3)}:d=0.03[a${i}]`,
    );
    concatIn.push(`[v${i}][a${i}]`);
  });
  parts.push(`${concatIn.join("")}concat=n=${segs.length}:v=1:a=1[v][a]`);
  await run("ffmpeg", [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", source,
    "-filter_complex", parts.join(";"),
    "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
    "-movflags", "+faststart",
    out,
  ]);
  log(`passages vides coupés : ${plan.removedSec.toFixed(1)} s retirés (${segs.length} segments conservés, ${plan.gapsCut} silences, ${plan.fillerRemoved} mots parasites)`);
  return out;
}

// ---------------------------------------------------------------------------
// Transcription WhisperX (alignement mot-à-mot sur l'audio source)
// ---------------------------------------------------------------------------

/** Retourne les mots [{w,s,e}] alignés par WhisperX, ou null si indisponible/échec. */
export async function transcribeWithWhisperX(sourcePath, dir, language, log = () => {}) {
  if (String(process.env.WHISPERX || "1") === "0") return null;
  try {
    const help = await run("whisperx", ["--help"], { allowFail: true, timeoutMs: 30000 });
    if (help.code !== 0) {
      log("whisperx non installé → repli Whisper (Workers AI)");
      return null;
    }
    const outDir = path.join(dir, "whisperx-out");
    await mkdir(outDir, { recursive: true });
    const wav = path.join(dir, "whisperx.wav");
    await run("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", sourcePath, "-vn", "-ac", "1", "-ar", "16000", wav]);
    const model = process.env.WHISPERX_MODEL || "small";
    const args = [
      wav,
      "--model", model,
      "--compute_type", "int8",
      "--batch_size", "4",
      "--output_format", "json",
      "--output_dir", outDir,
    ];
    if (language && language !== "auto") args.push("--language", String(language).slice(0, 2));
    log(`transcription WhisperX (modèle ${model}, alignement mot-à-mot)…`);
    const res = await run("whisperx", args, { allowFail: true, timeoutMs: 18 * 60 * 1000 });
    if (res.code !== 0) {
      log(`whisperx échoué (code ${res.code}) : ${String(res.stderr || "").trim().split("\n").slice(-2).join(" | ").slice(0, 240)} → repli Whisper`);
      return null;
    }
    const files = await readdir(outDir);
    const jsonName = files.find((f) => f.endsWith(".json"));
    if (!jsonName) {
      log("whisperx : aucun JSON produit → repli Whisper");
      return null;
    }
    const data = JSON.parse(await readFile(path.join(outDir, jsonName), "utf8"));
    const words = [];
    for (const seg of data.segments || []) {
      const segStart = Number(seg.start ?? 0);
      const segEnd = Number(seg.end ?? segStart);
      if (Array.isArray(seg.words) && seg.words.length) {
        for (const w of seg.words) {
          const t = String(w.word ?? w.text ?? "").trim();
          const s = Number(w.start);
          const e = Number(w.end);
          if (t && Number.isFinite(s) && Number.isFinite(e) && e > s) words.push({ w: t, s: round3(s), e: round3(e) });
        }
      } else if (seg.text) {
        const parts = String(seg.text).trim().split(/\s+/).filter(Boolean);
        const step = parts.length ? (segEnd - segStart) / parts.length : 0;
        parts.forEach((p, i) => words.push({ w: p, s: round3(segStart + i * step), e: round3(segStart + (i + 1) * step) }));
      }
    }
    if (words.length < 8) {
      log("whisperx : moins de 8 mots alignés → repli Whisper");
      return null;
    }
    words.sort((a, b) => a.s - b.s);
    log(`whisperx ok : ${words.length} mots alignés`);
    return words;
  } catch (e) {
    log(`whisperx erreur : ${String(e?.message || e).slice(0, 200)} → repli Whisper`);
    return null;
  }
}
