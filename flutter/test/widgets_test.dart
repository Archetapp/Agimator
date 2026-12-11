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

  testWidgets('Wave contours (#13), hover pointer bindings (#14), and state-bound timelines/blends (#15) work in Flutter', (tester) async {
    final doc = loadAgimDocument('''
    {
      "bba": 0,
      "name": "orbiFlutter",
      "fps": 60,
      "component": {
        "width": 160,
        "height": 160,
        "events": { "pokeRight": {} },
        "parts": {
          "bodyCloud": {
            "type": "path",
            "wave": {
              "lobes": 7,
              "baseRadius": 50.8,
              "amplitude": 6.4,
              "phase": 0,
              "secondaryLobes": 5,
              "secondaryAmplitude": 2.4,
              "secondaryPhase": 0
            },
            "fill": "token:shared.button.primaryBackground"
          },
          "eyeGaze": {
            "type": "ellipse",
            "width": 30,
            "height": 30,
            "fill": "token:shared.text.primary"
          }
        },
        "states": {
          "idle": { "timeline": "breathe", "blendIn": "token:motion.release" }
        },
        "machine": [{ "state": "idle" }],
        "timelines": {
          "breathe": {
            "duration": 180,
            "loop": true,
            "tracks": [
              { "part": "bodyCloud", "field": "wave.phase", "keys": [[0, 0, "linear"], [180, 6.2832]] }
            ]
          },
          "twist": {
            "duration": 24,
            "blendIn": 100,
            "blendOut": 200,
            "params": { "dir": { "default": 1 } },
            "tracks": [{ "part": "bodyCloud", "field": "rotate", "keys": [[0, 0], [12, "0.5 * dir"], [24, 0]] }]
          }
        },
        "triggers": [
          { "on": "pokeRight", "play": "twist", "params": { "dir": 1 }, "blendIn": 120, "blendOut": 220, "then": "resumeStateTimeline" }
        ],
        "bindings": [
          { "part": "eyeGaze", "field": "translateX", "expr": "(pointerX - 0.5) * 32", "when": { "hovered": true }, "spring": "token:motion.fieldFocus" },
          { "part": "eyeGaze", "field": "translateY", "expr": "(pointerY - 0.5) * 26", "when": { "hovered": true }, "spring": "token:motion.fieldFocus" }
        ]
      }
    }
    ''');
    final comp = doc.component!;

    // #13 Wave contour path synthesis
    final d0 = agimWavePathData(
      lobes: 7, baseRadius: 50.8, amplitude: 6.4, phase: 0,
      secondaryLobes: 5, secondaryAmplitude: 2.4, secondaryPhase: 0,
      centerX: 59.6, centerY: 59.6,
    );
    final d1 = agimWavePathData(
      lobes: 7, baseRadius: 50.8, amplitude: 6.4, phase: 1.57,
      secondaryLobes: 5, secondaryAmplitude: 2.4, secondaryPhase: -1.57,
      centerX: 59.6, centerY: 59.6,
    );
    expect(d0.startsWith('M') && d0.contains(' C') && d0.endsWith(' Z'), isTrue);
    expect(d0, isNot(equals(d1)));

    // #14 Reactive pointer bindings evaluation
    final baseLooks = <String, Map<String, Object>>{
      'eyeGaze': {'translateX': 0.0, 'translateY': 0.0},
    };
    final hoveredLooks = evaluateAgimComponentBindings(
      comp, baseLooks, const {}, const {'hovered': true}, 'idle', 60,
      size: const Size(160, 160),
      pointer: const AgimPointerLocation(x: 1.0, y: 0.0),
    );
    expect(hoveredLooks['eyeGaze']!['translateX'], closeTo(16.0, 1e-6));
    expect(hoveredLooks['eyeGaze']!['translateY'], closeTo(-13.0, 1e-6));

    // #15 State timeline & trigger blendIn/blendOut/then
    final st = resolveAgimStateTimeline(comp, const {}, 'idle');
    expect(st?.timeline, equals('breathe'));
    expect(st?.blendIn, equals('token:motion.release'));
    final trig = resolveAgimComponentTrigger(comp, 'pokeRight', const {}, 'idle', 60, width: 160, height: 160);
    expect(trig?.timeline, equals('twist'));
    expect(trig?.blendIn, equals(120));
    expect(trig?.blendOut, equals(220));
    expect(trig?.then, equals('resumeStateTimeline'));

    // Widget renders wave contour & bindings cleanly
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorComponentWidget(document: doc, reduceMotion: true),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(AgimatorComponentWidget), findsOneWidget);
  });

  testWidgets('Animatable SVG path morphing (#17) matches cross-platform parity in Flutter',
      (WidgetTester tester) async {
    const pill =
        'M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z';
    const happy = 'M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z';
    const sleepy = 'M 4 11 C 7 20 21 20 24 11 C 20 15 8 15 4 11 Z';

    // Exact byte-for-byte cross-platform parity with Web/TS, Swift, and Android/Kotlin
    expect(interpolateAgimPathData(pill, happy, 0.0), equals(pill));
    expect(interpolateAgimPathData(pill, happy, 1.0), equals(happy));
    expect(
      interpolateAgimPathData(pill, happy, 0.5),
      equals(
        'M14 6.125 C18.125 6.125 21.75 9.25 22.5 15.5 C21.5 18.5 18 20 14 20 C10 20 6.5 18.5 5.5 15.5 C6.25 9.25 9.875 6.125 14 6.125 Z',
      ),
    );
    expect(
      interpolateAgimPathData(pill, sleepy, 0.5),
      equals(
        'M14 8 C18 8 21.5 9.5 22.5 12.5 C21.75 18.75 18.125 21.875 14 21.875 C9.875 21.875 6.25 18.75 5.5 12.5 C6.5 9.5 10 8 14 8 Z',
      ),
    );
    expect(
      interpolateAgimPathData(happy, sleepy, 0.5),
      equals('M4 14 C7.5 11.5 20.5 11.5 24 14 C20.5 16.5 7.5 16.5 4 14 Z'),
    );

    final doc = loadAgimDocument('''
    {
      "bba": 0,
      "name": "morphEyeFlutter",
      "fps": 60,
      "component": {
        "width": 28,
        "height": 28,
        "props": {
          "mood": { "type": "enum", "values": ["idle", "happy", "sleepy"], "default": "idle" }
        },
        "parts": {
          "leftEye": {
            "type": "path",
            "viewBox": [0, 0, 28, 28],
            "d": "$pill",
            "fill": "token:shared.surfaces.page"
          }
        },
        "states": {
          "idle": {},
          "happy": { "leftEye.d": "$happy" },
          "sleepy": { "leftEye.d": "$sleepy" }
        },
        "machine": [
          { "when": { "mood": "happy" }, "state": "happy" },
          { "when": { "mood": "sleepy" }, "state": "sleepy" },
          { "state": "idle" }
        ],
        "transitions": [
          { "from": "*", "to": "*", "duration": 12, "easing": "linear" }
        ],
        "timelines": {
          "wink": {
            "duration": 24,
            "tracks": [
              {
                "part": "leftEye",
                "field": "d",
                "keys": [
                  [0, "$pill", "linear"],
                  [12, "$happy", "linear"],
                  [24, "$sleepy"]
                ]
              }
            ]
          }
        }
      }
    }
    ''');

    // Render idle -> happy transition & pump mid-frame cleanly
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorComponentWidget(
            document: doc,
            props: const {'mood': 'idle'},
            reduceMotion: false,
          ),
        ),
      ),
    );
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorComponentWidget(
            document: doc,
            props: const {'mood': 'happy'},
            reduceMotion: false,
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pumpAndSettle();
    expect(find.byType(AgimatorComponentWidget), findsOneWidget);
  });
}
