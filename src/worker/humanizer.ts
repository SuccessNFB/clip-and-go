// Humanizer — 26 patterns d'écriture IA distillés de blader/humanizer (MIT, v5.0.2)
// https://github.com/blader/humanizer (SKILL.md, issu de Wikipedia « Signs of AI writing »).
// Utilisé par Copyos (nettoyage + validation anti-slop) et par Clipio (règles du prompt système
// + nettoyage des réponses). Conservateur : on ne supprime que les tics détectables sans
// toucher au sens, aux chiffres, aux noms, aux citations ni au ton de l'auteur.

export const HUMANIZER_AGENT = {
  id: "humanizer",
  repo: "https://github.com/blader/humanizer",
  license: "MIT",
  version: "5.0.2",
  patterns: 26,
} as const;

export type HumanizerGate = "strong" | "weak";

export interface HumanizerPattern {
  id: number;
  key: string;
  group: string;
  title: string;
  gate: HumanizerGate;
}

/** Les 26 patterns du SKILL.md (A. Réflexes de contenu → F. Mauvais lecteur). */
export const HUMANIZER_PATTERNS: HumanizerPattern[] = [
  { id: 1, key: "binary-contrast", group: "A", title: "Contraste binaire « pas X, mais Y »", gate: "strong" },
  { id: 2, key: "one-line-closer", group: "A", title: "Chute d'une seule ligne", gate: "weak" },
  { id: 3, key: "profundity-metaphor", group: "A", title: "Métaphore profonde pour un fait simple", gate: "strong" },
  { id: 4, key: "staged-runup", group: "A", title: "Annonce théâtrale avant le point", gate: "strong" },
  { id: 5, key: "argue-with-no-one", group: "A", title: "Réfutation d'une objection imaginaire", gate: "strong" },
  { id: 6, key: "forced-triad", group: "B", title: "Triade forcée", gate: "weak" },
  { id: 7, key: "repeated-openings", group: "B", title: "Ouvertures de phrases répétées", gate: "weak" },
  { id: 8, key: "dash-connector", group: "B", title: "Tirets comme connecteur universel", gate: "weak" },
  { id: 9, key: "stacked-qualifiers", group: "B", title: "Qualificatifs empilés", gate: "weak" },
  { id: 10, key: "hyphen-pairs", group: "B", title: "Paires à trait d'union partout", gate: "weak" },
  { id: 11, key: "passive-missing-subject", group: "B", title: "Passif et sujet absent", gate: "weak" },
  { id: 12, key: "ai-words", group: "C", title: "Mots IA surexploités", gate: "weak" },
  { id: 13, key: "inflated-significance", group: "C", title: "Importance gonflée", gate: "strong" },
  { id: 14, key: "vague-association", group: "C", title: "Lien vague (« associé à »)", gate: "weak" },
  { id: 15, key: "shallow-ing", group: "C", title: "Participes creux (« soulignant que »)", gate: "strong" },
  { id: 16, key: "sales-language", group: "C", title: "Langage promotionnel", gate: "strong" },
  { id: 17, key: "borrowed-authority", group: "C", title: "Autorité empruntée (« les experts disent »)", gate: "strong" },
  { id: 18, key: "avoid-is-are-has", group: "C", title: "Éviter être/avoir (« constitue un »)", gate: "weak" },
  { id: 19, key: "bold-decoration", group: "D", title: "Gras décoratif / listes étiquetées", gate: "weak" },
  { id: 20, key: "decorative-headings", group: "D", title: "Titres décoratifs et emojis partout", gate: "weak" },
  { id: 21, key: "curly-quotes", group: "D", title: "Guillemets typographiques", gate: "weak" },
  { id: 22, key: "chatbot-residue", group: "E", title: "Résidus de chatbot (politesses, offres)", gate: "strong" },
  { id: 23, key: "knowledge-disclaimer", group: "E", title: "Avertissements sur les limites du modèle", gate: "strong" },
  { id: 24, key: "heading-repeat", group: "E", title: "Titre répété dans la première phrase", gate: "weak" },
  { id: 25, key: "writing-about-document", group: "E", title: "Parler du document au lieu du sujet", gate: "weak" },
  { id: 26, key: "reexplaining", group: "F", title: "Réexpliquer ce que le lecteur sait", gate: "weak" },
];

