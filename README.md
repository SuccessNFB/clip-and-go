# CLIP & GO — studio de clips piloté par Clipio

Studio web privé pour transformer des vidéos longues en clips verticaux **4K (2160×3840)** sous-titrés,
prêts pour TikTok, Reels et Shorts. Tout se pilote depuis l'**Accueil** : on écrit un brief, on ajoute
une ou plusieurs vidéos (ou photos / briefs), et l'assistant **Clipio** crée le projet, transcrit,
repère les meilleurs moments et lance le montage.

## Ce que fait le studio

- **Accueil / Clipio** : barre de prompt (chips Agent / Auto), pièces jointes vidéos (plusieurs, sans limite de taille),
  photos / logo, briefs en fichiers (.txt, .md, .pdf, .doc, .docx, .rtf, .odt — le texte des .txt, .md, PDF et DOCX est extrait et ajouté aux consignes), aperçu du plan avant lancement,
  réglages manuels, mode automatique. Les liens YouTube se collent directement (yt-dlp + PO token, sans cookies).
  **Dossier Google Drive en entier** : collez le lien d'un dossier partagé « tous les utilisateurs disposant du lien » ;
  Clipio ouvre le dossier et ses sous-dossiers, range chaque fichier (vidéos à clipper, CTA, B-roll, briefs, logo,
  musique), lit le texte des briefs, importe le tout dans la campagne puis mixe : B-roll en coupes pendant la voix,
  CTA à la fin de chaque clip.
- **Espace chat Clipio** (`/studio/chat`, onglet « Chat ») : conversation séparée avec un vrai modèle de langage
  en streaming (Baseten), sans voix de synthèse. Clipio reste visible en permanence (humeur, bouche qui parle,
  statut live) et affiche son **activité** sous chaque réponse : demande comprise, marque et créateur analysés,
  tendances et sons recherchés sur le web, direction visuelle choisie, apprentissages relus, proposition prête.
  À la fin de chaque tour, une **proposition à lancer** montre exactement la demande écrite (projet, plateforme,
  style et palette de marque, durée, son conseillé) avec le bouton « Lancer ces clips ». Panneau latéral : marque
  extraite (palette, ton, audience, valeurs, sources), tendances et sons sourcés, et « Ce que Clipio apprend »
  (lancements, boutons de retour Ça marche / Moyen / Flop).
- **Marque, tendances et apprentissage** : Clipio extrait l'identité complète d'une marque / d'un créateur
  (oEmbed YouTube/TikTok, pages publiques, recherche web, synthèse modèle) — humanitaire, streamer, jeu vidéo,
  vidéaste, podcast, etc. — et applique sa direction visuelle et sa palette au rendu (sans écraser un style
  explicitement demandé). Il interroge le web pour les tendances et les sons du moment, cite ses sources et
  n'invente rien quand la recherche est indisponible. Les sons tendance sont conseillés pour l'ajout dans
  l'application (TikTok, Reels, Shorts) au moment de publier, pas dans le rendu 4K.
- **Session animée** : lecture du brief → transcription dans une table de montage → sélection des
  meilleurs moments → montage 4K, puis résultats (lecteur vidéo intégré, téléchargement).
  Choix du style, de la plateforme, de la durée, de la langue et du moteur au moment de créer les clips,
  puis **Changer de style** à volonté (nouveau projet, même source). Tous les passages viraux sont clippés
  (aucun nombre de clips imposé). Deux actions Clipio après rendu : **Changer de style** et
  **Refaire le copy** (titre / accroche / sous-titres régénérés sans re-rendre la vidéo).
- **Bibliothèque** (2ᵉ onglet) : tous les clips rangés par campagne / projet, recherche, filtres,
  lecture en modale.
- **Projets** (3ᵉ onglet) : dashboard des campagnes (campagnes, clips produits, durée cumulée, rendus en cours, score moyen, plateforme n°1).
- **Campagnes** : une campagne regroupe des vidéos, des photos et des briefs ; on peut y ajouter des
  médias puis générer des clips.
- **Export 4K minimum** : la base clip et l'habillage sont rendus en **2160×3840** (aucun downscale 1080p).

