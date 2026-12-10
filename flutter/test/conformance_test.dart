import 'dart:convert';
import 'dart:io';

import 'package:agimator_flutter/agimator.dart';
import 'package:flutter_test/flutter_test.dart';

/// Cross-platform Agimator conformance test suite.
///
/// Mirrors `web/test/conformance.test.ts`: loads every `../fixtures/*.bba.json`
/// and `../fixtures/*.expected.json` pair and asserts timeline samples, cues,
/// random sequences, scene nodes, and emitter particles match within `1e-4`.
const double _tolerance = 1e-4;

Directory _resolveFixturesDir() {
  final parent = Directory('../fixtures');
  if (parent.existsSync()) return parent;
  final local = Directory('fixtures');
  if (local.existsSync()) return local;
  throw StateError(
    'Could not locate Agimator fixtures directory (checked ../fixtures and fixtures).',
  );
}

void _expectClose(Object? actual, Object? expected, String where) {
  if (expected is num) {
    expect(actual, isA<num>(), reason: '$where: expected a number');
    final diff = ((actual as num).toDouble() - expected.toDouble()).abs();
    expect(
      diff,
      lessThanOrEqualTo(_tolerance),
      reason: '$where: got $actual, expected $expected (diff $diff)',
    );
    return;
  }
  if (expected is List) {
    expect(actual, isA<List>(), reason: '$where: expected a list');
    final actualList = actual as List;
    expect(
      actualList.length,
      equals(expected.length),
      reason:
          '$where: expected ${expected.length} parts, got ${actualList.length}',
    );
    for (var i = 0; i < expected.length; i += 1) {
      _expectClose(actualList[i], expected[i], '$where[$i]');
    }
    return;
  }
  expect(actual, equals(expected), reason: where);
}

void _expectSameShape(
  AgimShape actual,
  Map<String, dynamic> expected,
  String where,
) {
  expect(actual.type, equals(expected['type']), reason: '$where: type');
  _expectClose(actual.width, expected['width'], '$where: width');
  _expectClose(actual.height, expected['height'], '$where: height');
  _expectClose(
    actual.cornerRadius,
    expected['cornerRadius'],
    '$where: cornerRadius',
  );
  _expectClose(actual.fill, expected['fill'], '$where: fill');
  if (expected.containsKey('widthScale') && expected['widthScale'] != null) {
    _expectClose(
      actual.widthScale,
      expected['widthScale'],
      '$where: widthScale',
    );
  }
}

