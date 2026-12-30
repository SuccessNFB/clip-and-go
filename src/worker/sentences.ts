// Découpage en phrases complètes et nettoyage des textes Whisper.
// - Whisper local écrit souvent sans majuscule ni ponctuation fiable, avec des espaces parasites
//   (« j 'ai », « l 'action », « qu 'on ») et des frontières de segments en milieu de phrase.
// - Ce module reconstruit des phrases (mots horodatés ou utterances), repère les débuts de phrase
//   propres (jamais un fragment du genre « la permettait d'avoir l'action » ou « la technique
//   surtout quand… ») et formate les accroches pour qu'elles commencent sur une phrase entière.
// - Aucun mot n'est inventé : seuls les espaces/élisions sont normalisés, la casse et la
//   ponctuation finale sont ajoutées pour l'affichage.

export interface TimedWord {
  w: string;
  s: number;
  e: number;
}

export interface TimedText {
  s: number;
  e: number;
  text: string;
}

/** clean : phrase autonome ; weak : commence par un marqueur faible (et, mais, donc…) ; fragment : milieu de phrase. */
export type OpeningKind = "clean" | "weak" | "fragment";

export interface Sentence {
  s: number;
  e: number;
  text: string;
  kind: OpeningKind;
}

const APOS = /[’‘`]/g;

/** Remet les espaces et élisions françaises d'équerre sans changer les mots. */
export function normalizeFrSpacing(text: string): string {
  let s = String(text || "")
    .replace(APOS, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  // « j 'ai » → « j'ai », « l 'action » → « l'action », « qu 'on » → « qu'on »…
  s = s.replace(
    /\b(c|d|j|l|m|n|s|t|qu|jusqu|lorsqu|puisqu|quoiqu) ['’]\s*/gi,
    (_m, p1: string) => `${p1}'`,
  );
  // « vas -y », « là -derrière », « dis -moi »…
  s = s.replace(/(\p{L}) -(?=\p{L})/gu, "$1-");
  s = s.replace(/(\p{L})- (\p{L})/gu, "$1-$2");
  // Apostrophe orpheline de Whisper (« 'est qu'en fait » → « c'est qu'en fait »).
  s = s.replace(/(^|\s)'est\b/gi, "$1c'est");
  // Espaces avant la ponctuation.
  s = s.replace(/\s+([,.!?;:])/g, "$1");
  s = s.replace(/([.!?…])\s*([.!?…]+)/g, "$1");
  s = s.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
  return s.trim();
}

function lc(v: string): string {
  return String(v || "").replace(APOS, "'").toLowerCase();
}

/** Mot sans ponctuation autour (« l'action, » → « l'action »). */
function bare(tok: string): string {
  return lc(tok).replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, "");
}

/** Tête du mot avant l'apostrophe (« qu'on » → « qu », « la » → « la »). */
function headOf(tok: string): string {
  const b = bare(tok);
  const i = b.indexOf("'");
  return i > 0 ? b.slice(0, i) : b;
}

function restOf(tok: string): string {
  const b = bare(tok);
  const i = b.indexOf("'");
  return i > 0 ? b.slice(i + 1) : "";
}

const FRAGMENT_HEADS = new Set([
  "que", "qu", "qui", "dont", "ou", "où", "lequel", "laquelle", "lesquels", "lesquelles",
]);

// Mots qui ne peuvent pas précéder une nouvelle phrase (« parce que si… », « surtout quand… »).
const NON_CONTENT_BEFORE = new Set([
  "et", "ou", "mais", "donc", "or", "ni", "car", "que", "qu", "qui", "quand", "si", "lorsque",
  "comme", "parce", "puisque", "où", "dont", "pour", "afin", "puis", "alors", "après", "avant",
  "sans", "avec", "sur", "dans", "sous", "chez", "vers", "à", "au", "aux", "de", "du", "des", "d",
  "en", "le", "la", "les", "l", "un", "une", "ce", "cet", "cette", "ces", "mon", "ma", "mes",
  "ton", "ta", "tes", "son", "sa", "ses", "notre", "nos", "votre", "vos", "leur", "leurs", "tout",
  "tous", "toute", "toutes", "chaque", "aucun", "aucune", "plusieurs", "très", "trop", "plus",
  "moins", "bien", "mal", "aussi", "juste", "vraiment", "surtout", "même", "meme", "toujours",
  "jamais", "pas", "ne", "n", "y", "c", "si", "oui", "non", "ok", "okay", "bref", "genre", "voilà",
  "voila", "du", "coup",
]);

