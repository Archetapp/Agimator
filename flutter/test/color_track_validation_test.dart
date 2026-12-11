import 'package:agimator_flutter/agimator.dart';
import 'package:flutter_test/flutter_test.dart';

/// RFC-11 track validation: `colorSpace` and `hueMode` are checked the way
/// `web/src/load.ts` and `web/src/prepare.ts` check them.
List<AgimIssue> _issues(String track) {
  final doc = loadAgimDocument('''
{
  "bba": 0,
  "name": "check",
  "fps": 60,
  "targets": { "box": {} },
  "timelines": { "main": { "duration": 10, "tracks": [$track] } }
}
''');
  return tryPrepareTimeline(
    doc,
    'main',
    AgimPrepareOptions(resolveColor: (_) => const [0.1, 0.25, 0.95, 1.0]),
  ).issues;
}

void main() {
  const colorKeys = '"keys": [[0, "token:brand.blue"], [10, "token:brand.yellow"]]';

  test('a valid oklch track with hueMode has no issues', () {
    expect(_issues('{ "target": "box", "prop": "backgroundColor", "colorSpace": "oklch", "hueMode": "longer", $colorKeys }'), isEmpty);
  });

  test('an unknown colorSpace is an issue', () {
    final issues = _issues('{ "target": "box", "prop": "backgroundColor", "colorSpace": "hsl", $colorKeys }');
    expect(issues.map((i) => i.path), contains('timelines.main.tracks[0].colorSpace'));
  });

  test('an unknown hueMode is an issue', () {
    final issues = _issues('{ "target": "box", "prop": "backgroundColor", "colorSpace": "oklch", "hueMode": "clockwise", $colorKeys }');
    expect(issues.single.path, 'timelines.main.tracks[0].hueMode');
    expect(issues.single.message, 'Must be "shorter" or "longer"');
  });

  test('hueMode without colorSpace oklch is an issue', () {
    final issues = _issues('{ "target": "box", "prop": "backgroundColor", "colorSpace": "oklab", "hueMode": "longer", $colorKeys }');
    expect(issues.single.message, 'hueMode only applies to colorSpace "oklch"');
  });

  test('colorSpace on a number track is an issue', () {
    final issues = _issues('{ "target": "box", "prop": "opacity", "colorSpace": "oklab", "keys": [[0, 0], [10, 1]] }');
    expect(issues.single.path, 'timelines.main.tracks[0].colorSpace');
    expect(issues.single.message, contains("isn't a color"));
  });
}
