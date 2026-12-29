# Campagnes — guide complet

Une **campagne** regroupe tout ce qu'il faut pour produire les clips d'un client ou d'un projet :
un brief éditable, des rushes et des preuves, stockés dans l'**espace privé du studio** sur **Neon PostgreSQL**
(projet « CLIP & GO » : base `clip_and_go` pour le brief et les fichiers, table `kv_store` pour le contenu des
médias). **Rien n'est commité dans le dépôt GitHub public.**

```
campaigns/<slug>/        # dossier logique (stockage privé, pas un dossier du dépôt git)
├── brief.json           # source de vérité de la génération (base Neon, pré-rempli à la création)
├── raw/                 # rushes : vidéos (rendues en clips), images, musique d'ambiance (Neon)
├── refs/                # références visuelles : exemples de clips, moodboard, logos (Neon)
├── renders/             # manifeste des rendus : manifest/<projet> dans Neon (écrit à la fin d'une génération)
└── proofs/              # preuves J+3 : captures de statistiques, résultats (Neon)
```

**Règle d'or : chaque génération lit uniquement le brief et les fichiers du dossier logique `raw/` de cette
campagne.** Rien d'autre n'est utilisé pour choisir les moments, écrire les légendes ou rendre les clips (la
configuration technique du moteur mise à part). Le runner les récupère par l'API du Worker (Bearer `RUNNER_SECRET`)
dans un dossier temporaire du runner : il ne lit jamais le dépôt git pour les données de campagne.

## Créer un projet (espace organisé)

Studio → **Projets** → **Nouveau projet**. Le studio demande un nom, un brief, un style, puis :

1. crée l'espace privé `campaigns/<slug>/` dans le stockage du studio (base + stockage Neon) — **aucun commit GitHub** ;
2. enregistre le brief (nom, brief libre, style, musique, options de montage) ;
3. vous redirige vers la page du projet pour déposer vidéos et musique, puis cliquer sur **Créer les clips**.

Le **slug** est dérivé du nom (`Projet produit été` → `projet-produit-ete`), avec un suffixe
`-2`, `-3`… si un slug existe déjà.

## Déposer des vidéos et de la musique

Sur la page du projet, la zone de dépôt envoie les fichiers dans `raw/` : glissez-déposez ou cliquez pour
choisir un ou plusieurs fichiers. L'interface les range par type (Vidéos, Musique / audio) ; les images déposées
ne servent qu'au logo / filigrane. Les dossiers `refs/` et `proofs/` restent acceptés par l'API pour les anciens
projets.

**Créer les clips** (un clic) : le studio ne fait que du **clipping de vidéos** (rushes, streams, interviews) —
aucun montage photo. Un projet sans vidéo est refusé avec un message clair. Montage automatique (coupe des
silences), habillage et design du style choisi, motion captions synchronisées sur la voix.

**Son tendance TikTok** : quand « Musique du clip » est sur *Aucune musique* (défaut), les clips gardent l'audio
original : il suffit d'ajouter le son tendance dans TikTok au moment de publier. Pour une musique intégrée au clip,
déposer un fichier audio (MP3, M4A, WAV) dans le projet et le sélectionner dans le brief : il est mixé à faible
volume sous la voix.

| Dossier | Contenu accepté | Stockage |
| --- | --- | --- |
| `raw/` | vidéos (MP4, MOV, M4V, MKV, WEBM, AVI), audio (MP3, WAV, M4A, OGG, FLAC), images (logo / filigrane uniquement) | **Privé** : table Neon `kv_store` par morceaux (4 Mo par défaut), servi au runner par l'API. Vidéo jusqu'à 400 Mo. |
| `refs/` | images (10 Mo max) et vidéos | **Privé** : table Neon `kv_store`. |
| `proofs/` | images (JPG, PNG, WEBP — 10 Mo max) | **Privé** : table Neon `kv_store`. |

Tout fichier de campagne reste dans le stockage privé Neon (clé `cup/<campagne>/<fichier>/<morceau>` dans
`kv_store`, sans expiration). Il n'est jamais commité dans le dépôt public. Les images et les fichiers sont servis aux personnes
connectées au studio par `GET /api/campaigns/:id/files/:fileId/content`.

