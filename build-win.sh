#!/usr/bin/env bash
# Builds dist/RareSniffer-Setup-<version>.exe from Linux without Wine.
set -euo pipefail
cd "$(dirname "$0")"
V=$(node -p 'require("./package.json").version')
(cd native && GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o bin/rsscan.exe .)
npx electron-builder --win dir --x64
node tools/seticon.mjs "dist/win-unpacked/Rare Sniffer.exe" build/icon.ico "$V"
N=$(dirname "$(find ~/.cache/electron-builder -path '*linux/makensis' | head -1)")/..
chmod +x "$N/linux/makensis"
NSISDIR="$N" "$N/linux/makensis" -V2 -DVERSION="$V" -DSRC="$PWD/dist/win-unpacked" \
  -DICON="$PWD/build/icon.ico" -DOUTFILE="$PWD/dist/RareSniffer-Setup-$V.exe" installer/installer.nsi
ls -la dist/*.exe
