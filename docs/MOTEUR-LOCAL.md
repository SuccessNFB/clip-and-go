# Moteur local CLIP & GO (Mac prioritaire, secours cloud GitHub Actions)

Le studio reste dans le cloud (Worker Cloudflare, plan gratuit), et **le rendu des clips se fait d'abord sur votre Mac**.
Quand le Mac est en ligne, aucun workflow GitHub Actions n'est lancé : l'agent local `runner/local.mjs` surveille la
file du Worker, prend les projets et publie les MP4 dans les GitHub Releases publiques avec la commande `gh` déjà
connectée sur le Mac. Si le Mac est arrêté (ou que vous êtes en déplacement), le studio réveille automatiquement le
workflow GitHub Actions de secours : les clips sortent quand même, y compris depuis un téléphone.

Coût : **0 €**. Le Mac fournit le CPU (FFmpeg, Remotion, HyperFrames) ; Cloudflare reste sur le plan Free ; les
clips restent dans les Releases publiques du dépôt GitHub.

## 1. Installation (une seule fois)

Prérequis déjà présents sur ce Mac : Node 20+, `gh` connecté (`gh auth status`), `ffmpeg`/`ffprobe`, Chrome Headless
Shell Remotion (`cd runner && npx remotion browser ensure`), dépendances `runner/node_modules`.

```bash
bash scripts/setup-local-runner.sh      # crée .runner-local.env, enregistre LOCAL_RUNNER_SECRET, active le mode local
bash scripts/install-local-agent.sh     # démarre automatiquement le moteur à l'ouverture de session (LaunchAgent)
```

Sans démarrage automatique : double-cliquez sur `demarrer-moteur-local.command` (laissez la fenêtre ouverte).

Le Worker doit avoir été déployé avec le support du mode local (`npx wrangler deploy`). Le secret
`LOCAL_RUNNER_SECRET` est **additif** : `RUNNER_SECRET` et le secret GitHub Actions ne changent pas.

Vérification :

```bash
curl -s http://127.0.0.1:4389/health
```

Réponse : `{"ok":true,"app":"clip-go-local-runner","mode":"local","busy":false,...,"tools":{"ffmpeg":true,...}}`.

## 2. Utilisation au quotidien

1. Le studio (`https://clip-and-go.fagebisson-nollan.workers.dev`) affiche dans la barre latérale
   **« Moteur local — Prêt sur ce Mac »** (sonde `http://127.0.0.1:4389/health` + heartbeat Worker).
2. Créez un projet ou lancez une campagne : le projet est mis en file, l'agent local le réclame en quelques secondes
   (au pire 7 s ; le bouton « Rendre maintenant » et « Réveiller le moteur » le réveillent immédiatement).
3. Le rendu se fait sur le Mac ; les clips arrivent dans la Bibliothèque comme avant.

Commandes utiles :

- « Réveiller le moteur » (page projet) : essaie d'abord `POST http://127.0.0.1:4389/render`, puis retombe sur
  `POST /api/dispatch`.
- Bouton « Rendre maintenant » (barre latérale) : réveille la boucle de claim du moteur local.
- Journaux : `.runner-local/runner.log` (LaunchAgent) ou la fenêtre `demarrer-moteur-local.command`.

## 3. Ce que ça change concrètement

| Avant (GitHub Actions) | Maintenant (moteur local) |
| --- | --- |
| Chaque génération lançait `workflow_dispatch` ; 1 à 4 min d'attente avant le démarrage | Rendu pris en quelques secondes, sans dépendre de GitHub Actions |
| Minutes GitHub Actions consommées, files et limites GitHub | Aucune minute GitHub Actions ; seul le CPU du Mac travaille |
| Rendu sur un runner hébergé (outils réinstallés/cachés) | Rendu sur votre Mac, outils déjà présents (Remotion, FFmpeg, `gh`) |
| Si GitHub Actions est indisponible/retardé, le projet attend | Mac allumé = rendu immédiat ; Mac éteint ou en déplacement = secours cloud automatique (GitHub Actions) |

Côté Worker :

- `GET /api/runner/ping?mode=local` (Bearer `LOCAL_RUNNER_SECRET`) enregistre `runner_mode=local`,
  `local_runner_enabled=1` et `runner_last_seen` (heartbeat toutes les 45 s).
- `GET /api/status` expose `runner.mode` (`local`/`cloud`), `runner.localEnabled`, `runner.localOnline`,
  `runner.cloudOnline` et `runner.cloudFallback` (Mac arrêté, secours cloud armé).
