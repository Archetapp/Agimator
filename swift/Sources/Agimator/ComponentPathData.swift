import Foundation
import os

/// A path part's drawing (spec §3.1): SVG path data in absolute moves, lines,
/// cubic curves and closes, in view box units. Quadratic curves and arcs
/// become cubics, so every runtime draws the same outline.
public struct BBAPathData: Equatable, Sendable {
  public enum Command: Equatable, Sendable {
    case move(Double, Double)
    case line(Double, Double)
    case cubic(Double, Double, Double, Double, Double, Double)
    case close
  }

  public var commands: [Command]

  /// Parses SVG path data (`M L H V C S Q T A Z`, absolute and relative). Stops at the first malformed command, as SVG does.
  public init(_ source: String) {
    var reader = Reader(Array(source.utf8))
    var commands: [Command] = []
    var current = (x: 0.0, y: 0.0)
    var start = (x: 0.0, y: 0.0)
    var lastControl: (x: Double, y: Double)?
    var lastQuad: (x: Double, y: Double)?
    var command: UInt8 = 0
    parsing: while true {
      reader.skipSeparators()
      guard let next = reader.peek() else { break }
      if Reader.isCommand(next) {
        command = next
        reader.index += 1
      } else if command == 0 {
        break parsing
      }
      let relative = command >= UInt8(ascii: "a")
      let base = relative ? current : (x: 0.0, y: 0.0)
      let letter = relative ? command - 32 : command
      var control: (x: Double, y: Double)?
      var quad: (x: Double, y: Double)?
      switch letter {
      case UInt8(ascii: "Z"):
        commands.append(.close)
        current = start
        command = 0
      case UInt8(ascii: "M"), UInt8(ascii: "L"):
        guard let values = reader.numbers(2) else { break parsing }
        current = (base.x + values[0], base.y + values[1])
        if letter == UInt8(ascii: "M") {
          commands.append(.move(current.x, current.y))
          start = current
          command = relative ? UInt8(ascii: "l") : UInt8(ascii: "L")
        } else {
          commands.append(.line(current.x, current.y))
        }
      case UInt8(ascii: "H"):
        guard let values = reader.numbers(1) else { break parsing }
        current.x = (relative ? current.x : 0) + values[0]
        commands.append(.line(current.x, current.y))
      case UInt8(ascii: "V"):
        guard let values = reader.numbers(1) else { break parsing }
        current.y = (relative ? current.y : 0) + values[0]
        commands.append(.line(current.x, current.y))
      case UInt8(ascii: "C"), UInt8(ascii: "S"):
        let smooth = letter == UInt8(ascii: "S")
        guard let values = reader.numbers(smooth ? 4 : 6) else { break parsing }
        let first =
          smooth
          ? lastControl.map { (2 * current.x - $0.x, 2 * current.y - $0.y) } ?? current
          : (base.x + values[0], base.y + values[1])
        let offset = smooth ? 0 : 2
        let second = (x: base.x + values[offset], y: base.y + values[offset + 1])
        let end = (x: base.x + values[offset + 2], y: base.y + values[offset + 3])
        commands.append(.cubic(first.0, first.1, second.x, second.y, end.x, end.y))
        control = second
        current = end
      case UInt8(ascii: "Q"), UInt8(ascii: "T"):
        let smooth = letter == UInt8(ascii: "T")
        guard let values = reader.numbers(smooth ? 2 : 4) else { break parsing }
        let point =
          smooth
          ? lastQuad.map { (x: 2 * current.x - $0.x, y: 2 * current.y - $0.y) } ?? current
          : (x: base.x + values[0], y: base.y + values[1])
        let offset = smooth ? 0 : 2
        let end = (x: base.x + values[offset], y: base.y + values[offset + 1])
        commands.append(
          .cubic(
            current.x + 2 / 3 * (point.x - current.x), current.y + 2 / 3 * (point.y - current.y),
            end.x + 2 / 3 * (point.x - end.x), end.y + 2 / 3 * (point.y - end.y), end.x, end.y))
        quad = point
        current = end
      case UInt8(ascii: "A"):
        guard let values = reader.arc() else { break parsing }
        let end = (x: base.x + values[5], y: base.y + values[6])
        commands += Self.arc(
          from: current, to: end, radii: (values[0], values[1]), rotation: values[2],
          large: values[3] != 0, sweep: values[4] != 0)
        current = end
      default:
        break parsing
      }
      lastControl = control
      lastQuad = quad
    }
    self.commands = commands
  }

