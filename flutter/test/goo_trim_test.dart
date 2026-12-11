import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:agimator_flutter/src/component_goo.dart';
import 'package:agimator_flutter/src/component_trim.dart';
import 'package:flutter_test/flutter_test.dart';

/// Trim windows and liquid goo contours (#20), against the fixtures the web reference writes.
Map<String, Object?> _fixture(String path) =>
    jsonDecode(File('../$path').readAsStringSync()) as Map<String, Object?>;

double _area(List<List<double>> loops) {
  bool inside(List<double> loop, double x, double y) {
    var hit = false;
    for (var i = 0, prev = loop.length - 2; i < loop.length; prev = i, i += 2) {
      final xi = loop[i], yi = loop[i + 1], xj = loop[prev], yj = loop[prev + 1];
      if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }

  var total = 0.0;
  for (var index = 0; index < loops.length; index++) {
    final loop = loops[index];
    var sum = 0.0;
    for (var at = 0; at < loop.length; at += 2) {
      final next = (at + 2) % loop.length;
      sum += loop[at] * loop[next + 1] - loop[next] * loop[at + 1];
    }
    var depth = 0;
    for (var other = 0; other < loops.length; other++) {
      if (other != index && inside(loops[other], loop[0], loop[1])) depth++;
    }
    total += (depth.isEven ? 1 : -1) * (sum / 2).abs();
  }
  return total;
}

void main() {
  test('trim windows match fixtures/trim (#20)', () {
    final cases = (_fixture('fixtures/trim/trim.expected.json')['cases'] as List).cast<Map<String, Object?>>();
    expect(cases.length, greaterThanOrEqualTo(12));
    for (final item in cases) {
      final look = (item['look'] as Map).cast<String, Object?>();
      final at = jsonEncode(look);
      final solid = ComponentTrim.solidTrim(look);
      final want = (item['solid'] as Map).cast<String, Object?>();
      expect(solid.start, closeTo((want['start'] as num).toDouble(), 1e-9), reason: at);
      expect(solid.length, closeTo((want['length'] as num).toDouble(), 1e-9), reason: at);
      final pieces = ComponentTrim.pathTrimSegments(look);
      final wantPieces = (item['path'] as List).cast<List>();
      expect(pieces.length, wantPieces.length, reason: at);
      for (var i = 0; i < pieces.length; i++) {
        expect(pieces[i].$1, closeTo((wantPieces[i][0] as num).toDouble(), 1e-9), reason: at);
        expect(pieces[i].$2, closeTo((wantPieces[i][1] as num).toDouble(), 1e-9), reason: at);
      }
    }
  });

  test('trimEnd aliases trim exactly and trimOffset wraps (#20)', () {
    expect(ComponentTrim.trimEndValue({'trim': 0.4}), ComponentTrim.trimEndValue({'trimEnd': 0.4}));
    expect(ComponentTrim.trimEndValue({'trim': 1.15}), 1.15);
    expect(ComponentTrim.pathTrimSegments({'trimStart': -0.25, 'trim': 0.5}), [(0.0, 0.5)]);
    expect(ComponentTrim.wrapUnit(-0.25), 0.75);
    expect(ComponentTrim.pathTrimSegments({'trimStart': 0.6, 'trimEnd': 0.5}), isEmpty);
  });

  test('goo contours match fixtures/goo point for point (#20)', () {
    final cases = (_fixture('fixtures/goo/goo.expected.json')['cases'] as List).cast<Map<String, Object?>>();
    expect(cases.length, greaterThanOrEqualTo(10));
    for (final item in cases) {
      final name = item['name'] as String;
      final shapes = (item['shapes'] as List)
          .map((s) => GooShape.fromJson((s as Map).cast<String, Object?>()))
          .toList();
      final loops = ComponentGoo.contours(shapes, (item['blendRadius'] as num).toDouble());
      final want = (item['loops'] as List).cast<List>();
      expect(loops.length, want.length, reason: '$name: loop count');
      for (var i = 0; i < loops.length; i++) {
        expect(loops[i].length, want[i].length, reason: '$name[$i]: point count');
        for (var j = 0; j < loops[i].length; j++) {
          expect(loops[i][j], closeTo((want[i][j] as num).toDouble(), 1e-4), reason: '$name[$i][$j]');
        }
      }
    }
  });

  test('goo geometry: exact areas, bridging, transforms and vanishing shapes (#20)', () {
    GooShape circle(double cx, double cy, double r, {double tx = 0, double s = 1}) =>
        GooShape(oval: true, frame: [cx - r, cy - r, 2 * r, 2 * r], translateX: tx, scaleX: s, scaleY: s);
    final disk = ComponentGoo.contours([circle(50, 50, 20)], 0);
    expect(disk.length, 1);
    expect((_area(disk) - math.pi * 400).abs() / (math.pi * 400), lessThan(2e-3));
    final pair = [circle(40, 50, 15), circle(75, 50, 15)];
    expect(ComponentGoo.contours(pair, 0).length, 2);
    expect(ComponentGoo.contours(pair, 32).length, 1);
    expect(_area(ComponentGoo.contours(pair, 32)), greaterThan(_area(ComponentGoo.contours(pair, 0))));
    expect(ComponentGoo.field([circle(20, 20, 10, tx: 30)], 0, 50, 20), closeTo(-10, 1e-9));
    expect(ComponentGoo.contours([circle(20, 20, 10, s: 0)], 8), isEmpty);
    expect(ComponentGoo.smoothMin(3, 9, 4), 3);
    expect(ComponentGoo.smoothMin(2, 2, 4), lessThan(2));
  });
}