L'onglet « Rendus », l'onglet « Créer des clips », les Tools et le bloc « Moteur cloud / GitHub Actions »
n'existent plus.

## Architecture (Cloudflare Workers + Neon + GitHub Actions)

```
Navigateur (React/Vite, servie par Cloudflare)
   │  /api/*  →  Worker Cloudflare « clip-and-go » (src/worker/index.ts, Hono)
   ▼
Hono (src/worker/index.ts)  ──►  Neon PostgreSQL (projets, campagnes, stocks docs)
   │
   ├─ /api/agent/plan        : plan déterministe (src/worker/agent.ts)
   ├─ /api/agent/chat/stream : cerveau LLM en streaming temps réel + mémoire persistante
   ├─ /api/agent/memory      : mémoire apprise de Clipio (consulter / oublier)
   ├─ /api/agent/insights    : apprentissages terrain (lancements + retours)
   ├─ /api/agent/launches    : enregistrement des lancements faits depuis Clipio
   ├─ /api/agent/feedback    : retours de performance (top / ok / flop)
   ├─ /api/campaigns/*       : campagnes, upload par morceaux (4 Mo) vers Neon
   └─ déclenche le rendu ──► dispatch GitHub Actions (.github/workflows/render-worker.yml)
                                      │
                                      ▼
                     Runner GitHub Actions (ubuntu-latest, 6 h max par job)
                     • runner/worker.mjs : récupère le projet, télécharge raw/
                     • Whisper local (faster-whisper small, runner/whisper_local.py)
                     • analyse extractive (src/worker/ai.ts, sans IA cloud en mode strict)
                     • montage HyperFrames 4K natif + Remotion / FFmpeg (2160×3840)
                     • publie les MP4 en GitHub Releases (stockage uniquement)
                     • POST /api/runner/sleep en fin de session
```

- **Hébergement** : Cloudflare Workers (`wrangler.jsonc`) sert le site (`dist/`) et l'API (`/api/*`),
  avec deux crons : `*/5 * * * *` (watchdog) et `0 6 * * *` (agent automatique + veille du jour).
  Neon garde la base et les médias ; GitHub Releases stocke les MP4 et GitHub Actions fait le rendu.
  Le SDK `@vercel/sandbox` est aliasé vers un module d'indisponibilité (`src/worker/vercelSandboxUnavailable.ts`) :
  l'ancienne sandbox Vercel n'est plus utilisée en production. Vercel reste un repli legacy (`npm run deploy:vercel`).
- **Cerveau de Clipio** : la conversation passe par un vrai modèle de langage en streaming
  (API compatible OpenAI, Baseten par défaut : `BASETEN_API_KEY`, `BASETEN_MODEL_ID`, `BASETEN_API_URL`).
  Clipio répond phrase par phrase en temps réel, garde le fil, et apprend ses préférences et habitudes
  dans la table Neon `agent_memory` (réinjectées dans chaque conversation ; bouton « Oublier » côté interface).
  Sans clé configurée, l'agent retombe proprement sur le moteur déterministe `src/worker/agent.ts`
  (réponse locale envoyée en streaming). L'analyse des transcriptions et le « Refaire le copy » restent
  déterministes en mode strict (`src/worker/ai.ts`, `src/worker/copy.ts`).