/** Règles compactes pour les prompts (Copyos + Clipio), bilingues FR/EN. */
export const HUMANIZE_PROMPT_RULES = `HUMANIZER (source: github.com/blader/humanizer, MIT, 26 patterns) :
- Écris comme une personne qui parle à une autre : concret, direct, rythme varié. Pas de voix marketing ni de template.
- Pas de contraste binaire « pas X, mais Y » / « not just X, it's Y ». Pas de fausse profondeur (« au fond, la confiance est une monnaie »).
- Pas de chute théâtrale ni de phrase-aphorisme finale. Termine sur le fait, le résultat ou la consigne utile.
- Pas d'annonce avant le point (« ici, ce qu'il faut savoir », « accroche-toi », « honnêtement ? », « let's dive in »).
- Pas de triade forcée (trois adjectifs ou trois noms pour compléter une liste) ; garde seulement les éléments réels.
- Pas de tirets cadratins en série pour relier les propositions ; ponctuation simple.
- Pas de mots IA creux : crucial, pivotal, robuste, showcase, tapestry, testament, landscape, delve, underscore, « véritable », « incontournable », « change la donne ».
- Pas d'importance gonflée, pas de « les experts disent » sans source, pas de langage de vente (« à couper le souffle », « nestled in the heart of »).
- Pas de participe creux en fin de phrase (« soulignant que », « underscoring », « reflecting »).
- Pas de gras décoratif ni d'emoji dans les titres. Pas de salutation/offre de chatbot (« Excellente question ! », « j'espère que ça aide », « veux-tu que je creuse ? »).
- Ne répète pas le titre dans la première phrase, ne raconte pas le document, ne réexplique pas ce que le lecteur sait déjà.
- Protège toujours : chiffres, noms, dates, citations exactes, nuance, conclusion de l'auteur.`;