  public init(_ commands: [Command]) {
    self.commands = commands
  }

  /// Maps view box units into a `width` × `height` box, fitted inside and centered (`xMidYMid meet`): `(scale, tx, ty)`.
  public static func fit(viewBox: [Double], width: Double, height: Double) -> (
    scale: Double, tx: Double, ty: Double
  ) {
    guard viewBox.count == 4, viewBox[2] > 0, viewBox[3] > 0 else { return (1, 0, 0) }
    let scale = min(width / viewBox[2], height / viewBox[3])
    return (
      scale, (width - viewBox[2] * scale) / 2 - viewBox[0] * scale,
      (height - viewBox[3] * scale) / 2 - viewBox[1] * scale
    )
  }

  /// An SVG elliptical arc as cubic curves (SVG 1.1 appendix F.6).
  static func arc(
    from: (x: Double, y: Double), to: (x: Double, y: Double), radii: (Double, Double),
    rotation: Double, large: Bool, sweep: Bool
  ) -> [Command] {
    var rx = abs(radii.0)
    var ry = abs(radii.1)
    if rx < 1e-9 || ry < 1e-9 || (from.x == to.x && from.y == to.y) { return [.line(to.x, to.y)] }
    let phi = rotation * Double.pi / 180
    let (cosPhi, sinPhi) = (cos(phi), sin(phi))
    let dx = (from.x - to.x) / 2
    let dy = (from.y - to.y) / 2
    let x1 = cosPhi * dx + sinPhi * dy
    let y1 = -sinPhi * dx + cosPhi * dy
    let lambda = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry)
    if lambda > 1 {
      rx *= lambda.squareRoot()
      ry *= lambda.squareRoot()
    }
    let numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
    let denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1
    let root = (max(0, numerator) / denominator).squareRoot() * (large == sweep ? -1 : 1)
    let cx1 = root * rx * y1 / ry
    let cy1 = -root * ry * x1 / rx
    let cx = cosPhi * cx1 - sinPhi * cy1 + (from.x + to.x) / 2
    let cy = sinPhi * cx1 + cosPhi * cy1 + (from.y + to.y) / 2
    func angle(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double {
      atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    }
    let start = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry)
    var delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry)
    if !sweep && delta > 0 { delta -= 2 * Double.pi }
    if sweep && delta < 0 { delta += 2 * Double.pi }
    let segments = max(1, Int((abs(delta) / (Double.pi / 2)).rounded(.up)))
    let step = delta / Double(segments)
    let handle = 4 / 3 * tan(step / 4)
    func point(_ theta: Double) -> (Double, Double) {
      (
        cx + rx * cos(theta) * cosPhi - ry * sin(theta) * sinPhi,
        cy + rx * cos(theta) * sinPhi + ry * sin(theta) * cosPhi
      )
    }
    func tangent(_ theta: Double) -> (Double, Double) {
      (
        -rx * sin(theta) * cosPhi - ry * cos(theta) * sinPhi,
        -rx * sin(theta) * sinPhi + ry * cos(theta) * cosPhi
      )
    }
    return (0..<segments).map { index in
      let a = start + Double(index) * step
      let b = a + step
      let (p0, d0, p1, d1) = (point(a), tangent(a), point(b), tangent(b))
      let end = index == segments - 1 ? (to.x, to.y) : p1
      return .cubic(
        p0.0 + handle * d0.0, p0.1 + handle * d0.1, p1.0 - handle * d1.0, p1.1 - handle * d1.1,
        end.0, end.1)
    }
  }

  private struct Reader {
    let bytes: [UInt8]
    var index = 0

    init(_ bytes: [UInt8]) { self.bytes = bytes }

    static func isCommand(_ byte: UInt8) -> Bool {
      "MmLlHhVvCcSsQqTtAaZz".utf8.contains(byte)
    }

    func peek() -> UInt8? { index < bytes.count ? bytes[index] : nil }

    mutating func skipSeparators() {
      while let byte = peek(), byte == 32 || byte == 9 || byte == 10 || byte == 13 || byte == 44 {
        index += 1
      }
    }

    mutating func number() -> Double? {
      skipSeparators()
      let begin = index
      if let sign = peek(), sign == 43 || sign == 45 { index += 1 }
      var digits = false
      var dot = false
      while let byte = peek() {
        if byte >= 48 && byte <= 57 {
          digits = true
        } else if byte == 46 && !dot {
          dot = true
        } else {
          break
        }
        index += 1
      }
      if digits, let e = peek(), e == 101 || e == 69 {
        let mark = index
        index += 1
        if let sign = peek(), sign == 43 || sign == 45 { index += 1 }
        var exponent = false
        while let byte = peek(), byte >= 48 && byte <= 57 {
          exponent = true
          index += 1
        }
        if !exponent { index = mark }
      }
      guard digits else {
        index = begin
        return nil
      }
      return Double(String(decoding: bytes[begin..<index], as: UTF8.self))
    }

    mutating func numbers(_ count: Int) -> [Double]? {
      var values: [Double] = []
      for _ in 0..<count {
        guard let value = number() else { return nil }
        values.append(value)
      }
      return values
    }

    /// An arc's seven numbers; its two flags may be written without separators, as in `a1 1 0 01 2 2`.
    mutating func arc() -> [Double]? {
      guard var values = numbers(3) else { return nil }
      for _ in 0..<2 {
        skipSeparators()
        guard let flag = peek(), flag == 48 || flag == 49 else { return nil }
        values.append(flag == 49 ? 1 : 0)
        index += 1
      }
      guard let end = numbers(2) else { return nil }
      return values + end
    }
  }

  // MARK: - Animatable SVG Path Morphing (spec §3.9)

  /// One absolute cubic Bézier segment from the previous point to `(x, y)`.
  public struct CubicSegment: Equatable, Sendable {
    public var x1: Double
    public var y1: Double
    public var x2: Double
    public var y2: Double
    public var x: Double
    public var y: Double
  }

  /// One normalized subpath consisting solely of cubic Bézier segments.
  public struct CubicSubpath: Equatable, Sendable {
    public var startX: Double
    public var startY: Double
    public var segments: [CubicSegment]
    public var closed: Bool
  }

  /// Parses an SVG path `d` string into normalized absolute cubic Bézier subpaths.
  public static func parseCubicSubpaths(_ source: String) -> [CubicSubpath] {
    let parsed = BBAPathData(source)
    var subpaths: [CubicSubpath] = []
    var cx = 0.0
    var cy = 0.0
    var sx = 0.0
    var sy = 0.0

    func ensureSubpath() {
      if subpaths.isEmpty {
        subpaths.append(CubicSubpath(startX: cx, startY: cy, segments: [], closed: false))
      }
    }

    func lineToCubic(_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double) -> CubicSegment {
      CubicSegment(
        x1: x0 + (x1 - x0) / 3.0, y1: y0 + (y1 - y0) / 3.0,
        x2: x0 + 2.0 * (x1 - x0) / 3.0, y2: y0 + 2.0 * (y1 - y0) / 3.0,
        x: x1, y: y1)
    }

    for command in parsed.commands {
      switch command {
      case .move(let x, let y):
        subpaths.append(CubicSubpath(startX: x, startY: y, segments: [], closed: false))
        sx = x
        sy = y
        cx = x
        cy = y
      case .line(let x, let y):
        ensureSubpath()
        subpaths[subpaths.count - 1].segments.append(lineToCubic(cx, cy, x, y))
        cx = x
        cy = y
      case .cubic(let x1, let y1, let x2, let y2, let x, let y):
        ensureSubpath()
        subpaths[subpaths.count - 1].segments.append(
          CubicSegment(x1: x1, y1: y1, x2: x2, y2: y2, x: x, y: y))
        cx = x
        cy = y
      case .close:
        if !subpaths.isEmpty {
          if hypot(cx - sx, cy - sy) > 1e-6 {
            subpaths[subpaths.count - 1].segments.append(lineToCubic(cx, cy, sx, sy))
          }
          subpaths[subpaths.count - 1].closed = true
        }
        cx = sx
        cy = sy
      }
    }

    for i in subpaths.indices where subpaths[i].segments.isEmpty {
      let x = subpaths[i].startX
      let y = subpaths[i].startY
      subpaths[i].segments.append(CubicSegment(x1: x, y1: y, x2: x, y2: y, x: x, y: y))
    }
    return subpaths
  }

  private static func segmentStart(_ sub: CubicSubpath, _ index: Int) -> (Double, Double) {
    if index == 0 { return (sub.startX, sub.startY) }
    let prev = sub.segments[index - 1]
    return (prev.x, prev.y)
  }

  private static func controlPolygonLength(_ x0: Double, _ y0: Double, _ seg: CubicSegment)
    -> Double
  {
    hypot(seg.x1 - x0, seg.y1 - y0)
      + hypot(seg.x2 - seg.x1, seg.y2 - seg.y1)
      + hypot(seg.x - seg.x2, seg.y - seg.y2)
  }

  private static func splitCubicHalf(_ x0: Double, _ y0: Double, _ seg: CubicSegment) -> (
    CubicSegment, CubicSegment
  ) {
    let x01 = (x0 + seg.x1) * 0.5
    let y01 = (y0 + seg.y1) * 0.5
    let x12 = (seg.x1 + seg.x2) * 0.5
    let y12 = (seg.y1 + seg.y2) * 0.5
    let x23 = (seg.x2 + seg.x) * 0.5
    let y23 = (seg.y2 + seg.y) * 0.5
    let x012 = (x01 + x12) * 0.5
    let y012 = (y01 + y12) * 0.5
    let x123 = (x12 + x23) * 0.5
    let y123 = (y12 + y23) * 0.5
    let mx = (x012 + x123) * 0.5
    let my = (y012 + y123) * 0.5
    return (
      CubicSegment(x1: x01, y1: y01, x2: x012, y2: y012, x: mx, y: my),
      CubicSegment(x1: x123, y1: y123, x2: x23, y2: y23, x: seg.x, y: seg.y)
    )
  }

  private static func subdivide(_ sub: CubicSubpath, to targetCount: Int) -> CubicSubpath {
    guard sub.segments.count < targetCount else { return sub }
    var segments = sub.segments
    while segments.count < targetCount {
      var bestIdx = 0
      var bestLen = -1.0
      var px = sub.startX
      var py = sub.startY
      for i in segments.indices {
        let seg = segments[i]
        let len = controlPolygonLength(px, py, seg)
        if len > bestLen + 1e-9 {
          bestLen = len
          bestIdx = i
        }
        px = seg.x
        py = seg.y
      }
      let (sx, sy) = bestIdx == 0 ? (sub.startX, sub.startY) : (segments[bestIdx - 1].x, segments[bestIdx - 1].y)
      let (left, right) = splitCubicHalf(sx, sy, segments[bestIdx])
      segments.replaceSubrange(bestIdx...bestIdx, with: [left, right])
    }
    return CubicSubpath(startX: sub.startX, startY: sub.startY, segments: segments, closed: sub.closed)
  }

  private static func reverseClosed(_ sub: CubicSubpath) -> CubicSubpath {
    let n = sub.segments.count
    var reversed: [CubicSegment] = []
    reversed.reserveCapacity(n)
    for i in 0..<n {
      let srcIdx = n - 1 - i
      let seg = sub.segments[srcIdx]
      let (prevX, prevY) = segmentStart(sub, srcIdx)
      reversed.append(CubicSegment(x1: seg.x2, y1: seg.y2, x2: seg.x1, y2: seg.y1, x: prevX, y: prevY))
    }
    let last = sub.segments[n - 1]
    return CubicSubpath(startX: last.x, startY: last.y, segments: reversed, closed: sub.closed)
  }

  private static func rotateClosed(_ sub: CubicSubpath, shift: Int) -> CubicSubpath {
    let n = sub.segments.count
    let r = ((shift % n) + n) % n
    if r == 0 { return sub }
    let (sx, sy) = segmentStart(sub, r)
    var rotated: [CubicSegment] = []
    rotated.reserveCapacity(n)
    for i in 0..<n {
      rotated.append(sub.segments[(r + i) % n])
    }
    return CubicSubpath(startX: sx, startY: sy, segments: rotated, closed: sub.closed)
  }

  private static func alignmentCost(_ a: CubicSubpath, _ b: CubicSubpath) -> Double {
    var cost = 0.0
    for i in a.segments.indices {
      let sa = a.segments[i]
      let sb = b.segments[i]
      let dx1 = sa.x1 - sb.x1
      let dy1 = sa.y1 - sb.y1
      let dx2 = sa.x2 - sb.x2
      let dy2 = sa.y2 - sb.y2
      let dx = sa.x - sb.x
      let dy = sa.y - sb.y
      cost += dx1 * dx1 + dy1 * dy1 + dx2 * dx2 + dy2 * dy2 + dx * dx + dy * dy
    }
    return cost
  }

  private static func alignClosed(_ a: CubicSubpath, _ b: CubicSubpath) -> CubicSubpath {
    let n = a.segments.count
    var best = b
    var bestCost = alignmentCost(a, b)
    for shift in 1..<n {
      let candidate = rotateClosed(b, shift: shift)
      let cost = alignmentCost(a, candidate)
      if cost < bestCost - 1e-9 {
        bestCost = cost
        best = candidate
      }
    }
    let rev = reverseClosed(b)
    for shift in 0..<n {
      let candidate = rotateClosed(rev, shift: shift)
      let cost = alignmentCost(a, candidate)
      if cost < bestCost - 1e-9 {
        bestCost = cost
        best = candidate
      }
    }
    return best
  }

  private static func collapsedSubpath(for reference: CubicSubpath) -> CubicSubpath {
    var minX = reference.startX
    var maxX = reference.startX
    var minY = reference.startY
    var maxY = reference.startY
    for seg in reference.segments {
      if seg.x < minX { minX = seg.x }
      if seg.x > maxX { maxX = seg.x }
      if seg.y < minY { minY = seg.y }
      if seg.y > maxY { maxY = seg.y }
    }
    let cx = (minX + maxX) * 0.5
    let cy = (minY + maxY) * 0.5
    return CubicSubpath(
      startX: cx, startY: cy,
      segments: [CubicSegment(x1: cx, y1: cy, x2: cx, y2: cy, x: cx, y: cy)],
      closed: reference.closed)
  }

  private static func formatNumber(_ value: Double) -> String {
    let scaled = floor(value * 10000.0 + 0.5)
    if scaled == 0 { return "0" }
    let negative = scaled < 0
    let mag = abs(scaled)
    if mag < 1e15 {
      let total = Int64(mag)
      let whole = total / 10000
      var frac = Int(total % 10000)
      if frac == 0 {
        return negative ? "-\(whole)" : "\(whole)"
      }
      var digits = 4
      while frac % 10 == 0 {
        frac /= 10
        digits -= 1
      }
      var fracStr = String(frac)
      if fracStr.count < digits {
        fracStr = String(repeating: "0", count: digits - fracStr.count) + fracStr
      }
      return negative ? "-\(whole).\(fracStr)" : "\(whole).\(fracStr)"
    }
    let normalized = scaled / 10000.0
    var s = String(format: "%.4f", normalized)
    while s.last == "0" { s.removeLast() }
    if s.last == "." { s.removeLast() }
    return s == "-0" ? "0" : s
  }

  /// Serializes normalized cubic subpaths back to a canonical SVG path `d` string.
  public static func serialize(_ subpaths: [CubicSubpath]) -> String {
    subpaths.map { sub in
      var out = "M\(formatNumber(sub.startX)) \(formatNumber(sub.startY))"
      for seg in sub.segments {
        out +=
          " C\(formatNumber(seg.x1)) \(formatNumber(seg.y1)) \(formatNumber(seg.x2)) \(formatNumber(seg.y2)) \(formatNumber(seg.x)) \(formatNumber(seg.y))"
      }
      if sub.closed { out += " Z" }
      return out
    }.joined(separator: " ")
  }

  private struct MorphPairKey: Hashable, Sendable {
    let from: String
    let to: String
  }

  private static let morphPairCache = OSAllocatedUnfairLock<[MorphPairKey: [(CubicSubpath, CubicSubpath)]]>(
    initialState: [:])

  private static func alignedPairs(_ fromD: String, _ toD: String) -> [(CubicSubpath, CubicSubpath)]? {
    let key = MorphPairKey(from: fromD, to: toD)
    if let cached = morphPairCache.withLock({ $0[key] }) {
      return cached
    }
    let rawFrom = parseCubicSubpaths(fromD)
    let rawTo = parseCubicSubpaths(toD)
    guard !rawFrom.isEmpty, !rawTo.isEmpty else { return nil }
    let count = max(rawFrom.count, rawTo.count)
    var pairs: [(CubicSubpath, CubicSubpath)] = []
    pairs.reserveCapacity(count)
    for i in 0..<count {
      let aRaw = i < rawFrom.count ? rawFrom[i] : collapsedSubpath(for: rawTo[i])
      let bRaw = i < rawTo.count ? rawTo[i] : collapsedSubpath(for: rawFrom[i])
      let segCount = max(aRaw.segments.count, bRaw.segments.count)
      let a = subdivide(aRaw, to: segCount)
      var b = subdivide(bRaw, to: segCount)
      if a.closed && b.closed {
        b = alignClosed(a, b)
      }
      pairs.append((a, b))
    }
    let aligned = pairs
    morphPairCache.withLock { cache in
      if cache.count >= 64 { cache.removeAll(keepingCapacity: true) }
      cache[key] = aligned
    }
    return aligned
  }

  /// Smoothly morphs between two SVG path `d` strings at normalized `progress` (matching `web/src/component-path.ts`).
  public static func interpolate(_ fromD: String, _ toD: String, progress: Double) -> String {
    if fromD == toD { return toD }
    if progress == 0 { return fromD }
    if progress == 1 { return toD }
    if fromD.isEmpty || toD.isEmpty { return progress < 0.5 ? fromD : toD }

    guard let pairs = alignedPairs(fromD, toD) else { return progress < 0.5 ? fromD : toD }

    var out: [CubicSubpath] = []
    out.reserveCapacity(pairs.count)
    for (a, b) in pairs {
      let segCount = a.segments.count
      var segments: [CubicSegment] = []
      segments.reserveCapacity(segCount)
      for j in 0..<segCount {
        let sa = a.segments[j]
        let sb = b.segments[j]
        segments.append(
          CubicSegment(
            x1: sa.x1 + (sb.x1 - sa.x1) * progress,
            y1: sa.y1 + (sb.y1 - sa.y1) * progress,
            x2: sa.x2 + (sb.x2 - sa.x2) * progress,
            y2: sa.y2 + (sb.y2 - sa.y2) * progress,
            x: sa.x + (sb.x - sa.x) * progress,
            y: sa.y + (sb.y - sa.y) * progress))
      }
      out.append(
        CubicSubpath(
          startX: a.startX + (b.startX - a.startX) * progress,
          startY: a.startY + (b.startY - a.startY) * progress,
          segments: segments,
          closed: a.closed || b.closed))
    }
    return serialize(out)
  }
}
