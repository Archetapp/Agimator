# Agimator React Native Runtime (`@agimator/react-native`)

Conformance-tested 2D & 2.5D animation and interactive component runtime for React Native — powered by the exact same deterministic evaluator verified across Web, Swift (iOS/macOS), and Kotlin (Android).

## Quickstart

```bash
npm install agimator @agimator/react-native
npx agimator codegen-file components/primaryButton.agim --lang react-native --out src/components/PrimaryButton.tsx
```

```tsx
import { PrimaryButton } from "./src/components/PrimaryButton";

export function HeroCta() {
  return (
    <PrimaryButton
      title="GET STARTED"
      role="primary"
      appearance="dark"
      theme={theme}
      onTap={() => console.log("Tapped on iOS & Android!")}
    />
  );
}
```
