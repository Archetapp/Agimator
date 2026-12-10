import 'dart:io';

import 'package:agimator_flutter/agimator.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('AgimatorComponentWidget renders depthButton and fires tap event', (tester) async {
    final docText = File('../components/depthButton.bba.json').readAsStringSync();
    final themeText = File('../theme/agimator.theme.json').readAsStringSync();
    final doc = loadAgimDocument(docText);
    final theme = parseAgimTheme(themeText);

    final events = <String>[];
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorComponentWidget(
            document: doc,
            props: const {'title': 'CONTINUE'},
            theme: theme,
            appearance: AgimAppearance.light,
            onEvent: events.add,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(AgimatorComponentWidget), findsOneWidget);
    await tester.tap(find.byType(AgimatorComponentWidget));
    await tester.pumpAndSettle();
    expect(events, contains('tap'));
  });

  testWidgets('AgimatorAnimationWidget plays confettiBurst and emits cues', (tester) async {
    final docText = File('../animations/confettiBurst.bba.json').readAsStringSync();
    final themeText = File('../theme/agimator.theme.json').readAsStringSync();
    final doc = loadAgimDocument(docText);
    final theme = parseAgimTheme(themeText);

    var completed = false;
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorAnimationWidget(
            document: doc,
            theme: theme,
            appearance: AgimAppearance.dark,
            width: 320,
            height: 240,
            onComplete: () => completed = true,
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump(const Duration(seconds: 3));

    expect(find.byType(AgimatorAnimationWidget), findsOneWidget);
    expect(completed, isTrue);
  });

  testWidgets('AgimatorComponentWidget resolves and plays declarative tap-to-timeline triggers', (tester) async {
    const raw = '''
    {
      "bba": 0,
      "name": "orbi",
      "fps": 60,
      "component": {
        "width": 200,
        "height": 200,
        "props": { "strength": { "type": "number", "default": 2 } },
        "events": {
          "patHead": { "doc": "Top tapped" },
          "pokeLeft": { "doc": "Left cheek tapped" }
        },
        "parts": {
          "body": { "type": "ellipse", "width": 200, "height": 200, "fill": "token:shared.progress.fill" },
          "zoneHead": { "type": "rect", "width": 120, "height": 50, "alignX": "center", "alignY": "start", "tap": "patHead" },
          "zoneLeft": { "type": "rect", "width": 60, "height": 100, "alignX": "start", "alignY": "center", "tap": "pokeLeft" }
        },
        "states": { "idle": {} },
        "machine": [{ "state": "idle" }],
        "timelines": {
          "celebrate": {
            "duration": 12,
            "tracks": [{ "part": "body", "field": "scale", "keys": [[0, 1.2], [12, 1]] }],
            "cues": [{ "at": 0, "emit": "celebrated" }]
          },
          "twist": {
            "duration": 12,
            "params": { "dir": { "default": 1 } },
            "tracks": [{ "part": "body", "field": "rotate", "keys": [[0, "dir * 0.5"], [12, 0]] }],
            "cues": [{ "at": 0, "emit": "twisted" }]
          },
          "poke": {
            "duration": 12,
            "params": { "tapX": { "default": 0.5 }, "tapY": { "default": 0.5 }, "dir": { "default": 0 } },
            "tracks": [{ "part": "body", "field": "translateX", "keys": [[0, "dir * 20"], [12, 0]] }],
            "cues": [{ "at": 0, "emit": "poked" }]
          }
        },
        "triggers": [
          { "on": "patHead", "play": "celebrate" },
          { "on": "pokeLeft", "play": "twist", "params": { "dir": -1 } },
          { "on": "tap", "play": "poke", "params": { "dir": "(tapX - 0.5) * strength" } }
        ]
      }
    }
    ''';

    final doc = loadAgimDocument(raw);
    final comp = doc.component!;
    expect(comp.hasRootTapTrigger, isTrue);

    final resolved = resolveAgimComponentTrigger(
      comp,
      'tap',
      const {'strength': 2.0},
      'idle',
      60,
      width: 200,
      height: 200,
      tap: const AgimTapLocation(x: 0.75, y: 0.25),
    );
    expect(resolved, isNotNull);
    expect(resolved!.timeline, equals('poke'));
    expect(resolved.params['tapX'], closeTo(0.75, 1e-9));
    expect(resolved.params['tapY'], closeTo(0.25, 1e-9));
    expect(resolved.params['dir'], closeTo(0.5, 1e-9));

    final events = <String>[];
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorComponentWidget(
            document: doc,
            reduceMotion: true,
            onEvent: events.add,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final topLeft = tester.getTopLeft(find.byType(AgimatorComponentWidget));
    // Tap zoneHead (center top)
    await tester.tapAt(topLeft + const Offset(100, 20));
    await tester.pumpAndSettle();
    // Tap zoneLeft (left middle)
    await tester.tapAt(topLeft + const Offset(20, 100));
    await tester.pumpAndSettle();
    // Tap root (bottom right, outside part zones)
    await tester.tapAt(topLeft + const Offset(150, 150));
    await tester.pumpAndSettle();

    expect(events, equals(['patHead', 'celebrated', 'pokeLeft', 'twisted', 'tap', 'poked']));
  });
}