const OBJECT_CLITICS = new Set(["le", "la", "les", "l", "me", "m", "te", "t", "se", "s", "lui", "leur", "y", "en", "d"]);

// Après un déterminant + nom, ces mots signalent une coupe en milieu de groupe nominal
// (« la technique surtout quand… », « la play quand… »).
const NP_BARRIER = new Set([
  "surtout", "quand", "lorsque", "si", "parce", "même", "meme", "aussi", "toujours", "jamais",
  "car", "mais", "et", "puis", "après", "apres", "alors", "donc", "ensuite", "comme",
]);

const WEAK_STARTS: string[][] = [
  ["et"], ["ou"], ["mais"], ["donc"], ["or"], ["ni"], ["alors"], ["du", "coup"], ["après"],
  ["puis"], ["ensuite"], ["sinon"], ["voilà"], ["bon"], ["ben"], ["bah"], ["euh"], ["hum"],
  ["heu"], ["genre"], ["enfin"], ["bref"], ["quoi"], ["hein"], ["en", "fait"], ["parce", "que"],
  ["car"], ["comme"],
];

const SUBJECT_OR_DET = new Set([
  "je", "j", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "ça", "ca", "c", "un", "une",
  "le", "la", "les", "l", "des", "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "ce",
  "cette", "ces", "du", "personne", "tout", "tous",
]);

// Impératifs assez spécifiques pour ne pas couper « le feu va te brûler » ou « il va te dire ».
const IMPERATIVES = new Set([
  "supprime", "supprimes", "arrête", "arrêtes", "regarde", "écoute", "ecoute", "essaie", "teste",
  "comprends", "retiens", "imagine", "accepte", "lève", "leve", "choisis", "évite", "evite",
  "souviens", "enlève", "enleve", "adopte", "construis", "apprends", "travaille", "téléphone",
  "telephone", "publie", "appelle", "écris", "ecris", "répète", "repete", "recommence",
]);

const DISCOURSE_THEN_STRONG = new Set(["donc", "alors", "mais", "après", "apres", "ensuite", "du", "sinon"]);
const SUBJECT_PRONOUN = new Set(["je", "j", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "ça", "ca", "c"]);
// Mots après lesquels « faut » n'ouvre pas une phrase (« ce qu'il faut », « il faut »).
const CLITIC_BEFORE_FAUT = new Set([...SUBJECT_PRONOUN, "n", "ne", "lui", "y", "qui", "qu", "que", "le", "la", "les", "l", "me", "te", "se", "m", "t", "s", "vous"]);

const VERBISH_ENDINGS =
  /(?:ait|aient|ais|ions|iez|era|erai|eras|eront|erez|erons|er|ée|ées|és|é|ir|issons|issez|issent|ons|ez|ent|ra|ras|ront|rez|rons|it|is)$/;

const COMMON_VERBS = new Set([
  "est", "sont", "étais", "etais", "était", "etait", "étaient", "etaient", "faut", "peut", "veut",
  "doit", "fait", "font", "vais", "va", "vas", "suis", "es", "as", "ai", "avons", "avez", "ont",
  "sait", "voit", "prend", "met", "dit", "vit", "vient", "tient", "reste", "pense", "crois",
  "trouve", "donne", "parle", "regarde", "essaie", "arrête", "arrete", "supprime", "travaille",
  "gagne", "perd", "change", "garde", "crée", "cree", "achète", "achete", "vend", "choisit",
  "réussit", "reussit", "agit", "comprend", "apprend", "répète", "repete", "évite", "evite",
  "accepte", "refuse", "ose", "mérite", "merite", "dépend", "depend", "compte", "coûte", "coute",
  "vaut", "sert", "suffit", "manque", "marche", "avance", "recule", "monte", "descend", "entre",
  "sort", "part", "arrive", "passe", "revient", "devient", "semble", "paraît", "parait", "existe",
  "importe", "empêche", "empeche", "capte", "enlève", "enleve", "retire", "adopte", "enferme",
  "enfermes", "ferme", "ouvre", "bois", "mange", "dors", "sors", "rentre", "appelle",
  "téléphone", "telephone", "poste", "publie", "écris", "ecris", "lis", "joue", "perds", "gagnes",
  "gagne", "attire", "repousse", "aide", "nuis", "comptes",
]);

