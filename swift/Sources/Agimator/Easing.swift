import Foundation

/// An easing string that could not be read.
public struct BBAEasingError: Error, Sendable, Equatable {
  public let message: String
}

/// An easing curve for one keyframe segment. Matches `web/src/easing.ts`.
public enum BBAEasing: Sendable, Equatable {
  case linear
  case hold
  case cubic(Double, Double, Double, Double)
  case spring(damping: Double, velocity: Double)
  case springResponse(response: Double, dampingFraction: Double)
  case springBounce(duration: Double, bounce: Double, velocity: Double)
  case steps(count: Int, jumpStart: Bool)

  static let named: [String: BBAEasing] = [
    "ease": .cubic(0.25, 0.1, 0.25, 1),
    "easeIn": .cubic(0.42, 0, 1, 1),
    "easeOut": .cubic(0, 0, 0.58, 1),
    "easeInOut": .cubic(0.42, 0, 0.58, 1),
    "quadIn": .cubic(1.0 / 3, 0, 2.0 / 3, 1.0 / 3),
    "quadOut": .cubic(1.0 / 3, 2.0 / 3, 2.0 / 3, 1),
  ]

  /// Reads an easing string such as `easeOut`, `cubic(.55,0,.9,.6)` or `spring(0.68, 0.4)`.
  public init(parsing source: String?) throws {
    guard let source, source != "linear" else {
      self = .linear
      return
    }
    if source == "hold" {
      self = .hold
      return
    }
    if let named = Self.named[source] {
      self = named
      return
    }
    let compact = source.filter { !$0.isWhitespace }
    guard let open = compact.firstIndex(of: "("), compact.hasSuffix(")") else {
      throw BBAEasingError(message: "Unknown easing \"\(source)\"")
    }
    let name = String(compact[..<open])
    let body = compact[compact.index(after: open)..<compact.index(before: compact.endIndex)]
    if name == "steps" {
      let rawParts = body.isEmpty ? [] : body.split(separator: ",", omittingEmptySubsequences: false).map { String($0) }
      guard rawParts.count == 1 || rawParts.count == 2 else {
        throw Self.countError(source, "1 or 2", rawParts.count)
      }
      guard let countDouble = Double(rawParts[0]), countDouble.isFinite, countDouble >= 1, floor(countDouble) == countDouble else {
        throw BBAEasingError(message: "\"\(source)\": step count must be a positive integer")
      }
      var jumpStart = false
      if rawParts.count == 2 {
        let pos = rawParts[1].trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        if pos == "start" {
          jumpStart = true
        } else if pos != "end" {
          throw BBAEasingError(message: "\"\(source)\": step position must be \"start\" or \"end\"")
        }
      }
      self = .steps(count: Int(countDouble), jumpStart: jumpStart)
      return
    }
    let args: [Double] =
      try body.isEmpty
      ? []
      : body.split(separator: ",", omittingEmptySubsequences: false).map { part in
        let text =
          (part.hasPrefix(".") || part.hasPrefix("-."))
          ? part.replacingOccurrences(of: ".", with: "0.", options: [], range: part.range(of: "."))
          : String(part)
        guard !part.isEmpty, let value = Double(text), value.isFinite else {
          throw BBAEasingError(message: "\"\(source)\" has a bad argument \"\(part)\"")
        }
        return value
      }
    switch name {
    case "cubic":
      guard args.count == 4 else { throw Self.countError(source, "4", args.count) }
      guard (0...1).contains(args[0]), (0...1).contains(args[2]) else {
        throw BBAEasingError(message: "\"\(source)\": x1 and x2 must be between 0 and 1")
      }
      self = .cubic(args[0], args[1], args[2], args[3])
    case "spring":
      guard args.count == 1 || args.count == 2 else {
        throw Self.countError(source, "1 or 2", args.count)
      }
      guard args[0] > 0 else {
        throw BBAEasingError(message: "\"\(source)\": damping must be above 0")
      }
      self = .spring(damping: args[0], velocity: args.count > 1 ? args[1] : 0)
    case "springResponse":
      guard args.count == 2 else { throw Self.countError(source, "2", args.count) }
      guard args[0] > 0, args[1] > 0 else {
        throw BBAEasingError(message: "\"\(source)\": response and dampingFraction must be above 0")
      }
      self = .springResponse(response: args[0], dampingFraction: args[1])
    case "springBounce":
      guard args.count == 2 || args.count == 3 else {
        throw Self.countError(source, "2 or 3", args.count)
      }
      guard args[0] > 0 else {
        throw BBAEasingError(message: "\"\(source)\": duration must be above 0")
      }
      guard args[1] >= -1, args[1] < 1 else {
        throw BBAEasingError(message: "\"\(source)\": bounce must be in [-1, 1)")
      }
      self = .springBounce(duration: args[0], bounce: args[1], velocity: args.count > 2 ? args[2] : 0)
    default:
      throw BBAEasingError(message: "Unknown easing \"\(name)\"")
    }
  }

