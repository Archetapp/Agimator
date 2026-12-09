#!/bin/sh
# Writes fixtures/corners/uikit-reference.json from UIKit itself (Mac Catalyst), then formats it.
set -e
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
SDK="$(xcrun --show-sdk-path --sdk macosx)"
OUT="$(mktemp -d)"
swiftc -O -target "$(uname -m)-apple-ios17.0-macabi" -sdk "$SDK" -F "$SDK/System/iOSSupport/System/Library/Frameworks" \
  -o "$OUT/uikit-reference" "$ROOT/tools/generators/corners/uikit-reference.swift"
"$OUT/uikit-reference" "$ROOT/fixtures/corners/corners.expected.json" > "$OUT/raw.json"
node -e '
const fs = require("fs");
const round = (value) => (typeof value === "number" ? +value.toFixed(6) : value);
const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const lines = doc.cases.map((item) => "    " + JSON.stringify({ size: item.size, radius: item.radius, outline: item.outline.map((segment) => segment.map(round)) }));
fs.writeFileSync(process.argv[2], "{\n  \"doc\": " + JSON.stringify(doc.doc) + ",\n  \"cases\": [\n" + lines.join(",\n") + "\n  ]\n}\n");
' "$OUT/raw.json" "$ROOT/fixtures/corners/uikit-reference.json"
rm -rf "$OUT"
