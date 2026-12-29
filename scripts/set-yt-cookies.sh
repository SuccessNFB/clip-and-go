#!/usr/bin/env bash
# Enregistre les cookies YouTube dans le secret GitHub YT_COOKIES_B64.
# Objectif : autoriser les liens YouTube dans le rendu cloud (YouTube bloque les IP de datacenter
# sans cookies). Exportez vos cookies YouTube au format Netscape « cookies.txt » depuis votre
# navigateur (extension « Get cookies.txt LOCALLY »), puis lancez :
#   bash scripts/set-yt-cookies.sh /chemin/vers/cookies.txt
set -euo pipefail

COOKIE_FILE="${1:-}"
if [ -z "$COOKIE_FILE" ] || [ ! -f "$COOKIE_FILE" ]; then
  echo "Usage : bash scripts/set-yt-cookies.sh /chemin/vers/cookies.txt"
  echo "Exportez les cookies YouTube (format Netscape cookies.txt) depuis votre navigateur, puis relancez ce script."
  exit 1
fi

if ! grep -q "youtube.com" "$COOKIE_FILE"; then
  echo "Ce fichier ne contient pas de cookies youtube.com. Exportez les cookies depuis une page YouTube ouverte."
  exit 1
fi

REPO="${GITHUB_REPO:-SuccessNFB/clip-and-go}"
if ! command -v gh >/dev/null 2>&1; then
  echo "La commande gh (GitHub CLI) est requise : https://cli.github.com"
  exit 1
fi

base64 < "$COOKIE_FILE" | tr -d '\n' | gh secret set YT_COOKIES_B64 -R "$REPO"
echo "Secret YT_COOKIES_B64 enregistré sur $REPO."
echo "Les prochains projets avec un lien YouTube seront téléchargés dans le cloud."
