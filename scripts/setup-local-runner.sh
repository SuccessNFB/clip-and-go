#!/usr/bin/env bash
# Prépare le moteur local CLIP & GO sur ce Mac (à lancer une seule fois).
# - crée .runner-local.env (secret local dédié, non versionné, chmod 600)
# - enregistre le secret LOCAL_RUNNER_SECRET côté Cloudflare (additif : RUNNER_SECRET inchangé)
# - vérifie le ping et active le mode « moteur local » côté Worker
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
ENV_FILE="$ROOT/.runner-local.env"
APP_URL="${APP_URL:-https://clip-and-go.fagebisson-nollan.workers.dev}"
GITHUB_REPO="${GITHUB_REPO:-SuccessNFB/clip-and-go}"
PORT="${LOCAL_RUNNER_PORT:-4389}"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js introuvable. Installez Node 20+ puis relancez ce script."
  exit 1
fi

SECRET=""
if [ -f "$ENV_FILE" ]; then
  SECRET="$(grep -E '^RUNNER_SECRET=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
  EXISTING_URL="$(grep -E '^APP_URL=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
  if [ -n "$EXISTING_URL" ]; then APP_URL="$EXISTING_URL"; fi
  EXISTING_REPO="$(grep -E '^GITHUB_REPO=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
  if [ -n "$EXISTING_REPO" ]; then GITHUB_REPO="$EXISTING_REPO"; fi
  EXISTING_PORT="$(grep -E '^LOCAL_RUNNER_PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
  if [ -n "$EXISTING_PORT" ]; then PORT="$EXISTING_PORT"; fi
fi
if [ -z "$SECRET" ]; then
  SECRET="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
fi

(
  umask 077
  cat > "$ENV_FILE" <<EOF
# Configuration du moteur local CLIP & GO — ne pas partager (contient un secret local)
APP_URL=$APP_URL
RUNNER_SECRET=$SECRET
RUNNER_MODE=local
LOCAL_RUNNER_PORT=$PORT
GITHUB_REPO=$GITHUB_REPO
EOF
)
chmod 600 "$ENV_FILE"
echo "1/3 Configuration écrite : .runner-local.env (secret local dédié, ignoré par git)"

echo "2/3 Enregistrement du secret LOCAL_RUNNER_SECRET côté Cloudflare..."
if ! command -v npx >/dev/null 2>&1; then
  echo "npx introuvable : impossible d'enregistrer le secret. Utilisez : npx wrangler secret put LOCAL_RUNNER_SECRET"
  exit 1
fi
printf '%s' "$SECRET" | npx wrangler secret put LOCAL_RUNNER_SECRET >/dev/null

echo "3/3 Vérification du ping et activation du moteur local..."
PING_URL="${APP_URL%/}/api/runner/ping?mode=local"
OK=0
for _ in 1 2 3 4 5; do
  if curl -fsS -m 15 -H "Authorization: Bearer $SECRET" "$PING_URL" >/dev/null 2>&1; then
    OK=1
    break
  fi
  sleep 2
done
if [ "$OK" != "1" ]; then
  echo "Échec du ping vers $PING_URL."
  echo "Vérifiez que le Worker est déployé avec le mode local (wrangler deploy) et que LOCAL_RUNNER_SECRET est bien enregistré."
  exit 1
fi

echo ""
echo "Moteur local configuré. Le Worker ne lance plus GitHub Actions : il attend ce Mac."
if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "Info : yt-dlp absent — les imports par lien échoueront (optionnel : brew install yt-dlp ; uploads et campagnes OK)."
fi
echo "Démarrage maintenant (au premier plan) :  ./demarrer-moteur-local.command"
echo "Démarrage automatique à l'ouverture de session :  bash scripts/install-local-agent.sh"
