#!/bin/sh
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
source="${LIGHTNING_SOURCE:-$root/../Brainblast-iOS/BrainBlastUI/Sources/BrainblastUI/Components/LightningBolt}"
build="${TMPDIR:-/tmp}/bba-lightning-bake"
mkdir -p "$build"
xcrun swiftc -O -module-name LightningBake \
  "$source/LightningBolt.Clip.swift" \
  "$source/LightningBolt.SeededRandom.swift" \
  "$source/LightningBolt.Generator.swift" \
  "$source/LightningBolt.Generator+Phases.swift" \
  "$source/LightningBolt.Generator+Route.swift" \
  "$source/LightningBolt.Generator+Stroke.swift" \
  "$here/main.swift" -o "$build/lightning-bake"
cd "$root"
"$build/lightning-bake" "${1:-16}" animations/coinLightning.bba.json
npm run --silent bba -- fmt animations/coinLightning.bba.json
