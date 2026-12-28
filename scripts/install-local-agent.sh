#!/usr/bin/env bash
# Installe (ou met à jour) le LaunchAgent macOS du moteur local CLIP & GO.
# Le moteur démarre tout seul à l'ouverture de session et reste en veille ; il redémarre
# automatiquement s'il s'arrête en erreur. Retrait : bash scripts/uninstall-local-agent.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

if [ ! -f "$ROOT/.runner-local.env" ]; then
  echo "Configuration absente : lancez d'abord « bash scripts/setup-local-runner.sh »."
  exit 1
fi

NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "Node.js introuvable."
  exit 1
fi

# PATH utile au runner : node, ffmpeg/ffprobe (runtime Freebuff si présents), gh, outils système.
EXTRA_DIRS=""
add_dir() {
  local d="$1"
  [ -n "$d" ] || return 0
  case ":$EXTRA_DIRS:" in *":$d:"*) return 0 ;; esac
  EXTRA_DIRS="${EXTRA_DIRS:+$EXTRA_DIRS:}$d"
}
FF_BIN="$(command -v ffmpeg || true)"
GH_BIN="$(command -v gh || true)"
add_dir "$(dirname "$NODE_BIN")"
[ -n "$FF_BIN" ] && add_dir "$(dirname "$FF_BIN")"
[ -n "$GH_BIN" ] && add_dir "$(dirname "$GH_BIN")"
for d in /opt/homebrew/bin /usr/local/bin /usr/bin /bin /usr/sbin /sbin; do add_dir "$d"; done
FF_BASE="$HOME/.config/freebuff-desktop/runtimes/ffmpeg"
if [ -d "$FF_BASE" ]; then
  for d in "$FF_BASE"/*/darwin-*; do
    [ -d "$d" ] && add_dir "$d"
  done
fi

LOG_DIR="$ROOT/.runner-local"
mkdir -p "$LOG_DIR"
PLIST_DIR="$HOME/Library/LaunchAgents"
mkdir -p "$PLIST_DIR"
LABEL="com.successnfb.clipgo-local-runner"
PLIST="$PLIST_DIR/$LABEL.plist"
USER_UID="$(id -u)"

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "$NODE_BIN")</string>
    <string>$(xml_escape "$ROOT/runner/local.mjs")</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml_escape "$ROOT")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(xml_escape "$EXTRA_DIRS")</string>
    <key>HOME</key><string>$(xml_escape "$HOME")</string>
    <key>LANG</key><string>fr_FR.UTF-8</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$(xml_escape "$LOG_DIR/runner.log")</string>
  <key>StandardErrorPath</key><string>$(xml_escape "$LOG_DIR/runner.log")</string>
</dict>
</plist>
EOF

if ! plutil -lint "$PLIST" >/dev/null; then
  echo "Plist invalide : $PLIST"
  exit 1
fi

launchctl bootout "gui/$USER_UID/$LABEL" 2>/dev/null || launchctl bootout "gui/$USER_UID" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$USER_UID" "$PLIST"
launchctl kickstart -k "gui/$USER_UID/$LABEL" 2>/dev/null || true

PORT="${LOCAL_RUNNER_PORT:-4389}"
if [ -f "$ROOT/.runner-local.env" ]; then
  FILE_PORT="$(grep -E '^LOCAL_RUNNER_PORT=' "$ROOT/.runner-local.env" | tail -1 | cut -d= -f2- || true)"
  [ -n "$FILE_PORT" ] && PORT="$FILE_PORT"
fi
HEALTH_OK=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 1
done
if [ "$HEALTH_OK" = "1" ]; then
  echo "Moteur local installé et démarré (LaunchAgent $LABEL)."
  echo "Santé : http://127.0.0.1:$PORT/health — journaux : $LOG_DIR/runner.log"
else
  echo "LaunchAgent installé, mais /health ne répond pas sur 127.0.0.1:$PORT."
  echo "Vérifiez le journal : $LOG_DIR/runner.log"
  exit 1
fi
