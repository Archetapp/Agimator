# agimator_flutter

Flutter and Dart 3 runtime for [Agimator](https://github.com/agimator/agimator) `.bba.json` animations, procedural particle emitters, and interactive UI components.

## Installation

Add `agimator_flutter` as a path (or git) dependency in your app's `pubspec.yaml`:

```yaml
dependencies:
  agimator_flutter:
    path: ../path/to/Agimator/flutter
```

Then fetch dependencies:

```bash
flutter pub get
```

## Usage

### Playing an Animation Timeline

```dart
import 'package:agimator_flutter/agimator.dart';
import 'package:flutter/widgets.dart';

final doc = loadAgimDocument(jsonString);
final theme = parseAgimTheme(themeJsonString);

AgimatorAnimationWidget(
  document: doc,
  timeline: 'main',
  theme: theme,
  width: 240,
  height: 240,
  onCue: (cue) {
    debugPrint('Cue ${cue.emit} at frame ${cue.frame} (value: ${cue.value})');
  },
  onComplete: () => debugPrint('Animation finished'),
);
```

Reduce Motion is handled automatically via `MediaQuery.disableAnimationsOf(context)` according to the document's `reduceMotion` policy (`skip`, `skipToEnd`, or an alternate timeline).

### Rendering an Interactive Component

```dart
import 'package:agimator_flutter/agimator.dart';

AgimatorComponentWidget(
  document: buttonDoc,
  theme: theme,
  props: const {
    'label': 'Continue',
    'kind': 'accent',
    'enabled': true,
  },
  onEvent: (event) {
    if (event == 'tap') {
      // Handle tap
    }
  },
);
```

### Headless Evaluation (Pure Dart)

```dart
final doc = loadAgimDocument(jsonString);
final timeline = prepareTimeline(
  doc,
  'main',
  AgimPrepareOptions(
    params: const {'spread': 30},
    resolveColor: theme.colorResolver(AgimAppearance.light),
  ),
);

final frame = sampleTimeline(timeline, 15.0);
final cues = cuesBetween(timeline, -1.0, timeline.duration);
```

## Conformance Tests

Run the cross-platform conformance suite (verifying SplitMix64 PRNG, expressions, cubics, springs, stacking, strokes, cues, sequences, scene nodes, and particles against `../fixtures/*.bba.json` within `1e-4`):

```bash
cd flutter
flutter test
```
