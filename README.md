# CLIP & GO — studio de clips piloté par Clipio

Studio web privé pour transformer des vidéos longues en clips verticaux **4K (2160×3840)** sous-titrés,
prêts pour TikTok, Reels et Shorts. Tout se pilote depuis l'**Accueil** : on écrit un brief, on ajoute
une ou plusieurs vidéos (ou photos / briefs), et l'assistant **Clipio** crée le projet, transcrit,
repère les meilleurs moments et lance le montage.

## Ce que fait le studio

- **Accueil / Clipio** : barre de prompt (chips Agent / Auto), pièces jointes vidéos (plusieurs, sans limite de taille),
  photos / logo, briefs en fichiers (.txt, .md, .pdf, .doc, .docx, .rtf, .odt — le texte des .txt, .md, PDF et DOCX est extrait et ajouté aux consignes), aperçu du plan avant lancement,
  réglages manuels, mode automatique. Les liens YouTube se collent directement (yt-dlp + PO token, sans cookies).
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

## Architecture (100 % Vercel + Neon)

```
Navigateur (React/Vite, servie par Vercel)
   │  /api/*  →  api/index.js (fonction Node Vercel, max 300 s)
   ▼
Hono (src/worker/index.ts)  ──►  Neon PostgreSQL (projets, campagnes, stocks docs)
   │
   ├─ /api/agent/plan        : NLU déterministe (src/worker/agent.ts), sans LLM
   ├─ /api/campaigns/*       : campagnes, upload par morceaux (4 Mo) vers Neon
   └─ déclenche le rendu ──► POST /api/runner/sleep, /api/projects/:id
                                      │
                                      ▼
                     Sandbox Vercel persistante « clipio-render » (4 vCPU)
                     • runner/worker.mjs : récupère le projet, télécharge raw/
                     • Whisper local (faster-whisper small, runner/whisper_local.py)
                     • analyse extractive (src/worker/ai.ts, sans IA cloud en mode strict)
                     • montage FFmpeg + Remotion 4K (2160×3840)
                     • publie les MP4 en GitHub Releases (stockage uniquement)
                     • POST /api/runner/sleep puis snapshot de la sandbox
```

- **Pas de GitHub Actions** : GitHub sert seulement de stockage des MP4 (Releases) via `GITHUB_DISPATCH_TOKEN`.
- **Pas de Cloudflare** : le Worker n'est plus déployé sur Cloudflare ; `wrangler.jsonc` et le workflow
  de rendu ont été supprimés.
- **Pas de LLM** : le plan d'agent, l'analyse des transcriptions et le « Refaire le copy » sont
  déterministes (heuristiques + gabarits) dans `src/worker/agent.ts` et `src/worker/copy.ts`.
- **Filet de sécurité** : `/api/cron/watchdog` (cron Vercel quotidien, aussi appelé par le watchdog paresseux)
  remet en file les projets bloqués, réveille ou relance la sandbox.

## Développement local

Prérequis : Node 22.13+ (recommandé : Node 24, requis par `pdfjs-dist` pour la lecture des PDF).

```bash
npm install
cp .env.example .env.local       # compléter les variables (Neon, secrets, etc.)
npm run build                    # tsc + vite build + api/index.js (bundle Vercel)
npm run test:agent               # tests du plan d'agent et du recopy
npm run test:briefs              # extraction des briefs DOCX/.txt/.md et limites des consignes
npm run test:watchdog            # tests du watchdog (sandbox @vercel/sandbox simulée)
```

Pour tester l'API et le studio en local, servez `dist/` et la fonction `api/index.js` avec `vercel dev`
(Vercel CLI), ou déployez une preview.

Le build génère `api/index.js` (emballage esbuild de `server/vercel.ts` + `src/worker/*` + `src/shared/*`,
dépendances npm externes). Ce fichier est **versionné** : Vercel détecte la fonction `api/index.js` dès
l'upload et `npm run build` la régénère. Modifiez toujours `server/vercel.ts`, jamais `api/index.js`.

## Déploiement Vercel

```bash
npx vercel link
npx vercel env add NEON_DATABASE_URL production     # etc. (voir .env.example)
npm run build
npx vercel --prod --yes --archive=tgz               # --archive obligatoire (node_modules ignoré)
```

