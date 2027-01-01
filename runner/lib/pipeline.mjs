// Étapes communes du pipeline campagne (lot rapide et pipeline classique) :
// - état et instantané du point de reprise ;
// - chargement des musiques / CTA / B-rolls et plan de sélection du lot rapide ;
// - payload de publication et métadonnées par clip.
// Module pur ou à dépendances injectées pour rester testable sans réseau ni sandbox.

import { resolveRawFile } from "./campaign.mjs";
import { rankBrollFiles } from "./render.mjs";

// Humeurs musicales : mots-clés du nom du fichier audio et du texte du clip.
const MOOD_GROUPS = {
  lifestyle: ["lifestyle", "lofi", "lo-fi", "chill", "calme", "detente", "soleil", "sun", "summer", "ete", "matin", "morning", "cafe", "coffee", "quotidien", "vlog", "aesthetic", "soft", "douce", "douceur", "journee", "balade", "nature", "walk", "cooking", "cuisine", "maison", "home"],
  coaching: ["coaching", "coach", "podcast", "talk", "voix", "voice", "studio", "micro", "conseil", "interview", "formation", "lecon", "masterclass", "debrief", "mentor", "accompagnement", "expert"],
  motivation: ["motivation", "motivate", "motivating", "epic", "heroic", "inspirant", "inspiration", "punchy", "energique", "energetic", "power", "victoire", "win", "gym", "sport", "running", "training", "workout", "fight", "boxe", "intense", "depassement", "objectif", "discipline"],
  business: ["business", "finance", "money", "argent", "corporate", "startup", "success", "reussite", "ambition", "pro", "professionnel", "marche", "bourse", "crypto", "vente", "sales", "marketing", "client", "entreprise"],
  humour: ["funny", "humour", "comedy", "drole", "meme", "playful", "ludique", "cartoon", "quirky", "comic", "rire", "blague", "detente"],
  emotion: ["emotion", "emotional", "piano", "triste", "sad", "melancolique", "reflexion", "story", "histoire", "touchant", "espoir", "hope", "cinema", "cinematique", "sensibles", "larmes"],
  soiree: ["party", "fete", "soiree", "club", "dance", "dancefloor", "electro", "techno", "house", "afro", "amapiano", "groove", "funk", "disco", "tiktok", "trend", "viral"],
  tension: ["suspense", "tension", "mystere", "mystery", "dark", "sombre", "trap", "drill", "rap", "hiphop", "street", "agressif", "hard", "urbain"],
};

function normalizeTokens(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
}

/** Humeurs dominantes d'un texte de clip (titre, accroche, transcription). */
export function inferClipMoods(text) {
  const tokens = normalizeTokens(text);
  const counts = [];
  for (const [mood, words] of Object.entries(MOOD_GROUPS)) {
    let n = 0;
    for (const t of tokens) {
      for (const w of words) {
        if (t === w || (w.length >= 5 && (t.startsWith(w) || w.startsWith(t)))) n += 1;
      }
    }
    counts.push([mood, n]);
  }
  counts.sort((a, b) => b[1] - a[1]);
  const best = counts.filter(([, n]) => n > 0).slice(0, 2).map(([m]) => m);
  return best;
}

/** Humeurs reconnues dans le nom d'une musique (ex. « coaching-live.mp3 »). */
export function musicNameMoods(name) {
  const tokens = normalizeTokens(String(name || "").replace(/\.[a-z0-9]{2,5}$/i, ""));
  const moods = [];
  for (const [mood, words] of Object.entries(MOOD_GROUPS)) {
    for (const t of tokens) {
      if (words.some((w) => t === w || (w.length >= 5 && (t.startsWith(w) || w.startsWith(t))))) {
        if (!moods.includes(mood)) moods.push(mood);
        break;
      }
    }
  }
  return moods;
}

/** Score d'une musique pour un texte de clip : humeurs communes + mots du nom + univers de marque. */
export function scoreMusicForClip(name, clipText, brand = null, used = new Set()) {
  const clipMoods = inferClipMoods(clipText);
  const fileMoods = musicNameMoods(name);
  let score = 0;
  for (const m of fileMoods) {
    if (clipMoods.includes(m)) score += 6;
  }
  const clipTokens = new Set(normalizeTokens(clipText));
  let tokenHits = 0;
  for (const t of normalizeTokens(String(name || "").replace(/\.[a-z0-9]{2,5}$/i, ""))) {
    if (t.length >= 4 && clipTokens.has(t)) tokenHits++;
  }
  score += Math.min(6, tokenHits * 2);
  const vibes = Array.isArray(brand?.musicVibe) ? brand.musicVibe : [];
  for (const v of vibes) {
    const vt = normalizeTokens(v);
    if (vt.some((t) => normalizeTokens(name).includes(t))) score += 2;
  }
  if (used.has(name)) score -= 1;
  return score;
}