- `triggerRunner()` confirme « Moteur local actif » si le heartbeat local a moins de 3 min. Sinon (Mac éteint, en
  déplacement) il réveille le workflow GitHub Actions (`workflow_dispatch`) et répond « Moteur local arrêté : rendu
  dans le cloud (GitHub Actions). » ; sans `GITHUB_DISPATCH_TOKEN`, il répond « Moteur local arrêté : lancez
  « CLIP & GO Moteur local » sur votre Mac. »
- Le watchdog Cloudflare continue de reprendre les projets bloqués (verrou expiré ou heartbeat absent > 3 min) et
  gère le secours cloud : chaque run cloud envoie `GET /api/runner/ping?mode=cloud` qui met à jour
  `cloud_runner_last_seen` sans écraser `runner_last_seen` ni `runner_mode` local. Si le cloud est déjà en ligne ou
  qu'un run GitHub est actif, il ne relance rien ; sinon il réveille le workflow.

## 4. Limites et points d'attention

- **Le Mac doit être allumé, connecté et l'agent lancé** (LaunchAgent ou `.command`) pour un rendu immédiat sur le
  Mac ; sinon le rendu passe automatiquement par GitHub Actions (2 à 4 min de démarrage, gratuit sur dépôt public).
- **Transcription** : `whisperx` n'est pas installé sur ce Mac → repli automatique sur Workers AI Whisper (gratuit,
  via `POST /api/runner/projects/:id/transcribe`). Aucune action nécessaire.
- **Imports par lien (YouTube, TikTok…)** : `yt-dlp` n'est pas installé → ces imports échouent tant qu'il manque.
  Pour l'activer : `brew install yt-dlp` (gratuit), puis relancez le moteur. Les imports de fichiers et les
  campagnes fonctionnent sans `yt-dlp`.
- **Publication des clips** : toujours dans les GitHub Releases publiques du dépôt (`media-<projectId>`), via
  `gh release upload` et la connexion `gh` du Mac — pas besoin de jeton dans l'environnement. Si la session `gh`
  expire : `gh auth login`.
- **Wi-Fi / VPN** : le serveur de contrôle écoute uniquement sur `127.0.0.1:4389` (accessible seulement depuis ce
  Mac). Si le navigateur bloque l'appel direct (réseau privé), le studio garde l'état via le heartbeat Worker.
- **Temps de rendu** : dépend du Mac (compter quelques minutes par clip Remotion 4K ; le bundle Remotion est mis en
  cache par session locale). `REMOTION_SCALE=1` accélère un test local, sans changer la qualité de production.
- **Un seul moteur à la fois** : si un moteur local est déjà lancé, un second agent s'arrête proprement
  (`port 4389 déjà utilisé`).

## 5. Désactiver / revenir à GitHub Actions

```bash
bash scripts/revert-github-actions.sh
```

Le script retire le LaunchAgent et met `local_runner_enabled=0` dans la base (Neon). Au prochain lancement, le Worker réveille à
nouveau le workflow GitHub Actions (`GITHUB_DISPATCH_TOKEN` et `RUNNER_SECRET` sont restés en place). Arrêtez aussi
une éventuelle fenêtre `demarrer-moteur-local.command` ouverte : sinon son ping suivant (`mode=local`) réactiverait
le mode local.

Autre méthode manuelle :

```bash
bash scripts/uninstall-local-agent.sh
npx wrangler d1 execute clip-and-go-db --remote --command "UPDATE settings SET value='0' WHERE key='local_runner_enabled'"
```

## 6. Dépannage

| Symptôme | Piste |
| --- | --- |
| Studio : « Moteur local — Arrêté » | Lancer `demarrer-moteur-local.command` ou `launchctl kickstart -k gui/$(id -u)/com.successnfb.clipgo-local-runner` |
| `/health` ne répond pas | Lire `.runner-local/runner.log` (secret manquant ? `gh` déconnecté ? port occupé ?) |
| Projet bloqué en file | Vérifier le journal ; `curl -s http://127.0.0.1:4389/health` puis `curl -s -X POST http://127.0.0.1:4389/render` |
| Publication échouée | `gh auth status` ; `gh release view media-<projectId> -R SuccessNFB/clip-and-go` |
| Import par lien échoue | Installer `yt-dlp` (`brew install yt-dlp`) ou importer un fichier |
| Retour GitHub Actions | `bash scripts/revert-github-actions.sh` |

Fichiers : `runner/local.mjs` (agent + serveur de contrôle), `runner/worker.mjs` (boucle partagée, mode
`RUNNER_MODE=local`), `src/lib/localRunner.ts` (sonde/réveil côté studio), `src/worker/github.ts`,
`src/worker/watchdog.ts`, `src/worker/settings.ts`, `src/worker/constants.ts`.
