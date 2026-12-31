# Campagnes — guide complet

Une **campagne** regroupe tout ce qu'il faut pour produire les clips d'un client ou d'un projet :
un brief éditable, des rushes et des preuves, stockés dans l'**espace privé du studio** sur **Neon PostgreSQL**
(projet « CLIP & GO » : base `clip_and_go` pour le brief et les fichiers, table `kv_store` pour le contenu des
médias). **Rien n'est commité dans le dépôt GitHub public.**

```
campaigns/<slug>/        # dossier logique (stockage privé, pas un dossier du dépôt git)
├── brief.json           # source de vérité de la génération (base Neon, pré-rempli à la création)
├── raw/                 # rushes : vidéos (rendues en clips), images (logo), musique d'ambiance (Neon)
├── refs/                # références et briefs en fichiers : images, vidéos, docs .txt/.md/.pdf/.doc/.docx/.rtf/.odt (Neon)
├── renders/             # manifeste des rendus : manifest/<projet> dans Neon (écrit à la fin d'une génération)
└── proofs/              # preuves J+3 : captures de statistiques, résultats (Neon)
```

**Règle d'or : chaque génération lit uniquement le brief et les fichiers du dossier logique `raw/` de cette
campagne.** Rien d'autre n'est utilisé pour choisir les moments, écrire les légendes ou rendre les clips (la
configuration technique du moteur mise à part). Le runner les récupère par l'API du Worker (Bearer `RUNNER_SECRET`)
dans un dossier temporaire du runner : il ne lit jamais le dépôt git pour les données de campagne.

## Créer un projet (espace organisé)

Studio → **Projets** → **Nouveau projet**. Le studio demande un nom, un brief (texte ou fichiers), un logo
(optionnel) et la musique, puis :

1. crée l'espace privé `campaigns/<slug>/` dans le stockage du studio (base + stockage Neon) — **aucun commit GitHub** ;
2. enregistre le brief (nom, logo, musique, options de montage) et le texte extrait des briefs en fichiers ;
3. vous redirige vers la page du projet pour déposer vidéos, photos, briefs et musique, puis cliquer sur **Créer les clips**.

Le **style visuel**, la plateforme cible, la durée, la langue et le moteur de rendu se choisissent dans la carte
**Créer les clips** (réglages passés à la génération, sans modifier le brief). Le logo se choisit en déposant une image
(PNG, JPG ou WEBP, compressée à ≤ 600 Ko) ou avec le bouton **Définir logo** sur une image du projet ; il est
mémorisé dans `brief.logo`.

Le **slug** est dérivé du nom (`Projet produit été` → `projet-produit-ete`), avec un suffixe
`-2`, `-3`… si un slug existe déjà.

## Déposer des vidéos et de la musique