Le nom du fichier est normalisé (minuscules, tirets, extension conservée). Déposer un fichier qui existe déjà
le remplace. Supprimer un fichier le retire du stockage Neon et de la campagne.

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
  "proofJ3": { "dueDate": "2026-12-31", "done": false, "note": "Captures TikTok à J+3" },
  "platform": "tiktok",
  "style": "neon",
  "engine": "remotion",
  "language": "fr",
  "clipCount": 2,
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
| `voiceover` | `false` = **Sans voix-off** (forcé quand `strict` est vrai). `true` = voix-off IA autorisée (campagne non stricte uniquement). |
| `cpm` | CPM cible en € pour 1 000 vues : donné au LLM pour privilégier les accroches qui retiennent et convertissent. |
| `geo` | Pays cibles (codes) : donné au LLM. |
| `tags` | Hashtags imposés : ajoutés en priorité dans les hashtags et la légende de chaque clip. |
| `logo` | Chemin/nom du logo (à déposer dans `raw/`). Conservé dans le brief et affiché sur la page campagne ; informatif pour l'instant (il n'est pas encore incrusté dans les clips). |
| `forbidden` | Sujets et promesses interdits : le LLM doit les éviter, et un clip qui les mentionne est écarté. |
| `accounts` | Comptes de diffusion (`{network, handle}`) : transmis au LLM pour le ton. |
| `driveUrl` | Lien du dossier Drive de travail (information, conservé dans le brief). |
| `proofJ3` | Preuve à J+3 : `dueDate` (date attendue, pré-remplie à +3 jours), `done` (fournie), `note`. Les captures se déposent dans `proofs/`. |
| `platform`, `style`, `engine`, `language`, `clipCount`, `minDur`, `maxDur` | Réglages de rendu (TikTok/Reels/Shorts, 10 styles, `remotion` par défaut, `hyperframes` ou `ffmpeg`, langue, 1–10 clips, durées). |
| `cutSilences` | `true` : coupe les passages vides (silences ≥ 0,55 s + mots parasites) avant l'analyse. |
| `sfx` | `true` : ajoute des effets sonores (whoosh à l'arrivée du titre, pop sur l'accroche). |
| `music` | Fichier audio du dossier `raw/` à mixer en fond (boucle, volume bas, fondu). Vide = aucune musique. |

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
- **aucune voix-off IA** : `voiceover` est forcé à `false` ; le runner n'appelle pas la route TTS et celle-ci
  répond `403` côté Worker ;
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

## Option « Sans voix-off »

La case (interrupteur) **Sans voix-off** est présente à la création et sur la page de la campagne. Coché, elle
écrit `"voiceover": false` dans `brief.json`. En campagne stricte, elle est verrouillée sur « Sans voix-off ».

Quand `"voiceover": false` :

- **aucun TTS ni voix-off IA n'est généré, demandé ou ajouté** : le moteur ne construit pas de piste voix-off
  (le manifeste de rendu note `"tts": "disabled"`), la route TTS du Worker n'est jamais appelée et répond `403`
  pour ces campagnes ;
- l'audio est **celui du rush**, tel quel (la coupe des passages vides garde la vidéo et l'audio solidaires, avec
  un fondu de 30 ms aux raccords) ; si `music` est défini, la musique d'ambiance du dossier `raw/` est mixée à
  faible volume sous l'audio original ;
- les **sous-titres restent synchronisés sur l'audio source** : les mots sont horodatés sur l'audio original
  (WhisperX, sinon Whisper), puis leurs temps sont décalés exactement comme l'audio quand des passages vides sont
  coupés.

Quand `"voiceover": true` (case décochée, campagne non stricte uniquement) : la voix-off IA est autorisée. Le
moteur demande alors au Worker une courte synthèse de l'accroche (Workers AI, anglais et espagnol uniquement
aujourd'hui) et la mixe au début du clip en baissant l'audio original (ducking à 16 %). Si la langue n'est pas
prise en charge, le clip garde l'audio original et le manifeste l'indique (`"tts": "unavailable"`).

## Lancer une génération

Page de la campagne → **Générer les clips** (il faut au moins une vidéo dans `raw/`, et le brief enregistré).

1. Le Worker crée un projet de type `campaign` et le met en file. Le **moteur local** sur votre Mac le réclame en quelques secondes (sans GitHub Actions) quand il est en ligne ; s'il est arrêté (Mac éteint, en déplacement) ou si le moteur local est désactivé, le workflow GitHub Actions est réveillé automatiquement en secours — voir [MOTEUR-LOCAL.md](MOTEUR-LOCAL.md).
2. Le runner demande le brief et la liste des fichiers `raw/` à l'API du Worker, télécharge les morceaux Neon dans
   un dossier temporaire (`raw/`), puis liste uniquement ce dossier.
