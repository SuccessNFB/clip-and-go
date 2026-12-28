#!/usr/bin/env bash
# Retire le démarrage automatique du moteur local CLIP & GO (LaunchAgent macOS).
set -euo pipefail
LABEL="com.successnfb.clipgo-local-runner"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID="$(id -u)"
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || launchctl bootout "gui/$UID" "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
echo "Démarrage automatique retiré ($LABEL)."
echo "Pour revenir à GitHub Actions : bash scripts/revert-github-actions.sh"
