#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
app_path="$PWD/PulseTrend.app"

if [ "$(uname -s)" != "Darwin" ] || [ ! -d "$app_path/Contents/MacOS" ]; then
  printf '%s\n' 'Run this helper on a Mac, beside the extracted PulseTrend app.'
  exit 1
fi

printf '%s\n' 'Prepare this unsigned PulseTrend app for use on your Mac?' 
printf '%s\n' 'This adds a local ad-hoc signature and clears quarantine on this app only.'
printf '%s\n' 'It does not provide Apple notarization, change system-wide security, install anything, or change your saved data.'
printf '%s\n' 'Use this only for the PulseTrend app you exported yourself.'
read -r -p 'Type YES to continue, or press Return to cancel: ' answer
if [ "$answer" != 'YES' ]; then
  printf '%s\n' 'Cancelled; nothing was changed.'
  exit 0
fi

/usr/bin/xattr -dr com.apple.quarantine "$app_path" 2>/dev/null || true
/usr/bin/codesign --force --deep --sign - "$app_path"
/usr/bin/codesign --verify --deep --strict "$app_path"
printf '\n%s\n' 'Ready. Move PulseTrend to your Applications folder, then open it.'
read -r -p 'Press Return to close this window.' _