void main() {
  final fixturesDir = _resolveFixturesDir();
  final fixtureFiles = fixturesDir
      .listSync()
      .whereType<File>()
      .where((file) => file.path.endsWith('.bba.json'))
      .toList()
    ..sort((a, b) => a.path.compareTo(b.path));

  test('discovers conformance fixtures', () {
    expect(fixtureFiles, isNotEmpty);
  });

  for (final file in fixtureFiles) {
    final fileName = file.uri.pathSegments.last;
    test('fixture $fileName', () {
      final doc = loadAgimDocument(file.readAsStringSync());
      final expectedPath =
          file.path.replaceFirst(RegExp(r'\.bba\.json$'), '.expected.json');
      final expected = jsonDecode(File(expectedPath).readAsStringSync())
          as Map<String, dynamic>;

      final expectedTimelines =
          Map<String, dynamic>.from(expected['timelines'] as Map);
      final expectedKeys = expectedTimelines.keys.toList()..sort();
      final docKeys = doc.timelines.keys.toList()..sort();
      expect(expectedKeys, equals(docKeys));

      final params = <String, double>{};
      if (expected['params'] is Map) {
        for (final entry in (expected['params'] as Map).entries) {
          params[entry.key.toString()] = (entry.value as num).toDouble();
        }
      }

      final tokens = <String, List<double>>{};
      if (expected['tokens'] is Map) {
        for (final entry in (expected['tokens'] as Map).entries) {
          tokens[entry.key.toString()] = (entry.value as List)
              .map((v) => (v as num).toDouble())
              .toList(growable: false);
        }
      }

      // 1. Random sequence order conformance
      if (expected['sequences'] is Map) {
        for (final seqEntry in (expected['sequences'] as Map).entries) {
          final seqName = seqEntry.key.toString();
          final picks = (seqEntry.value as List)
              .map((e) => e.toString())
              .toList(growable: false);
          final seed = sequenceSeed(doc, seqName, params);
          int? previous;
          final played = <String>[];
          for (var index = 0; index < picks.length; index += 1) {
            final pick = sequenceTimeline(doc, seqName, seed, index, previous);
            previous = pick;
            played.add(doc.sequences[seqName]!.random[pick]);
          }
          expect(played, equals(picks), reason: '$seqName: pick order');
        }
      }

      // 2. Per-timeline sample, cue, scene node, and particle conformance
      for (final entry in expectedTimelines.entries) {
        final name = entry.key;
        final want = Map<String, dynamic>.from(entry.value as Map);
        final timeline = prepareTimeline(
          doc,
          name,
          AgimPrepareOptions(
            params: params.isEmpty ? null : params,
            resolveColor: (token) {
              final rgba = tokens[token];
              if (rgba == null) {
                fail('no token $token');
              }
              return rgba;
            },
          ),
        );

        // Samples
        final samples = want['samples'] as List<dynamic>? ?? const [];
        for (final rawSample in samples) {
          final sample = Map<String, dynamic>.from(rawSample as Map);
          final sampleFrame = (sample['frame'] as num).toDouble();
          final frame = sampleTimeline(timeline, sampleFrame);
          final values = Map<String, dynamic>.from(sample['values'] as Map);
          for (final kv in values.entries) {
            final dot = kv.key.indexOf('.');
            final target = kv.key.substring(0, dot);
            final prop = kv.key.substring(dot + 1);
            final actual = frame[target]?[prop];
            expect(
              actual,
              isNotNull,
              reason: '$name@$sampleFrame: missing ${kv.key}',
            );
            _expectClose(actual, kv.value, '$name@$sampleFrame ${kv.key}');
          }
        }

        // Cues
        final cues = cuesBetween(timeline, -1.0, timeline.duration);
        final wantCues = want['cues'] as List<dynamic>? ?? const [];
        expect(
          cues.length,
          equals(wantCues.length),
          reason: '$name: cue count',
        );
        for (var i = 0; i < wantCues.length; i += 1) {
          final wantCue = wantCues[i] as List<dynamic>;
          final actualCue = cues[i];
          _expectClose(actualCue.frame, wantCue[0], '$name cue $i frame');
          expect(
            actualCue.emit,
            equals(wantCue[1]),
            reason: '$name cue $i emit',
          );
          if (wantCue.length < 3 || wantCue[2] == null) {
            expect(
              actualCue.value,
              isNull,
              reason: '$name cue $i value should be null',
            );
          } else {
            _expectClose(actualCue.value, wantCue[2], '$name cue $i value');
          }
        }

        // Scene nodes
        final wantNodes = want['nodes'] as List<dynamic>? ?? const [];
        expect(
          timeline.nodes.length,
          equals(wantNodes.length),
          reason: '$name: node count',
        );
        for (var i = 0; i < wantNodes.length; i += 1) {
          final wantNode = Map<String, dynamic>.from(wantNodes[i] as Map);
          final actual = timeline.nodes[i];
          expect(actual.name, equals(wantNode['name']));
          _expectClose(actual.x, wantNode['x'], '$name ${wantNode['name']}.x');
          _expectClose(actual.y, wantNode['y'], '$name ${wantNode['name']}.y');
          _expectSameShape(
            actual.shape,
            Map<String, dynamic>.from(wantNode['shape'] as Map),
            '$name ${wantNode['name']}',
          );
        }

        // Emitter particles
        final wantParticles = want['particles'] as List<dynamic>? ?? const [];
        expect(
          timeline.particles.length,
          equals(wantParticles.length),
          reason: '$name: particle count',
        );
        for (var i = 0; i < wantParticles.length; i += 1) {
          final wantP = Map<String, dynamic>.from(wantParticles[i] as Map);
          final particle = timeline.particles[i];
          final where = '$name ${wantP['emitter']}[${wantP['i']}]';
          expect(particle.emitter, equals(wantP['emitter']));
          expect(particle.index, equals((wantP['i'] as num).toInt()));
          _expectClose(particle.start, wantP['start'], '$where.start');
          _expectClose(particle.life, wantP['life'], '$where.life');
          _expectSameShape(
            particle.shape,
            Map<String, dynamic>.from(wantP['shape'] as Map),
            where,
          );

          final pSamples = wantP['samples'] as List<dynamic>? ?? const [];
          for (final rawPSample in pSamples) {
            final pSample = Map<String, dynamic>.from(rawPSample as Map);
            final pFrame = (pSample['frame'] as num).toDouble();
            final actualVals = sampleParticle(particle, pFrame / timeline.fps);
            final expectedVals = pSample['values'];
            if (expectedVals == null) {
              expect(
                actualVals,
                isNull,
                reason: '$where@$pFrame: should be hidden',
              );
              continue;
            }
            expect(
              actualVals,
              isNotNull,
              reason: '$where@$pFrame: should be alive',
            );
            for (final kv in (expectedVals as Map).entries) {
              _expectClose(
                actualVals![kv.key.toString()],
                kv.value,
                '$where@$pFrame.${kv.key}',
              );
            }
          }
        }

        // Frame-by-frame cue stepping equivalence
        final stepped = <String>[];
        for (var f = -1.0; f < timeline.duration; f += 1.0) {
          final to = f + 1.0 < timeline.duration ? f + 1.0 : timeline.duration;
          stepped.addAll(cuesBetween(timeline, f, to).map((c) => c.emit));
        }
        expect(
          stepped,
          equals(cues.map((c) => c.emit).toList()),
          reason: '$name: stepping frame by frame fires the same cues',
        );
      }
    });
  }
}