function looksVerbish(tok: string): boolean {
  const t = bare(tok);
  if (!t || t.length < 3) return false;
  if (COMMON_VERBS.has(t)) return true;
  if (t.length < 4) return false;
  return VERBISH_ENDINGS.test(t);
}

function countVerbs(words: TimedWord[], from: number, to: number): number {
  let n = 0;
  for (let k = from; k <= to; k++) {
    if (looksVerbish(words[k].w)) n++;
  }
  return n;
}

/** Classe l'ouverture d'une phrase : autonome, marqueur faible, ou fragment de milieu de phrase. */
export function classifyOpening(raw: string): OpeningKind {
  const text = normalizeFrSpacing(raw);
  const toks = text.split(/\s+/).filter(Boolean);
  if (!toks.length) return "fragment";

  const firstRaw = bare(toks[0]);
  if (!firstRaw) return "fragment";

  // Marqueurs faibles (« Et… », « Mais… », « Donc… », « Du coup… »).
  const bareToks = toks.slice(0, 4).map((t) => bare(t));
  for (const phrase of WEAK_STARTS) {
    if (phrase.length >= toks.length) continue;
    if (phrase.every((p, k) => bareToks[k] === p)) {
      // « Et que tu restes… », « Mais qu'il… » : la suite d'une phrase, pas un début de phrase.
      if (FRAGMENT_HEADS.has(headOf(toks[phrase.length]))) return "fragment";
      return "weak";
    }
  }

  const head = headOf(toks[0]);
  const rest = restOf(toks[0]);
  const elided = rest.length > 0;

  // « que… », « qui… », « dont… », « où… » : jamais un début de phrase.
  if (FRAGMENT_HEADS.has(head)) return "fragment";

  // Clitiques objet / relatifs élidés : « la permettait… », « te brûler… », « d'avoir… », « s'enferme… ».
  if (OBJECT_CLITICS.has(head)) {
    if (elided) {
      // « l'action » (déterminant + nom) n'est pas un clitique objet ; « d'avoir », « s'enferme », « t'empêche » le sont.
      if (head === "l") {
        const second = bare(toks[1] || "");
        if (second && looksVerbish(second)) return "fragment";
        if (second && NP_BARRIER.has(bare(toks[2] || ""))) return "fragment";
        return "clean";
      }
      // « t'as », « t'es », « s'est »… formes parlées courantes : début de phrase valide.
      if (rest === "as" || rest === "es" || rest === "est" || rest === "a" || rest === "ai") return "clean";
      if (looksVerbish(rest)) return "fragment";
      return head === "d" ? "fragment" : "clean";
    }
    // « la permettait… », « les meufs… », « le feu… » : clitique + verbe = fragment ; déterminant + nom = ok sauf barrière.
    const second = toks[1] ? bare(toks[1]) : "";
    const third = toks[2] ? bare(toks[2]) : "";
    if (second && looksVerbish(toks[1])) return "fragment";
    if (!second) return "fragment";
    if (third && NP_BARRIER.has(third)) return "fragment";
    return "clean";
  }

  return "clean";
}

