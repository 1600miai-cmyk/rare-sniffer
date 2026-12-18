#!/usr/bin/env bash
# Builds dist/RareSniffer-Setup-<version>.exe from Linux without Wine.
set -euo pipefail
cd "$(dirname "$0")"
V=$(node -p 'require("./package.json").version')
(cd native && GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o bin/rsscan.exe .)
npx electron-builder --win dir --x64
(cd dist/win-unpacked && rm dxcompiler.dll vk_swiftshader.dll vk_swiftshader_icd.json vulkan-1.dll)   # never loaded, see tools/build-installer.mjs
node tools/seticon.mjs "dist/win-unpacked/Rare Sniffer.exe" build/icon.ico "$V"
MK=$(find ~/.cache/electron-builder -path '*linux/makensis' 2>/dev/null | head -1 || true)
if [ -n "$MK" ]; then
  N=$(dirname "$MK")/..; chmod +x "$MK"; MAKENSIS=(env NSISDIR="$N" "$MK")
else
  MAKENSIS=(makensis)   # system NSIS (apt install nsis), used by the GitHub release workflow
fi
"${MAKENSIS[@]}" -V2 -DVERSION="$V" -DSRC="$PWD/dist/win-unpacked" \
  -DICON="$PWD/build/icon.ico" -DOUTFILE="$PWD/dist/RareSniffer-Setup-$V.exe" installer/installer.nsi
ls -la dist/*.exe
