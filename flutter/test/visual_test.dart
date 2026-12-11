import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:agimator_flutter/agimator.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

/// Visual regression (fixtures/visual/cases.json): every case renders the component alone on a
/// clear background at the suite's scale, colors from its palette. Each render is (a) checked against
/// Flutter's own golden in fixtures/visual/flutter/ (`flutter test --update-goldens` rewrites them) and
/// (b) compared with the web runtime's golden in fixtures/visual/web/ for cross-runtime parity, with the
/// metric of `tools/bba/visual.ts` `compareImages` and its `PARITY` thresholds.
const _threshold = 24;
const _parityDiffering = 0.03;
const _parityCoverage = 0.97;
const _parityMean = 6.0;

class _Rgba {
  final int width;
  final int height;
  final Uint8List data;
  _Rgba(this.width, this.height, this.data);
}

class _Diff {
  final bool sameSize;
  final double differing;
  final double mean;
  final double coverage;
  _Diff(this.sameSize, this.differing, this.mean, this.coverage);
  @override
  String toString() =>
      'sameSize=$sameSize differing=${differing.toStringAsFixed(4)} mean=${mean.toStringAsFixed(3)} coverage=${coverage.toStringAsFixed(4)}';
}

_Diff _compare(_Rgba a, _Rgba b) {
  final width = math.max(a.width, b.width);
  final height = math.max(a.height, b.height);
  var differing = 0;
  var total = 0.0;
  var union = 0;
  var intersection = 0;
  List<double> pixel(_Rgba image, int x, int y) {
    if (x >= image.width || y >= image.height) return const [0, 0, 0, 0];
    final o = (y * image.width + x) * 4;
    final alpha = image.data[o + 3].toDouble();
    return [image.data[o] * alpha / 255, image.data[o + 1] * alpha / 255, image.data[o + 2] * alpha / 255, alpha];
  }

  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      final p = pixel(a, x, y);
      final q = pixel(b, x, y);
      var diff = 0.0;
      for (var c = 0; c < 4; c++) {
        diff = math.max(diff, (p[c] - q[c]).abs());
      }
      total += diff;
      final inA = p[3] >= 128;
      final inB = q[3] >= 128;
      if (inA || inB) union++;
      if (inA && inB) intersection++;
      if (diff > _threshold) differing++;
    }
  }
  final count = math.max(1, width * height);
  return _Diff(a.width == b.width && a.height == b.height, differing / count, total / count,
      union == 0 ? 1.0 : intersection / union);
}

Future<_Rgba> _decodePng(Uint8List bytes) async {
  final codec = await ui.instantiateImageCodec(bytes);
  final frame = await codec.getNextFrame();
  final data = await frame.image.toByteData(format: ui.ImageByteFormat.rawStraightRgba);
  return _Rgba(frame.image.width, frame.image.height, data!.buffer.asUint8List());
}

void main() {
  final suite = jsonDecode(File('../fixtures/visual/cases.json').readAsStringSync()) as Map<String, Object?>;
  final scale = (suite['scale'] as num).toDouble();
  final palette = (suite['colors'] as Map).map(
    (key, value) => MapEntry(key as String, (value as List).map((v) => (v as num).toDouble()).toList()),
  );
  final cases = (suite['cases'] as List).cast<Map<String, Object?>>();
  final parity = <String, String>{};
  final renders = <String, _Rgba>{};

  for (final item in cases) {
    final name = item['name'] as String;
    testWidgets('visual: $name matches its Flutter golden and the web golden', (tester) async {
      tester.view.devicePixelRatio = scale;
      tester.view.physicalSize = Size(800 * scale, 600 * scale);
      addTearDown(tester.view.reset);
      final doc = loadAgimDocument(File('../${item['doc']}').readAsStringSync());
      final key = GlobalKey();
      final props = (item['props'] as Map?)?.cast<String, Object?>() ?? const <String, Object?>{};
      final params = (item['params'] as Map?)?.map((k, v) => MapEntry(k as String, (v as num).toDouble())) ??
          const <String, double>{};
      await tester.pumpWidget(
        Directionality(
          // An rtl case reads its direction from the ambient Directionality, as an app's would (spec §2.2).
          textDirection: item['direction'] == 'rtl' ? TextDirection.rtl : TextDirection.ltr,
          child: Align(
            alignment: Alignment.topLeft,
            child: RepaintBoundary(
              key: key,
              child: AgimatorComponentWidget(
                document: doc,
                props: props,
                resolveColor: (token) => palette[token] ?? const [1.0, 0.0, 1.0, 1.0],
                reduceMotion: true,
                state: item['state'] as String?,
                timeline: item['timeline'] as String?,
                timelineFrame: (item['frame'] as num?)?.toDouble() ?? 0,
                timelineParams: params,
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump();

      final rendered = await tester.runAsync(() async {
        final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        final image = await boundary.toImage(pixelRatio: scale);
        final data = await image.toByteData(format: ui.ImageByteFormat.rawStraightRgba);
        final flutter = _Rgba(image.width, image.height, data!.buffer.asUint8List());
        final web = await _decodePng(File('../fixtures/visual/web/$name.png').readAsBytesSync());
        renders[name] = flutter;
        return (image: image, diff: _compare(flutter, web));
      });
      final diff = rendered!.diff;
      await expectLater(rendered.image, matchesGoldenFile('../../fixtures/visual/flutter/$name.png'));
      parity[name] = diff.toString();
      // ignore: avoid_print
      print('parity $name: $diff');
      expect(diff.sameSize, isTrue, reason: '$name: $diff');
      expect(diff.differing, lessThanOrEqualTo(_parityDiffering), reason: '$name: $diff');
      expect(diff.coverage, greaterThanOrEqualTo(_parityCoverage), reason: '$name: $diff');
      expect(diff.mean, lessThanOrEqualTo(_parityMean), reason: '$name: $diff');
    });
  }

  testWidgets('visual: the parity metric rejects a mismatched render (negative control)', (tester) async {
    final apart = renders['goo-apart'];
    final merged = renders['goo-merged'];
    expect(apart, isNotNull, reason: 'runs after the goo cases');
    expect(merged, isNotNull);
    final web = await tester.runAsync(() => _decodePng(File('../fixtures/visual/web/goo-merged.png').readAsBytesSync()));
    final wrong = _compare(apart!, web!);
    expect(wrong.differing > _parityDiffering || wrong.coverage < _parityCoverage, isTrue, reason: '$wrong');
    final right = _compare(merged!, web);
    expect(right.differing, lessThanOrEqualTo(_parityDiffering), reason: '$right');
  });
}
