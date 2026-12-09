import Foundation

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
}
