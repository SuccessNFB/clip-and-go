#!/usr/bin/env bash
# Installe (clones) les outils open-source utilisés par CLIP & GO dans ./vendor.
# Le studio déployé sur Vercel n'a pas besoin de ces clones pour fonctionner :
# ils servent à lire le code source, suivre les mises à jour et réutiliser les briques.
#
# Remarque conformité : video-use (browser-use/video-use) et AutoClip ne sont jamais
# exécutés par le studio. Seules des méthodes ont été adaptées (voir docs/CONFORMITE-IA.md).
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p vendor

clone_or_update() {
  local url="$1" dir="$2"
  if [ -d "vendor/$dir/.git" ]; then
    echo "→ Mise à jour de vendor/$dir"
    git -C "vendor/$dir" fetch --depth 1 origin
    git -C "vendor/$dir" reset --hard FETCH_HEAD
  else
    echo "→ Clone de $url dans vendor/$dir"
    git clone --depth 1 "$url" "vendor/$dir"
  fi
}

clone_or_update https://github.com/zhouxiaoka/autoclip.git autoclip
clone_or_update https://github.com/heygen-com/hyperframes.git hyperframes
clone_or_update https://github.com/remotion-dev/remotion.git remotion
clone_or_update https://github.com/heygen-com/hyperframes-cloudflare-template.git hyperframes-cloudflare-template
# Copyos + agent : 26 patterns d'écriture IA (distillés dans src/worker/humanizer.ts, attributions MIT).
clone_or_update https://github.com/blader/humanizer.git humanizer
# Clipio : 99 directions artistiques (catalogue dans src/shared/opuscar.ts, couche dans runner/lib/opuscar.mjs).
clone_or_update https://github.com/lemomo-ai/lemo-opuscar.git lemo-opuscar

echo
echo "Outils installés dans ./vendor :"
for d in autoclip hyperframes remotion hyperframes-cloudflare-template humanizer lemo-opuscar; do
  printf '  %-34s %s\n' "$d" "$(git -C "vendor/$d" log -1 --format='%h %cd' --date=short 2>/dev/null || echo '?')"
done
echo
echo "Rappel : le rendu tourne sur GitHub Actions (runner/worker.mjs) avec la sandbox Vercel en repli ; les clips sont publiés dans les releases GitHub."
echo "Le moteur de rendu utilise les paquets npm de runner/ (dont remotion, @remotion/bundler et @remotion/renderer)."
