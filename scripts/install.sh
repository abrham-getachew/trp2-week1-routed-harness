#!/usr/bin/env sh
# Installs the pinned Pi version and the router plugin for local use (Linux/macOS):  sh scripts/install.sh
set -e
REPO="$(cd "$(dirname "$0")/.." && pwd)"
npm install -g @earendil-works/pi-coding-agent@1.5.2
mkdir -p "$HOME/.pi/agent/extensions/router"
cp "$REPO/router/index.ts" "$HOME/.pi/agent/extensions/router/index.ts"
cp "$REPO/POLICY.md" "$HOME/.pi/agent/router-POLICY.md"
echo "Installed. Start Pi with:  pi --provider router --model auto   (keys: GEMINI_API_KEY, OPENROUTER_API_KEY)"