- **Recherche web & marque** (`src/worker/research.ts`) : fournisseurs au choix — `TAVILY_API_KEY`,
  `NOVADA_API_KEY`, `BRAVE_SEARCH_API_KEY`, `SERPER_API_KEY` — avec repli public DuckDuckGo HTML sans clé
  (peut être bloqué selon l'hébergeur). oEmbed YouTube/TikTok et pages créateur donnent titre, créateur et
  couleurs ; la synthèse modèle produit un `BrandKit` complet (ton, audience, valeurs, mots-clés, palette,
  layout de base, à faire / à éviter, univers musical, sources, confiance). Ce kit est stocké dans le brief
  (`brandKit`) et sa palette complète (accent, fond et encre des cartes de titre et de sous-titres, police)
  est appliquée à tous les layouts par le moteur de rendu (`resolveBrandTokens` dans
  `runner/lib/render.mjs`, Remotion, HyperFrames et ASS). Sans preuve externe (fichier local sans lien), Clipio
  s'appuie sur la demande, le brief et le nom des fichiers — il n'invente pas de faits.
- **Veille tendances & sons** (`src/worker/trends.ts`) : requêtes web par plateforme / région / mois, cache
  Neon `agent_trends` (6 h, 20 min pour un résultat sans source), synthèse modèle JSON stricte avec sources.
  Sans résultats réels : `live: false`, aucune tendance ni musique inventée, seulement le playbook clipping.
- **Apprentissage terrain** (`src/worker/learning.ts`) : chaque lancement fait depuis l'espace chat ou l'Accueil est enregistré (`agent_launches`) et
  les retours de performance (`agent_feedback` — boutons Ça marche / Moyen / Flop du chat) produisent des
  leçons par style, plateforme, durée, son et notes ; elles sont réinjectées dans le prompt et le panneau
  « Ce que Clipio apprend ».
- **Tests hors-ligne** : `CLIPIO_RESEARCH_OFFLINE=1` désactive toute requête web (utilisé par `npm run test:brain`).
- **Filet de sécurité** : `/api/cron/watchdog` (cron Cloudflare toutes les 5 minutes, aussi appelé par le
  watchdog paresseux) remet en file les projets bloqués et relance le runner GitHub Actions si besoin.
- **Blocage anti-robot YouTube** : si yt-dlp reçoit « Sign in to confirm you're not a bot », le worker
  appelle `POST /api/runner/projects/:id/anti-bot`. Le projet est remis en file et relancé sur une
  **sandbox fraîche** (nouveau nom, sans snapshot, bootstrap complet), puis l'ancienne est supprimée.
  Deux relances automatiques maximum (3 tentatives au total) ; ensuite le projet échoue avec un message
  demandant d'importer le fichier MP4.

## Développement local

Prérequis : Node 22.13+ (recommandé : Node 24, requis par `pdfjs-dist` pour la lecture des PDF).

```bash
npm install
cp .env.example .env.local       # compléter les variables (Neon, secrets, etc.)
npm run build                    # tsc + vite build + api/index.js (bundle legacy Vercel)
npm run test:agent               # tests du plan d'agent et du recopy
npm run test:brain               # cerveau Clipio : streaming, mémoire, marque, tendances, apprentissage
npm run test:briefs              # extraction des briefs DOCX/.txt/.md et limites des consignes
npm run test:drive               # dossier Google Drive : scan, rôles CTA/B-roll, briefs, mixage, chat
npm run test:watchdog            # tests du watchdog (sandbox @vercel/sandbox simulée)
npm run test:antibot             # détection anti-robot YouTube + relance sandbox fraîche (yt-dlp simulé)
```

Pour tester l'API et le studio en local : `npm run build` puis `npx wrangler dev` (Cloudflare, mêmes
secrets dans `.dev.vars`), ou `vercel dev` (legacy).

Le build génère aussi `api/index.js` (emballage esbuild de `server/vercel.ts` + `src/worker/*` + `src/shared/*`,
dépendances npm externes). Ce fichier est **versionné** pour l'ancien déploiement Vercel et `npm run build`
le régénère. Modifiez toujours `server/vercel.ts`, jamais `api/index.js`.

## Déploiement Cloudflare Workers

```bash
npx wrangler login                                   # une seule fois (OAuth)
npm run deploy                                       # build + npx wrangler deploy
```

Les secrets du Worker (jamais dans le dépôt) : `npx wrangler secret put NEON_DATABASE_URL` (etc.), ou
`npx wrangler secret bulk secrets.json`. Le secret GitHub `RUNNER_SECRET` doit avoir la même valeur que
celui du Worker (`gh secret set RUNNER_SECRET -R SuccessNFB/clip-and-go`).

