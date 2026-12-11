import 'dart:convert';
import 'dart:io';

import 'package:agimator_flutter/agimator.dart';
import 'package:flutter_test/flutter_test.dart';

/// RFC-11 component transitions against `fixtures/components/colorFade`:
/// fills, strokes and a translucent fill mixed in oklch (one the longer way
/// round) and oklab, sampled through the widget's own transition lookup and
/// look blending. Only the fields that change are checked, within 1e-4.
const double _tolerance = 1e-4;

String _fixturePath(String name) {
  for (final dir in ['../fixtures/components', 'fixtures/components']) {
    final file = File('$dir/$name');
    if (file.existsSync()) return file.path;
  }
  throw StateError('Could not locate fixtures/components/$name');
}

void main() {
  final doc = loadAgimDocument(File(_fixturePath('colorFade.bba.json')).readAsStringSync());
  final expected = jsonDecode(File(_fixturePath('colorFade.expected.json')).readAsStringSync()) as Map<String, dynamic>;
  final tokens = (expected['tokens'] as Map<String, dynamic>).map(
    (key, value) => MapEntry(key, (value as List).map((v) => (v as num).toDouble()).toList()),
  );
  List<double> resolveColor(String token) {
    final color = tokens[token];
    if (color == null) throw StateError('No token $token in the fixture');
    return List<double>.of(color);
  }

  final component = doc.component!;

  /// Splits fixture settings into props (declared on the component) and inputs.
  (Map<String, Object?>, Map<String, bool>) split(Map<String, dynamic> settings) {
    final props = <String, Object?>{};
    final inputs = <String, bool>{};
    settings.forEach((key, value) {
      if (component.props.containsKey(key)) {
        props[key] = value is num ? value.toDouble() : value;
      } else {
        inputs[key] = value == true;
      }
    });
    return (props, inputs);
  }

  final transitions = expected['transitions'] as List;
  test('the fixture has transitions to check', () => expect(transitions, isNotEmpty));

  for (var i = 0; i < transitions.length; i += 1) {
    final entry = transitions[i] as Map<String, dynamic>;
    final base = (entry['props'] as Map<String, dynamic>?) ?? const {};
    final (fromProps, fromInputs) = split({...base, ...entry['from'] as Map<String, dynamic>});
    final (toProps, toInputs) = split({...base, ...entry['to'] as Map<String, dynamic>});
    test('transition ${entry['from']} → ${entry['to']}', () {
      for (final sample in entry['samples'] as List) {
        final frame = ((sample as Map<String, dynamic>)['frame'] as num).toDouble();
        final result = sampleAgimComponentTransition(
          component,
          fromProps: fromProps,
          toProps: toProps,
          fromInputs: fromInputs,
          toInputs: toInputs,
          frame: frame,
          fps: doc.fps,
          resolveColor: resolveColor,
        );
        final states = entry['states'] as List;
        expect(result.fromState, states[0]);
        expect(result.toState, states[1]);
        expect((result.frames - (entry['frames'] as num)).abs(), lessThanOrEqualTo(_tolerance));
        final looks = sample['looks'] as Map<String, dynamic>;
        looks.forEach((part, fields) {
          (fields as Map<String, dynamic>).forEach((field, want) {
            final where = 'transitions[$i] frame $frame $part.$field';
            final got = result.looks[part]?[field];
            expect(got, isA<List<double>>(), reason: '$where: missing');
            final actual = got as List<double>;
            final wanted = (want as List).map((v) => (v as num).toDouble()).toList();
            expect(actual.length, wanted.length, reason: where);
            for (var c = 0; c < wanted.length; c += 1) {
              expect((actual[c] - wanted[c]).abs(), lessThanOrEqualTo(_tolerance),
                  reason: '$where[$c]: got $actual, expected $wanted');
            }
          });
        });
      }
    });
  }

  test('a color that does not change stays put during a perceptual transition', () {
    // idle → loud changes only card.fill; the stroke and bar keep their colors.
    final result = sampleAgimComponentTransition(
      component,
      fromProps: const {},
      toProps: const {'loud': true},
      frame: 5,
      fps: doc.fps,
      resolveColor: resolveColor,
    );
    expect(result.looks['card']!['stroke'], tokens['shared.status.info']);
    expect(result.looks['bar']!['fill'], tokens['shared.text.primary']);
  });

  test('without a colorSpace a transition still mixes in plain sRGB', () {
    final plain = loadAgimDocument(
      File(_fixturePath('colorFade.bba.json'))
          .readAsStringSync()
          .replaceAll(', "colorSpace": "oklch", "hueMode": "longer"', '')
          .replaceAll(', "colorSpace": "oklch"', '')
          .replaceAll(', "colorSpace": "oklab"', ''),
    );
    final result = sampleAgimComponentTransition(
      plain.component!,
      fromProps: const {},
      toProps: const {'loud': true},
      frame: 5,
      fps: plain.fps,
      resolveColor: resolveColor,
    );
    final from = tokens['shared.status.info']!;
    final to = tokens['shared.status.warning']!;
    final fill = result.looks['card']!['fill'] as List<double>;
    // Linear easing at frame 5 of 10: halfway, channel by channel.
    for (var c = 0; c < 4; c += 1) {
      expect(fill[c], closeTo(from[c] + (to[c] - from[c]) * 0.5, 1e-9));
    }
  });
}
