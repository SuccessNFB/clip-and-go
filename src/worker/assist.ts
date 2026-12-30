// Agent Clipio (moteur local, 100 % déterministe) : comprend une demande en français sur un clip
// et renvoie la réponse de Clipio + les champs à modifier, ou une action à lancer (style, copy).

import type { Clip, ClipAssistAction, PlatformId, StyleId } from "../shared/types";
import { STYLES } from "../shared/types";
import { extractKeywords } from "./copy";

export type ClipAssistPatch = Partial<Pick<Clip, "title" | "hook" | "caption" | "description" | "hashtags">>;

export interface ClipAssistPlan {
  reply: string;
  patch: ClipAssistPatch;
  action?: ClipAssistAction;
}

type FieldKey = "title" | "hook" | "caption" | "description" | "hashtags";

const FIELD_DEFS: { field: FieldKey; label: string; word: RegExp; max: number; short: number }[] = [
  { field: "title", label: "titre", word: /^titres?$/, max: 90, short: 42 },
  { field: "hook", label: "accroche", word: /^accroches?$|^hooks?$/, max: 90, short: 42 },
  { field: "caption", label: "légende", word: /^(?:legende|legend|caption)s?$/, max: 1200, short: 140 },
  { field: "description", label: "description", word: /^descriptions?$/, max: 400, short: 160 },
  { field: "hashtags", label: "hashtags", word: /^hashtags?$/, max: 400, short: 0 },
];

const STYLE_HINTS: { id: StyleId; re: RegExp }[] = [
  { id: "neon", re: /\bneon\b/ },
  { id: "clean", re: /\bclean\b|\bpodcast\b/ },
  { id: "emerald", re: /\bemerald\b|\bfinance\b/ },
  { id: "street", re: /\bstreet\b/ },
  { id: "terracotta", re: /\bterracotta\b|\bterre[- ]cuite\b/ },
  { id: "affiche", re: /\baffiche\b/ },
  { id: "sky", re: /\bsky\b|\bciel\b/ },
  { id: "cinema", re: /\bcinema\b|\bdore\b/ },
  { id: "violet", re: /\bviolet\b/ },
  { id: "comic", re: /\bcomic\b|\bbd\b/ },
];

const PLATFORM_HASHTAGS: Record<PlatformId, string[]> = {
  tiktok: ["#pourtoi", "#fyp"],
  reels: ["#reels", "#instagram"],
  shorts: ["#shorts", "#youtube"],
};

