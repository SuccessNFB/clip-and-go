# Conformité anti-IA — campagnes strictes

Objectif : garantir qu'une **campagne stricte** ne reçoit **aucun résumé, aucune voix et aucun recadrage IA
non désiré**. Ce document décrit ce que font réellement AutoClip et video-use dans CLIP & GO, ce qui est
automatique ou non, et comment le vérifier.

## 1. Ce que font réellement AutoClip et video-use

| Outil | Statut dans CLIP & GO | Ce qui est utilisé | Ce qui n'est **jamais** fait |
| --- | --- | --- | --- |
| **AutoClip** (zhouxiaoka/autoclip, MIT) | Clone de lecture dans `vendor/autoclip/`, **jamais exécuté** (ni binaire, ni import, ni pipeline). | Seules ses **règles de score** « hook-first » (`hook_scorer.py`) sont adaptées en regex dans `src/worker/ai.ts` : `STRONG_HOOK_RE`, `NUMERIC_RE`, `WEAK_START_RE`, `hookAdjustment()`. Score déterministe : bonus accroche forte / chiffre, pénalité ouverture plate. | Aucun résumé généré, aucune voix, aucun recadrage, aucun téléchargement, aucune sortie AutoClip. |
| **video-use** (browser-use/video-use, MIT) | **Non installé, non exécuté** : seule sa méthode est réécrite dans `runner/lib/campaign.mjs`. | Coupe des passages vides : `buildCutPlan()`, `remapWords()`, `applyCutPlan()` — silences ≥ 0,55 s et mots parasites (`euh`, `hum`, `um`…) retirés **sur les frontières de mots**, marge 60 ms avant / 100 ms après, fondu audio 30 ms aux raccords, garde-fous (coupe ignorée si trop agressive). La vidéo et l'audio d'origine sont coupés ensemble. | Aucun résumé, aucune voix, aucun recadrage, aucun changement de vitesse ou de tonalité. |
| **HyperFrames** | Moteur d'habillage par défaut (`runner/lib/render.mjs`, HTML/CSS/GSAP). | Rendu Chromium en 2160×3840 natif (`--resolution portrait-4k`, suréchantillonnage DPR), qualité livraison, images source PNG ; titre, sous-titres, décor et B-rolls calés sur le rythme appris. | Aucune IA : ni génération de texte, ni synthèse vocale, ni analyse d'image. |
| **Remotion** (remotion-dev/remotion) | Moteur d'habillage au choix (`runner/remotion/`, `runner/lib/remotion.mjs`). | Graphismes animés pilotés image par image (titre cinétique, sous-titres, motifs, filigrane, progression), rendus en PNG transparents 2160×3840, export final 2160×3840. | Aucune IA : ni génération de texte, ni synthèse vocale, ni analyse d'image. |

**Recadrage** : il est **déterministe** et vient de FFmpeg (`prepareBaseClip()` dans `runner/lib/render.mjs`) :
si la source est verticale (ratio < 0,85), redimensionnement `cover` en 2160×3840 ; sinon fond flouté + vidéo
centrée. Aucun recadrage par suivi de visage ou IA n'existe dans le code.