// Détecteurs automatiques (FR + EN). Volontairement ciblés pour éviter les faux positifs
// sur des légendes courtes et du langage parlé.
const DETECTORS: { key: string; re: RegExp; label: string }[] = [
  { key: "binary-contrast", re: /\b(?:ce n'est pas (?:juste|seulement|qu'un)|c'est pas (?:juste|seulement)|pas (?:juste|seulement) [^.!?]{2,40}, mais\b|it'?s not just [^,.]+, it'?s|not (?:just )?(?:a|an) [^,.]+, (?:it'?s|but) a)/i, label: "contraste binaire « pas X, mais Y »" },
  { key: "profundity-metaphor", re: /\b(?:at its core,? (?:it'?s|it is)|is the currency of|the real (?:battle|game|currency)|au fond,? (?:tout )?c'est|est la (?:vraie )?monnaie|le vrai (?:enjeu|boss|combat),? c'est)\b/i, label: "métaphore profonde pour un fait simple" },
  { key: "staged-runup", re: /\b(?:here'?s (?:the thing|what you need to know)|let'?s dive (?:right )?in|i'?m thrilled to announce|the part (?:worth sharing|nobody tells you)|voici (?:ce qu'il faut savoir|la chose|le truc)|la partie (?:que personne ne te dit|intéressante)|j'ai l'immense plaisir de)\b/i, label: "annonce avant le point" },
  { key: "argue-with-no-one", re: /\b(?:i'?m not saying|don'?t get me wrong|some might say|a tempting approach would be|je ne dis pas que|on pourrait croire que|certains diront que)\b/i, label: "réfutation d'une objection imaginaire" },
  { key: "stacked-qualifiers", re: /\b(?:could|might) (?:potentially|arguably|possibly)|pourrait (?:potentiellement|éventuellement|sans doute possiblement)|peut (?:potentiellement|éventuellement)\b/i, label: "qualificatifs empilés" },
  { key: "ai-words", re: /\b(?:delve|tapestry|testament to|underscore|underscores|underscoring|pivotal|showcase|showcases|showcasing|enduring|intricate|landscape of|meaningful|robust|seamless|leverage|realm|unparalleled|game[- ]?changer|crucial|incontournable|révolutionnaire|dernier cri|à couper le souffle|tapisserie|témoignage de|souligner l'importance|poids des mots)\b/i, label: "mot IA surexploité" },
  { key: "inflated-significance", re: /\b(?:changes? everything|marks? a milestone|a new era|ushers? in|that'?s the kind of|change tout|marque un tournant|un tournant (?:majeur|historique)|une nouvelle ère|ouvre la voie à|il fallait y penser|vous n'avez pas fini d'en entendre parler)\b/i, label: "importance gonflée" },
  { key: "shallow-ing", re: /\b(?:highlighting|underscoring|reflecting|symbolizing|showcasing|celebration of|a testament to|soulignant|en soulignant|reflétant|témoignant de|illustrant parfaitement)\b/i, label: "participe creux" },
  { key: "sales-language", re: /\b(?:nestled in the heart of|breathtaking|groundbreaking|must-visit|unmatched|experience like no other|au cœur de|sans équivalent|exceptionnel(?:le)?|unique en son genre|ne se refuse pas|incontournable)\b/i, label: "langage promotionnel" },
  { key: "borrowed-authority", re: /\b(?:industry experts say|experts say|studies show that|research shows that|selon les (?:experts|spécialistes)|les experts (?:disent|s'accordent)|les études montrent que|il est scientifiquement prouvé)\b/i, label: "autorité empruntée sans source" },
  { key: "chatbot-residue", re: /\b(?:great question!?|you'?re absolutely right|i hope this helps|let me know if you'?d like|want me to (?:go|dive) deeper|excellente question|tu as tout à fait raison|j'espère que (?:ça|celà|cela) (?:t'?aide|aide|vous aide)|n'hésite pas si tu as (?:besoin|d'autres questions)|veux-tu que je (?:développe|continue|creuse)|dites-moi si vous (?:voulez|souhaitez))\b/i, label: "résidu de chatbot" },
  { key: "knowledge-disclaimer", re: /\b(?:as an ai|en tant qu'?(?:IA|intelligence artificielle)|je n'ai pas accès à (?:internet|des informations en temps réel)|ma connaissance s'arrête|i don'?t have access to real-?time|my knowledge cutoff)\b/i, label: "avertissement sur les limites du modèle" },
  { key: "writing-about-document", re: /\b(?:the table below|as (?:shown|listed) in the table|le tableau ci-dessous|ce tableau compare|comme (?:indiqué|montré) ci-dessus|ce document (?:présente|explique)|la vidéo ci-dessous)\b/i, label: "parle du document au lieu du sujet" },
  { key: "reexplaining", re: /\b(?:as you know|as we (?:discussed|agreed)|comme tu le sais|comme vous le savez|comme convenu,? (?:nous|tu|vous)|pour rappel)\b/i, label: "réexplique ce que le lecteur sait" },
  { key: "curly-quotes-en", re: /[“”]/, label: "guillemets typographiques" },
];

export interface HumanizerOptions {
  /** Texte conversationnel (réponse d'agent) : on retire aussi les résidus de chatbot. */
  chat?: boolean;
  hashtags?: string[];
}

/** Détecte les patterns Humanizer présents dans un texte (libellés lisibles). */
export function humanizerIssues(input: string, opts: HumanizerOptions = {}): string[] {
  const s = String(input ?? "");
  if (!s.trim()) return [];
  const out: string[] = [];
  for (const d of DETECTORS) {
    if (d.key === "curly-quotes-en" && /[«»]/.test(s) && !/[“”]/.test(s)) continue;
    if (d.re.test(s)) out.push(`humanizer: ${d.label}`);
  }
  // Pattern 7 : trois phrases consécutives qui commencent par le même mot.
  const sentences = s.split(/(?<=[.!?…])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  for (let i = 0; i + 2 < sentences.length; i++) {
    const first = (sentences[i].match(/^[\p{L}\p{N}']+/u) || [""])[0].toLowerCase();
    if (first.length < 3) continue;
    const a = sentences[i + 1].toLowerCase().startsWith(first + " ");
    const b = sentences[i + 2].toLowerCase().startsWith(first + " ");
    if (a && b) {
      out.push("humanizer: ouvertures de phrases répétées");
      break;
    }
  }
  // Pattern 19 : gras décoratif étiqueté.
  if (/\*\*[^*\n]{2,40}\s*:\s*\*\*/u.test(s) || /(?:^|\n)\s*[-*]\s*\*\*[^*\n]{2,40}:\*\*/u.test(s)) {
    out.push("humanizer: gras décoratif");
  }
  // Pattern 20 : titre avec emoji décoratif.
  if (/^#{1,6}\s+[^\n]*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/mu.test(s)) {
    out.push("humanizer: titre décoratif avec emoji");
  }
  return out;
}

/** Retire les tics IA nettoyables sans changer le sens (post-traitement Copyos / Clipio). */
export function humanizeText(input: string, opts: HumanizerOptions = {}): string {
  let s = String(input ?? "").replace(/\r/g, "").replace(/\u00a0/g, " ");
  if (!s.trim()) return s;
  // Tirets cadratins/demi-cadratins utilisés comme connecteurs (espaces autour) → virgule.
  // Les plages numériques (« 30–60 s ») et tirets de mots restent intacts ; “” → guillemets droits.
  s = s.replace(/\s+[—–]\s+/g, ", ").replace(/\s+--\s+/g, ", ");
  s = s.replace(/[“”]/g, '"');
  // Qualificatifs empilés.
  s = s
    .replace(/\b(pourrait|peut|pourraient|peuvent)\s+(?:potentiellement|éventuellement|sans doute possiblement)\b/gi, "$1")
    .replace(/\b(could|might|may)\s+(?:potentially|arguably|possibly)\b/gi, "$1");
  // Annonces théâtrales avant le point.
  s = s
    .replace(/\b(?:voici (?:ce qu'il faut savoir|la chose|le truc)|accroche-toi|la partie (?:que personne ne te dit|intéressante))\s*[:,.!?—-]*\s*/gi, "")
    .replace(/\b(?:here'?s (?:the thing|what you need to know)|let'?s dive (?:right )?in|the part (?:worth sharing|nobody tells you))\s*[:,.!?—-]*\s*/gi, "")
    .replace(/\bi'?m thrilled to announce(?: that)?\s+/gi, "");
  // Réfutations d'objections imaginaires : on garde la phrase, on retire l'entrée en matière.
  s = s
    .replace(/\b(?:je ne dis pas que|i'?m not saying|don'?t get me wrong,?|some might say(?: that)?|certains diront que)\s+/gi, "");
  // Parler du document au lieu du sujet.
  s = s
    .replace(/\b(?:comme (?:indiqué|montré) ci-dessus|as (?:shown|listed) in the table|le tableau ci-dessous)\s*[,:]?\s*/gi, "");
  // Formules de remplissage / transitions creuses.
  s = s
    .replace(/\b(?:de plus|par ailleurs|en outre|qui plus est|additionally|moreover|furthermore)\s*,\s*/gi, "")
    .replace(/\b(?:il est important de noter que|il convient de noter que|force est de constater que|il faut absolument|note that|it is important to note that)\s*/gi, "");
  // Résidus de chatbot (surtout pour les réponses d'agent).
  if (opts.chat !== false) {
    s = s
      .replace(/^\s*(?:excellente question\s*[!?.]*|great question\s*[!?.]*|tu as tout à fait raison\s*[!.,]*|you'?re absolutely right\s*[!.,]*)\s*/i, "")
      .replace(/\s*(?:j'espère que (?:ça|celà|cela) (?:t'?aide|aide|vous aide)|i hope this helps|n'hésite pas si tu as (?:besoin|d'autres questions)|let me know if you'?d like(?: [^.!?]*)?|veux-tu que je (?:développe|continue|creuse)[^.!?]*\?|want me to (?:go|dive) deeper\??|dites-moi si vous (?:voulez|souhaitez)[^.!?]*\??)[.!?]*\s*$/i, "")
      .trim();
  }
  // Typographie française préservée : on ne retire l'espace que devant , et . (jamais devant ! ? ; :).
  s = s
    .replace(/\s+([,.])/g, "$1")
    .replace(/([,.!?;:])\1+/g, "$1")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[\s,;:.]+/, "")
    .trim();
  return s;
}

/** Vrai si le texte ne contient aucun tic IA détectable (validation finale). */
export function isHumanized(input: string): boolean {
  return humanizerIssues(input).length === 0;
}