function norm(s: string): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cleanValue(raw: string, max: number): string {
  let v = String(raw || "")
    .replace(/[ \t]+/g, " ")
    .trim()
    .replace(/^[«"“”'‘’\s:=-]+/, "")
    .replace(/[»"“”'‘’\s]+$/, "")
    .trim();
  if (v.length > max) v = v.slice(0, max).trim();
  return v;
}

function shortenText(text: string, max: number): string {
  const clean = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/…+$/, "")
    .trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  const base = (at > max * 0.55 ? cut.slice(0, at) : cut).replace(/[\s,.;:!?–—-]+$/g, "");
  return `${base}…`;
}

function mentionedField(n: string): (typeof FIELD_DEFS)[number] | null {
  for (const def of FIELD_DEFS) {
    if (def.field === "caption") {
      if (/\b(legende|legend|caption|description pour publier|description de publication)\b/.test(n)) return def;
    } else if (def.field === "description") {
      if (/\bdescription\b/.test(n)) return def;
    } else if (def.field === "hashtags") {
      if (/\bhashtags?\b/.test(n)) return def;
    } else if (def.field === "title") {
      if (/\btitres?\b/.test(n)) return def;
    } else if (/\baccroches?\b|\bhooks?\b/.test(n)) {
      return def;
    }
  }
  return null;
}

/** "titre : …", "change le titre en …", "nouvelle accroche : …" → champ + valeur. */
function parseAssignment(message: string): { def: (typeof FIELD_DEFS)[number]; value: string } | null {
  const s = message.trim();
  const patterns: RegExp[] = [
    /^(?:le |la |l['’])?(?:nouveau |nouvel |nouvelle )?([\p{L}]+)\s*(?::|=|->|→|-)\s*(.+)$/iu,
    /^(?:mets?|met|change|modifie|remplace|écris|ecris|donne|mets-moi|passe)\s+(?:moi\s+)?(?:le\s+|la\s+|l['’])?(?:nouveau\s+|nouvelle\s+)?([\p{L}]+)\s+(?:en|par|à|a|comme|pour)?\s*(.+)$/iu,
    /^(?:nouveau|nouvel|nouvelle)\s+([\p{L}]+)\s*(?::|-|->|→)?\s*(.+)$/iu,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (!m) continue;
    const def = FIELD_DEFS.find((d) => d.word.test(norm(m[1])));
    if (!def) continue;
    const value = m[2].trim();
    // "change le titre en plus court" / "mets le titre en majuscules" → ce sont des commandes, pas une valeur.
    if (/^(?:plus courte?|courte?|moins longue?|en majuscules?|majuscules?|en minuscules?|hashtags?|des hashtags?|avec des hashtags?|sans hashtags?|au propre|a jour|en place|au point)$/i.test(norm(value).trim())) {
      return null;
    }
    if (def.field === "hashtags") {
      return { def, value: value.split(/[\s,]+/).filter(Boolean).join(" ") };
    }
    return { def, value };
  }
  return null;
}

function tagify(word: string): string {
  const w = norm(word).replace(/[^a-z0-9]/g, "");
  return w.length >= 3 ? `#${w}` : "";
}

function normalizeTags(raw: string[]): string[] {
  const out: string[] = [];
  for (const item of raw) {
    const clean = norm(item).replace(/^#+/, "").replace(/[^a-z0-9_]/g, "");
    if (clean.length < 2) continue;
    const tag = `#${clean}`;
    if (!out.includes(tag)) out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}

function buildHashtags(message: string, clip: Clip, platform: PlatformId): string[] {
  const tags: string[] = [...clip.hashtags];
  const add = (t: string) => {
    const clean = t.trim().toLowerCase();
    if (/^#[a-z0-9_]+$/.test(clean) && !tags.includes(clean) && tags.length < 10) tags.push(clean);
  };
  for (const m of message.matchAll(/#([\p{L}\p{N}_]+)/gu)) add(tagify(m[1]));
  for (const kw of extractKeywords(`${clip.title} ${clip.hook} ${clip.quote}`, 6)) add(tagify(kw));
  for (const t of PLATFORM_HASHTAGS[platform] || PLATFORM_HASHTAGS.tiktok) add(t);
  add("#viral");
  return tags.slice(0, 10);
}

const EMPTY_REPLY =
  "Je peux modifier ce clip pour toi : « titre : … », « accroche plus courte », « ajoute des hashtags », « description : … », « passe en style clean », « refais le copy » ou le montage : « enlève la musique », « change la musique », « retire le CTA », « change le B-roll », « coupe les silences ». Tout part de la transcription, rien n'est inventé.";

/** Actions Clipio sur le montage (relance du rendu du clip avec les réglages demandés). */
function planMontageEdit(n: string): { edits: import("../shared/types").ClipEditInput; reply: string } | null {
  const remove = /\b(enleve[rz]?|retire[rz]?|supprime[rz]?|vire[rz]?|ote[rz]?|sans|plus de|off|desactive[rz]?|coupe[rz]?|pas de)\b/.test(n);
  const restore = /\b(remets?|remettre|rajoute[rz]?|ajoute[rz]?|active[rz]?|avec|garde[rz]?|laisse[rz]?|originale?|d'origine)\b/.test(n);
  const change = /\b(change[rz]?|modifie[rz]?|remplace[rz]?|autre|differente?|suivante?|passe[rz]?|tourne[rz]?|varie[rz]?|nouvelle?)\b/.test(n);

  if (/\b(remets?|remettre|annule[rz]?|enleve[rz]?|retire[rz]?)\b.*\b(montage|modifications?|retouches?)\b/.test(n) || /\bmontage (d'origine|original|initial)\b/.test(n)) {
    return { edits: { reset: true }, reply: "Je remets le montage d'origine de ce clip et je relance son rendu." };
  }

  if (/\b(musique|music|son d'ambiance|bip ?bip)\b/.test(n)) {
    if (remove && !restore) {
      return { edits: { music: "off" }, reply: "C'est parti : j'enlève la musique et je relance le rendu de ce clip." };
    }
    if (change) {
      return { edits: { music: "next" }, reply: "Je change la musique et je relance le rendu de ce clip." };
    }
    if (restore || /\b(remets?|remettre|garde[rz]?)\b/.test(n)) {
      return { edits: { music: "original" }, reply: "Je remets la musique d'origine et je relance le rendu de ce clip." };
    }
    if (/\b(sans|enleve|retire|supprime|vire|off)\b/.test(n)) {
      return { edits: { music: "off" }, reply: "C'est parti : j'enlève la musique et je relance le rendu de ce clip." };
    }
  }

  if (/\b(cta|call to action|appel a l'action|outro)\b/.test(n)) {
    if (remove && !restore) {
      return { edits: { cta: "off" }, reply: "Je retire le CTA et je relance le rendu de ce clip." };
    }
    if (restore || /\b(remets?|remettre|rajoute[rz]?|garde[rz]?)\b/.test(n)) {
      return { edits: { cta: "original" }, reply: "Je remets le CTA et je relance le rendu de ce clip." };
    }
  }

  if (/\b(b[- ]?rolls?|broll|illustrations?|plans? de coupe|inserts?)\b/.test(n)) {
    if (remove && !restore && !change) {
      return { edits: { broll: "off" }, reply: "Je retire les B-rolls de ce clip et je relance son rendu." };
    }
    if (change) {
      return { edits: { broll: "next" }, reply: "Je change le B-roll et je relance le rendu de ce clip." };
    }
    if (restore || /\b(remets?|remettre|originale?)\b/.test(n)) {
      return { edits: { broll: "original" }, reply: "Je remets les B-rolls d'origine et je relance le rendu de ce clip." };
    }
  }

  if (/\b(silences?|blancs?|passages? vides?|pauses?|temps?vides?)\b/.test(n) || /\b(coupe[rz]?|couper|supprime[rz]?|enleve[rz]?|retire[rz]?)\b.*\b(vides?|blancs?)\b/.test(n)) {
    const noCut = /\b(ne coupe pas|ne pas couper|sans coupe|sans couper|sans les couper|enleve[rz]? la coupe|retire[rz]? la coupe|supprime[rz]? la coupe|desactive[rz]? la coupe|garde[rz]? les silences|laisse[rz]? les silences|pas couper|remets? la coupe|remettre la coupe)\b/.test(n);
    if (noCut) {
      return { edits: { cutSilences: false }, reply: "Je retire la coupe des silences et je relance le rendu de ce clip." };
    }
    return { edits: { cutSilences: true }, reply: "Je coupe les silences et je relance le rendu de ce clip." };
  }

  return null;
}

export function planClipAssist(rawMessage: string, clip: Clip, platform: PlatformId = "tiktok"): ClipAssistPlan {
  const message = String(rawMessage || "").trim();
  const n = norm(message);
  if (!message) return { reply: EMPTY_REPLY, patch: {} };

  // 1) Filigrane / barre de progression : déjà retirés du rendu.
  if (/\b(filigrane|watermark)\b/.test(n) || /\bbarre (verte|de progression)\b/.test(n)) {
    return {
      reply:
        "C'est déjà le cas : les clips sortent sans filigrane, sans barre verte et sans barre de progression. Si ce clip a été généré avant, relance un montage pour l'avoir propre.",
      patch: {},
    };
  }

  // 2) Assignation directe d'un champ : « titre : … », « change l'accroche en … ».
  // Les tournures « mets l'accroche à jour » ou « remets le titre au propre » ne sont pas des valeurs.
  const idiom = !/[:=→]|->/.test(message) && /\b(a jour|au propre|au point|en place|a zero|comme il faut|en ordre)\b/.test(n);
  const assign = idiom ? null : parseAssignment(message);
  if (assign) {
    const { def } = assign;
    if (def.field === "hashtags") {
      const tags = normalizeTags(assign.value.split(/\s+/));
      if (!tags.length) return { reply: "Indique-moi les hashtags, par exemple : hashtags : #pourtoi #fyp #conseil", patch: {} };
      return { patch: { hashtags: tags }, reply: `J'ai mis à jour les hashtags : ${tags.join(" ")}` };
    }
    const value = cleanValue(assign.value, def.max);
    if (!value) return { reply: `Indique-moi le nouveau ${def.label}.`, patch: {} };
    const current = String((clip as unknown as Record<string, unknown>)[def.field] ?? "");
    if (value === current) return { reply: `Le ${def.label} est déjà à jour.`, patch: {} };
    return { patch: { [def.field]: value } as ClipAssistPatch, reply: `J'ai changé le ${def.label}. Regarde le champ « ${def.label} » : c'est à jour.` };
  }

  // 3) Hashtags sans valeur : ajouter / retirer.
  if (/\bhashtags?\b/.test(n)) {
    if (/\b(sans|enleve|retire|supprime|aucun|zero|vide|plus de)\b/.test(n)) {
      if (!clip.hashtags.length) return { reply: "Ce clip n'a déjà aucun hashtag.", patch: {} };
      return { patch: { hashtags: [] }, reply: "J'ai retiré les hashtags du clip." };
    }
    if (/\b(ajoute|ajouter|plus|mets|met|propose|genere|donne|besoin|mettre)\b/.test(n)) {
      const next = buildHashtags(message, clip, platform);
      const added = next.filter((t) => !clip.hashtags.includes(t));
      if (!added.length) return { reply: "Les hashtags sont déjà au complet : " + clip.hashtags.join(" "), patch: {} };
      return { patch: { hashtags: next }, reply: `J'ai ajouté : ${added.join(" ")}` };
    }
  }

  // 4) Majuscules.
  if (/\bmajuscules?\b/.test(n)) {
    const def = mentionedField(n) || FIELD_DEFS[0];
    if (def.field === "hashtags") return { reply: "Les hashtags s'écrivent toujours en minuscules.", patch: {} };
    const current = String((clip as unknown as Record<string, unknown>)[def.field] ?? "");
    const upper = current.toUpperCase();
    if (!current || upper === current) return { reply: `Le ${def.label} est déjà en majuscules.`, patch: {} };
    return { patch: { [def.field]: upper } as ClipAssistPatch, reply: `J'ai mis le ${def.label} en majuscules.` };
  }

  // 5) Raccourcir.
  if (/\b(plus courte?|raccourci|raccourcis|raccourcir|moins longue?|condense|concis|reduis|reduire|reduit)\b/.test(n) || /\bcourte?\b/.test(n)) {
    const def = mentionedField(n);
    if (def && def.field !== "hashtags") {
      const current = String((clip as unknown as Record<string, unknown>)[def.field] ?? "");
      const next = shortenText(current, def.short);
      if (!next || next === current) return { reply: `Le ${def.label} est déjà aussi court que possible.`, patch: {} };
      return { patch: { [def.field]: next } as ClipAssistPatch, reply: `J'ai raccourci le ${def.label} : « ${next} »` };
    }
    if (def && def.field === "hashtags") {
      return { reply: "Dis-moi plutôt « enlève des hashtags » ou « garde 3 hashtags ».", patch: {} };
    }
    const nextTitle = shortenText(clip.title, FIELD_DEFS[0].short);
    const nextHook = shortenText(clip.hook, FIELD_DEFS[1].short);
    const patch: ClipAssistPatch = {};
    if (nextTitle && nextTitle !== clip.title) patch.title = nextTitle;
    if (nextHook && nextHook !== clip.hook) patch.hook = nextHook;
    if (!Object.keys(patch).length) return { reply: "Le titre et l'accroche sont déjà courts.", patch: {} };
    return { patch, reply: `J'ai raccourci le titre et l'accroche : « ${patch.title || clip.title} »` };
  }

  // 5 bis) Actions sur le montage lui-même : musique, CTA, B-roll, coupe des silences.
  const montage = planMontageEdit(n);
  if (montage) {
    return { action: { type: "edit", edits: montage.edits }, patch: {}, reply: montage.reply };
  }

  // 6) Changer de style → relance un montage 4K.
  const styleHit = STYLE_HINTS.find((s) => s.re.test(n));
  const wantsStyle = /\b(style|passe|relance|change|mets|met|veux|fais|montage|version|look|restyle|essaie|teste)\b/.test(n);
  if (styleHit && (wantsStyle || n.length <= 20)) {
    const meta = STYLES.find((s) => s.id === styleHit.id);
    return {
      action: { type: "restyle", style: styleHit.id },
      patch: {},
      reply: `Je relance un montage 4K en style ${meta?.name || styleHit.id}. La nouvelle session s'ouvre dans un instant.`,
    };
  }

  // 7) Refaire le copy (titre, accroche, légende, description, hashtags).
  if (/\b(refai[ts]?|refaire|reecris|reecrire|reformule[rz]?|reformuler|recommence[rz]?|nouveau copy|autre version)\b/.test(n) || (/\bchange\b/.test(n) && /\b(le copy|les textes?|la copy|les textes)\b/.test(n))) {
    return {
      action: { type: "recopy" },
      patch: {},
      reply: "Je réécris le titre, l'accroche, la légende et les hashtags de ce clip à partir de sa transcription.",
    };
  }

  // 8) « Change le titre » sans valeur → nouvelle proposition de copy.
  if (mentionedField(n) && /\b(change|modifie|ameliore|reecris|refais|propose|autre|mieux|accrocheur|vendeur|punchy)\b/.test(n)) {
    return {
      action: { type: "recopy" },
      patch: {},
      reply: "Je propose une nouvelle version du copy de ce clip (titre, accroche, légende, hashtags).",
    };
  }

  return { reply: EMPTY_REPLY, patch: {} };
}
