/// Stroke trim windows (spec components §3.1), ported from `web/src/component-trim.ts`.
///
/// `trim` and `trimEnd` both end a stroke: the end is `trim + (trimEnd − 1)`
/// (either alone is the end; both default to 1). `trimStart` starts it, and
/// `trimOffset` slides the whole window along, wrapping past the outline's start.
class ComponentTrim {
  ComponentTrim._();

  static double _num(Map<String, Object?> look, String field, double fallback) {
    final value = look[field];
    return value is num ? value.toDouble() : fallback;
  }

  /// `value` wrapped into `[0, 1)`.
  static double wrapUnit(double value) {
    final wrapped = value - value.floorToDouble();
    return wrapped >= 1 ? 0.0 : wrapped;
  }

  /// The stroke's end before any offset: `trim + (trimEnd − 1)`, so a file with only `trim` keeps its exact value.
  static double trimEndValue(Map<String, Object?> look) =>
      _num(look, 'trim', 1.0) + (_num(look, 'trimEnd', 1.0) - 1.0);

  /// A solid's stroke window (rects and ellipses, clockwise from 12 o'clock):
  /// where it starts in `[0, 1)` and how much of the way round it runs in `[0, 1]`.
  static ({double start, double length}) solidTrim(Map<String, Object?> look) {
    final from = _num(look, 'trimStart', 0.0);
    final length = (trimEndValue(look) - from).clamp(0.0, 1.0).toDouble();
    return (start: wrapUnit(from + _num(look, 'trimOffset', 0.0)), length: length);
  }

  /// A path's stroke pieces as `[start, end]` fractions of its length. `trimStart` and the end
  /// are clamped to `[0, 1]` first; then `trimOffset` slides the window, and a window running
  /// past the end wraps round to the start as a second piece. Empty when nothing draws.
  static List<(double, double)> pathTrimSegments(Map<String, Object?> look) {
    final start = _num(look, 'trimStart', 0.0).clamp(0.0, 1.0).toDouble();
    final end = trimEndValue(look).clamp(0.0, 1.0).toDouble();
    if (end <= start) return const [];
    final offset = _num(look, 'trimOffset', 0.0);
    if (offset == 0) return [(start, end)];
    final length = end - start;
    if (length >= 1) return const [(0.0, 1.0)];
    final from = wrapUnit(start + offset);
    final to = from + length;
    if (to <= 1 + 1e-12) return [(from, to < 1.0 ? to : 1.0)];
    return [(from, 1.0), (0.0, to - 1)];
  }
}
