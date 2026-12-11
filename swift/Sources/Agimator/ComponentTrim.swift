import Foundation

/// Stroke trim windows (spec components §3.1), ported from `web/src/component-trim.ts`. `trim` and `trimEnd`
/// both end a stroke: the end is `trim + (trimEnd − 1)`. `trimStart` starts it, and `trimOffset` slides the
/// whole window along, wrapping past the outline's start.
public enum BBATrim {
  private static func num(_ look: BBALook, _ field: String, _ fallback: Double) -> Double {
    look[field]?.number ?? fallback
  }

  /// `value` wrapped into `[0, 1)`.
  public static func wrapUnit(_ value: Double) -> Double {
    let wrapped = value - value.rounded(.down)
    return wrapped >= 1 ? 0 : wrapped
  }

  /// The stroke's end before any offset: `trim + (trimEnd − 1)`, so a file with only `trim` keeps its exact value.
  public static func trimEndValue(_ look: BBALook) -> Double {
    num(look, "trim", 1) + (num(look, "trimEnd", 1) - 1)
  }

  /// A solid's stroke window (clockwise from 12 o'clock): its start in `[0, 1)` and length in `[0, 1]`.
  public static func solidTrim(_ look: BBALook) -> (start: Double, length: Double) {
    let from = num(look, "trimStart", 0)
    let length = min(1, max(0, trimEndValue(look) - from))
    return (wrapUnit(from + num(look, "trimOffset", 0)), length)
  }

  /// A path's stroke pieces as `[start, end]` fractions of its length; a window wrapped past the end is two pieces.
  public static func pathTrimSegments(_ look: BBALook) -> [(start: Double, end: Double)] {
    let start = max(0, min(1, num(look, "trimStart", 0)))
    let end = max(0, min(1, trimEndValue(look)))
    if end <= start { return [] }
    let offset = num(look, "trimOffset", 0)
    if offset == 0 { return [(start, end)] }
    let length = end - start
    if length >= 1 { return [(0, 1)] }
    let from = wrapUnit(start + offset)
    let to = from + length
    if to <= 1 + 1e-12 { return [(from, min(1, to))] }
    return [(from, 1), (0, to - 1)]
  }
}
