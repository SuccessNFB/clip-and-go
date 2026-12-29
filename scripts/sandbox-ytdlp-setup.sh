#!/usr/bin/env bash
# Installe dans la sandbox un yt-dlp récent (yt-dlp-ejs) avec le provider de PO tokens
# bgutil : les liens YouTube se téléchargent sans cookies depuis le cloud.
# Idempotent : le marqueur n'est posé que si yt-dlp ET le provider bgutil sont prêts.
set -u
ROOT="${HOME:-/home/ubuntu}"
[ -f "$ROOT/YTDLP_SETUP_OK" ] && exit 0
mkdir -p "$ROOT"

# 1. yt-dlp récent + runtime JS deno (indispensable au déchiffrement nsig).
if ! uv tool install --force --python 3.12 "yt-dlp[default]" --with "bgutil-ytdlp-pot-provider==2.0.2"; then
  uv tool install --force --python 3.12 "yt-dlp[default]" || exit 1
fi
if [ ! -x "$ROOT/.deno/bin/deno" ]; then
  curl -fsSL https://deno.land/install.sh | sh -s -- -y || true
fi

# 2. Provider bgutil (génère les PO tokens exigés par YouTube).
bgutil_ok=0
rm -rf "$ROOT/bgutil-ytdlp-pot-provider"
if git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git "$ROOT/bgutil-ytdlp-pot-provider"; then
  if [ -d "$ROOT/bgutil-ytdlp-pot-provider/server" ]; then
    if (cd "$ROOT/bgutil-ytdlp-pot-provider/server" && npm ci --no-audit --no-fund && npx tsc); then
      bgutil_ok=1
    fi
  fi
fi

# Marqueur seulement si tout est prêt : sinon la prochaine sandbox réessaie l'installation.
if [ "$bgutil_ok" = "1" ]; then
  touch "$ROOT/YTDLP_SETUP_OK"
  exit 0
fi
echo "bgutil-ytdlp-pot-provider: installation incomplète, nouvel essai au prochain lancement" >&2
exit 0