Sur la page du projet, la zone de dépôt accepte plusieurs vidéos sans limite de nombre ni de taille (stockage par
morceaux de 4 Mo, jusqu'à 4096 morceaux ≈ 16 Go par fichier). L'interface range les fichiers : vidéos, audio et
images dans `raw/` ; briefs et documents (`.txt`, `.md`, `.markdown`, `.pdf`, `.doc`, `.docx`, `.rtf`, `.odt`, 25 Mo max)
dans `refs/`. Le texte des fichiers `.txt`, `.md`, `.pdf` et `.docx` déposés comme brief est extrait automatiquement
(lecture dans le navigateur, PDF lu côté serveur par pdf.js) et ajouté aux consignes du projet (`notes`), dans la limite de 3 500 caractères par fichier et
6 000 caractères au total. Les fichiers `.doc`, `.rtf` et `.odt` restent joints dans `refs/` sans extraction
automatique. Les images déposées servent de logo / filigrane. Les dossiers `refs/` et `proofs/` restent acceptés par
l'API pour les anciens projets.

**Créer les clips** (un clic) : le studio ne fait que du **clipping de vidéos** (rushes, streams, interviews) —
aucun montage photo. Un projet sans vidéo est refusé avec un message clair. Montage automatique (coupe des
silences), habillage et design du style choisi au lancement, motion captions synchronisées sur la voix. Tous les
passages viraux sont clippés (seuil de score, sans chevauchement) : aucun nombre de clips n'est imposé, toutes les
vidéos de `raw/` sont traitées. Le bouton **Changer de style** relance un nouveau montage à volonté (nouveau projet,
même source et même style que le choix courant) sans retoucher la vidéo source.

**Son tendance TikTok** : quand « Musique du clip » est sur *Aucune musique* (défaut), les clips gardent l'audio
original : il suffit d'ajouter le son tendance dans TikTok au moment de publier. Pour une musique intégrée au clip,
déposer un fichier audio (MP3, M4A, WAV) dans le projet et le sélectionner dans le brief : il est mixé à faible
volume sous la voix.

| Dossier | Contenu accepté | Stockage |
| --- | --- | --- |
| `raw/` | vidéos (MP4, MOV, M4V, MKV, WEBM, AVI ; plusieurs, sans limite de taille), audio (MP3, WAV, M4A, OGG, FLAC), images (logo / filigrane uniquement) | **Privé** : table Neon `kv_store` par morceaux (4 Mo, 4096 morceaux max), servi au runner par l'API. |
| `refs/` | images (10 Mo max), vidéos, briefs et documents (`.txt`, `.md`, `.markdown`, `.pdf`, `.doc`, `.docx`, `.rtf`, `.odt` — 25 Mo max) | **Privé** : table Neon `kv_store`. |
| `proofs/` | images (JPG, PNG, WEBP — 10 Mo max) | **Privé** : table Neon `kv_store`. |

Tout fichier de campagne reste dans le stockage privé Neon (clé `cup/<campagne>/<fichier>/<morceau>` dans
`kv_store`, sans expiration). Il n'est jamais commité dans le dépôt public. Les images et les fichiers sont servis aux personnes
connectées au studio par `GET /api/campaigns/:id/files/:fileId/content`.

Le nom du fichier est normalisé (minuscules, tirets, extension conservée). Déposer un fichier qui existe déjà
le remplace. Supprimer un fichier le retire du stockage Neon et de la campagne ; supprimer un brief retire aussi son
texte des consignes.

## Dossier Google Drive en entier

Collez le lien d'un dossier Google Drive (Accueil ou Chat, ou champ Drive du projet). Le dossier doit être partagé
en **« Tous les utilisateurs disposant du lien »** (lecture). Aucune clé API n'est nécessaire : Clipio ouvre la page
publique du dossier, parcourt les sous-dossiers (8 niveaux, 2 500 fichiers max) et classe chaque fichier :

| Dossier ou nom du fichier | Rôle | Destination |
| --- | --- | --- |
| Vidéo générique (nom sans indice) | `auto` : vidéo à clipper, ouverte par le moteur | `raw/` |
| Dossier ou nom `CTA`, `call to action`, `outro`, `end card` | `cta` : ajouté à la fin de chaque clip | `raw/` |
| Dossier ou nom `B-roll`, `broll`, `cutaway`, `insert`, `illustration` | `broll` : inséré en coupes pendant la voix | `raw/` |
| Documents `.txt`, `.md`, `.pdf`, `.docx` et Google Docs | `brief` : texte lu et ajouté aux consignes | `refs/` |
| Image `logo`, `watermark`, `brand` | `logo` : filigrane des clips | `raw/` |
| Audio (MP3, WAV, M4A…) | `music` : musique de fond si `brief.music` est vide | `raw/` |
| Autres images | `ref` : référence (non importée automatiquement) | — |

Les autres formats (tableurs, archives…) sautent avec un avertissement. Les Google Docs sont exportés en `.txt`.
Les noms sont rendus uniques (`interview-1-2.mp4`) : aucun fichier n'en écrase un autre. Les dossiers de ressources
(`Ressources`, `B-rolls`, `Musiques`, `Photos`) sont parcourus après les autres : les vidéos à clipper sont trouvées
même dans un très gros dossier.

Un très grand dossier reste utilisable en un lancement : l'import prend les fichiers les plus légers de chaque rôle —
au plus 4 vidéos à clipper, 2 CTA, 12 B-rolls, 3 briefs, 1 logo et 5 musiques (les photos de référence ne sont pas
importées). Les copies d'un même fichier (même nom d'origine dans deux dossiers, ou mêmes octets pour les B-rolls
et musiques, fréquentes dans les dossiers de clipping) ne sont importées qu'une fois, pour que la rotation varie
vraiment ; deux talks distincts de même taille restent tous deux candidats. Un avertissement indique ce qui reste
dans le Drive ; l'analyse continue de compter tous les fichiers.
Le dossier est mémorisé
dans `brief.driveUrl` (et `brief.driveFolderId`), les rôles dans `brief.mediaRoles` (nom de fichier → rôle), les
identifiants Drive dans `brief.driveFiles` (nom → identifiant).