/** Classe les musiques du projet pour un clip et choisit la plus adaptée (rotation en cas d'égalité). */
export function pickMusicForClip(clipText, musicItems, { idx = 0, brand = null, used = null } = {}) {
  const list = Array.isArray(musicItems) ? musicItems.filter((m) => m?.path) : [];
  if (!list.length) return null;
  const scored = list.map((item) => ({ item, score: scoreMusicForClip(item.name, clipText, brand, used || new Set()) }));
  const bestScore = Math.max(...scored.map((s) => s.score));
  const top = scored.filter((s) => s.score === bestScore);
  // Parmi les meilleures, rotation par index de clip pour varier d'un clip à l'autre.
  return top[Math.abs(Math.trunc(Number(idx) || 0)) % top.length].item;
}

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
  maxBroll = 12,
  maxCta = 2,
  audioNames = null,
} = {}) {
  const ctaNames = (Array.isArray(sets?.ctas) ? sets.ctas : [])
    .slice(0, Math.max(0, maxCta))
    .map((f) => f.name)
    .filter(Boolean);
  // Toutes les musiques du projet (pas une musique unique imposée) : classées selon les
  // humeurs des clips sélectionnés, puis téléchargées en nombre limité pour être analysées.
  const allAudio = [];
  for (const n of [...(Array.isArray(audioNames) ? audioNames : []), ...campaignMusicNames(brief)]) {
    const name = String(n || "").trim();
    if (name && !allAudio.includes(name)) allAudio.push(name);
  }
  const selectedText = (Array.isArray(selected) ? selected : [])
    .map((cl) => clipTextWithWords(cl, talksByName?.get ? talksByName.get(cl.sourceName) : talksByName?.[cl.sourceName]))
    .join(" ");
  const audioRanked = allAudio
    .map((name, order) => ({ name, order, score: scoreMusicForClip(name, selectedText, brief?.brandKit) }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.name);
  const favSet = new Set(Array.isArray(brief?.favorites) ? brief.favorites : []);
  const brollPool = (Array.isArray(sets?.brolls) ? sets.brolls : []).map((f) => ({
    ...f,
    favorite: favSet.has(f.name),
    path: campDir ? `${campDir.replace(/\/+$/, "")}/raw/${f.name}` : `raw/${f.name}`,
  }));
  const brollNames = [];
  for (const cl of Array.isArray(selected) ? selected : []) {
    const talk = talksByName?.get ? talksByName.get(cl.sourceName) : talksByName?.[cl.sourceName];
    const ranked = rankBrollFiles(clipTextWithWords(cl, talk), brollPool);
    // Deux B-rolls pertinents max par clip, uniquement quand le nom correspond vraiment au contenu.
    // À pertinence égale, les B-rolls favoris (étoile) passent devant.
    ranked.sort((a, b) => b.score - a.score || Number(Boolean(b.file?.favorite)) - Number(Boolean(a.file?.favorite)));
    for (const item of ranked.slice(0, 2)) {
      if (item?.file?.name && !brollNames.includes(item.file.name)) brollNames.push(item.file.name);
      if (brollNames.length >= maxBroll) break;
    }
    if (brollNames.length >= maxBroll) break;
  }
  return { ctaNames, musicNames: audioRanked, brollNames };
}

/**
 * Matérialise les assets du lot rapide sans changer le comportement d'origine : seuls les
 * téléchargements réussis sont retenus (pas de fichier partiel réutilisé), les CTA et B-rolls
 * doivent durer au moins 0,8 s, et les musiques sont parcourues dans l'ordre jusqu'à en obtenir 2.
 */
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export async function resolveFastAssets({
  plan,
  ensureRaw,
  hasRaw = () => true,
  probe,
  maxCta = 2,
  maxMusic = 8,
  maxBroll = 12,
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
  // Les musiques sont analysées plus tard (durée, niveau, énergie) avant d'être assignées.
  const brollAssets = [];
  for (const name of (plan?.brollNames || []).slice(0, Math.max(0, maxBroll))) {
    if (!hasRaw(name)) continue;
    try {
      const p = await ensureRaw(name);
      if (!p) continue;
      const meta = await probe(p);
      // Un B-roll doit pouvoir tenir au moins 2,4 secondes à l'écran.
      if (Number(meta?.duration || 0) >= 2.4) brollAssets.push({ name, path: p, meta });
      else onError("B-roll", name, new Error(`trop court (${round2(Number(meta?.duration || 0))} s, minimum 2,4 s)`));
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
  { defaultWidth = 1080, defaultHeight = 1920, defaultEngine = "hyperframes" } = {},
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
    captions: r.captions ?? null,
    burnedSubtitles: r.burnedSubtitles ?? null,
    energy: r.energy || null,
  }));
}
