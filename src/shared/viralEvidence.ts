// Données réelles sur la performance des vidéos courtes (études publiques 2026).
// Sources citées avec URL : elles nourrissent le prompt d'analyse, le classement des clips
// et les explications affichées dans le studio. Aucune règle n'est inventée.

export interface ViralStudy {
  id: string;
  title: string;
  sample: string;
  source: string;
  url: string;
  published: string;
  findings: string[];
}

export const VIRAL_STUDIES: readonly ViralStudy[] = [
  {
    id: "postdom-hooks",
    title: "Ce qui rend une vidéo virale : 1 272 TikToks et Reels",
    sample: "1 272 vidéos, 160 comptes, 59 caractéristiques comparées au reste du même compte",
    source: "Postdom",
    url: "https://postdom.com/research/what-makes-a-video-go-viral",
    published: "2026-10-05",
    findings: [
      "Un hook écrit à l'écran : 1,79x les vues du même compte sans hook écrit.",
      "Hook qui commence par un métier ou un rôle (« en tant que… ») : 3,16x.",
      "Histoire à la première personne : 1,74x ; format liste : 2,12x.",
      "Lieu réel dès la première image : 2,28x ; plan unique sans coupe : 0,69x.",
      "10 à 25 coupes par minute : 1,53x.",
      "Fin « dites-moi en commentaire » : 0,61x ; fin qui demande de s'abonner : 2,11x.",
      "La durée seule ne change pas les vues de façon fiable.",
    ],
  },
  {
    id: "clippingai-pairs",
    title: "Ce qui rend un Short viral : 382 paires",
    sample: "764 Shorts de 77 chaînes, 12 catégories, paires à l'intérieur d'une même chaîne",
    source: "Clipping AI",
    url: "https://clippingai.co/blog/what-makes-shorts-go-viral",
    published: "2026-12-18",
    findings: [
      "Le drôle bat l'utile en face à face : 69 paires contre 46 ; le tendu perd 15 contre 30.",
      "Les hooks « une personne qui parle à une autre » battent les hooks chiffrés.",
      "Le style de sous-titres ne fait aucune différence notable.",
      "Sur une même chaîne, la vitesse de coupe et la longueur ne décident pas seules du résultat.",
    ],
  },
  {
    id: "shortformkit-2026",
    title: "Étude des hooks short-form 2026",
    sample: "167 vidéos TikTok, Reels et Shorts",
    source: "ShortFormKit",
    url: "https://shortformkit.com/short-form-video-hook-study-2026",
    published: "2026-11",
    findings: [
      "Première coupe médiane à 2,6 s ; durée médiane d'un plan : 2,3 s.",
      "Médiane de 25,2 coupes par minute (Reels 25,5, TikTok 16,9, Shorts 25,4).",
      "95 % des vidéos ont du son dès la première image, 84 % ont de la parole dans les 2 premières secondes.",
      "58 % affichent du texte dès la première image.",
      "Durée médiane des vidéos : 36,5 à 39,5 s selon la plateforme.",
    ],
  },
  {
    id: "sarra-cuts",
    title: "Étude sur les vidéos virales",
    sample: "361 vidéos",
    source: "Sarra",
    url: "https://sarra.pro/en/guides/viral-videos-data-study",
    published: "2026",
    findings: [
      "Au moins 3 coupes par 10 s : 208 935 vues médianes, contre 35 010 sous 0,5 coupe par 10 s.",
      "92,8 % des vidéos affichent du texte à l'écran.",
      "Aucune durée ne sort du lot comme meilleure.",
    ],
  },
  {
    id: "ames-hooks",
    title: "Analyse de 1 239 hooks de top vidéos",
    sample: "1 239 vidéos les plus performantes",
    source: "Ames Create",
    url: "https://amescreate.com/video-hooks",
    published: "2026",
    findings: [
      "28 % des hooks reposent sur un curiosity gap, 18 % sur un pattern interrupt, 17 % sur une affirmation forte, 12 % sur un callout relatable.",
      "La question directe ne représente que 1 % des hooks.",
      "Callout relatable : +19 % ; controverse gratuite : -30 %.",
    ],
  },
  {
    id: "vistasocial-2027",
    title: "Ce qui performe sur les réseaux (rapport 2027)",
    sample: "1,2 million de posts de 22 000 profils, août à octobre 2026",
    source: "Vista Social",
    url: "https://vistasocial.com/research/social-media-content-performance/",
    published: "2026-11-09",
    findings: [
      "Ouvrir sur une question fait baisser l'engagement sur les 7 réseaux mesurés ; une affirmation directe fait mieux.",
      "Vidéos de moins de 15 s : -17 % sur Instagram, -25 % sur YouTube, -15 % sur TikTok.",
      "Vidéos de 1 à 3 min : +36 % sur YouTube, +14 % sur Instagram, +10 % sur TikTok.",
    ],
  },
  {
    id: "conthunt-2026",
    title: "Benchmark d'engagement short-form 2026",
    sample: "1 500 vidéos publiques : 500 TikTok, 500 Reels, 500 Shorts",
    source: "ContHunt",
    url: "https://conthunt.app/blog/short-form-video-engagement-benchmark-2026",
    published: "2026-11-23",
    findings: [
      "Durées médianes : TikTok 51,7 s, Reels 39,0 s, Shorts 37,0 s.",
      "Le ratio likes/vues augmente avec la durée des vidéos.",
      "Les vues sont très asymétriques (TikTok : moyenne 331 397, médiane 2 818) : juger sur les médianes.",
    ],
  },
];

