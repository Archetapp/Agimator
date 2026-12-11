import 'dart:convert';
import 'dart:io';

import 'package:agimator_flutter/agimator.dart';
import 'package:flutter_test/flutter_test.dart';

/// RFC-11 color science against `fixtures/color/color.expected.json`, the
/// reference every runtime ports: conversions, mixColor in each space, the
/// scene3d tone mappers, the ACES 2.0 tonescale and the dither offset.
const double _tolerance = 1e-4;
const double _ditherTolerance = 1e-6;

Map<String, dynamic> _loadFixture() {
  for (final candidate in ['../fixtures/color/color.expected.json', 'fixtures/color/color.expected.json']) {
    final file = File(candidate);
    if (file.existsSync()) return jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
  }
  throw StateError('Could not locate fixtures/color/color.expected.json');
}

List<double> _doubles(Object? raw) => (raw as List).map((v) => (v as num).toDouble()).toList();

void _expectList(List<double> actual, Object? expected, String where, [double tolerance = _tolerance]) {
  final want = _doubles(expected);
  expect(actual.length, want.length, reason: '$where: length');
  for (var i = 0; i < want.length; i += 1) {
    expect((actual[i] - want[i]).abs(), lessThanOrEqualTo(tolerance),
        reason: '$where[$i]: got ${actual[i]}, expected ${want[i]}');
  }
}

void main() {
  final fixture = _loadFixture();

  test('conversions', () {
    final entries = fixture['conversions'] as List;
    expect(entries, isNotEmpty);
    for (var i = 0; i < entries.length; i += 1) {
      final entry = entries[i] as Map<String, dynamic>;
      final srgb = _doubles(entry['srgb']);
      final where = 'conversions[$i] ${entry['srgb']}';
      _expectList(srgb.map(ColorSpaces.srgbToLinear).toList(), entry['linear'], '$where linear');
      final lab = ColorSpaces.srgbToOklab(srgb[0], srgb[1], srgb[2]);
      _expectList(lab, entry['oklab'], '$where oklab');
      _expectList(ColorSpaces.oklabToOklch(lab[0], lab[1], lab[2]), entry['oklch'], '$where oklch');
      final linear = _doubles(entry['linear']);
      _expectList(linear.map(ColorSpaces.linearToSrgb).toList(), entry['srgb'], '$where back to sRGB');
      final ok = _doubles(entry['oklab']);
      _expectList(ColorSpaces.oklabToSrgb(ok[0], ok[1], ok[2]), entry['srgb'], '$where oklab back to sRGB');
    }
  });

  test('mixes', () {
    final entries = fixture['mixes'] as List;
    expect(entries, isNotEmpty);
    for (var i = 0; i < entries.length; i += 1) {
      final entry = entries[i] as Map<String, dynamic>;
      final result = ColorSpaces.mixColor(
        _doubles(entry['from']),
        _doubles(entry['to']),
        (entry['t'] as num).toDouble(),
        entry['space'] as String,
        (entry['hueMode'] as String?) ?? 'shorter',
      );
      _expectList(result, entry['result'], 'mixes[$i] ${entry['space']} t=${entry['t']}');
    }
  });

  test('tone mapping', () {
    final entries = fixture['toneMapping'] as List;
    expect(entries, isNotEmpty);
    for (var i = 0; i < entries.length; i += 1) {
      final entry = entries[i] as Map<String, dynamic>;
      final rgb = _doubles(entry['rgb']);
      final headroom = (entry['headroom'] as num?)?.toDouble() ?? 1;
      for (final mapping in ToneMapping.mappings) {
        _expectList(
          ToneMapping.toneMap(mapping, rgb[0], rgb[1], rgb[2], headroom),
          entry[mapping],
          'toneMapping[$i] $mapping ${entry['rgb']} headroom $headroom',
        );
      }
    }
  });

  test('ACES 2.0 tonescale', () {
    final entries = fixture['tonescale'] as List;
    expect(entries, isNotEmpty);
    for (var i = 0; i < entries.length; i += 1) {
      final entry = entries[i] as Map<String, dynamic>;
      final value = ToneMapping.aces2Tonescale(
        (entry['x'] as num).toDouble(),
        (entry['headroom'] as num?)?.toDouble() ?? 1,
      );
      expect((value - (entry['value'] as num).toDouble()).abs(), lessThanOrEqualTo(_tolerance),
          reason: 'tonescale[$i]: got $value, expected ${entry['value']}');
    }
  });

  test('dither offset', () {
    final entries = fixture['dither'] as List;
    expect(entries, isNotEmpty);
    for (var i = 0; i < entries.length; i += 1) {
      final entry = entries[i] as Map<String, dynamic>;
      final value = ToneMapping.ditherOffset((entry['x'] as num).toDouble(), (entry['y'] as num).toDouble());
      expect((value - (entry['value'] as num).toDouble()).abs(), lessThanOrEqualTo(_ditherTolerance),
          reason: 'dither[$i]: got $value, expected ${entry['value']}');
    }
  });

  test('a color fading to itself stays put, even the longer way', () {
    const color = [0.2, 0.8, 0.4, 1.0];
    for (final space in ColorSpaces.spaces) {
      expect(ColorSpaces.mixColor(color, color, 0.37, space, 'longer'), color);
    }
  });

  test('perceptual mixes return the keys exactly at t = 0 and t = 1', () {
    const from = [0.1, 0.25, 0.95, 1.0];
    const to = [0.98, 0.85, 0.1, 0.5];
    for (final space in ['linearSrgb', 'oklab', 'oklch']) {
      expect(ColorSpaces.mixColor(from, to, 0, space), from);
      expect(ColorSpaces.mixColor(from, to, 1, space), to);
    }
  });
}
