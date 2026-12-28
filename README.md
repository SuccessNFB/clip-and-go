# CLIP & GO by SuccessNFB

**Le studio de clipping open-source qui transforme une longue vidéo en clips courts à fort potentiel.**

- Application déployée : **https://clip-and-go.fagebisson-nollan.workers.dev**
- Code du studio : **https://github.com/SuccessNFB/clip-and-go**
- Accès au studio : un code d'accès unique (`STUDIO_PASSWORD`, secret Cloudflare)

CLIP & GO analyse une vidéo (lien ou fichier importé), transcrit chaque mot avec Whisper, détecte les moments
à fort potentiel avec un LLM, rend des clips 1080×1920 sous-titrés mot-à-mot et permet de les publier sur
TikTok, Instagram Reels, YouTube Shorts, X, LinkedIn… via Postiz.

Tout tourne dans le cloud. Rien à installer sur votre ordinateur.

---

## 1. Les outils open-source intégrés

| Outil | Rôle dans CLIP & GO | Licence | Dépôt |
| --- | --- | --- | --- |
| **AutoClip** | Méthode d'analyse « hook-first » : accroche dans les 3 premières secondes, bonus mots-chiffres et questions, pénalité pour les ouvertures plates. Le score et la sélection des moments s'en inspirent. | MIT | [zhouxiaoka/autoclip](https://github.com/zhouxiaoka/autoclip) |
| **HyperFrames** | Moteur de rendu du moteur « Signature » : chaque clip est une composition HTML/CSS/GSAP (titre d'accroche, sous-titres karaoké, barre de progression, filigrane) rendue image par image en 1080×1920 puis encodée en MP4 H.264/AAC. | Apache-2.0 | [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) |
| **Postiz** | Facteur multi-réseaux : publication immédiate ou programmée sur TikTok, Instagram (Reels), YouTube (Shorts), Facebook, X, LinkedIn, Threads, Pinterest, Telegram, Bluesky… via son API publique v1. | AGPL-3.0 | [gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app) |
| **WhisperX** | Campagnes : sous-titres alignés mot-à-mot sur l'audio source (repli Whisper Workers AI). | BSD-2-Clause | [m-bain/whisperX](https://github.com/m-bain/whisperX) |
| **video-use** | Campagnes : méthode de coupe des passages vides (silences, mots parasites, fondu 30 ms aux raccords). | MIT | [browser-use/video-use](https://github.com/browser-use/video-use) |
| **earshot** | Campagnes : SFX générés localement sur CPU (whoosh, pop). | MIT | [Leonxlnx/earshot](https://github.com/Leonxlnx/earshot) |
| **Openverse** | Campagnes : SFX libres (CC0 / domaine public) en secours d'earshot via l'API publique. | MIT | [WordPress/openverse](https://github.com/WordPress/openverse) |

Les clones de travail sont dans `vendor/` (ignorés par git). Pour les réinstaller :

```bash
bash scripts/install-tools.sh
```

Un moteur de secours **FFmpeg + ASS** est aussi disponible (choix « Rapide FFmpeg » dans l'éditeur de projet),
et une copie du template Cloudflare HyperFrames est conservée dans `vendor/hyperframes-cloudflare-template`.

👉 **Quoi brancher pour publier sur chaque réseau : [docs/POSTIZ.md](docs/POSTIZ.md)** (et dans l'application,
onglet **Connexions**).

👉 **Campagnes (brief et fichiers en stockage privé Cloudflare — rien dans le dépôt public —, option « Sans voix-off »,
WhisperX / video-use / earshot / Openverse) : [docs/CAMPAGNES.md](docs/CAMPAGNES.md)**.

---

## 2. Architecture (100 % cloud, 100 % open-source)

```
┌────────────────────────────── Cloudflare Worker « clip-and-go » ─────────────────────────────┐
│  React + Vite (dist/)          Hono API              D1 « clip-and-go-db »       KV UPLOADS   │
│  Landing, Studio, Bibliothèque  /api/*              projets, clips, posts,      morceaux 8 Mo │
│  Publier, Connexions           auth cookie HMAC      settings, transcription    des imports   │
│                                 │                                                              │
│                                 ├── Workers AI : Whisper large-v3-turbo (transcription)        │
│                                 └── Workers AI : gpt-oss-120b (analyse, secours llama-3.3-70b) │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │ déclenche (workflow_dispatch)                     ▲ API runner (Bearer secret)
              ▼                                                    │
┌──────────────────────── GitHub Actions « render-worker.yml » ─────────────────────────────────┐
│  runner/worker.mjs : claim → téléchargement (yt-dlp ou KV) → transcription → analyse → rendu   │
│  runner/lib/render.mjs : FFmpeg (base 9:16) + HyperFrames (habillage) ou fallback ASS           │
│  publication des MP4 + covers en GitHub Releases publiques (tag media-<projectId>)             │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │
              ▼
        Postiz (Cloud ou self-hosted) ──► TikTok · Instagram · YouTube · X · LinkedIn · …
```

### Le rendu : gratuit et automatique (rien à payer)

CLIP & GO tourne uniquement sur des offres **gratuites** : le Worker, D1, KV et Workers AI sont sur le plan Free
de Cloudflare ; le rendu (FFmpeg + HyperFrames + WhisperX + earshot) tourne dans **GitHub Actions**, gratuit sur
un dépôt public ; les MP4 sont stockés dans les **GitHub Releases** du dépôt.

**Vous n'avez rien à payer, rien à installer et rien à lancer à la main.** Chaque génération réveille le moteur
automatiquement (`workflow_dispatch`) et le studio suit l'avancement en direct : compter 3 à 4 minutes pour la
première génération (installation des outils Python, mise en cache ensuite) puis environ 3 minutes par
génération. Le workflow prévoit aussi un déclenchement planifié toutes les 10 minutes ; s'il ne part pas, le
bouton « Réessayer » de l'onglet Projets relance le rendu.

Pourquoi pas dans le Worker lui-même ? Un Worker Cloudflare ne peut pas lancer Chromium ni FFmpeg (mémoire et
temps CPU limités). Les Conteneurs Cloudflare demandent le plan payant Workers Paid (5 $/mois) : **ce n'est pas
nécessaire**. Le dossier `vendor/hyperframes-cloudflare-template` reste disponible pour plus tard, si vous
voulez un jour tout regrouper chez Cloudflare. Un hébergement de type Freebuff Sites (Worker + D1/R2) ne
conviendrait pas non plus : il n'exécute ni FFmpeg/Chromium ni Workers AI ; le Worker Cloudflare (gratuit) reste
le cerveau du studio et GitHub Actions son moteur de rendu.

### Cycle de vie d'un projet

1. **Création** : `POST /api/projects` (lien) ou import par morceaux de 8 Mo (`PUT /api/projects/:id/upload/:index`
   → KV → `POST …/upload/complete`). Le Worker réveille le workflow GitHub Actions (`workflow_dispatch`,
   jeton `GITHUB_DISPATCH_TOKEN`). Un déclenchement planifié (`schedule`, toutes les 10 minutes) est prévu comme
   filet de sécurité ; le bouton « Réessayer » du studio relance un projet en erreur.
2. **Claim** : le runner appelle `POST /api/runner/claim` (verrou 30 min, 3 tentatives max).
3. **Source** : téléchargement par `yt-dlp` (3 stratégies) ou reconstruction depuis les morceaux KV.
4. **Transcription** : audio extrait en segments de ~10 min, envoyés à `POST /api/runner/projects/:id/transcribe`
   → Whisper large-v3-turbo → mots horodatés (avec offsets).
5. **Analyse** : `POST /api/runner/projects/:id/analyze` → prompt hook-first (AutoClip) → jusqu'à 10 clips
   avec titre, hook, légende, hashtags, citation, justification, score global et 4 sous-scores.
6. **Rendu** : pour chaque clip, `renderClip()` :
   - base 1080×1920 : recadrage `cover` si la source est déjà verticale, sinon fond flouté + vidéo centrée ;
   - moteur **HyperFrames** : composition HTML/GSAP + polices Anton/Inter/@fontsource, rendu Chromium, MP4 H.264/AAC ;
   - moteur **FFmpeg** : incrustation ASS (sous-titres karaoké, titre) ;
   - cover JPG extraite pour la vignette.
7. **Publication** : dépôt GitHub Release `media-<projectId>` (assets `clip-N-<projectId>.mp4`, `cover-N-<projectId>.jpg`),
   puis `POST /api/runner/projects/:id/complete`. Les morceaux KV sont nettoyés.
8. **Publication sociale** (optionnelle) : `POST /api/postiz/schedule` → upload du MP4 vers Postiz
   (`/upload`) puis `POST /posts` (`type: now | schedule`) avec les réglages par réseau.

---

## 3. Utilisation du studio

| Onglet | Rôle |
| --- | --- |
| **Créer** | Lien vidéo ou import (MP4, MOV, MKV, WEBM — 400 Mo max), plateforme cible, 3 à 10 clips, durée (15–30 s à 45–75 s), 4 styles, langue, moteur, options d'habillage. |
| **Campagnes** | Espace **privé** du studio : brief en base D1 (`brief.json`), fichiers `raw/`, `refs/`, `proofs/` et manifestes de rendu en Cloudflare KV — rien n'est commité dans le dépôt GitHub public. Brief éditable (CPM, géo, tags, logo, interdictions, comptes, lien Drive, preuve J+3), option « Sans voix-off » (`"voiceover": false`), dépôt d'images et de vidéos par glisser-déposer, génération qui ne lit que le brief et `raw/`. Guide : [docs/CAMPAGNES.md](docs/CAMPAGNES.md). |
| **Projets** | Suivi en temps réel (file, téléchargement, transcription, analyse, rendu), reprise, suppression. |
| **Bibliothèque** | Tous les clips rendus, filtres par plateforme, tri par date ou score, lecteur, édition du titre / hook / légende / hashtags, téléchargement MP4, copie de légende, suppression. |
| **Publier** | Connexion Postiz (Cloud ou self-hosted), test de la clé, liste des chaînes, file de publication (programmé / publié / erreur). |
| **Connexions** | Guide intégré : ce qui est déjà branché + quoi brancher pour chaque réseau (TikTok, Instagram, YouTube, X, LinkedIn…). |

### Limites actuelles (plan gratuit)

- 3 projets actifs en file au maximum ;
- 10 clips par projet, 45 minutes de source, 400 Mo par fichier importé ;
- rendu : compter 1 à 2 minutes par clip en moteur Signature (HyperFrames) sur un runner GitHub hébergé ;
- les vidéos sources et transcriptions restent dans D1/KV : les morceaux importés sont supprimés à la fin du
  projet ou à sa suppression (et expirent seuls au bout de 7 jours en cas d'échec) ; les clips finaux sont dans les
  releases GitHub du dépôt (donc publics tant que le dépôt l'est) et la release est supprimée avec le projet ;
- les données de campagne (brief, comptes, liens Drive, rushes, références, preuves, manifestes) restent privées
  dans D1/KV et ne sont jamais écrites dans le dépôt public.

---

## 4. Développement local

Prérequis : Node 20+, un compte Cloudflare authentifié avec Wrangler (`npx wrangler login`).

```bash
npm install                    # dépendances du Worker + de l'interface
(cd runner && npm install)     # dépendances du moteur de rendu (HyperFrames, fonts, GSAP)
cp .dev.vars.example .dev.vars # secrets locaux pour `wrangler dev` (à compléter)
npm run db:migrate:local       # crée les tables dans la D1 locale
npm run build                  # typecheck + build de l'interface dans dist/
npx wrangler dev               # Worker + assets + D1/KV/AI locaux sur http://127.0.0.1:8787
npm run dev                    # (autre terminal) interface Vite sur http://localhost:5173, proxy /api → 8787
npx wrangler deploy            # déploiement sur Cloudflare
```

Test local du moteur de rendu (sans Cloudflare) :

```bash
cd runner
node test-local.mjs /chemin/vers/source.mp4 /chemin/vers/words.json neon hyperframes /tmp/out
```

### Configuration Cloudflare

| Élément | Valeur |
| --- | --- |
| Worker | `clip-and-go` — `https://clip-and-go.fagebisson-nollan.workers.dev` |
| Base D1 | `clip-and-go-db` (migrations : `migrations/0001_init.sql`, `migrations/0002_campaigns.sql`, `migrations/0003_campaigns_private.sql`) — briefs de campagne inclus |
| KV | `UPLOADS` (morceaux d'import avec TTL 7 jours ; stockage privé des campagnes : `cup/<campagne>/<fichier>/<morceau>` sans expiration et manifestes `manifest/<projet>`) |
| Workers AI | binding `AI` — Whisper `@cf/openai/whisper-large-v3-turbo`, LLM `@cf/openai/gpt-oss-120b` (secours `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) |
| Stockage clips | GitHub Releases de `SuccessNFB/clip-and-go` (tag `media-<projectId>`) |

Secrets du Worker (`npx wrangler secret put NOM`) :

| Secret | Usage |
| --- | --- |
| `STUDIO_PASSWORD` | Code d'accès unique au studio |
| `SESSION_SECRET` | Clé HMAC des cookies de session (30 jours) |
| `RUNNER_SECRET` | Jeton Bearer partagé avec le moteur de rendu (`/api/runner/*`) |
| `GITHUB_DISPATCH_TOKEN` | Jeton GitHub pour `workflow_dispatch` sur `render-worker.yml` |

Variables du dépôt GitHub (Actions) :

| Nom | Type | Valeur |
| --- | --- | --- |
| `RUNNER_SECRET` | Secret | Même valeur que le secret Cloudflare |
| `APP_URL` | Variable | `https://clip-and-go.fagebisson-nollan.workers.dev` |

Le workflow fourni utilise aussi `secrets.GITHUB_TOKEN` (fourni automatiquement) avec `permissions: contents: write`
pour publier les assets dans les Releases.

### Commandes utiles

```bash
npm run db:migrate             # applique les migrations 0001 + 0002 sur la D1 distante
npm run typecheck              # tsc --noEmit
npm run deploy                 # build + wrangler deploy
gh workflow run render-worker.yml -R SuccessNFB/clip-and-go   # réveiller le moteur manuellement
```

---

## 5. API du Worker (résumé)

Routes publiques / auth :

- `GET /api/public/status` — état public (moteur en ligne, compteurs)
- `POST /api/auth/login` `{password}` · `POST /api/auth/logout` · `GET /api/auth/me`

Routes studio (cookie de session requis) :

- `GET/POST /api/projects` · `GET/DELETE /api/projects/:id` · `POST /api/projects/:id/retry`
- `PUT /api/projects/:id/upload/:index` · `POST /api/projects/:id/upload/complete`
- `GET /api/clips` · `PATCH/DELETE /api/clips/:id`
- `GET /api/status` · `POST /api/dispatch`
- `GET/PUT /api/settings` · `POST /api/postiz/test` · `POST /api/postiz/schedule` · `GET /api/posts`
- `GET/POST /api/campaigns` · `GET/PUT/DELETE /api/campaigns/:id` · `POST /api/campaigns/:id/generate`
- `POST /api/campaigns/:id/files` · `PUT /api/campaigns/:id/files/:fileId/chunks/:index` · `POST …/complete` · `DELETE …/files/:fileId` · `GET /api/campaigns/:id/files/:fileId/content`

Routes runner (Bearer `RUNNER_SECRET`) :

- `GET /api/runner/ping` · `POST /api/runner/claim`
- `GET /api/runner/projects/:id/source?chunk=N`
- `POST /api/runner/projects/:id/progress` · `/transcribe` · `/tts` · `/analyze` · `/complete` · `/fail`
- `GET /api/runner/campaigns/:campaignId/brief` · `GET /api/runner/campaigns/:campaignId/files` · `GET /api/runner/campaigns/:campaignId/files/:fileId/chunk?index=N`

---

## 6. Sécurité & données

- Un seul code d'accès studio ; cookie `HttpOnly`, `SameSite=Lax`, `Secure`, signé HMAC-SHA256, valable 30 jours.
- Les routes `/api/runner/*` exigent `Authorization: Bearer <RUNNER_SECRET>`.
- La clé API Postiz et les chaînes sont stockées dans la table D1 `settings`, jamais renvoyées au navigateur.
- Les imports sont supprimés du KV après traitement (et à la suppression du projet).
- Les campagnes (brief, comptes, liens Drive, rushes, références, preuves, manifestes) sont stockées uniquement dans
  D1 et KV ; l'API du studio exige la session et l'API runner exige `RUNNER_SECRET`. Aucun de ces fichiers n'est
  écrit dans le dépôt GitHub public.
- Les clips finaux sont publics (GitHub Releases) : n'importez que des contenus que vous avez le droit de publier.

---

## 7. Dépannage

| Symptôme | Cause probable / solution |
| --- | --- |
| « Moteur cloud : démarrage à la demande » puis rien | Le workflow GitHub Actions n'a pas de runner disponible (limite de minutes ou workflow désactivé). Vérifiez l'onglet Actions du dépôt et relancez `render-worker.yml`. |
| `GitHub 404` au lancement d'un projet | Le dépôt `GITHUB_REPO` n'existe pas ou le jeton n'a pas le scope `workflow`. |
| « Session expirée » | Reconnectez-vous avec le code d'accès studio. |
| Postiz 401/403 | Clé API invalide ou plan Postiz Cloud sans accès API (offre Standard ou supérieure requise). |
| Postiz 404 | Mauvaise adresse : Cloud `https://api.postiz.com`, self-hosted `https://votre-domaine` (CLIP & GO ajoute `/api/public/v1`). |
| TikTok en privé | App TikTok non auditée : demandez l'audit « Content Posting API » dans le portail développeur. |
| Clips non lisibles dans le navigateur | Vérifiez que le dépôt est bien public : les assets de release ne sont accessibles sans jeton que sur un dépôt public. |
| « Téléchargement impossible depuis ce lien » / « bloque le téléchargement depuis le cloud » | YouTube ou un autre réseau refuse les requêtes venant d'une IP de datacenter. Téléchargez la vidéo en MP4 et utilisez « Importer un fichier ». Les liens directs `.mp4` sont pris en charge (yt-dlp puis téléchargement HTTP direct). |
| « Envoi interrompu » après la fermeture de l'onglet | Un import resté bloqué plus de 2 h passe automatiquement en erreur et ne compte plus dans la file ; supprimez-le puis relancez l'import. |

---

## 8. Licence

Code du studio : **MIT** (voir `LICENSE`). Les projets tiers intégrés ou appelés conservent leurs licences :
AutoClip (MIT), HyperFrames (Apache-2.0), Postiz (AGPL-3.0), WhisperX (BSD-2-Clause), video-use (MIT), earshot
(MIT), Openverse (MIT ; les effets téléchargés sont CC0 / domaine public ou CC-BY avec crédit dans le manifeste).
Si vous hébergez et modifiez Postiz, l'AGPL-3.0 s'applique à votre instance Postiz.