**Classement par le moteur (à l'ouverture de chaque vidéo du Drive)** : une vidéo sans rôle CTA / B-roll est
ouverte et analysée. Sans piste audio (5 min max) ou sans parole (moins de 12 mots, 2 min max) → **B-roll**. Vidéo
de 20 s max avec au moins deux formulations d'appel à l'action (« lien en bio », « abonne-toi », « code promo »…) →
**CTA**. Sinon elle devient des **clips**. Tous les CTA retenus servent en rotation (un CTA différent par clip) ;
tous les B-roll servent en rotation ; plusieurs musiques importées tournent aussi d'un clip à l'autre. Le manifeste
privé note le CTA et la musique appliqués à chaque clip (`mixing.byClip`).
Un projet qui ne contient que des CTA / B-roll est refusé avec un message clair (il faut au moins une vidéo à clipper).

Ce classement par nom ou par contenu ne s'applique **qu'aux fichiers importés du Drive** (`brief.driveFiles` / `brief.mediaRoles`) :
dans un projet classique (sans Drive), toutes les vidéos de `raw/` restent des vidéos à clipper, même si leur nom contient
`cta`, `outro`, `b-roll` ou `insert`. Au lancement, un dossier Drive fourni est la seule source : aucun ancien lien vidéo
n'est envoyé au rendu.

**Mixage** : les coupes B-roll sont posées **par-dessus** la vidéo (pleine image, 2,2 s vers 18 % du clip, puis
2 s vers 62 % si le clip dure au moins 26 s), pendant que l'audio principal continue : la timeline, les sous-titres
et le titre ne bougent pas. Les B-rolls tournent d'un clip à l'autre sans se répéter tant que le pool le permet.
Le CTA (15 s max) est ajouté **à la fin** de chaque clip fini ; avec plusieurs CTA, chacun leur tour. La musique de
fond tourne aussi dans la liste `brief.musics` (ou à défaut `brief.music`). Le manifeste privé du rendu garde
l'inventaire (`inventory`) et le mixage appliqué (`mixing`, dont `byClip` : CTA et musique de chaque clip).

## Le brief (`brief.json`)

Exemple de fichier pré-rempli :

```json
{
  "version": 1,
  "slug": "projet-produit-ete",
  "name": "Projet produit été",
  "notes": "3 astuces pour vendre sans publicité.",
  "createdAt": "2026-12-28T18:26:01.000Z",
  "updatedAt": "2026-12-28T18:26:01.000Z",
  "strict": true,
  "voiceover": false,
  "cpm": 2.5,
  "geo": ["FR", "BE"],
  "tags": ["#clipping", "#methode"],
  "logo": "raw/logo.png",
  "forbidden": ["promesse de gain facile"],
  "accounts": [{ "network": "tiktok", "handle": "@mon-compte" }],
  "driveUrl": "https://drive.google.com/drive/folders/VOTRE_DOSSIER_DRIVE",
  "mediaRoles": { "cta-fin.mp4": "cta", "drone-plage.mp4": "broll" },
  "proofJ3": { "dueDate": "2026-12-31", "done": false, "note": "Captures TikTok à J+3" },
  "platform": "tiktok",
  "style": "neon",
  "engine": "hyperframes",
  "language": "fr",
  "clipCount": 0,
  "minDur": 10,
  "maxDur": 30,
  "sfx": true,
  "cutSilences": true,
  "music": "ambiance.mp3"
}
```

| Champ | Rôle |
| --- | --- |
| `strict` | `true` = **Campagne stricte** (défaut) : zéro IA ajoutée — aucun texte réécrit par LLM, aucune voix-off IA, aucun recadrage IA. Voir ci-dessous et [CONFORMITE-IA.md](CONFORMITE-IA.md). |
| `voiceover` | Champ conservé pour la compatibilité des anciens briefs (forcé à `false` quand `strict` est vrai) ; la voix-off IA a été retirée, l'audio reste celui du rush. |
| `cpm` | CPM cible en € pour 1 000 vues : donné au LLM pour privilégier les accroches qui retiennent et convertissent. |
| `geo` | Pays cibles (codes) : donné au LLM. |
| `tags` | Hashtags imposés : ajoutés en priorité dans les hashtags et la légende de chaque clip. |
| `logo` | Nom du logo (image PNG, JPG ou WEBP ≤ 600 Ko déposée dans `raw/`, ou bouton **Définir logo** qui redimensionne et compresse l'image du projet). Affiché sur la page campagne et incrusté en filigrane des clips HyperFrames (défaut) et Remotion, à la place du filigrane CLIP & GO. |
| `forbidden` | Sujets et promesses interdits : le LLM doit les éviter, et un clip qui les mentionne est écarté. |
| `accounts` | Comptes de diffusion (`{network, handle}`) : transmis au LLM pour le ton. |
| `driveUrl` | Lien du dossier Google Drive de travail : ses fichiers sont listés, classés et importés dans le projet avant le rendu (voir « Dossier Google Drive en entier »). |
| `mediaRoles` | Rôles des vidéos importées du Drive : `{ "fichier.mp4": "cta" \| "broll" \| "auto" \| "logo" \| "music" }`. |
| `driveFiles` | Identifiants Drive des fichiers importés (`{ "fichier.mp4": "<id Drive>" }`), renseigné par l'import. |
| `proofJ3` | Preuve à J+3 : `dueDate` (date attendue, pré-remplie à +3 jours), `done` (fournie), `note`. Les captures se déposent dans `proofs/`. |
| `da` | Direction artistique **Lemo-Opuscar** (slug du catalogue de 99 styles, ex. `swiss-motion`, `dark-keynote`, `pixel-rpg`) appliquée **en complément** du montage : filtre d'image, palette, décor, grain, B-rolls supplémentaires. Les tokens, sous-titres, musique, CTA et règles existantes restent intacts. Vide = automatique selon la marque/le style (Clipio choisit à la proposition), slug inconnu ignoré. |
| `platform`, `style`, `engine`, `language`, `minDur`, `maxDur` | Réglages de rendu (TikTok/Reels/Shorts, 10 styles, `hyperframes` par défaut, `remotion` ou `ffmpeg`, langue, durées). Passés aussi au lancement des clips (sans modifier le brief). `clipCount` reste accepté pour les anciens briefs mais il est ignoré (0 = auto, tous les passages viraux). |
| `cutSilences` | `true` : coupe les passages vides (silences ≥ 0,55 s + mots parasites) avant l'analyse. |
| `sfx` | `true` : ajoute des effets sonores (whoosh à l'arrivée du titre, pop sur l'accroche). |
| `music` | Fichier audio du dossier `raw/` à mixer en fond (boucle, volume bas, fondu). Vide = aucune musique. |
| `musics` | Liste de musiques importées du Drive : le moteur en applique une différente à chaque clip (rotation). `music` reste la première de la liste. Choisir une seule musique dans l'interface remplace la liste par ce fichier. |

Chaque champ est modifiable sur la page de la campagne ; **Enregistrer le brief** réécrit le brief dans la base
privée Neon (aucun commit GitHub) puis la génération suivante l'utilise tel quel.

## Campagne stricte (conformité anti-IA)

L'interrupteur **Campagne stricte (zéro IA ajoutée)** est activé par défaut sur toute nouvelle campagne. Il
écrit `"strict": true` dans `brief.json`. Détail complet et vérifications : [CONFORMITE-IA.md](CONFORMITE-IA.md).

Quand `"strict": true` :

- **aucun résumé ni texte réécrit par IA** : le LLM d'analyse n'est jamais appelé ; la sélection des moments
  utilise les règles de score « hook-first » (adaptées d'AutoClip, sans exécuter AutoClip) et le titre,
  l'accroche, la citation et la légende sont tirés **mot pour mot de la transcription** (plus les hashtags du
  brief) ;
- **aucune voix-off IA** : la route TTS et l'appel Workers AI ont été supprimés ; l'audio est celui du rush
  (`voiceover` reste forcé à `false` dans le brief) ;
- **aucun recadrage IA** : cadrage FFmpeg déterministe (`cover` si la source est verticale, sinon fond flouté +
  vidéo centrée) ;
- **AutoClip** n'apporte que ses règles de score (regex, aucun texte généré) et **video-use** que la coupe des
  silences et mots parasites (audio original coupé avec la vidéo, fondu 30 ms) — aucun des deux n'est exécuté
  comme outil ;
- le manifeste privé enregistre la preuve : `strict: true`, `compliance.aiSummary: "disabled…"`,
  `tts: "disabled"`, `compliance.aiReframe: "disabled…"`.

Seule la **transcription** (WhisperX, sinon Whisper) reste un modèle de reconnaissance vocale : elle sert à
horodater les mots affichés, sans les réécrire.

Pour autoriser l'IA éditoriale (sélection + rédaction du titre, de l'accroche et de la légende), désactivez
**Campagne stricte** dans le brief. Un ancien brief sans champ `strict` mais avec `"voiceover": false` est
traité comme strict.

## Voix-off IA (retirée)

La voix-off IA n'existe plus : la route `/api/runner/projects/:id/tts` et l'appel Workers AI
(`synthVoiceover()`) ont été supprimés du code. L'audio est toujours **celui du rush**, tel quel (la coupe
des passages vides garde la vidéo et l'audio solidaires avec un fondu de 30 ms aux raccords) ; si `music`
est défini, la musique d'ambiance du dossier `raw/` est mixée à faible volume sous l'audio original. Le
manifeste de rendu note `"tts": "disabled"`.

Les **sous-titres restent synchronisés sur l'audio source** : les mots sont horodatés sur l'audio original
(WhisperX, sinon Whisper), puis leurs temps sont décalés exactement comme l'audio quand des passages vides
sont coupés.

Le champ `voiceover` reste dans le brief pour la compatibilité des anciens briefs : en campagne stricte, il
est forcé à `false`. Il n'a plus d'effet sur le rendu.

## Lancer une génération

Page de la campagne → **Générer les clips** (il faut au moins une vidéo dans `raw/`, et le brief enregistré).

1. L'API crée un projet de type `campaign` et le met en file, puis réveille la **sandbox Vercel** `clipio-render` (`src/worker/sandboxRunner.ts`), dont le worker réclame le projet en quelques secondes.
2. Le runner demande le brief et la liste des fichiers `raw/` à l'API du Worker, télécharge les morceaux Neon dans
   un dossier temporaire (`raw/`), puis liste uniquement ce dossier.
3. Pour chaque vidéo de `raw/` (toutes les vidéos, tous les passages viraux sans plafond) :
   - **sous-titres WhisperX** (alignement mot-à-mot sur l'audio source, mots verbatim) — repli Whisper Workers AI
     si WhisperX n'est pas disponible ou échoue ;
   - **coupe des passages vides** (méthode *video-use*, réécrite localement, sans exécuter video-use) : silences
     ≥ 0,55 s et mots parasites (`euh`, `hum`, `um`…) retirés sur les frontières de mots, marge 60 ms avant /
     100 ms après, fondu audio 30 ms, garde-fous (coupe ignorée si trop agressive) ; les mots sont remappés sur la
     nouvelle timeline ;
   - **analyse** : en campagne **stricte**, aucun LLM n'est appelé — sélection par règles de score et textes
     extractifs (phrases mot pour mot de la transcription) ; en campagne non stricte, le brief (CPM, géo, tags,
     comptes, interdictions) est transmis au LLM qui rédige titre, accroche et légende ; les tags imposés sont
     fusionnés dans les hashtags et la légende ;
   - **SFX** : *earshot* rend les effets localement (whoosh, pop) ; sinon *Openverse* en télécharge sous licence
     CC0 / domaine public (crédit dans le manifeste) ;
   - **mixage audio** : audio original (+ musique d'ambiance + SFX) ;
   - **rendu** : par défaut **HyperFrames 4K** — habillage HTML/CSS/GSAP rendu par Chromium en **2160×3840
     natif** (`--resolution portrait-4k`, suréchantillonnage DPR), qualité livraison et images source PNG ;
     rythme appris sur la référence (`cutsPerMin`, `firstCutSec`, densité de texte) appliqué au premier B-roll,
     à la cadence des coupes, à l'entrée du titre, au décor et aux groupes de sous-titres. Au choix
     **Remotion Motion 4K** (PNG transparents 2160×3840 composés sur la vidéo) ou **FFmpeg** (ASS), avec
     bascule FFmpeg/ASS en secours ; publication des MP4 et covers.
   - **coupe des passages vides** : appliquée aussi au **lot rapide** (silences et mots parasites, audio et
     vidéo coupés ensemble) ; les mots sont remappés sur la timeline compactée avant analyse, sous-titres,
     B-rolls et SFX.
4. Fin : le manifeste de rendu (clips, moteur, `strict`, `compliance`, `graphics` (moteur + cadrage),
   `voiceover`, `tts`, `music`, `sfx`, crédits, coupe, source de transcription) est écrit dans le stockage privé Neon
   (`manifest/<projet>`), la campagne passe en **Clips prêts** et
   les clips sont dans **Bibliothèque** et sur la page du projet. Les MP4 et couvertures sont publiés dans les
   releases GitHub du dépôt (contenu public destiné aux réseaux).

## Outils open-source utilisés pour les campagnes

| Outil | Rôle | Licence | Dépôt |
| --- | --- | --- | --- |
| **Remotion** | Habillage motion design sur mesure (titre cinétique, sous-titres animés, motifs de marque, logo, progression), graphismes rendus en 2160×3840 (4K), export final 2160×3840. | Remotion License (gratuit ≤ 3 personnes, licence entreprise au-delà) | [remotion-dev/remotion](https://github.com/remotion-dev/remotion) |
| **WhisperX** | Sous-titres : alignement mot-à-mot sur l'audio source (repli Whisper Workers AI). | BSD-2-Clause | [m-bain/whisperX](https://github.com/m-bain/whisperX) |
| **video-use** | Méthode de coupe des passages vides (silences, mots parasites, fondu 30 ms aux raccords), réécrite dans `runner/lib/campaign.mjs` ; video-use n'est pas exécuté. | MIT | [browser-use/video-use](https://github.com/browser-use/video-use) |
| **AutoClip** | Règles de score « hook-first » adaptées en regex dans `src/worker/ai.ts` ; AutoClip n'est pas exécuté (aucun résumé, voix ou recadrage). | MIT | [zhouxiaoka/autoclip](https://github.com/zhouxiaoka/autoclip) |
| **earshot** | SFX générés localement sur CPU (banque whoosh / pop). | MIT | [Leonxlnx/earshot](https://github.com/Leonxlnx/earshot) |
| **Openverse** | SFX libres (CC0 / domaine public) en secours d'earshot, via l'API publique `api.openverse.org`. | MIT | [WordPress/openverse](https://github.com/WordPress/openverse) |

WhisperX et earshot sont installés par le workflow `render-worker.yml` (étapes tolérantes aux pannes : le rendu
continue avec les replis si l'installation échoue). Sur le **moteur cloud**, WhisperX et earshot ne sont pas
installés : la transcription passe par Workers AI Whisper (gratuit) et les SFX par Openverse (CC0) — le rendu se fait
sans GitHub Actions : le rendu tourne dans la sandbox Vercel `clipio-render` avec Whisper local (faster-whisper). Variables utiles : `WHISPERX=0` pour désactiver WhisperX, `WHISPERX_MODEL=small` (défaut) pour
choisir le modèle.

## API (résumé)

Studio (cookie de session) :

- `GET /api/campaigns` · `POST /api/campaigns` · `GET /api/campaigns/:id` · `PUT /api/campaigns/:id` ·
  `DELETE /api/campaigns/:id`
- `POST /api/campaigns/:id/files` `{folder, name, size}` → `PUT …/files/:fileId/chunks/:index` →
  `POST …/files/:fileId/complete` · `DELETE /api/campaigns/:id/files/:fileId` ·
  `GET /api/campaigns/:id/files/:fileId/content` (fichier servi depuis le stockage privé Neon)
- `POST /api/campaigns/:id/generate` (corps optionnel : `{style, platform, engine, language, minDur, maxDur}`)
- `POST /api/projects/:id/restyle` `{style}` → nouveau projet même source + style (campagne : nouvelle génération via les réglages de la génération)

Runner (Bearer `RUNNER_SECRET`) :

- `GET /api/runner/campaigns/:campaignId/brief`
- `GET /api/runner/campaigns/:campaignId/files` · `GET /api/runner/campaigns/:campaignId/files/:fileId/chunk?index=N`
- `/transcribe`, `/analyze` (champs `brief`, `append`, `idxOffset`), `/complete` (champ `meta`), `/fail`

## Reprendre une ancienne instance (fichiers dans git)

Les versions antérieures stockaient `campaigns/<slug>/` dans le dépôt public. Pour passer au stockage privé :

1. récupérer les fichiers depuis l'ancien commit : `git checkout <ancien commit> -- campaigns` (ne pas les
   recommiter : le dossier est ignoré par `.gitignore`) ;
2. remettre les fichiers dans le studio (page du projet, dépôt `raw/`) : ils sont stockés dans Neon sous
   `cup/<campagne>/<fichier>/<morceau>` et `manifest/<projet>`. L'ancien script `scripts/migrate-campaigns-to-kv.mjs`
   (ancien stockage Cloudflare) n'est plus utilisé : tout passe par Neon ;
3. vérifier que la requête de `migrations/0003_campaigns_private.sql` passe (`UPDATE … storage='kv'`) ;
4. retirer `campaigns/` de l'historique public (réécriture des commits et des tags avec `git filter-branch` ou
   `git filter-repo`, puis `git push --force` de `main` et des tags), demander à GitHub Support de purger les vues
   en cache des anciens commits, et changer les liens Drive / comptes qui auraient été exposés.

Tant que GitHub n'a pas purgé son cache, un ancien commit reste lisible par son SHA exact même s'il n'est plus
référencé par aucune branche ni tag.