/** Retire les marqueurs faibles de tête (« Donc », « Et », « Mais », « Du coup »…). */
export function stripLeadingWeak(text: string): string {
  let toks = normalizeFrSpacing(text).split(/\s+/).filter(Boolean);
  for (let pass = 0; pass < 2; pass++) {
    let removed = false;
    for (const phrase of WEAK_STARTS) {
      if (phrase.length >= toks.length) continue;
      if (phrase.every((p, k) => bare(toks[k]) === p)) {
        toks = toks.slice(phrase.length);
        removed = true;
        break;
      }
    }
    if (!removed) break;
  }
  return toks.join(" ");
}

/** Formate une phrase pour l'affichage (titre, accroche, citation) : phrase entière, capitalisée, ponctuée. */
export function formatSentence(raw: string): string {
  let s = normalizeFrSpacing(raw);
  const stripped = stripLeadingWeak(s);
  // On ne retire « Et » / « Mais » que si la suite reste une phrase complète
  // (« Et que tu restes… » → on garde « Et que… », sinon on exposerait un fragment).
  const firstTok = stripped.split(/\s+/)[0] || "";
  if (stripped && !FRAGMENT_HEADS.has(headOf(firstTok))) s = stripped;
  s = s.replace(/^[\s"'«»“”\-–—•,;:]+/, "").trim();
  if (!s) return "";
  s = s.charAt(0).toUpperCase() + s.slice(1);
  s = s.replace(/[\s,;:–—-]+$/, "");
  // Point-virgule / deux-points internes → virgule pour un texte propre à l'écran.
  s = s.replace(/\s*[;:]\s*/g, ", ");
  if (!/[.!?…]$/.test(s)) s += ".";
  return s;
}

// ---------------------------------------------------------------------------
// Construction des phrases
// ---------------------------------------------------------------------------

const PAUSE_BREAK = 0.75;

function cleanWords(rawWords: TimedWord[]): TimedWord[] {
  const out: TimedWord[] = [];
  const sorted = (rawWords || [])
    .map((w) => ({ w: String(w?.w ?? "").trim(), s: Number(w?.s), e: Number(w?.e) }))
    .filter((w) => w.w && Number.isFinite(w.s) && Number.isFinite(w.e))
    .sort((a, b) => a.s - b.s || a.e - b.e);
  for (const w of sorted) {
    if (/^[.?!…,;:]+$/.test(w.w) && out.length) {
      const prev = out[out.length - 1];
      prev.w = `${prev.w}${w.w}`.replace(/\s+/g, "");
      prev.e = Math.max(prev.e, w.e);
    } else {
      out.push({ ...w });
    }
  }
  return out;
}

function hasStrongEnd(tok: string): boolean {
  return /[.!?…]["»”')]*$/.test(tok.trim());
}

function isContentBefore(prev: string): boolean {
  return prev.length > 0 && !NON_CONTENT_BEFORE.has(prev);
}

/** Frontière de phrase sans ponctuation ni pause : « … comme ça | si je suis pas… », « … focus | donc si je veux… ». */
function heuristicBoundary(words: TimedWord[], start: number, i: number): boolean {
  const curLen = i - start + 1;
  if (curLen < 3) return false;
  const prevTok = words[i].w.trim();
  // Une virgule marque une respiration, pas une fin de phrase.
  if (/[,;:]$/.test(prevTok)) return false;
  const prevBare = bare(prevTok);
  if (!isContentBefore(prevBare)) return false;
  const next = words[i + 1];
  if (!next) return false;
  const nextHead = headOf(next.w);
  const after = words[i + 2] ? headOf(words[i + 2].w) : "";
  const twoAfter = words[i + 2] ? words[i + 2].w.trim().toLowerCase() : "";
  const hasVerb = countVerbs(words, start, i) > 0;

  // « si tu… », « si je… », « si l'alcool… » (pas « les si », « les co… »).
  // « si » après un verbe conjugué est un complément (« tu choisis si tu avances ») : pas une frontière.
  const isSi = nextHead === "si" && (SUBJECT_OR_DET.has(after) || after === "") && !looksVerbish(prevTok);
  const isQuand = (nextHead === "quand" || nextHead === "lorsque") && SUBJECT_OR_DET.has(after) && !looksVerbish(prevTok);
  if ((isSi || isQuand) && curLen >= 4 && hasVerb) return true;

  // « les gens… », « tout le monde… », « personne… », « il faut… », « faut… », « pourquoi… », « comment… ».
  const two = `${nextHead} ${after}`.trim();
  const startsStrong =
    two === "les gens" ||
    two === "tout le monde" ||
    two === "il faut" ||
    two === "est ce" ||
    two === "qu est" ||
    nextHead === "personne" ||
    nextHead === "quelqu'un" ||
    nextHead === "quelquun" ||
    nextHead === "pourquoi" ||
    nextHead === "comment" ||
    (nextHead === "faut" && !CLITIC_BEFORE_FAUT.has(prevBare));
  if (startsStrong && curLen >= 5 && hasVerb) return true;

  // Impératifs : « … t'empêche | supprime les boîtes de nuit » (jamais après un sujet : « tu arrêtes »).
  if (IMPERATIVES.has(nextHead) && !SUBJECT_PRONOUN.has(prevBare) && curLen >= 4 && hasVerb && twoAfter !== "") return true;

  // « … focus | donc si je veux… », « … | mais quand tu… ».
  if (DISCOURSE_THEN_STRONG.has(nextHead) && curLen >= 5 && hasVerb) {
    const afterAfter = words[i + 3] ? headOf(words[i + 3].w) : "";
    if (after === "si" || after === "quand" || after === "lorsque") return true;
    if (nextHead === "donc" || nextHead === "alors" || nextHead === "mais") {
      if (
        (after === "il" && afterAfter === "faut") ||
        after === "faut" ||
        after === "personne" ||
        after === "tout" ||
        (after === "les" && afterAfter === "gens")
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Découpe des mots horodatés en phrases complètes (frontières : ponctuation forte, pause, marqueurs). */
export function buildSentencesFromWords(rawWords: TimedWord[]): Sentence[] {
  const words = cleanWords(rawWords);
  if (!words.length) return [];
  const out: Sentence[] = [];
  let start = 0;
  const flush = (end: number) => {
    if (end < start) return;
    const slice = words.slice(start, end + 1);
    const text = normalizeFrSpacing(slice.map((w) => w.w).join(" "));
    if (text) {
      out.push({
        s: slice[0].s,
        e: slice[slice.length - 1].e,
        text,
        kind: classifyOpening(text),
      });
    }
    start = end + 1;
  };
  for (let i = 0; i < words.length; i++) {
    const cur = words[i];
    const next = words[i + 1];
    if (!next) {
      flush(i);
      break;
    }
    const gap = next.s - cur.e;
    const boundary = hasStrongEnd(cur.w) || gap > PAUSE_BREAK || heuristicBoundary(words, start, i);
    if (boundary) flush(i);
  }
  return out;
}

/** Répartit les mots d'une utterance sur son intervalle (quand les mots horodatés manquent). */
export function utterancesToWords(utts: TimedText[]): TimedWord[] {
  const out: TimedWord[] = [];
  for (const u of utts || []) {
    const s = Number(u?.s);
    const e = Number(u?.e);
    const text = String(u?.text ?? "").trim();
    if (!text || !Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    const parts = text.split(/\s+/).filter(Boolean);
    const total = parts.reduce((n, p) => n + p.length + 1, 0) || 1;
    let acc = 0;
    for (const p of parts) {
      const ws = s + ((e - s) * acc) / total;
      acc += p.length + 1;
      const we = s + ((e - s) * acc) / total;
      out.push({ w: p, s: Math.round(ws * 1000) / 1000, e: Math.round(we * 1000) / 1000 });
    }
  }
  return out;
}

export function buildSentencesFromUtterances(utts: TimedText[]): Sentence[] {
  return buildSentencesFromWords(utterancesToWords(utts));
}

/** Réduit un texte à une longueur max en coupant sur un mot (ellipse seulement si inévitable). */
export function clipSentence(text: string, max: number): string {
  const clean = normalizeFrSpacing(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  const base = (sp > max * 0.55 ? cut.slice(0, sp) : cut).replace(/[\s,.;:!?–—-]+$/g, "");
  return `${base}…`;
}
