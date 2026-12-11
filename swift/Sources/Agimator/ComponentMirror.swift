import Foundation

/// Which way a component's horizontal axis runs (spec components §4.1): from its left edge, or from its
/// right edge as Arabic and Hebrew lay out. `BBAComponentView` follows its `effectiveUserInterfaceLayoutDirection`
/// unless `preferredLayoutDirection` is set.
public enum BBALayoutDirection: String, Sendable, Equatable, Hashable {
  case leftToRight = "ltr"
  case rightToLeft = "rtl"
}

/// Right-to-left mirroring of a component's looks (spec components §4.1), a port of `web/src/component-direction.ts`.
///
/// Under RTL the layout mirrors every frame in its parent, and a part's look is read along the same flipped
/// axis: `translateX` runs toward the left and `anchorX` counts from the right edge. Drawings stay as authored
/// unless the part sets `mirrorInRTL`: then its own art is reflected too (path data, gradient, corner radii,
/// a solid's trim window, and the sense of `rotate` and `tiltY`). Runtimes mirror the look they are about
/// to draw, after state, transition, timeline and binding looks are combined.
public enum BBAMirror {
  private static func negate(_ value: Double) -> Double { value == 0 ? 0 : -value }

  nonisolated(unsafe) private static var pathCache: [String: String] = [:]
  private static let pathCacheLock = NSLock()

  /// SVG path data reflected across the vertical center line of `viewBox`, in the canonical cubic form of spec §3.9.
  public static func pathData(_ d: String, viewBox: [Double]) -> String {
    if d.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return d }
    let axis = 2 * (viewBox.first ?? 0) + (viewBox.count > 2 ? viewBox[2] : 0)
    let key = "\(axis)|\(d)"
    pathCacheLock.lock()
    let cached = pathCache[key]
    pathCacheLock.unlock()
    if let cached { return cached }
    func flip(_ x: Double) -> Double { axis - x }
    let mirrored = BBAPathData.serialize(
      BBAPathData.parseCubicSubpaths(d).map { sub in
        BBAPathData.CubicSubpath(
          startX: flip(sub.startX), startY: sub.startY,
          segments: sub.segments.map { seg in
            BBAPathData.CubicSegment(
              x1: flip(seg.x1), y1: seg.y1, x2: flip(seg.x2), y2: seg.y2, x: flip(seg.x), y: seg.y)
          },
          closed: sub.closed)
      })
    pathCacheLock.lock()
    if pathCache.count >= 512 { pathCache.removeAll(keepingCapacity: true) }
    pathCache[key] = mirrored
    pathCacheLock.unlock()
    return mirrored
  }

  /// One part's look as drawn under RTL: positions read from the right, and its art reflected when it sets `mirrorInRTL`.
  public static func look(_ look: BBALook, kind: BBAComponent.Part.Kind) -> BBALook {
    var out = look
    if let x = look["translateX"]?.number { out["translateX"] = .number(negate(x)) }
    if let anchor = look["anchorX"]?.number { out["anchorX"] = .number(1 - anchor) }
    guard look["mirrorInRTL"]?.number == 1 else { return out }
    if let rotate = look["rotate"]?.number { out["rotate"] = .number(negate(rotate)) }
    if let tilt = look["tiltY"]?.number { out["tiltY"] = .number(negate(tilt)) }
    if let gradient = look["gradient"]?.vector, gradient.count >= 5 {
      var flipped = gradient
      flipped[1] = 1 - gradient[1]
      flipped[3] = 1 - gradient[3]
      out["gradient"] = .vector(flipped)
    }
    if let corners = look["cornerRadius"]?.vector, corners.count == 4 {
      out["cornerRadius"] = .vector([corners[1], corners[0], corners[3], corners[2]])
    }
    if kind.isSolid {
      // The outline is symmetric about its vertical axis, so the point `s` of the way round clockwise from
      // 12 o'clock reflects to `1 − s`: the window [start, end] becomes [1 − end, 1 − start], sliding the other way.
      let start = look["trimStart"]?.number ?? 0
      let end = (look["trim"]?.number ?? 1) + (look["trimEnd"]?.number ?? 1) - 1
      out["trimStart"] = .number(1 - end)
      out["trim"] = .number(1 - start)
      out["trimEnd"] = .number(1)
      out["trimOffset"] = .number(negate(look["trimOffset"]?.number ?? 0))
    }
    if kind == .path, let d = look["d"]?.text, let viewBox = look["viewBox"]?.vector {
      out["d"] = .text(pathData(d, viewBox: viewBox))
    }
    return out
  }

  /// Every part's look as drawn under RTL (see `look(_:kind:)`).
  public static func looks(_ looks: [String: BBALook], component: BBAComponent) -> [String: BBALook] {
    var out: [String: BBALook] = [:]
    out.reserveCapacity(looks.count)
    for (name, look) in looks {
      let kind = component.partIndex[name].map { component.parts[$0].kind } ?? .group
      out[name] = Self.look(look, kind: kind)
    }
    return out
  }
}
