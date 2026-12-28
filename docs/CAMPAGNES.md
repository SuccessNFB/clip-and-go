# Campagnes — guide complet

Une **campagne** regroupe tout ce qu'il faut pour produire les clips d'un client ou d'un projet :
un dossier versionné dans le dépôt du studio, un brief éditable, des rushes et des preuves.

```
campaigns/<slug>/
├── brief.json        # source de vérité de la génération (pré-rempli à la création)
├── raw/              # rushes : vidéos (rendues en clips), images, musique d'ambiance
├── refs/             # références visuelles (exemples de clips, moodboard, logos)
├── renders/          # manifeste des rendus : manifest.json (écrit à la fin d'une génération)
└── proofs/           # preuves J+3 : captures de statistiques, résultats
```

**Règle d'or : chaque génération lit uniquement `campaigns/<slug>/brief.json` et le dossier
`campaigns/<slug>/raw/` de cette campagne.** Rien d'autre n'est utilisé pour choisir les moments, écrire les
légendes ou rendre les clips (la configuration technique du moteur mise à part).

## Créer une campagne

Studio → **Campagnes** → **Nouvelle campagne**. Le studio demande un nom, le brief, puis :

1. crée le dossier `campaigns/<slug>/` dans le dépôt GitHub (`brief.json` + `raw/`, `refs/`, `renders/`, `proofs/`
   avec un `.gitkeep`) en un seul commit ;
2. pré-remplit `brief.json` (dates, preuve J+3 à +3 jours, valeurs par défaut) ;
3. vous redirige vers la page de la campagne pour déposer vos fichiers et lancer la génération.

Le **slug** est dérivé du nom (`Démo Campagne Sans Voix-off` → `demo-campagne-sans-voix-off`), avec un suffixe
`-2`, `-3`… si un dossier existe déjà.

## Déposer des images et des vidéos

Sur la page de la campagne, chaque dossier (`raw/`, `refs/`, `proofs/`) a sa zone de dépôt :
glissez-déposez ou cliquez pour choisir un ou plusieurs fichiers.

| Dossier | Contenu accepté | Stockage |
| --- | --- | --- |
| `raw/` | vidéos (MP4, MOV, M4V, MKV, WEBM, AVI), images, audio (MP3, WAV, M4A, OGG, FLAC) | ≤ 10 Mo : commité dans le dépôt. Vidéo > 10 Mo (400 Mo max) : stockée par morceaux dans Cloudflare KV puis **matérialisée dans `campaigns/<slug>/raw/`** par le moteur au moment du rendu. |
| `refs/` | images (10 Mo max) et vidéos | ≤ 10 Mo : dépôt. Vidéo > 10 Mo : KV. |
| `proofs/` | images (JPG, PNG, WEBP — 10 Mo max) | dépôt. |

Le nom du fichier est normalisé (minuscules, tirets, extension conservée). Déposer un fichier qui existe déjà
le remplace. Supprimer un fichier le retire du dépôt (ou du KV) et de la campagne.

## Le brief (`brief.json`)

Exemple de fichier pré-rempli :

