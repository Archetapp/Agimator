/// Right-to-left mirroring of a component's looks (spec components §4.1), ported from the web's
/// `component-direction.ts`.
///
/// Under right-to-left layout every frame is mirrored in its parent, and a part's look is read along the
/// same flipped axis: `translateX` runs toward the left and `anchorX` counts from the right edge. Art stays as
/// authored unless the part sets `mirrorInRTL`: then its path data, gradient, corner radii, a solid's trim
/// window and the sense of `rotate` and `tiltY` reflect too. Text and images never reflect.
library;

import 'component_path.dart';

double _negate(double value) => value == 0 ? 0 : -value;

final Map<String, String> _mirroredPaths = <String, String>{};

/// SVG path data reflected across the vertical center line of [viewBox], in the canonical cubic form of spec §3.9.
String mirrorAgimPathData(String d, List<double> viewBox) {
  if (d.trim().isEmpty) return d;
  final axis = 2 * (viewBox.isNotEmpty ? viewBox[0] : 0.0) + (viewBox.length > 2 ? viewBox[2] : 0.0);
  final key = '$axis|$d';
  final cached = _mirroredPaths[key];
  if (cached != null) return cached;
  double flip(double x) => axis - x;
  final mirrored = serializeAgimCubicSubpaths([
    for (final sub in parseAgimCubicSubpaths(d))
      AgimCubicSubpath(
        flip(sub.startX),
        sub.startY,
        [for (final s in sub.segments) AgimCubicSegment(flip(s.x1), s.y1, flip(s.x2), s.y2, flip(s.x), s.y)],
        sub.closed,
      ),
  ]);
  if (_mirroredPaths.length >= 512) _mirroredPaths.clear();
  _mirroredPaths[key] = mirrored;
  return mirrored;
}

/// One part's look as drawn under right-to-left layout. [type] is the part's type and [mirrorInRTL] its flag.
Map<String, Object> mirrorAgimLook(Map<String, Object> look, String type, bool mirrorInRTL) {
  final out = Map<String, Object>.of(look);
  double value(String field, double fallback) => (look[field] as num?)?.toDouble() ?? fallback;
  if (look['translateX'] is num) out['translateX'] = _negate(value('translateX', 0));
  if (look['anchorX'] is num) out['anchorX'] = 1 - value('anchorX', 0.5);
  if (!mirrorInRTL || type == 'text' || type == 'image') return out;
  if (look['rotate'] is num) out['rotate'] = _negate(value('rotate', 0));
  if (look['tiltY'] is num) out['tiltY'] = _negate(value('tiltY', 0));
  final gradient = look['gradient'];
  if (gradient is List<double> && gradient.length >= 5) {
    out['gradient'] = <double>[gradient[0], 1 - gradient[1], gradient[2], 1 - gradient[3], ...gradient.skip(4)];
  }
  final corners = look['cornerRadius'];
  if (corners is List<double> && corners.length == 4) {
    out['cornerRadius'] = <double>[corners[1], corners[0], corners[3], corners[2]];
  }
  if (type == 'rect' || type == 'ellipse') {
    // The point `s` of the way round clockwise from 12 o'clock reflects to `1 − s`.
    final start = value('trimStart', 0);
    final end = value('trim', 1) + value('trimEnd', 1) - 1;
    out['trimStart'] = 1 - end;
    out['trim'] = 1 - start;
    out['trimEnd'] = 1.0;
    out['trimOffset'] = _negate(value('trimOffset', 0));
  }
  final d = look['d'];
  final viewBox = look['viewBox'];
  if (type == 'path' && d is String && viewBox is List<double>) out['d'] = mirrorAgimPathData(d, viewBox);
  return out;
}

final RegExp _rtlScript = RegExp(r'[\u{0590}-\u{08FF}\u{FB1D}-\u{FDFF}\u{FE70}-\u{FEFF}\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]', unicode: true);
final RegExp _letter = RegExp(r'\p{L}', unicode: true);

/// Whether [text]'s paragraph runs right to left: its first strong character decides (Unicode bidi P2–P3),
/// and text with none (digits, `9:41`, `+5`) takes the layout direction [rtl].
bool agimParagraphIsRtl(String text, bool rtl) {
  for (final rune in text.runes) {
    final char = String.fromCharCode(rune);
    if (_rtlScript.hasMatch(char)) return true;
    if (_letter.hasMatch(char)) return false;
  }
  return rtl;
}
