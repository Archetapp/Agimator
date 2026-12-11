# Standalone codegen fixtures

`agimator codegen-file` output for one file of each kind (a 2D animation, a component, a 3D scene), written by `npm run bba -- codegen` from `animations/launchPulse.bba.json`, `components/tabSelection.bba.json` and `animations/book.agim`. Don't edit the generated `.swift`, `.kt` and `.ts` files here.

CI compiles each set against its runtime alone, so a wrapper that needs the sample library or a path that only exists in this repo fails the build:

- `swift/`: SwiftPM target `AgimatorStandaloneCheck` (depends on `Agimator` only), tested by `swift/Tests/AgimatorStandaloneTests`.
- `kotlin/`: Gradle module `android/standalone-check` (depends on `:library` only, never `:samples`).
- `ts/`: `npx tsc -p fixtures/standalone/ts`, with `agimator` mapped to `web/src/index.ts`.

`npm run bba -- codegen --check` fails when these are stale.