/** Résumé exploitable par le prompt LLM et le classement (données réelles, sourcées). */
export function viralPromptBlock(): string {
  return `REAL PERFORMANCE DATA (public short-form studies 2026, cite these rules in your choices):
- Hook: an on-screen written hook went with 1.79x views on the same accounts; job/role openers 3.16x; first-person stories 1.74x; list formats 2.12x; real place in first frame 2.28x (Postdom, 1,272 videos).
- Opening a video with a question lowers engagement on all measured networks; a bold direct statement does better (Vista Social, 1.2M posts). Direct questions are only 1% of top hooks; curiosity gap 28%, bold claim 17%, relatable callout 12% (+19%), controversy -30% (Ames Create, 1,239 hooks).
- Funny beats useful in same-channel pairs (69 vs 46); conversational "one person talking to another" hooks beat number hooks (Clipping AI, 382 pairs).
- Pacing: median first cut at 2.6 s, median shot 2.3 s, 25 cuts/min median; 95% have sound on frame one, 84% speech within 2 s, 58% text on frame one (ShortFormKit, 167 videos). Clips with 3+ cuts per 10 s had 208,935 median views vs 35,010 under 0.5 (Sarra, 361 videos).
- Length: videos under 15 s lose 15-25% engagement depending on network; 30-59 s performs well on TikTok; median short-form length is 37-52 s; longer clips earn more likes per view (Vista Social, ContHunt 1,500 videos, ShortFormKit).
- End on the payoff or a concrete lesson/review, NOT with a soft "let me know in the comments" (0.61x) (Postdom).
- Style: subtitles/caption style made no measurable difference; what matters is the moment picked, the opening line and the clarity (Clipping AI).`;
}

/** Phrase courte pour l'interface (badges / aides). */
export function viralEvidenceSummary(): string[] {
  return [
    "Hook écrit à l'écran : 1,79x de vues (Postdom, 1 272 vidéos)",
    "Ouvrir sur une affirmation directe, pas sur une question (Vista Social, 1,2 M de posts)",
    "Drôle et conversationnel bat chiffres et ton tendu (Clipping AI, 382 paires)",
    "Première coupe autour de 2,6 s, plans médians de 2,3 s (ShortFormKit, 167 vidéos)",
    "Éviter les fins « dites-moi en commentaire » : 0,61x (Postdom)",
  ];
}
