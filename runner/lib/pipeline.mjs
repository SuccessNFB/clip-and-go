// Étapes communes du pipeline campagne (lot rapide et pipeline classique) :
// - état et instantané du point de reprise ;
// - chargement des musiques / CTA / B-rolls et plan de sélection du lot rapide ;
// - payload de publication et métadonnées par clip.
// Module pur ou à dépendances injectées pour rester testable sans réseau ni sandbox.

import { resolveRawFile } from "./campaign.mjs";
import { rankBrollFiles } from "./render.mjs";

/** Noms des musiques du brief (musique principale + musiques multiples), sans doublon. */
export function campaignMusicNames(brief) {
  const names = [];
  for (const n of [brief?.music, ...(brief?.musics || [])]) if (n && !names.includes(n)) names.push(n);
  return names;
}

/** Charge les musiques du brief depuis raw/ ; `onMissing` signale celles introuvables. */
export function loadMusicItems(names, campDir, onMissing = () => {}) {
  const items = [];
  for (const name of names) {
    const p = resolveRawFile(campDir, name, "audio");
    if (p) items.push({ name, path: p });
    else onMissing(name);
  }
  return items;
}

/** Médias d'un pool (B-rolls ou CTA) depuis raw/ : seuls les fichiers lisibles d'au moins 0,8 s sont gardés. */
export async function probeCampaignAssets(campDir, names, probeFn) {
  const out = [];
  for (const name of names) {
    const p = resolveRawFile(campDir, name, "video") || resolveRawFile(campDir, name);
    if (!p) continue;
    try {
      const meta = await probeFn(p);
      if (Number(meta?.duration || 0) >= 0.8) out.push({ name, path: p, meta });
    } catch {
      // Média illisible : ignoré, comme un fichier absent.
    }
  }
  return out;
}

/** Texte d'un clip (copy + paroles de sa plage) pour choisir les B-rolls pertinents. */
export function clipTextWithWords(clip, talk) {
  const parts = [clip.title, clip.hook, clip.caption, clip.description, clip.quote];
  if (talk?.words?.length) {
    const s = Number(clip.startSec) || 0;
    const e = Number(clip.endSec) || 0;
    parts.push(talk.words.filter((w) => w.e > s && w.s < e).map((w) => w.w).join(" "));
  }
  return parts.filter(Boolean).join(" ");
}

/**
 * Plan de sélection des assets du lot rapide : noms de CTA (2 max), toutes les musiques du brief
 * dans l'ordre (le worker garde les 2 premières réellement téléchargées, comme avant), et pour
 * chaque clip le premier B-roll dont le nom correspond au contenu (8 noms max, sans doublon).
 * Ne télécharge rien : `resolveFastAssets` matérialise ensuite les fichiers avec le worker.
 */
export function planFastAssetSelection({
  sets,
  selected,
  talksByName,
  brief,
  campDir = "",
  maxBroll = 8,
  maxCta = 2,
} = {}) {
  const ctaNames = (Array.isArray(sets?.ctas) ? sets.ctas : [])
    .slice(0, Math.max(0, maxCta))
    .map((f) => f.name)
    .filter(Boolean);
  const musicNames = campaignMusicNames(brief);
  const brollPool = (Array.isArray(sets?.brolls) ? sets.brolls : []).map((f) => ({
    ...f,
    path: campDir ? `${campDir.replace(/\/+$/, "")}/raw/${f.name}` : `raw/${f.name}`,
  }));
  const brollNames = [];
  for (const cl of Array.isArray(selected) ? selected : []) {
    const talk = talksByName?.get ? talksByName.get(cl.sourceName) : talksByName?.[cl.sourceName];
    const ranked = rankBrollFiles(clipTextWithWords(cl, talk), brollPool);
    for (const item of ranked.slice(0, 1)) {
      if (item?.file?.name && !brollNames.includes(item.file.name)) brollNames.push(item.file.name);
    }
    if (brollNames.length >= maxBroll) break;
  }
  return { ctaNames, musicNames, brollNames };
}

/**
 * Matérialise les assets du lot rapide sans changer le comportement d'origine : seuls les
 * téléchargements réussis sont retenus (pas de fichier partiel réutilisé), les CTA et B-rolls
 * doivent durer au moins 0,8 s, et les musiques sont parcourues dans l'ordre jusqu'à en obtenir 2.
 */
export async function resolveFastAssets({
  plan,
  ensureRaw,
  hasRaw = () => true,
  probe,
  maxCta = 2,
  maxMusic = 2,
  maxBroll = 8,
  onError = () => {},
} = {}) {
  const ctaAssets = [];
  for (const name of (plan?.ctaNames || []).slice(0, Math.max(0, maxCta))) {
    try {
      const p = await ensureRaw(name);
      if (!p) continue;
      const meta = await probe(p);
      if (Number(meta?.duration || 0) >= 0.8) ctaAssets.push({ name, path: p, meta });
    } catch (e) {
      onError("CTA", name, e);
    }
  }
  const musicItems = [];
  for (const name of plan?.musicNames || []) {
    if (musicItems.length >= maxMusic) break;
    if (!hasRaw(name)) continue;
    try {
      const p = await ensureRaw(name);
      if (p) musicItems.push({ name, path: p });
    } catch (e) {
      onError("musique", name, e);
    }
  }
  const brollAssets = [];
  for (const name of (plan?.brollNames || []).slice(0, Math.max(0, maxBroll))) {
    if (!hasRaw(name)) continue;
    try {
      const p = await ensureRaw(name);
      if (!p) continue;
      const meta = await probe(p);
      if (Number(meta?.duration || 0) >= 0.8) brollAssets.push({ name, path: p, meta });
    } catch (e) {
      onError("B-roll", name, e);
    }
  }
  return { ctaAssets, musicItems, brollAssets };
}