**Mixage B-roll / CTA** : déterministe aussi (`buildBrollWindows()`, `prepareBaseClip()`, `appendCta()` dans
`runner/lib/render.mjs`). Le rôle vient du dossier / nom du fichier importé du Drive, ou bien de la transcription
du rush (moins de 12 mots → B-roll ; 20 s max avec au moins deux formulations d'appel à l'action → CTA, uniquement
pour les vidéos venues du Drive ; ailleurs, rien ne change) : aucune analyse d'image par IA. Le B-roll est posé en
couche pleine image pendant la voix (l'audio du rush continue), le CTA est concaténé à la fin du clip.

## 2. Ce qui utilise de l'IA (et ce qui change en campagne stricte)

| Étape | Campagne stricte (`"strict": true`) | Campagne non stricte |
| --- | --- | --- |
| Transcription (horodatage des sous-titres) | WhisperX (ou Whisper Workers AI en repli) — **mots verbatim**, aucun texte réécrit. C'est le seul modèle restant en mode strict. | WhisperX / Whisper. |
| Sélection des moments + titre, accroche, légende | **Aucun LLM.** Analyse 100 % extractive (`extractStrictClips()`, chemin dédié sans aucune branche LLM) : règles `hookAdjustment` (AutoClip), sélection par durée/score, titre, accroche, citation et texte de légende = phrases **mot pour mot** de la transcription ; seuls les hashtags sont complétés automatiquement avec des mots précis du texte par Copyos (aucun hashtag générique `#fyp`, `#pourtoi`, `#viral`…). | LLM Workers AI (`gpt-oss-120b`, secours `llama-3.3-70b`) + heuristiques de secours. |
| Voix-off IA (TTS) | **Retirée du code** : aucune route TTS, aucun appel Workers AI ; l'audio reste celui du rush. | Retirée : le studio garde toujours l'audio original du rush. |
| Recadrage | FFmpeg déterministe (`cover` ou fond flouté), aucun recadrage IA. | Idem. |
| SFX / musique | SFX earshot (rendus en code) ou Openverse (CC0) si `"sfx": true` ; musique uniquement depuis `raw/` si `music` est défini. Aucune IA. | Idem. |
| Dialogue avec Clipio (accueil et espace chat `/studio/chat`) | Modèle de langage en streaming (Baseten) pour la conversation, la mémoire `agent_memory`, l'extraction de l'identité de marque (`brandKit`), la veille tendances/sons (`agent_trends`) et les apprentissages terrain (`agent_launches`, `agent_feedback`) : **aucun texte de clip n'est produit ni modifié en mode strict** (les consignes transmises restent celles du brief). La palette de marque `brandKit` ne change que l'habillage (couleurs), jamais le texte ni la voix. Sans clé, repli déterministe. | Idem. |

## 3. Garanties techniques (où c'est appliqué)

1. **Brief** — `strict` est un champ du brief (`brief.json`, stocké en D1). Défaut `true` pour toute nouvelle
   campagne ; un ancien brief sans champ `strict` mais avec `"voiceover": false` est traité comme strict.
   `normalizeBriefInput()` (`src/worker/campaigns.ts`) et `normalizeBrief()` (`runner/lib/campaign.mjs`)
   forcent `voiceover: false` dès que `strict` est vrai.
2. **Analyse** — `POST /api/runner/projects/:id/analyze` (`src/worker/index.ts`) relit le brief en base et
   force `strict`. `analyzeClips()` (`src/worker/ai.ts`) ne construit alors aucune requête LLM et renvoie
   `{ strict: true, source: "heuristique" }`.
3. **Voix-off** — la route `/tts` et l'appel Workers AI (`synthVoiceover()`) ont été supprimés :
   le runner ne génère aucune voix-off, l'audio est toujours celui du rush. Le champ `voiceover` reste
   dans le brief (forcé à `false` en campagne stricte) pour la compatibilité des anciens briefs.
4. **Manifeste privé** — à la fin d'une génération, le manifeste KV (`manifest/<projet>`) contient
   `brief.strict` et, sous `render` : `strict`, `compliance.aiSummary`, `compliance.aiVoice`,
   `compliance.aiReframe`, `compliance.autoclip`, `compliance.videoUse`, `tts` (`"disabled"`),
   `graphics.engine`, `graphics.hyperframes4k`, `graphics.remotion4k` et `graphics.clips` (moteur, cadrage). `render.skipped` liste les
   rushes ignorés (par exemple sans piste audio).
5. **Journal du runner** — la ligne de brief indique `CAMPAGNE STRICTE (zéro IA ajoutée : aucun texte LLM,
   aucune voix-off IA, aucun recadrage IA)` et l'analyse note `source=heuristique`.

## 4. Comment vérifier

- **Test automatique** : `npm run test:compliance` vérifie la règle stricte (brief normalisé, ancien brief
  « Sans voix-off »), l'absence de route `/tts` (`404`, sans appel IA), le forçage de l'analyse extractive
  sans LLM (même si la requête ne demande pas `strict`) et la non-régression du chemin LLM non strict.
- **Manifeste** : il est enregistré dans le stockage Neon (`manifest/<projectId>`) ; côté API,
  `GET /api/projects/<projectId>` renvoie `project.options.strict: true` et les clips extractifs
  (`title`, `hook`, `caption`, `reason`), et `GET /api/clips/<clipId>` leurs métadonnées finales.
- **Code** :
  ```bash
  grep -rn "autoclip\|video-use" runner/worker.mjs runner/lib src/worker --include=*.mjs --include=*.ts
  # → uniquement des commentaires et les heuristiques/la coupe décrites ci-dessus.
  grep -n "if (!strict)" src/worker/ai.ts          # aucun appel LLM en mode strict
  grep -n "isStrictBrief" src/worker/index.ts      # strict forcé côté Worker
  grep -rn "/tts\|synthVoiceover" src runner/worker.mjs   # aucune route ni appel voix-off
  ```
- **API** : lancer une génération sur une campagne stricte, puis vérifier `source: "heuristique"` dans les
  journaux du runner et `tts: "disabled"` dans le manifeste.

## 5. Limites connues

- La **transcription** reste un modèle de reconnaissance vocale (WhisperX ou Whisper Workers AI) : elle est
  nécessaire pour horodater les sous-titres. Elle ne résume ni ne réécrit rien (mots verbatim). Sans elle,
  pas de sous-titres.
- Les **sous-titres** affichent les mots prononcés ; en mode strict, aucun mot n'est reformulé.
- Les **SFX Openverse** sont des sons libres téléchargés (CC0 / domaine public) uniquement si `sfx` est actif ;
  ce n'est pas de l'IA. Désactivez `sfx` dans le brief pour un rendu encore plus minimal.
- `video-use` n'étant pas exécuté, seules les idées de coupe ont été réécrites ; l'attribution MIT et la
  référence au dépôt restent dans le README, la licence et le manifeste. La méthode adaptée est déterministe et
  sans IA.

## 6. Outils open-source ajoutés (attribution MIT)

- **Humanizer** — [github.com/blader/humanizer](https://github.com/blader/humanizer) (MIT, v5.0.2, 26 patterns
  d'écriture IA, issus de Wikipedia « Signs of AI writing »). Les patterns sont distillés dans
  `src/worker/humanizer.ts` (aucun clone requis au runtime ; `scripts/install-tools.sh` clone le dépôt dans
  `vendor/` pour lecture/veille). Utilisé par **Copyos** (`stripAiTells`, `antiSlopIssues`, prompt système) et
  par **Clipio** (règles du prompt système + nettoyage des réponses). Conservateur : chiffres, noms, dates,
  citations et nuances sont protégés ; seuls les tics détectables sont retirés.
- **Lemo-Opuscar** — [github.com/lemomo-ai/lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar) (MIT, 99
  directions artistiques, 15 catégories). Catalogue embarqué dans `src/shared/opuscar.ts` et
  `runner/lib/opuscar-data.mjs` (généré par `scripts/generate-opuscar.mjs`), recettes d'habillage dans
  `runner/lib/opuscar.mjs`. C'est une **couche complémentaire** injectée dans la composition HyperFrames
  (`daLayer`) : elle n'enlève ni ne remplace les tokens, sous-titres, décor, B-rolls, CTA, musique ou polices
  existants. `scripts/install-tools.sh` clone le dépôt dans `vendor/`.
- **Lemo-Opuscar / Humanizer** ne sont pas des services IA : aucun appel réseau n'est fait vers ces dépôts.