Variables d'environnement de production :

| Variable | Rôle |
| --- | --- |
| `NEON_DATABASE_URL` | Connexion PostgreSQL Neon (projets, campagnes, fichiers) |
| `STUDIO_PASSWORD` | Code d'accès unique du studio |
| `SESSION_SECRET` | Signature du cookie de session |
| `RUNNER_SECRET` | Authentification du runner vers `/api/runner/*` |
| `GITHUB_DISPATCH_TOKEN` | Jeton GitHub (lecture dépôt public + publication des Releases) |
| `GITHUB_REPO` | Dépôt de stockage des clips, ex. `SuccessNFB/clip-and-go` |
| `RENDER_SANDBOX_NAME` | Nom de la sandbox persistante (défaut `clipio-render`) |
| `CRON_SECRET` | Secret du cron watchdog (`/api/cron/watchdog`) |
| `CHUNK_MB`, `MAX_SOURCE_MIN` | Limites d'upload (4 Mo par morceau, 45 min de source ; vidéos sans plafond de taille) |
| `APP_URL` | URL publique de l'app (défaut : URL de production Vercel) |
| `VERCEL_OIDC_TOKEN` / `VERCEL_TOKEN` | Fournis par Vercel pour piloter la sandbox |

### Sandbox de rendu `clipio-render`

La sandbox est créée au premier rendu (`Sandbox.getOrCreate` dans `src/worker/sandboxRunner.ts`) puis
amorcée automatiquement (clone du dépôt, `npm ci`, Chromium Remotion, environnement Python faster-whisper
+ modèle `small`, `ffmpeg`, `gh`, `yt-dlp` récent avec `yt-dlp-ejs` et provider PO token `bgutil` via
`scripts/sandbox-ytdlp-setup.sh`, `deno`) avec le marqueur `/home/ubuntu/BOOTSTRAP_OK`.
Une fois prête, elle est **stoppée** (snapshot) après chaque session ; le rendu suivant la réveille.
Le worker tourne avec `STOP_ON_EXIT=1` et `WHISPER_LOCAL_ONLY=1`, puis appelle `/api/runner/sleep`.

Limites du plan Vercel Hobby : 4 vCPU, 45 min maximum par session de sandbox, 300 s par fonction API.
Comptez environ 2 à 4 min pour un clip de 20 s en Remotion 4K.

## Structure utile

| Chemin | Rôle |
| --- | --- |
| `server/vercel.ts` | Adaptateur Vercel (Node ↔ Web Request), emballé vers `api/index.js` |
| `src/worker/index.ts` | API Hono (auth, campagnes, projets, agent, runner, cron) |
| `src/worker/sandboxRunner.ts` | Réveil / lancement / arrêt de la sandbox Vercel |
| `src/worker/watchdog.ts` | Requalification des projets bloqués, relance sandbox |
| `src/worker/agent.ts`, `copy.ts` | Plan d'agent déterministe, recopy déterministe |
| `src/pages/DashboardPage.tsx` | Accueil (prompt Clipio, pièces jointes, plan) |
| `src/pages/SessionPage.tsx` | Session animée + résultats (4K, re-copy, restyle) |
| `src/pages/LibraryPage.tsx`, `CampaignsPage.tsx` | Bibliothèque groupée, dashboard projets |
| `src/components/ClipioMascot.tsx`, `ClipioCompanion.tsx` | Mascotte Clipio et compagnon de session |
| `src/components/ui/metal-prompt-bar.tsx`, `video-player.tsx` | Barre de prompt, lecteur vidéo |
| `src/clipio.css`, `src/library-projects.css` | Styles du studio (thème crème / terre cuite) |
| `runner/worker.mjs`, `runner/whisper_local.py` | Worker de rendu et Whisper local dans la sandbox |
| `runner/lib/render.mjs`, `remotion.mjs` | Rendu 4K FFmpeg + Remotion (2160×3840) |

## Documentation

- [docs/CAMPAGNES.md](docs/CAMPAGNES.md) — campagnes, briefs, styles, pipeline de rendu.
- [docs/CONFORMITE-IA.md](docs/CONFORMITE-IA.md) — ce qui relève de l'IA ou non (mode strict).