  private static func countError(_ source: String, _ allowed: String, _ count: Int)
    -> BBAEasingError
  {
    BBAEasingError(message: "\"\(source)\" needs \(allowed) argument(s), got \(count)")
  }

  /// True for `hold`, which keeps the segment's start value.
  public var isHold: Bool { self == .hold }

  /// Maps linear progress `p` (0 to 1) to eased progress, given the segment's length in seconds.
  public func progress(_ p: Double, segmentSeconds: Double) -> Double {
    switch self {
    case .linear: return p
    case .hold: return 0
    case .cubic(let x1, let y1, let x2, let y2):
      if p <= 0 { return 0 }
      if p >= 1 { return 1 }
      return Self.solveCubic(p, x1, y1, x2, y2)
    case .spring(let damping, let velocity):
      if p <= 0 { return 0 }
      if p >= 1 || segmentSeconds <= 0 { return 1 }
      let zeta = Swift.min(Swift.max(damping, 0.001), 0.999)
      let omega = 4.6 / (zeta * segmentSeconds)
      let omegaD = omega * (1 - zeta * zeta).squareRoot()
      let t = p * segmentSeconds
      let envelope = exp(-zeta * omega * t)
      return 1 - envelope
        * (cos(omegaD * t) + ((zeta * omega - velocity) / omegaD) * sin(omegaD * t))
    case .springResponse(let response, let zeta):
      if p <= 0 { return 0 }
      if p >= 1 { return 1 }
      return Self.solveSpring(response: response, zeta: zeta, velocity: 0, t: p * segmentSeconds)
    case .springBounce(let duration, let bounce, let velocity):
      if p <= 0 { return 0 }
      if p >= 1 { return 1 }
      return Self.solveSpring(response: duration, zeta: 1 - bounce, velocity: velocity, t: p * segmentSeconds)
    case .steps(let count, let jumpStart):
      if p <= 0 { return 0 }
      if p >= 1 { return 1 }
      let bucket = floor(p * Double(count))
      return jumpStart ? Swift.min(1, (bucket + 1) / Double(count)) : bucket / Double(count)
    }
  }

  private static func solveSpring(response: Double, zeta: Double, velocity: Double, t: Double) -> Double {
    let omega = 2 * Double.pi / response
    if zeta < 1 {
      let omegaD = omega * (1 - zeta * zeta).squareRoot()
      let envelope = exp(-zeta * omega * t)
      return 1 - envelope * (cos(omegaD * t) + ((zeta * omega - velocity) / omegaD) * sin(omegaD * t))
    }
    if zeta == 1 { return 1 - exp(-omega * t) * (1 + (omega - velocity) * t) }
    let omegaD = omega * (zeta * zeta - 1).squareRoot()
    let r1 = -zeta * omega + omegaD
    let r2 = -zeta * omega - omegaD
    let c1 = (r2 + velocity) / (r2 - r1)
    let c2 = 1 - c1
    return 1 - (c1 * exp(r1 * t) + c2 * exp(r2 * t))
  }

  private static func solveCubic(
    _ x: Double, _ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double
  ) -> Double {
    let cx = 3 * x1
    let bx = 3 * (x2 - x1) - cx
    let ax = 1 - cx - bx
    let cy = 3 * y1
    let by = 3 * (y2 - y1) - cy
    let ay = 1 - cy - by
    func curveX(_ t: Double) -> Double { ((ax * t + bx) * t + cx) * t }
    func curveY(_ t: Double) -> Double { ((ay * t + by) * t + cy) * t }
    func slopeX(_ t: Double) -> Double { (3 * ax * t + 2 * bx) * t + cx }

    var t = x
    for _ in 0..<8 {
      let error = curveX(t) - x
      if abs(error) < 1e-7 { return curveY(t) }
      let slope = slopeX(t)
      if abs(slope) < 1e-6 { break }
      t -= error / slope
    }
    var low = 0.0
    var high = 1.0
    t = x
    while low < high {
      let value = curveX(t)
      if abs(value - x) < 1e-7 { return curveY(t) }
      if x > value { low = t } else { high = t }
      t = (high - low) / 2 + low
      if high - low < 1e-12 { break }
    }
    return curveY(t)
  }
}