3. Pour chaque vidéo de `raw/` (4 max, 10 clips au total) :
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
   - **mixage audio** : audio original (+ musique d'ambiance + SFX + voix-off IA uniquement si autorisée) ;
   - **rendu** : par défaut **Remotion Motion 4K** — habillage motion design sur mesure (titre cinétique mot par
     mot, sous-titres karaoké, motifs de marque par style, filigrane avec le logo `raw/` si fourni, barre de
     progression) rendu en PNG transparents **2160×3840** puis réduit en 1080×1920 (lanczos) et composé sur la
     vidéo ; au choix **HyperFrames** (HTML/CSS/GSAP) ou **FFmpeg** (ASS), avec bascule FFmpeg/ASS en secours ;
     publication des MP4 et covers.
4. Fin : le manifeste de rendu (clips, moteur, `strict`, `compliance`, `graphics` (moteur + cadrage),
   `voiceover`, `tts`, `music`, `sfx`, crédits, coupe, source de transcription) est écrit dans le stockage privé Neon
   (`manifest/<projet>`), la campagne passe en **Clips prêts** et
   les clips sont dans **Bibliothèque** et sur la page du projet. Les MP4 et couvertures sont publiés dans les
   releases GitHub du dépôt (contenu public destiné aux réseaux).

## Outils open-source utilisés pour les campagnes

| Outil | Rôle | Licence | Dépôt |
| --- | --- | --- | --- |
| **Remotion** | Habillage motion design sur mesure (titre cinétique, sous-titres animés, motifs de marque, logo, progression), graphismes rendus en 2160×3840 (4K) puis réduits en 1080×1920. | Remotion License (gratuit ≤ 3 personnes, licence entreprise au-delà) | [remotion-dev/remotion](https://github.com/remotion-dev/remotion) |
| **WhisperX** | Sous-titres : alignement mot-à-mot sur l'audio source (repli Whisper Workers AI). | BSD-2-Clause | [m-bain/whisperX](https://github.com/m-bain/whisperX) |
| **video-use** | Méthode de coupe des passages vides (silences, mots parasites, fondu 30 ms aux raccords), réécrite dans `runner/lib/campaign.mjs` ; video-use n'est pas exécuté. | MIT | [browser-use/video-use](https://github.com/browser-use/video-use) |
| **AutoClip** | Règles de score « hook-first » adaptées en regex dans `src/worker/ai.ts` ; AutoClip n'est pas exécuté (aucun résumé, voix ou recadrage). | MIT | [zhouxiaoka/autoclip](https://github.com/zhouxiaoka/autoclip) |
| **earshot** | SFX générés localement sur CPU (banque whoosh / pop). | MIT | [Leonxlnx/earshot](https://github.com/Leonxlnx/earshot) |
| **Openverse** | SFX libres (CC0 / domaine public) en secours d'earshot, via l'API publique `api.openverse.org`. | MIT | [WordPress/openverse](https://github.com/WordPress/openverse) |

WhisperX et earshot sont installés par le workflow `render-worker.yml` (étapes tolérantes aux pannes : le rendu
continue avec les replis si l'installation échoue). Sur le **moteur local (Mac)**, WhisperX et earshot ne sont pas
installés : la transcription passe par Workers AI Whisper (gratuit) et les SFX par Openverse (CC0) — le rendu se fait
sans GitHub Actions. Variables utiles : `WHISPERX=0` pour désactiver WhisperX, `WHISPERX_MODEL=small` (défaut) pour
choisir le modèle.

## API (résumé)

Studio (cookie de session) :

- `GET /api/campaigns` · `POST /api/campaigns` · `GET /api/campaigns/:id` · `PUT /api/campaigns/:id` ·
  `DELETE /api/campaigns/:id`
- `POST /api/campaigns/:id/files` `{folder, name, size}` → `PUT …/files/:fileId/chunks/:index` →
  `POST …/files/:fileId/complete` · `DELETE /api/campaigns/:id/files/:fileId` ·
  `GET /api/campaigns/:id/files/:fileId/content` (fichier servi depuis le stockage privé Neon)
- `POST /api/campaigns/:id/generate`

Runner (Bearer `RUNNER_SECRET`) :

- `GET /api/runner/campaigns/:campaignId/brief`
- `GET /api/runner/campaigns/:campaignId/files` · `GET /api/runner/campaigns/:campaignId/files/:fileId/chunk?index=N`
- `POST /api/runner/projects/:id/tts` (voix-off IA ; `403` si campagne stricte ou `"voiceover": false`)
- `/transcribe`, `/analyze` (champs `brief`, `append`, `idxOffset`), `/complete` (champ `meta`), `/fail`

## Reprendre une ancienne instance (fichiers dans git)

Les versions antérieures stockaient `campaigns/<slug>/` dans le dépôt public. Pour passer au stockage privé :

1. récupérer les fichiers depuis l'ancien commit : `git checkout <ancien commit> -- campaigns` (ne pas les
   recommiter : le dossier est ignoré par `.gitignore`) ;
2. lancer `node scripts/migrate-campaigns-to-kv.mjs` (wrangler connecté ; `--dry-run` pour simuler, `--local` pour
   le développement). Le script envoie chaque fichier dans KV sous `cup/<campagne>/<fichier>/0`, copie les
   manifestes sous `manifest/<projet>` et met `campaign_files` à jour (`storage='kv'`, `chunk_count=1`) ;
3. vérifier que la requête de `migrations/0003_campaigns_private.sql` passe (`UPDATE … storage='kv'`) ;
4. retirer `campaigns/` de l'historique public (réécriture des commits et des tags avec `git filter-branch` ou
   `git filter-repo`, puis `git push --force` de `main` et des tags), demander à GitHub Support de purger les vues
   en cache des anciens commits, et changer les liens Drive / comptes qui auraient été exposés.

Tant que GitHub n'a pas purgé son cache, un ancien commit reste lisible par son SHA exact même s'il n'est plus
référencé par aucune branche ni tag.