/**
 * État initial du point de reprise d'un projet campagne, partagé par le lot rapide et le
 * pipeline classique. Le lot rapide suit aussi `treatedVideos` (talks analysés sans clip).
 */
export function initCampaignCheckpoint(savedCp = {}, { campaignClipped = [], skipClipped = true, fastBatch = false } = {}) {
  const saved = savedCp && typeof savedCp === "object" ? savedCp : {};
  const doneSet = new Set();
  for (const n of Array.isArray(saved.doneVideos) ? saved.doneVideos : []) {
    if (typeof n === "string" && n) doneSet.add(n);
  }
  const treatedSet = new Set();
  if (fastBatch) {
    for (const n of Array.isArray(saved.treatedVideos) ? saved.treatedVideos : []) {
      if (typeof n === "string" && n) treatedSet.add(n);
    }
  }
  for (const n of doneSet) treatedSet.add(n);
  if (skipClipped && Array.isArray(campaignClipped)) {
    for (const n of campaignClipped) {
      if (typeof n === "string" && n) {
        doneSet.add(n);
        if (fastBatch) treatedSet.add(n);
      }
    }
  }
  const qualityEmpty =
    saved.qualityEmpty && typeof saved.qualityEmpty === "object"
      ? {
          minScore: Number(saved.qualityEmpty.minScore) || 90,
          raws: Math.max(0, Math.round(Number(saved.qualityEmpty.raws) || 0)),
        }
      : null;
  return {
    doneSet,
    treatedSet,
    idxOffset: Math.max(0, Math.round(Number(saved.nextIdx) || 0)),
    publishedBefore: Math.max(0, Math.round(Number(saved.totalClips) || 0)),
    sessions: Math.max(0, Math.round(Number(saved.sessions) || 0)) + 1,
    transcriptSources: Array.isArray(saved.transcriptSources) ? [...saved.transcriptSources] : [],
    skippedRaw: Array.isArray(saved.skippedRaw) ? [...saved.skippedRaw] : [],
    inventory: Array.isArray(saved.inventory) ? [...saved.inventory] : [],
    clipMetas: Array.isArray(saved.clipMetas) ? [...saved.clipMetas] : [],
    firstDuration: Number(saved.firstDuration) || 0,
    anyCut: saved.anyCut === true,
    qualityEmpty,
  };
}

/** Instantané du checkpoint envoyé à l'API. `fastBatch` ajoute treatedVideos et le drapeau. */
export function checkpointSnapshot(
  {
    doneSet,
    treatedSet,
    idxOffset = 0,
    totalClips = 0,
    inventory = [],
    skippedRaw = [],
    transcriptSources = [],
    clipMetas = [],
    firstDuration = 0,
    anyCut = false,
    qualityEmpty = null,
    sessions = 1,
  } = {},
  { fastBatch = false } = {},
) {
  const snap = {
    doneVideos: [...(doneSet || [])],
    nextIdx: Math.max(0, Math.round(Number(idxOffset) || 0)),
    totalClips: Math.max(0, Math.round(Number(totalClips) || 0)),
    inventory,
    skippedRaw,
    transcriptSources,
    clipMetas,
    firstDuration,
    anyCut,
    qualityEmpty,
    sessions,
  };
  if (fastBatch) {
    snap.treatedVideos = [...(treatedSet || [])];
    snap.fastBatch = true;
  }
  return snap;
}

/** Payload d'un clip publié (URLs GitHub + copy + moteur + dimensions). */
export function buildPublishedClipPayload(rendered, urls, { defaultWidth = 1080, defaultHeight = 1920 } = {}) {
  const urlByIdx = new Map((Array.isArray(urls) ? urls : []).map((u) => [u.idx, u]));
  return (Array.isArray(rendered) ? rendered : []).map((r) => {
    const u = urlByIdx.get(r.idx) || {};
    return {
      idx: r.idx,
      videoUrl: u.videoUrl,
      coverUrl: u.coverUrl,
      renderEngine: r.engine,
      width: r.width || defaultWidth,
      height: r.height || defaultHeight,
      durationSec: r.durationSec,
      sizeBytes: r.sizeBytes,
      title: r.title,
      hook: r.hook,
      description: r.description,
      caption: r.caption,
      hashtags: r.hashtags,
      quote: r.quote,
      reason: r.reason,
      startSec: r.startSec,
      endSec: r.endSec,
      score: r.score,
    };
  });
}

/** Métadonnées conservées dans le manifeste pour un clip rendu. */
export function buildClipMetaEntries(
  rendered,
  { defaultWidth = 2160, defaultHeight = 3840, defaultEngine = "hyperframes" } = {},
) {
  return (Array.isArray(rendered) ? rendered : []).map((r) => ({
    idx: r.idx,
    engine: r.engine || defaultEngine,
    layout: r.layout || null,
    width: r.width || defaultWidth,
    height: r.height || defaultHeight,
    durationSec: r.durationSec,
    overlayScale: r.overlayScale ?? null,
    broll: Number(r.broll) || 0,
    cta: Boolean(r.cta),
    ctaName: r.ctaName || null,
    musicName: r.musicName || null,
    sourceFile: r.sourceFile || null,
    rawStart: r.rawStart ?? null,
    rawEnd: r.rawEnd ?? null,
    cutApplied: Boolean(r.cutApplied),
    rhythm: r.rhythm || null,
  }));
}
