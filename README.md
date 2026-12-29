# CLIP & GO by SuccessNFB

**Le studio de clipping open-source qui transforme une longue vidéo en clips courts à fort potentiel.**

- Application déployée : **https://clip-and-go.fagebisson-nollan.workers.dev**
- Code du studio : **https://github.com/SuccessNFB/clip-and-go**
- Accès au studio : un code d'accès unique (`STUDIO_PASSWORD`, secret Cloudflare)

CLIP & GO analyse une vidéo (lien ou fichier importé), transcrit chaque mot avec Whisper, détecte les moments
à fort potentiel avec un LLM, rend des clips 1080×1920 sous-titrés mot-à-mot et permet de les publier sur
TikTok, Instagram Reels, YouTube Shorts, X, LinkedIn… via Postiz.

Le studio et le rendu tournent **100 % dans le cloud** : Cloudflare Workers (studio, API, Workers AI), Neon
(base de données et stockage privé) et **GitHub Actions** pour le rendu vidéo (FFmpeg + Remotion). Rien n'est
installé ni exécuté sur votre ordinateur.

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
navigateur Chrome Headless Shell de Remotion est installé par le workflow GitHub Actions à chaque rendu. Un moteur
de secours **FFmpeg + ASS** est aussi disponible (choix « Rapide FFmpeg » dans l'éditeur de projet), et une copie du
template Cloudflare HyperFrames est conservée dans `vendor/hyperframes-cloudflare-template`.

👉 **Quoi brancher pour publier sur chaque réseau : [docs/POSTIZ.md](docs/POSTIZ.md)**.

👉 **Projets (vidéos et brief en stockage privé Neon — rien dans le dépôt public —, un clic « Créer les clips » :
clipping, habillage, motion captions, design ; musique du projet ou son tendance TikTok ajouté à la publication) :
[docs/CAMPAGNES.md](docs/CAMPAGNES.md)**.

👉 **Conformité anti-IA en campagne stricte (AutoClip, video-use, LLM, TTS, recadrage) :
[docs/CONFORMITE-IA.md](docs/CONFORMITE-IA.md)**.

---

## 2. Architecture (studio et rendu 100 % cloud, 100 % open-source)

```
┌────────────────────────────── Cloudflare Worker « clip-and-go » ─────────────────────────────┐
│  React + Vite (dist/)          Hono API           Neon PostgreSQL « CLIP & GO » (prioritaire)  │
│  Landing, Studio, Bibliothèque  /api/*           projets, clips, posts, settings, campagnes   │
│                                 auth cookie HMAC  + stockage privé kv_store (médias, morceaux  │
│                                 │                4 Mo) ; D1/KV Cloudflare = secours si absent   │
│                                 ├── Workers AI : Whisper large-v3-turbo (transcription)        │
│                                 └── Workers AI : gpt-oss-120b (analyse, secours llama-3.3-70b) │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │ API runner (Bearer RUNNER_SECRET)                 ▲ ping / claim / heartbeat
              ▼                                                   │
┌────────────────────── GitHub Actions « render-worker.yml » (cloud) ──────────────────────────┐
│  runner/worker.mjs : claim → téléchargement (yt-dlp ou stockage Neon) → transcription          │
│  → analyse (moments forts) → rendu FFmpeg + Remotion 4K / HyperFrames / ASS                   │
│  publication des MP4 + covers en GitHub Releases publiques (tag media-<projectId>)            │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
              │
              ▼
        Postiz (Cloud ou self-hosted) ──► TikTok · Instagram · YouTube · X · LinkedIn · …
```

### Le rendu : dans le cloud (GitHub Actions)

Le Worker, Workers AI et le studio restent sur le plan Free de Cloudflare ; la base et le stockage privé des médias
sont sur **Neon PostgreSQL** (projet « CLIP & GO », plan Free) ; le rendu (FFmpeg + Remotion + HyperFrames) tourne
dans le **cloud GitHub Actions** (`runner/worker.mjs`), déclenché automatiquement par le Worker. Les MP4 sont stockés
dans les **GitHub Releases** publiques du dépôt. Aucun moteur ni outil n'est lancé sur votre ordinateur.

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

Chaque projet prêt (création d'un projet, import terminé, relance, génération de campagne) réveille le workflow
GitHub Actions `render-worker.yml` via `GITHUB_DISPATCH_TOKEN` (`workflow_dispatch`). Le run réclame le projet,
le rend et publie les clips. Aucun agent ni outil n'est installé sur votre ordinateur ; le studio fonctionne depuis
n'importe quel navigateur, y compris un téléphone.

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

La reprise a lieu au passage suivant du watchdog (toutes les 5 min ; un léger retard Cloudflare est possible) ;
quand un runner doit être relancé, s'y ajoute le démarrage GitHub Actions (2 à 4 min). Le dernier passage est
conservé dans la table `settings` (`watchdog_last_run`, `watchdog_last_dispatch`, `watchdog_last_status`) et exposé
par `GET /api/status` (`watchdog`). `POST /api/runner/watchdog` (Bearer `RUNNER_SECRET`) permet de lancer un
passage à la main. Vérification automatique : `npm run test:watchdog`.

Pourquoi pas dans le Worker lui-même ? Un Worker Cloudflare ne peut pas lancer Chromium ni FFmpeg (mémoire et
temps CPU limités). Les Conteneurs Cloudflare demandent le plan payant Workers Paid (5 $/mois) : **ce n'est pas
nécessaire**. Le Worker Cloudflare (gratuit) reste le cerveau du studio ; GitHub Actions (gratuit sur dépôt public)
est le moteur de rendu cloud.

### Cycle de vie d'un projet

1. **Création** : `POST /api/projects` (lien) ou import par morceaux de 4 Mo (`PUT /api/projects/:id/upload/:index`
   → Neon `kv_store` → `POST …/upload/complete`). Le projet est mis en file et le Worker réveille le workflow
   GitHub Actions (`workflow_dispatch`, jeton `GITHUB_DISPATCH_TOKEN`) ; le watchdog Cloudflare (toutes les 5 min)
   le relance si besoin. Le bouton « Réessayer » du studio relance un projet en erreur.
2. **Claim** : le runner appelle `POST /api/runner/claim` (verrou 30 min, 3 tentatives max).
3. **Source** : téléchargement par `yt-dlp` (plusieurs stratégies, cookies YouTube optionnels via le secret
   `YT_COOKIES_B64`), lien direct `.mp4`, ou reconstruction depuis les morceaux Neon.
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

### Limites actuelles (plan gratuit)

- 3 projets actifs en file au maximum ;
- 10 clips par projet, 45 minutes de source, 400 Mo par fichier importé ;
- **moteur cloud (GitHub Actions)** : le rendu démarre automatiquement à chaque projet (2 à 4 min de démarrage, puis environ 2 à 3 min par clip de 20 s en Remotion 4K, 4 à 6 min pour 30 s, 1 à 2 min avec HyperFrames ou FFmpeg) ; transcription par Workers AI Whisper (gratuit), WhisperX quand il est disponible sur le runner ;
- **liens vidéo** : fichiers importés, liens directs `.mp4` et TikTok fonctionnent dans le cloud (testés de bout en bout) ; les autres réseaux publics (Instagram, X, Vimeo, Twitch…) sont pris en charge par yt-dlp selon leurs protections ; YouTube demande des cookies (à charger dans l'onglet **Créer**, ou secret `YT_COOKIES_B64`, voir ci-dessous) car YouTube bloque les IP de datacenter, sinon importez le fichier MP4 ;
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
| Cron Trigger (watchdog) | `wrangler.jsonc` → `triggers.crons` : `*/5 * * * *` (reprise des projets bloqués et réveil du workflow GitHub Actions) |

Secrets du Worker (`npx wrangler secret put NOM`) :

| Secret | Usage |
| --- | --- |
| `STUDIO_PASSWORD` | Code d'accès unique au studio |
| `SESSION_SECRET` | Clé HMAC des cookies de session (30 jours) |
| `RUNNER_SECRET` | Jeton Bearer du runner cloud / GitHub Actions (`/api/runner/*`) |
| `GITHUB_DISPATCH_TOKEN` | Jeton GitHub pour `workflow_dispatch` sur `render-worker.yml` (démarre le rendu cloud) |
| `NEON_DATABASE_URL` | Chaîne de connexion PostgreSQL du projet Neon « CLIP & GO » (base + stockage privé des médias) |

Variables du dépôt GitHub (Actions) :

| Nom | Type | Valeur |
| --- | --- | --- |
| `RUNNER_SECRET` | Secret | Même valeur que le secret Cloudflare |
| `APP_URL` | Variable | `https://clip-and-go.fagebisson-nollan.workers.dev` |
| `YT_COOKIES_B64` | Secret (optionnel) | Cookies YouTube au format Netscape encodés en base64 : débloque les liens YouTube dans le cloud. `bash scripts/set-yt-cookies.sh /chemin/cookies.txt` |

Le workflow fourni utilise aussi `secrets.GITHUB_TOKEN` (fourni automatiquement) avec `permissions: contents: write`
pour publier les assets dans les Releases.

**Débloquer les liens YouTube dans le cloud.** YouTube refuse les téléchargements anonymes depuis les IP de
datacenter (GitHub Actions, Cloudflare…) avec le message « Sign in to confirm you're not a bot ». Deux solutions :
1. **Importer le fichier vidéo** depuis l'onglet **Créer** (fonctionne toujours, rendu cloud complet) ;
2. **Ajouter des cookies YouTube** : connectez-vous à YouTube dans votre navigateur, exportez les cookies au format
   `cookies.txt` (extension « Get cookies.txt LOCALLY »), puis, au choix :
   - dans le studio, onglet **Créer** : collez un lien YouTube, la section **YouTube demande des cookies dans le cloud**
     apparaît → **Charger cookies.txt** (stockage privé Neon, valeur jamais renvoyée au navigateur, lue seulement par
     le runner cloud) ;
   - ou en ligne de commande : `bash scripts/set-yt-cookies.sh /chemin/cookies.txt` (secret GitHub `YT_COOKIES_B64`).
   Les liens YouTube sont alors téléchargés par le moteur cloud : les cookies du studio sont prioritaires ; le secret
   `YT_COOKIES_B64` sert de secours si aucun cookie n'est enregistré dans le studio. Les cookies expirent au bout de
   quelques semaines : rechargez-les pour les renouveler.

### Commandes utiles

```bash
NEON_DATABASE_URL="…" npm run db:migrate:neon  # applique le schéma PostgreSQL sur Neon
npm run db:migrate             # (secours) applique les migrations D1 distantes
npm run typecheck              # tsc --noEmit
npm run test:compliance        # conformité campagne stricte (aucun LLM / TTS / recadrage IA)
npm run test:watchdog          # reprise automatique des projets bloqués (watchdog Cloudflare)
npm run deploy                 # build + wrangler deploy (enregistre aussi le Cron Trigger)
bash scripts/set-yt-cookies.sh /chemin/cookies.txt   # active les liens YouTube dans le cloud (optionnel)
gh workflow run render-worker.yml -R SuccessNFB/clip-and-go   # réveiller le workflow cloud manuellement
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

- `GET /api/runner/ping` (heartbeat du run cloud) · `POST /api/runner/claim` · `POST /api/runner/watchdog` (passage manuel du watchdog) · `GET /api/runner/yt-cookies` (cookies YouTube du studio pour yt-dlp)
- `GET /api/runner/projects/:id/source?chunk=N`
- `POST /api/runner/projects/:id/progress` · `/transcribe` · `/tts` · `/analyze` · `/complete` · `/fail`
  (`/tts` → `403` sur campagne stricte ou « Sans voix-off » ; `/analyze` force le mode extractif sans LLM en campagne stricte)
- `GET /api/runner/campaigns/:campaignId/brief` · `GET /api/runner/campaigns/:campaignId/files` · `GET /api/runner/campaigns/:campaignId/files/:fileId/chunk?index=N`

---

## 6. Sécurité & données

- Un seul code d'accès studio ; cookie `HttpOnly`, `SameSite=Lax`, `Secure`, signé HMAC-SHA256, valable 30 jours.
- Les routes `/api/runner/*` exigent `Authorization: Bearer <RUNNER_SECRET>` (comparaison à temps constant).
- Le rendu tourne uniquement dans GitHub Actions (workflow `render-worker.yml` sur le dépôt) : aucun outil local n'est exécuté sur votre ordinateur.
- La clé API Postiz, les chaînes et les cookies YouTube (ajoutés depuis l'onglet Créer) sont stockés dans la table `settings` (Neon) ; la clé et les cookies ne sont jamais renvoyés au navigateur (seulement leur présence et leur date de mise à jour).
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
| « YouTube bloque les téléchargements depuis les serveurs cloud » | YouTube refuse les IP de datacenter sans cookies. Collez le lien YouTube dans **Créer** puis chargez votre fichier `cookies.txt` dans la section YouTube (ou, en secours, `bash scripts/set-yt-cookies.sh /chemin/cookies.txt`). Vous pouvez aussi importer le fichier vidéo MP4. Les liens TikTok et les liens directs `.mp4` fonctionnent dans le cloud. |
| « YouTube a refusé les cookies fournis » | Les cookies sont expirés ou incomplets : reconnectez-vous à YouTube dans votre navigateur, exportez un nouveau `cookies.txt` et rechargez-le dans **Créer** (section YouTube). |
| « Envoi interrompu » après la fermeture de l'onglet | Un import resté bloqué plus de 2 h passe automatiquement en erreur et ne compte plus dans la file ; supprimez-le puis relancez l'import. |

---

## 8. Licence

Code du studio : **MIT** (voir `LICENSE`). Les projets tiers intégrés ou appelés conservent leurs licences :
AutoClip (MIT), Remotion (Remotion License : gratuit pour les personnes et organisations jusqu'à 3 personnes,
licence entreprise requise au-delà), HyperFrames (Apache-2.0), Postiz (AGPL-3.0), WhisperX (BSD-2-Clause),
video-use (MIT ; méthode adaptée uniquement), earshot (MIT), Openverse (MIT ; les effets téléchargés sont CC0 /
domaine public ou CC-BY avec crédit dans le manifeste).
Si vous hébergez et modifiez Postiz, l'AGPL-3.0 s'applique à votre instance Postiz.
