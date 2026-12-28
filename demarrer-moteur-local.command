#!/usr/bin/env bash
# Double-cliquez sur ce fichier pour lancer le moteur local CLIP & GO sur ce Mac.
cd "$(dirname "$0")" || exit 1
if [ ! -f .runner-local.env ]; then
  echo "Première utilisation : lancez d'abord « bash scripts/setup-local-runner.sh »."
  echo "Appuyez sur Entrée pour fermer."
  read -r _
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js introuvable. Installez Node 20+ puis relancez."
  echo "Appuyez sur Entrée pour fermer."
  read -r _
  exit 1
fi
echo "Moteur local CLIP & GO — laissez cette fenêtre ouverte. Ctrl+C pour arrêter."
exec node runner/local.mjs