- Prod : https://clip-and-go.fagebisson-nollan.workers.dev (Cloudflare, compte `fagebisson-nollan`).
- Le rendu tourne dans GitHub Actions (`.github/workflows/render-worker.yml`), déclenché par le Worker.
- Vercel n'est plus utilisé en prod (équipe bloquée) ; `npm run deploy:vercel` reste en secours.
- Secrets Worker : `NEON_DATABASE_URL`, `STUDIO_PASSWORD`, `STUDIO_FRIEND_PASSWORD` (facultatif),
  `SESSION_SECRET`, `RUNNER_SECRET`, `CRON_SECRET`, `GITHUB_DISPATCH_TOKEN` (+ variables `APP_URL`,
  `APP_NAME`, `GITHUB_REPO`, `CHUNK_MB`, `MAX_SOURCE_MIN` dans `wrangler.jsonc`).

Variables d'environnement de production :

| Variable | Rôle |
| --- | --- |
| `NEON_DATABASE_URL` | Connexion PostgreSQL Neon (projets, campagnes, fichiers) |
| `STUDIO_PASSWORD` | Code d'accès principal du studio |
| `STUDIO_FRIEND_PASSWORD` | Second code d'accès facultatif (ami) : espace séparé et isolé (schéma Neon `ami`, aucune donnée du propriétaire) |
| `SESSION_SECRET` | Signature du cookie de session |
| `RUNNER_SECRET` | Authentification du runner vers `/api/runner/*` |
| `GITHUB_DISPATCH_TOKEN` | Jeton GitHub (lecture dépôt public + publication des Releases) |
| `GITHUB_REPO` | Dépôt de stockage des clips, ex. `SuccessNFB/clip-and-go` |
| `RENDER_SANDBOX_NAME` | Nom de la sandbox persistante (défaut `clipio-render`) |
| `CRON_SECRET` | Secret du cron watchdog (`/api/cron/watchdog`) |
| `BASETEN_API_KEY` | Clé API du cerveau conversationnel de Clipio (Baseten Model APIs) |
| `BASETEN_MODEL_ID` | Identifiant du modèle (ex. `deepseek-ai/DeepSeek-V4-Pro`) |
| `BASETEN_API_URL` | URL de base compatible OpenAI (défaut `https://inference.baseten.co/v1`) |
| `TAVILY_API_KEY` | Recherche web réelle (fournisseur prioritaire pour la marque et les tendances) |
| `NOVADA_API_KEY` | Recherche web alternative (NOVADA Search) |
| `BRAVE_SEARCH_API_KEY` | Recherche web alternative (Brave Search API) |
| `SERPER_API_KEY` | Recherche web alternative (Google via Serper) |
| `CLIPIO_RESEARCH_OFFLINE` | `1` en test : coupe les requêtes web (marque et tendances restent locales/playbook) |
| `CHUNK_MB`, `MAX_SOURCE_MIN` | Limites d'upload (4 Mo par morceau, 45 min de source ; vidéos sans plafond de taille) |
| `APP_URL` | URL publique de l'app (défaut : `https://clip-and-go.fagebisson-nollan.workers.dev`) |
| `VERCEL_OIDC_TOKEN` / `VERCEL_TOKEN` | Legacy : fournis par Vercel pour piloter l'ancienne sandbox |

### Rendu (GitHub Actions, ex-sandbox `clipio-render`)

En production, le Worker dispatche `.github/workflows/render-worker.yml` (ref `main`) ; le workflow
installe Node/Python/ffmpeg/Chromium/WARP/Whisper puis lance `runner/worker.mjs`. Un run déjà en attente
n'est pas remplacé (sinon GitHub annule le run en attente et le rendu ne démarre jamais) ; un run en cours
ne bloque pas un nouveau dispatch, GitHub le met en file derrière.
`.github/workflows` utilise `APP_URL` (Worker) et `secrets.RUNNER_SECRET`.

Repli legacy (uniquement sur Vercel) : la sandbox est créée par `Sandbox.getOrCreate` dans `src/worker/sandboxRunner.ts` puis
amorcée automatiquement (clone du dépôt, `npm ci`, Chromium HyperFrames / Remotion, environnement Python faster-whisper
+ modèle `small`, `ffmpeg`, `gh`, `yt-dlp` récent avec `yt-dlp-ejs` et provider PO token `bgutil` via
`scripts/sandbox-ytdlp-setup.sh`, `deno`) avec le marqueur `/home/ubuntu/BOOTSTRAP_OK`.
Une fois prête, elle est **stoppée** (snapshot) après chaque session ; le rendu suivant la réveille.
Le worker tourne avec `STOP_ON_EXIT=1` et `WHISPER_LOCAL_ONLY=1`, puis appelle `/api/runner/sleep`.
Après un blocage anti-robot YouTube, le nom actif est mémorisé dans `settings.sandbox_name`
(ex. `clipio-render-f...`) : le watchdog, `/api/runner/sleep` et les relances utilisent toujours ce nom.
Pendant le bootstrap d'une sandbox fraîche, `settings.sandbox_boot_until` empêche le watchdog de la
relancer ou de l'arrêter ; l'ancien worker ne rappelle pas `/api/runner/sleep` après la relance.

