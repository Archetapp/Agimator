# Agimator v0.1 Release & Distribution Guide

Agimator publishes one-command packages across Web, Apple (SwiftPM), Android (Maven Central), React Native, and Flutter.

## One-Command Installs

### Web / Node / CLI / Studio / MCP
```bash
npm install agimator
npx agimator init --template react   # or web, vue, ios, swiftui, android, react-native, flutter, all
```

### Apple — iOS & macOS (SwiftPM)
Add the repository to `Package.swift`:
```swift
dependencies: [
  .package(url: "https://github.com/Archetapp/Agimator.git", from: "0.1.0")
]
```

### Android — Jetpack Compose (Maven Central)
Add to `build.gradle.kts`:
```kotlin
dependencies {
  implementation("com.agimator:agimator-compose:0.1.0")
  // Optional: Agimator's own generated components and animations (android/samples).
  // Apps that only use their own .agim files leave this out.
  // implementation("com.agimator:agimator-compose-library:0.1.0")
}
```

### React Native & Flutter
- **React Native**: `npm install agimator @agimator/react-native` (or import `"agimator/react-native"`)
- **Flutter**: add `agimator_flutter` from `flutter/` (or pub.dev)

---

## Publishing a Release (`v0.1.0`)

1. Configure repository secrets in GitHub Settings → Secrets and variables → Actions:
   - `NPM_TOKEN` — npm automation token with publish access to `agimator`
   - `MAVEN_CENTRAL_USERNAME` & `MAVEN_CENTRAL_PASSWORD` — Sonatype Central Portal user token
   - `MAVEN_SIGNING_KEY` & `MAVEN_SIGNING_PASSWORD` — ASCII-armored GPG signing key for Maven Central artifacts
2. Run local dry-run checks:
   ```bash
   npm run prepack
   npm pack --dry-run
   swift test
   ```
3. Tag and push to trigger `.github/workflows/release.yml`:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
   SwiftPM consumers resolve `from: "0.1.0"` directly from the GitHub tag & release.
