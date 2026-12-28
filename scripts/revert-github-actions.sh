#!/usr/bin/env bash
# Revenir au moteur GitHub Actions : arrête le moteur local et désactive le mode local côté Worker.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/uninstall-local-agent.sh
echo "Désactivation du mode local côté Worker (local_runner_enabled = 0)..."
npx wrangler d1 execute clip-and-go-db --remote --command "UPDATE settings SET value = '0' WHERE key = 'local_runner_enabled'" >/dev/null
echo "C'est fait : les prochains lancements réveilleront à nouveau le workflow GitHub Actions."
echo "Pensez à arrêter aussi une éventuelle fenêtre « demarrer-moteur-local.command » ouverte."