Limites actuelles : Worker Cloudflare (offre gratuite : 10 ms de CPU par requête, 128 Mo de RAM ; les
uploads passent par morceaux de 4 Mo vers Neon), job GitHub Actions de 6 h maximum (arrêt propre à 5 h 20
via `MAX_RUN_SECONDS`), 4 vCPU sur le runner. L'ancienne sandbox Vercel (repli legacy) était limitée à
4 vCPU et 45 min par session.
Comptez environ 2 à 4 min pour un clip de 20 s en HyperFrames 4K natif.

## Structure utile

| Chemin | Rôle |
| --- | --- |
| `server/vercel.ts` | Adaptateur Vercel (Node ↔ Web Request), emballé vers `api/index.js` |
| `src/worker/index.ts` | API Hono (auth, campagnes, projets, agent, runner, cron) |
| `wrangler.jsonc` | Config Worker Cloudflare (assets `dist/`, crons, alias sandbox indisponible) |
| `.github/workflows/render-worker.yml` | Runner de rendu cloud (GitHub Actions) |
| `src/worker/sandboxRunner.ts` | Dispatch GitHub Actions (rendu) + repli legacy sandbox Vercel |
| `src/worker/vercelSandboxUnavailable.ts` | Stub de `@vercel/sandbox` déployé sur Cloudflare |
| `src/worker/watchdog.ts` | Requalification des projets bloqués, relance sandbox |
| `src/worker/agent.ts`, `agentChat.ts`, `brain.ts`, `memory.ts`, `copy.ts` | Plan d'agent déterministe, cerveau LLM en streaming, mémoire persistante, recopy déterministe |
| `src/worker/research.ts`, `trends.ts`, `learning.ts` | Recherche web + extraction de marque, veille tendances et sons, apprentissage terrain |
| `src/pages/ChatPage.tsx`, `src/chatspace.css` | Espace chat Clipio (agent visible, activité, marque, tendances, proposition à lancer) |
| `src/components/AgentActivity.tsx`, `agent-activity.css` | Panneau d'activité de l'agent (shimmer, lignes, repli au termine) |
| `src/pages/DashboardPage.tsx` | Accueil (prompt Clipio, pièces jointes, plan, sans voix) |
| `src/pages/SessionPage.tsx` | Session animée + résultats (4K, re-copy, restyle) |
| `src/pages/LibraryPage.tsx`, `CampaignsPage.tsx` | Bibliothèque groupée, dashboard projets |
| `src/components/ClipioMascot.tsx`, `ClipioCompanion.tsx` | Mascotte Clipio et compagnon de session |
| `src/components/ui/metal-prompt-bar.tsx`, `video-player.tsx` | Barre de prompt, lecteur vidéo |
| `src/clipio.css`, `src/library-projects.css`, `src/chatspace.css` | Styles du studio (thème crème / terre cuite) |
| `migrations/0005_agent_brain.sql` | Tables `agent_trends`, `agent_launches`, `agent_feedback` |
| `runner/worker.mjs`, `runner/whisper_local.py` | Worker de rendu et Whisper local dans la sandbox |
| `runner/lib/render.mjs`, `remotion.mjs` | Rendu 4K HyperFrames + Remotion + FFmpeg (2160×3840) |

## Documentation

- [docs/CAMPAGNES.md](docs/CAMPAGNES.md) — campagnes, briefs, styles, pipeline de rendu.
- [docs/CONFORMITE-IA.md](docs/CONFORMITE-IA.md) — ce qui relève de l'IA ou non (mode strict).
