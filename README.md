# CLIP & GO by SuccessNFB

**Le studio de clipping open-source qui transforme une longue vidéo en clips courts à fort potentiel.**

- Application déployée : **https://clip-and-go.fagebisson-nollan.workers.dev**
- Code du studio : **https://github.com/SuccessNFB/clip-and-go**
- Accès au studio : un code d'accès unique (`STUDIO_PASSWORD`, secret Cloudflare)

CLIP & GO analyse une vidéo (lien ou fichier importé), transcrit chaque mot avec Whisper, détecte les moments
à fort potentiel avec un LLM, rend des clips 1080×1920 sous-titrés mot-à-mot et permet de les publier sur
TikTok, Instagram Reels, YouTube Shorts, X, LinkedIn… via Postiz.

Le studio tourne dans le cloud (Cloudflare, plan gratuit). Le rendu des clips se fait sur **votre Mac** via un
moteur local en un clic, **sans GitHub Actions** — voir [docs/MOTEUR-LOCAL.md](docs/MOTEUR-LOCAL.md).

---

## 1. Les outils open-source intégrés

| Outil | Rôle dans CLIP & GO | Licence | Dépôt |
| --- | --- | --- | --- |
| **AutoClip** | Règles de score « hook-first » : accroche dans les 3 premières secondes, bonus mots-chiffres et questions, pénalité pour les ouvertures plates. Seules ces règles (regex) sont adaptées dans `src/worker/ai.ts` ; AutoClip n'est jamais exécuté (aucun résumé, aucune voix, aucun recadrage). | MIT | [zhouxiaoka/autoclip](https://github.com/zhouxiaoka/autoclip) |
| **Remotion** | Moteur d'habillage par défaut (« Remotion Motion 4K ») : composition React sur mesure dans `runner/remotion/` (titre cinétique mot par mot, sous-titres karaoké, motifs de marque par style, filigrane avec le logo de campagne, barre de progression). L'habillage est rendu en PNG transparents **2160×3840** (4K graphique), réduit en 1080×1920 (lanczos) et composé sur la vidéo par FFmpeg. | Remotion License (gratuit ≤ 3 personnes, licence entreprise au-delà) | [remotion-dev/remotion](https://github.com/remotion-dev/remotion) |
| **HyperFrames** | Moteur de rendu « Signature » historique (alternative au choix) : composition HTML/CSS/GSAP (titre d'accroche, sous-titres karaoké, progression, filigrane) rendue image par image en 1080×1920 puis encodée en MP4 H.264/AAC. | Apache-2.0 | [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) |
| **Postiz** | Facteur multi-réseaux : publication immédiate ou programmée sur TikTok, Instagram (Reels), YouTube (Shorts), Facebook, X, LinkedIn, Threads, Pinterest, Telegram, Bluesky… via son API publique v1. | AGPL-3.0 | [gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app) |
| **WhisperX** | Campagnes : sous-titres alignés mot-à-mot sur l'audio source (repli Whisper Workers AI). | BSD-2-Clause | [m-bain/whisperX](https://github.com/m-bain/whisperX) |
| **video-use** | Campagnes : méthode de coupe des passages vides (silences, mots parasites, fondu 30 ms aux raccords), réécrite dans `runner/lib/campaign.mjs` ; video-use n'est pas installé ni exécuté. | MIT | [browser-use/video-use](https://github.com/browser-use/video-use) |
| **earshot** | Campagnes : SFX générés localement sur CPU (whoosh, pop). | MIT | [Leonxlnx/earshot](https://github.com/Leonxlnx/earshot) |
| **Openverse** | Campagnes : SFX libres (CC0 / domaine public) en secours d'earshot via l'API publique. | MIT | [WordPress/openverse](https://github.com/WordPress/openverse) |

Les clones de travail sont dans `vendor/` (ignorés par git). Pour les réinstaller :

```bash
bash scripts/install-tools.sh
```

Le rendu utilise les paquets npm de `runner/` (`remotion`, `@remotion/bundler`, `@remotion/renderer`, `react`) ; le
navigateur Chrome Headless Shell de Remotion s'installe avec `cd runner && npx remotion browser ensure` (déjà
présent sur ce Mac ; le workflow GitHub Actions de secours le fait aussi). Un moteur de secours **FFmpeg + ASS** est aussi disponible (choix « Rapide FFmpeg »
dans l'éditeur de projet), et une copie du template Cloudflare HyperFrames est conservée dans
`vendor/hyperframes-cloudflare-template`.

👉 **Quoi brancher pour publier sur chaque réseau : [docs/POSTIZ.md](docs/POSTIZ.md)** (et dans l'application,
onglet **Connexions**).

👉 **Projets (vidéos et brief en stockage privé Neon — rien dans le dépôt public —, un clic « Créer les clips » :
clipping, habillage, motion captions, design ; musique du projet ou son tendance TikTok ajouté à la publication) :
[docs/CAMPAGNES.md](docs/CAMPAGNES.md)**.

👉 **Conformité anti-IA en campagne stricte (AutoClip, video-use, LLM, TTS, recadrage) :
[docs/CONFORMITE-IA.md](docs/CONFORMITE-IA.md)**.

---

## 2. Architecture (studio cloud, rendu local sur votre Mac, 100 % open-source)

```
┌────────────────────────────── Cloudflare Worker « clip-and-go » ─────────────────────────────┐
│  React + Vite (dist/)          Hono API           Neon PostgreSQL « CLIP & GO » (prioritaire)  │
│  Landing, Studio, Bibliothèque  /api/*           projets, clips, posts, settings, campagnes   │
│  Publier, Connexions           auth cookie HMAC  + stockage privé kv_store (médias, morceaux  │
│                                 │                4 Mo) ; D1/KV Cloudflare = secours si absent   │
│                                 ├── Workers AI : Whisper large-v3-turbo (transcription)        │
│                                 └── Workers AI : gpt-oss-120b (analyse, secours llama-3.3-70b) │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │ API runner (Bearer LOCAL_RUNNER_SECRET)          ▲ ping / claim / heartbeat
              ▼                                                   │
┌──────────────── Moteur local sur votre Mac (prioritaire, sans GitHub Actions) ───────────────┐
│  runner/local.mjs : agent en veille (127.0.0.1:4389) + runner/worker.mjs en mode local        │
│  claim → téléchargement (yt-dlp ou stockage Neon) → transcription → analyse → rendu           │
│  runner/lib/render.mjs : FFmpeg (base 9:16) + Remotion (habillage 4K), HyperFrames ou ASS     │
│  publication des MP4 + covers via `gh` en GitHub Releases publiques (tag media-<projectId>)   │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │ (secours optionnel : moteur local désactivé, clone neuf)
              ▼
┌──────────────────────── GitHub Actions « render-worker.yml » (optionnel) ─────────────────────┐
│  même runner/worker.mjs en mode cloud, même rendu, même publication Releases                   │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │
              ▼
        Postiz (Cloud ou self-hosted) ──► TikTok · Instagram · YouTube · X · LinkedIn · …
```

### Le rendu : gratuit, sur votre Mac, sans GitHub Actions

CLIP & GO tourne sur des offres **gratuites** : le Worker et Workers AI restent sur le plan Free de Cloudflare ; la
base de données et le stockage privé des médias sont sur **Neon PostgreSQL** (projet « CLIP & GO », plan Free) ; le
rendu (FFmpeg + Remotion + HyperFrames) tourne sur **votre Mac** grâce à l'agent local `runner/local.mjs`, sans
minutes GitHub Actions. Les MP4 restent stockés dans les **GitHub Releases** publiques du dépôt (publication par `gh`,
connexion du Mac).

### Base de données et stockage : Neon (projet « CLIP & GO »)

Le Worker utilise Neon dès que le secret `NEON_DATABASE_URL` est présent (`src/worker/neon.ts`) :

- **base de données** : tables `projects`, `clips`, `posts`, `settings`, `campaigns`, `campaign_files` (schéma
  `migrations/neon_schema.sql`, migration `npm run db:migrate:neon`) ;
- **stockage privé** : les morceaux des vidéos, musiques, logos et manifestes sont dans la table `kv_store`
  (binaire `bytea`, morceaux de 4 Mo, TTL 7 jours pour les imports, sans expiration pour les campagnes) — plus rien
  dans le dépôt public ;
- le code garde l'interface D1/KV du Worker : si `NEON_DATABASE_URL` est absent (clone neuf, tests), les bindings
  Cloudflare D1/KV prennent le relais.

Le projet Neon « CLIP & GO » (id `spring-leaf-98509568`, région `aws-eu-central-1`, base `clip_and_go`) appartient
au compte Neon connecté (console Neon → projet « CLIP & GO »). La chaîne de connexion est un secret Wrangler, jamais
commitée.

Installation une seule fois : `bash scripts/setup-local-runner.sh` puis `bash scripts/install-local-agent.sh`
(LaunchAgent, démarrage à l'ouverture de session) ou double-clic sur `demarrer-moteur-local.command`. Ensuite le
studio affiche « Moteur local — Prêt sur ce Mac » et chaque génération démarre en quelques secondes. Guide complet :
[docs/MOTEUR-LOCAL.md](docs/MOTEUR-LOCAL.md).

Dès que l'agent local se présente (`GET /api/runner/ping?mode=local`, Bearer `LOCAL_RUNNER_SECRET`), le Worker
enregistre `runner_mode=local` et `local_runner_enabled=1` : quand le Mac est en ligne, `triggerRunner()` et le
watchdog ne lancent aucun workflow GitHub. **Secours automatique** : si le Mac est éteint ou l'agent arrêté (ou
hors du domicile), `triggerRunner()` et le watchdog réveillent le workflow GitHub Actions (`GITHUB_DISPATCH_TOKEN`
requis) pour que les clips sortent depuis un téléphone n'importe où ; la présence cloud est suivie à part
(`cloud_runner_last_seen`) pour ne pas interrompre un rendu cloud en cours. Sans jeton GitHub, le studio affiche
« Moteur local arrêté : lancez « CLIP & GO Moteur local » sur votre Mac ». Retour définitif à GitHub Actions :
`bash scripts/revert-github-actions.sh`. Sur un clone neuf sans agent local, le comportement GitHub Actions précédent
reste le défaut.

### Reprise automatique des projets bloqués (watchdog)

Le déclenchement planifié GitHub Actions (`schedule`) a été retiré : il peut être retardé ou désactivé par GitHub.
À la place, le Worker lui-même porte le filet de sécurité via un **Cron Trigger Cloudflare**
(`wrangler.jsonc` → `triggers.crons: ["*/5 * * * *"]`, actif sur le plan gratuit, enregistré par
`wrangler deploy`). Toutes les 5 minutes, `scheduled()` exécute `runWatchdog()` (`src/worker/watchdog.ts`) :

1. **Runner disparu** : un projet actif (`claimed`, `downloading`, `transcribing`, `analyzing`, `rendering`) dont
   le verrou est expiré, ou dont le runner n'a plus donné de signe de vie (heartbeat absent depuis plus de 3 min),
   est remis en file (`Reprise après interruption`). Le runner envoie un heartbeat (`/api/runner/ping`) toutes les
   45 s, même pendant un long rendu Remotion. Après 3 interruptions, le projet passe en erreur (et sa campagne
   aussi) pour éviter une boucle infinie ; le bouton « Réessayer » remet le compteur à zéro.
2. **File sans runner** : s'il reste des projets en file et qu'aucun run du workflow n'est en cours ou en attente
   (vérifié via l'API GitHub), le watchdog appelle `workflow_dispatch`.
3. **Runner vivant mais bloqué** : un processus gelé continue d'envoyer son heartbeat. Un projet remis en file, ou
   en file depuis plus de 90 s sans être réclamé, alors qu'aucun projet ne détient de verrou vivant, est traité
   comme bloqué : si un run GitHub est encore actif, le watchdog l'annule (`POST …/actions/runs/:id/cancel`) puis
   relance `workflow_dispatch` ; sinon il réveille simplement le workflow. Un runner sain qui travaille sur un autre
   projet (verrou vivant) n'est jamais interrompu.

Quand le moteur local est activé (`local_runner_enabled=1`) et en ligne, le watchdog **ne contacte pas l'API GitHub** :
les projets en file sont réclamés par l'agent local tout seul ; il signale « runner actif » ou « moteur local en ligne
mais inactif ». Si le moteur local est arrêté (heartbeat > 3 min), le watchdog bascule sur le secours cloud : il ne
relance rien si un run cloud est déjà en cours (`cloud_runner_last_seen` frais ou run GitHub actif), sinon il réveille
le workflow GitHub Actions (« moteur local arrêté : rendu cloud réveillé »).

La reprise a lieu au passage suivant du watchdog (toutes les 5 min ; un léger retard Cloudflare est possible) ;
quand un runner doit être relancé, s'y ajoute le démarrage GitHub Actions (2 à 4 min). Le dernier passage est
conservé dans la table `settings` (`watchdog_last_run`, `watchdog_last_dispatch`, `watchdog_last_status`) et exposé
par `GET /api/status` (`watchdog`). `POST /api/runner/watchdog` (Bearer `RUNNER_SECRET`) permet de lancer un
passage à la main. Vérification automatique : `npm run test:watchdog`.

Pourquoi pas dans le Worker lui-même ? Un Worker Cloudflare ne peut pas lancer Chromium ni FFmpeg (mémoire et
temps CPU limités). Les Conteneurs Cloudflare demandent le plan payant Workers Paid (5 $/mois) : **ce n'est pas
nécessaire**. Le dossier `vendor/hyperframes-cloudflare-template` reste disponible pour plus tard, si vous
voulez un jour tout regrouper chez Cloudflare. Un hébergement de type Freebuff Sites (Worker + D1/R2) ne
conviendrait pas non plus : il n'exécute ni FFmpeg/Chromium ni Workers AI ; le Worker Cloudflare (gratuit) reste
le cerveau du studio et le moteur local (Mac) son moteur de rendu, GitHub Actions restant un secours optionnel.

### Cycle de vie d'un projet

1. **Création** : `POST /api/projects` (lien) ou import par morceaux de 8 Mo (`PUT /api/projects/:id/upload/:index`
   → KV → `POST …/upload/complete`). Le projet est mis en file ; le moteur local le réclame en quelques secondes. Si
   le moteur local est désactivé, le Worker réveille le workflow GitHub Actions (`workflow_dispatch`, jeton
   `GITHUB_DISPATCH_TOKEN`) et le watchdog Cloudflare (toutes les 5 min) le relance si besoin. Le bouton
   « Réessayer » du studio relance un projet en erreur.
2. **Claim** : le runner appelle `POST /api/runner/claim` (verrou 30 min, 3 tentatives max).
3. **Source** : téléchargement par `yt-dlp` (3 stratégies) ou reconstruction depuis les morceaux KV.
4. **Transcription** : audio extrait en segments de ~10 min, envoyés à `POST /api/runner/projects/:id/transcribe`
   → Whisper large-v3-turbo → mots horodatés (avec offsets).
5. **Analyse** : `POST /api/runner/projects/:id/analyze` → jusqu'à 10 clips avec titre, hook, légende, hashtags,
   citation, justification, score global et 4 sous-scores. En **campagne stricte**, le Worker force une analyse
   extractive sans LLM (règles de score hook-first adaptées d'AutoClip + phrases mot pour mot de la transcription).
6. **Rendu** : pour chaque clip, `renderClip()` :
   - base 1080×1920 : cadrage déterministe FFmpeg (`cover` si la source est déjà verticale, sinon fond flouté +
     vidéo centrée), audio original ou mix ;
   - moteur **Remotion** (défaut) : composition React sur mesure (`runner/remotion/`) — titre cinétique mot par mot,
     sous-titres karaoké, motifs de marque par style, filigrane (logo `raw/` si fourni), barre de progression —
     rendue en PNG transparents **2160×3840** (4K graphique) puis réduite en 1080×1920 (lanczos) et composée sur la
     vidéo ;
   - moteur **HyperFrames** : composition HTML/GSAP + polices Anton/Inter/@fontsource, rendu Chromium, MP4 H.264/AAC ;
   - moteur **FFmpeg** : incrustation ASS (sous-titres karaoké, titre), aussi secours si Remotion/HyperFrames échoue ;
   - cover JPG extraite pour la vignette.
7. **Publication** : dépôt GitHub Release `media-<projectId>` (assets `clip-N-<projectId>.mp4`, `cover-N-<projectId>.jpg`),
   puis `POST /api/runner/projects/:id/complete`. Les morceaux KV sont nettoyés.
8. **Publication sociale** (optionnelle) : `POST /api/postiz/schedule` → upload du MP4 vers Postiz
   (`/upload`) puis `POST /posts` (`type: now | schedule`) avec les réglages par réseau.

---

## 3. Utilisation du studio

| Onglet | Rôle |
| --- | --- |
| **Créer** | Lien vidéo ou import (MP4, MOV, MKV, WEBM — 400 Mo max), plateforme cible, 3 à 10 clips, durée (15–30 s à 45–75 s), 10 styles, langue, moteur, options d'habillage. |
| **Projets** | Espace **privé** organisé : brief (`brief.json`), vidéos et musique dans `raw/` (Neon PostgreSQL) — rien dans le dépôt GitHub public. Clipping de vidéos uniquement (aucun montage photo) : un clic sur **Créer les clips** lance la coupe des silences, l'habillage et le design (10 styles, Remotion 4K), les motion captions synchronisées, les SFX et la musique du projet (ou silence pour ajouter le son tendance TikTok à la publication). Analyse extractive sans IA par défaut (`"strict": true`). Guides : [docs/CAMPAGNES.md](docs/CAMPAGNES.md) · [docs/CONFORMITE-IA.md](docs/CONFORMITE-IA.md). |
| **Rendus** | Suivi en temps réel des générations (file, téléchargement, transcription, analyse, rendu), reprise, suppression. |
| **Bibliothèque** | Tous les clips rendus, filtres par plateforme, tri par date ou score, lecteur, édition du titre / hook / légende / hashtags, téléchargement MP4, copie de légende, suppression. |
| **Publier** | Connexion Postiz (Cloud ou self-hosted), test de la clé, liste des chaînes, file de publication (programmé / publié / erreur). |
| **Connexions** | Guide intégré : ce qui est déjà branché + quoi brancher pour chaque réseau (TikTok, Instagram, YouTube, X, LinkedIn…). |

### Limites actuelles (plan gratuit)

- 3 projets actifs en file au maximum ;
- 10 clips par projet, 45 minutes de source, 400 Mo par fichier importé ;
- **moteur local (Mac)** : prioritaire quand le Mac est allumé et l'agent lancé (LaunchAgent ou `.command`) ; Mac éteint ou hors du domicile → secours automatique par GitHub Actions (2 à 4 min de démarrage, `GITHUB_DISPATCH_TOKEN` requis) ; `whisperx` absent → transcription par Workers AI Whisper (gratuit) ; `yt-dlp` absent → imports par lien indisponibles tant qu'il n'est pas installé (`brew install yt-dlp`), les imports de fichiers et campagnes fonctionnent ;
- rendu : sur ce Mac, quelques minutes par clip avec Remotion Motion 4K (2160×3840 supersamplé, bundle mis en cache par session) ; sur un runner GitHub hébergé (secours), compter 2 à 4 minutes par clip de 20 s et 4 à 6 minutes pour 30 s, 1 à 2 minutes avec HyperFrames ;
- les vidéos sources et transcriptions restent dans Neon (base + `kv_store`) : les morceaux importés sont supprimés à la fin du
  projet ou à sa suppression (et expirent seuls au bout de 7 jours en cas d'échec) ; les clips finaux sont dans les
  releases GitHub du dépôt (donc publics tant que le dépôt l'est) et la release est supprimée avec le projet ;
- les données de campagne (brief, comptes, liens Drive, rushes, références, preuves, manifestes) restent privées
  dans Neon et ne sont jamais écrites dans le dépôt public.

---

## 4. Développement local

Prérequis : Node 20+, un compte Cloudflare authentifié avec Wrangler (`npx wrangler login`).

```bash
npm install                    # dépendances du Worker + de l'interface
(cd runner && npm install)     # dépendances du moteur de rendu (Remotion, React, HyperFrames, fonts, GSAP)
(cd runner && npx remotion browser ensure) # Chrome Headless Shell pour Remotion (une fois, ~100 Mo)
cp .dev.vars.example .dev.vars # secrets locaux pour `wrangler dev` (à compléter, dont NEON_DATABASE_URL)
NEON_DATABASE_URL="postgresql://…" npm run db:migrate:neon  # crée les tables dans Neon
npm run db:migrate:local       # (secours) crée les tables dans la D1 locale
npm run build                  # typecheck + build de l'interface dans dist/
npx wrangler dev               # Worker + assets + D1/KV/AI locaux sur http://127.0.0.1:8787
npm run dev                    # (autre terminal) interface Vite sur http://localhost:5173, proxy /api → 8787
npx wrangler deploy            # déploiement sur Cloudflare
```

Test local du moteur de rendu (sans Cloudflare) :

```bash
cd runner
node test-local.mjs /chemin/vers/source.mp4 /chemin/vers/words.json neon remotion /tmp/out
# REMOTION_SCALE=1 accélère les tests locaux (1080×1920 au lieu de 2160×3840) ; moteurs : remotion | hyperframes | ffmpeg
```

### Configuration Cloudflare

| Élément | Valeur |
| --- | --- |
| Worker | `clip-and-go` — `https://clip-and-go.fagebisson-nollan.workers.dev` |
| Base + stockage Neon | Projet « CLIP & GO » (`spring-leaf-98509568`), base `clip_and_go` : tables `projects`, `clips`, `posts`, `settings`, `campaigns`, `campaign_files` + `kv_store` (médias) — schéma `migrations/neon_schema.sql` |
| Base D1 (secours) | `clip-and-go-db` (migrations : `migrations/0001_init.sql`, `migrations/0002_campaigns.sql`, `migrations/0003_campaigns_private.sql`) — utilisée seulement si `NEON_DATABASE_URL` est absent |
| KV (secours) | `UPLOADS` — utilisé seulement si `NEON_DATABASE_URL` est absent |
| Workers AI | binding `AI` — Whisper `@cf/openai/whisper-large-v3-turbo`, LLM `@cf/openai/gpt-oss-120b` (secours `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) |
| Stockage clips | GitHub Releases de `SuccessNFB/clip-and-go` (tag `media-<projectId>`) |
| Cron Trigger (watchdog) | `wrangler.jsonc` → `triggers.crons` : `*/5 * * * *` (reprise des projets bloqués ; en mode local, aucun appel GitHub) |

Secrets du Worker (`npx wrangler secret put NOM`) :

| Secret | Usage |
| --- | --- |
| `STUDIO_PASSWORD` | Code d'accès unique au studio |
| `SESSION_SECRET` | Clé HMAC des cookies de session (30 jours) |
| `RUNNER_SECRET` | Jeton Bearer du runner cloud / GitHub Actions (`/api/runner/*`) |
| `LOCAL_RUNNER_SECRET` | Jeton Bearer dédié au moteur local (Mac), également accepté sur `/api/runner/*` (additif) |
| `GITHUB_DISPATCH_TOKEN` | Jeton GitHub pour `workflow_dispatch` sur `render-worker.yml` (moteur cloud, et secours automatique quand le moteur local est arrêté) |
| `NEON_DATABASE_URL` | Chaîne de connexion PostgreSQL du projet Neon « CLIP & GO » (base + stockage privé des médias) |

Variables du dépôt GitHub (Actions) :

| Nom | Type | Valeur |
| --- | --- | --- |
| `RUNNER_SECRET` | Secret | Même valeur que le secret Cloudflare |
| `APP_URL` | Variable | `https://clip-and-go.fagebisson-nollan.workers.dev` |

Le workflow fourni utilise aussi `secrets.GITHUB_TOKEN` (fourni automatiquement) avec `permissions: contents: write`
pour publier les assets dans les Releases.

### Commandes utiles

```bash
NEON_DATABASE_URL="…" npm run db:migrate:neon  # applique le schéma PostgreSQL sur Neon
npm run db:migrate             # (secours) applique les migrations D1 distantes
npm run typecheck              # tsc --noEmit
npm run test:compliance        # conformité campagne stricte (aucun LLM / TTS / recadrage IA)
npm run test:watchdog          # reprise automatique des projets bloqués (watchdog Cloudflare)
npm run deploy                 # build + wrangler deploy (enregistre aussi le Cron Trigger)
bash scripts/setup-local-runner.sh   # configure le moteur local (secret LOCAL_RUNNER_SECRET + activation)
bash scripts/install-local-agent.sh # démarre le moteur local à l'ouverture de session (LaunchAgent)
bash scripts/revert-github-actions.sh # revient au moteur GitHub Actions
gh workflow run render-worker.yml -R SuccessNFB/clip-and-go   # secours : réveiller le workflow manuellement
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

Routes runner (Bearer `RUNNER_SECRET` ou `LOCAL_RUNNER_SECRET`) :

- `GET /api/runner/ping?mode=local` (le mode local active `local_runner_enabled=1`) · `POST /api/runner/claim` · `POST /api/runner/watchdog` (passage manuel du watchdog)
- `GET /api/runner/projects/:id/source?chunk=N`
- `POST /api/runner/projects/:id/progress` · `/transcribe` · `/tts` · `/analyze` · `/complete` · `/fail`
  (`/tts` → `403` sur campagne stricte ou « Sans voix-off » ; `/analyze` force le mode extractif sans LLM en campagne stricte)
- `GET /api/runner/campaigns/:campaignId/brief` · `GET /api/runner/campaigns/:campaignId/files` · `GET /api/runner/campaigns/:campaignId/files/:fileId/chunk?index=N`

---

## 6. Sécurité & données

- Un seul code d'accès studio ; cookie `HttpOnly`, `SameSite=Lax`, `Secure`, signé HMAC-SHA256, valable 30 jours.
- Les routes `/api/runner/*` exigent `Authorization: Bearer <RUNNER_SECRET>` ou `<LOCAL_RUNNER_SECRET>` (comparaison à temps constant).
- Le serveur de contrôle du moteur local écoute uniquement sur `127.0.0.1:4389`, vérifie l'origine des POST et limite le CORS au studio (prod + dev local) ; `.runner-local.env` est ignoré par git (`chmod 600`).
- La clé API Postiz et les chaînes sont stockées dans la table `settings` (Neon), jamais renvoyées au navigateur.
- Les imports sont supprimés du stockage Neon après traitement (et à la suppression du projet).
- Les campagnes (brief, comptes, liens Drive, rushes, références, preuves, manifestes) sont stockées uniquement dans
  Neon (base + `kv_store`) ; l'API du studio exige la session et l'API runner exige `RUNNER_SECRET`. Aucun de ces fichiers n'est
  écrit dans le dépôt GitHub public.
- Campagne stricte : analyse sans LLM et 100 % extractive, TTS refusé (`403`), cadrage FFmpeg déterministe ; la
  preuve est enregistrée dans le manifeste privé (`strict`, `compliance`, `graphics`). Vérification automatique :
  `npm run test:compliance`. Détail : [docs/CONFORMITE-IA.md](docs/CONFORMITE-IA.md).
- Les clips finaux sont publics (GitHub Releases) : n'importez que des contenus que vous avez le droit de publier.

---

## 7. Dépannage

| Symptôme | Cause probable / solution |
| --- | --- |
| « Moteur cloud : démarrage à la demande » puis rien | Le watchdog Cloudflare relance le workflow toutes les 5 min ; vérifiez `watchdog.lastStatus` dans `GET /api/status`, le secret `GITHUB_DISPATCH_TOKEN` et l'onglet Actions du dépôt. |
| Projet resté en file ou bloqué en plein rendu | Le watchdog le reprend au passage suivant (toutes les 5 min) : runner disparu ou bloqué → projet remis en file et run relancé ; file sans runner → workflow réveillé. Après 3 interruptions, relancez avec « Réessayer ». |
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
AutoClip (MIT), Remotion (Remotion License : gratuit pour les personnes et organisations jusqu'à 3 personnes,
licence entreprise requise au-delà), HyperFrames (Apache-2.0), Postiz (AGPL-3.0), WhisperX (BSD-2-Clause),
video-use (MIT ; méthode adaptée uniquement), earshot (MIT), Openverse (MIT ; les effets téléchargés sont CC0 /
domaine public ou CC-BY avec crédit dans le manifeste).
Si vous hébergez et modifiez Postiz, l'AGPL-3.0 s'applique à votre instance Postiz.