```json
{
  "version": 1,
  "slug": "demo-campagne-sans-voix-off",
  "name": "Démo Campagne Sans Voix-off",
  "createdAt": "2026-12-28T18:26:01.000Z",
  "updatedAt": "2026-12-28T18:26:01.000Z",
  "voiceover": false,
  "cpm": 2.5,
  "geo": ["FR", "BE"],
  "tags": ["#clipping", "#methode"],
  "logo": "raw/logo.png",
  "forbidden": ["promesse de gain facile"],
  "accounts": [{ "network": "tiktok", "handle": "@clipgo.demo" }],
  "driveUrl": "https://drive.google.com/drive/folders/demo",
  "proofJ3": { "dueDate": "2026-12-31", "done": false, "note": "Captures TikTok à J+3" },
  "platform": "tiktok",
  "style": "neon",
  "engine": "hyperframes",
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
| `voiceover` | `false` = **Sans voix-off** (voir ci-dessous). `true` = voix-off IA autorisée. |
| `cpm` | CPM cible en € pour 1 000 vues : donné au LLM pour privilégier les accroches qui retiennent et convertissent. |
| `geo` | Pays cibles (codes) : donné au LLM. |
| `tags` | Hashtags imposés : ajoutés en priorité dans les hashtags et la légende de chaque clip. |
| `logo` | Chemin/nom du logo (à déposer dans `raw/`). Conservé dans le brief et affiché sur la page campagne ; informatif pour l'instant (il n'est pas encore incrusté dans les clips). |
| `forbidden` | Sujets et promesses interdits : le LLM doit les éviter, et un clip qui les mentionne est écarté. |
| `accounts` | Comptes de diffusion (`{network, handle}`) : transmis au LLM pour le ton. |
| `driveUrl` | Lien du dossier Drive de travail (information, conservé dans le brief). |
| `proofJ3` | Preuve à J+3 : `dueDate` (date attendue, pré-remplie à +3 jours), `done` (fournie), `note`. Les captures se déposent dans `proofs/`. |
| `platform`, `style`, `engine`, `language`, `clipCount`, `minDur`, `maxDur` | Réglages de rendu (TikTok/Reels/Shorts, 4 styles, HyperFrames ou FFmpeg, langue, 1–10 clips, durées). |
| `cutSilences` | `true` : coupe les passages vides (silences ≥ 0,55 s + mots parasites) avant l'analyse. |
| `sfx` | `true` : ajoute des effets sonores (whoosh à l'arrivée du titre, pop sur l'accroche). |
| `music` | Fichier audio du dossier `raw/` à mixer en fond (boucle, volume bas, fondu). Vide = aucune musique. |

Chaque champ est modifiable sur la page de la campagne ; **Enregistrer le brief** réécrit `brief.json` dans le
dépôt (un commit) puis la génération suivante l'utilise tel quel.

## Option « Sans voix-off »

La case (interrupteur) **Sans voix-off** est présente à la création et sur la page de la campagne. Coché, elle
écrit `"voiceover": false` dans `brief.json`.

Quand `"voiceover": false` :

- **aucun TTS ni voix-off IA n'est généré, demandé ou ajouté** : le moteur ne construit pas de piste voix-off
  (le manifeste de rendu note `"tts": "disabled"`), la route TTS du Worker n'est jamais appelée ;
- l'audio est **celui du rush**, tel quel (la coupe des passages vides garde la vidéo et l'audio solidaires, avec
  un fondu de 30 ms aux raccords) ; si `music` est défini, la musique d'ambiance du dossier `raw/` est mixée à
  faible volume sous l'audio original ;
- les **sous-titres restent synchronisés sur l'audio source** : les mots sont horodatés sur l'audio original
  (WhisperX, sinon Whisper), puis leurs temps sont décalés exactement comme l'audio quand des passages vides sont
  coupés.

Quand `"voiceover": true` (case décochée) : la voix-off IA est autorisée. Le moteur demande alors au Worker une
courte synthèse de l'accroche (Workers AI, anglais et espagnol uniquement aujourd'hui) et la mixe au début du
clip en baissant l'audio original (ducking à 16 %). Si la langue n'est pas prise en charge, le clip garde l'audio
original et le manifeste l'indique (`"tts": "unavailable"`).

## Lancer une génération

Page de la campagne → **Générer les clips** (il faut au moins une vidéo dans `raw/`, et le brief enregistré).

1. Le Worker crée un projet de type `campaign` et réveille le moteur GitHub Actions.
2. Le runner lit `campaigns/<slug>/brief.json`, récupère les vidéos `raw/` stockées en KV et les place dans
   `campaigns/<slug>/raw/`, puis liste uniquement ce dossier.
3. Pour chaque vidéo de `raw/` (4 max, 10 clips au total) :
   - **sous-titres WhisperX** (alignement mot-à-mot sur l'audio source) — repli Whisper Workers AI si WhisperX
     n'est pas disponible ou échoue ;
   - **coupe des passages vides** (méthode *video-use*) : silences ≥ 0,55 s et mots parasites (`euh`, `hum`, `um`…)
     retirés sur les frontières de mots, marge 60 ms avant / 100 ms après, fondu audio 30 ms, garde-fous (coupe
     ignorée si trop agressive) ; les mots sont remappés sur la nouvelle timeline ;
   - **analyse** : le brief (CPM, géo, tags, comptes, interdictions) est transmis au LLM ; les tags imposés sont
     fusionnés dans les hashtags et la légende ;
   - **SFX** : *earshot* rend les effets localement (whoosh, pop) ; sinon *Openverse* en télécharge sous licence
     CC0 / domaine public (crédit dans le manifeste) ;
   - **mixage audio** : audio original (+ musique d'ambiance + SFX + voix-off IA uniquement si autorisée) ;
   - **rendu** HyperFrames ou FFmpeg en 1080×1920, publication des MP4 et covers.
4. Fin : `campaigns/<slug>/renders/manifest.json` est commité (clips, moteur, `voiceover`, `tts`, `music`, `sfx`,
   crédits, coupe, source de transcription), la campagne passe en **Clips prêts** et les clips sont dans
   **Bibliothèque** et sur la page du projet.

## Outils open-source utilisés pour les campagnes

| Outil | Rôle | Licence | Dépôt |
| --- | --- | --- | --- |
| **WhisperX** | Sous-titres : alignement mot-à-mot sur l'audio source (repli Whisper Workers AI). | BSD-2-Clause | [m-bain/whisperX](https://github.com/m-bain/whisperX) |
| **video-use** | Méthode de coupe des passages vides (silences, mots parasites, fondu 30 ms aux raccords). | MIT | [browser-use/video-use](https://github.com/browser-use/video-use) |
| **earshot** | SFX générés localement sur CPU (banque whoosh / pop). | MIT | [Leonxlnx/earshot](https://github.com/Leonxlnx/earshot) |
| **Openverse** | SFX libres (CC0 / domaine public) en secours d'earshot, via l'API publique `api.openverse.org`. | MIT | [WordPress/openverse](https://github.com/WordPress/openverse) |

WhisperX et earshot sont installés par le workflow `render-worker.yml` (étapes tolérantes aux pannes : le rendu
continue avec les replis si l'installation échoue). Variables utiles : `WHISPERX=0` pour désactiver WhisperX,
`WHISPERX_MODEL=small` (défaut) pour choisir le modèle.

## API (résumé)

Studio (cookie de session) :

- `GET /api/campaigns` · `POST /api/campaigns` · `GET /api/campaigns/:id` · `PUT /api/campaigns/:id` ·
  `DELETE /api/campaigns/:id`
- `POST /api/campaigns/:id/files` `{folder, name, size}` → `PUT …/files/:fileId/chunks/:index` →
  `POST …/files/:fileId/complete` · `DELETE /api/campaigns/:id/files/:fileId`
- `POST /api/campaigns/:id/generate`

Runner (Bearer `RUNNER_SECRET`) :

- `GET /api/runner/campaigns/:campaignId/files` · `GET /api/runner/campaigns/:campaignId/files/:fileId/chunk?index=N`
- `POST /api/runner/projects/:id/tts` (voix-off IA, jamais appelée si `"voiceover": false`)
- `/transcribe`, `/analyze` (champs `brief`, `append`, `idxOffset`), `/complete` (champ `meta`), `/fail`
