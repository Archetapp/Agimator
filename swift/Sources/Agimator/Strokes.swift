import CoreGraphics
import Foundation

/// A stroke-encoding string that could not be read.
public struct BBAStrokesError: Error, Sendable, Equatable {
  public let message: String
}

/// The stroke encoding, its outline, and random sequences. Matches `web/src/strokes.ts`.
public enum BBAStrokes {

  /// Reads `x,y,width` triples in thousandths of the box, separated by
  /// spaces, with `|` between strokes. Empty text draws nothing.
  public static func parse(_ text: String) throws -> [[Double]] {
    try parsed.value(text, parse: read)
  }

  private static let parsed = BBAParseCache<[[Double]]>(limit: 512)

  private static func read(_ text: String) throws -> [[Double]] {
    guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { return [] }
    return try text.split(separator: "|", omittingEmptySubsequences: false).enumerated().map {
      index, strokeText in
      let triples = strokeText.split(separator: " ")
      guard !triples.isEmpty else {
        throw BBAStrokesError(message: "Stroke \(index) has no points")
      }
      return try triples.flatMap { triple -> [Double] in
        let parts = triple.split(separator: ",", omittingEmptySubsequences: false).map {
          Double($0)
        }
        guard parts.count == 3, let x = parts[0], let y = parts[1], let width = parts[2],
          x.isFinite, y.isFinite,
          width.isFinite
        else { throw BBAStrokesError(message: "\"\(triple)\" is not an x,y,width triple") }
        return [x / 1000, y / 1000, width / 1000]
      }
    }
  }

  /// The filled outline of `strokes` in a `width` × `height` box: a disc at
  /// every point joined by a tapered band along every segment, all wound the
  /// same way so a nonzero fill unions them into one round-capped bolt.
  /// Matches iOS `LightningBolt.PathBuilder`.
  public static func path(
    _ strokes: [[Double]], width: Double, height: Double, widthScale: Double = 1
  ) -> CGPath {
    let path = CGMutablePath()
    for stroke in strokes {
      let discs = stride(from: 0, to: stroke.count - 2, by: 3).map { index in
        (
          center: CGPoint(x: stroke[index] * width, y: stroke[index + 1] * height),
          radius: CGFloat(max(0.25, stroke[index + 2] * width * widthScale / 2))
        )
      }
      for disc in discs {
        path.move(to: CGPoint(x: disc.center.x + disc.radius, y: disc.center.y))
        path.addArc(
          center: disc.center, radius: disc.radius, startAngle: 0, endAngle: 2 * .pi,
          clockwise: false)
        path.closeSubpath()
      }
      for (start, end) in zip(discs, discs.dropFirst()) {
        let dx = end.center.x - start.center.x
        let dy = end.center.y - start.center.y
        let length = hypot(dx, dy)
        guard length > 0 else { continue }
        let normal = CGPoint(x: -dy / length, y: dx / length)
        var corners = [
          CGPoint(
            x: start.center.x + normal.x * start.radius, y: start.center.y + normal.y * start.radius
          ),
          CGPoint(x: end.center.x + normal.x * end.radius, y: end.center.y + normal.y * end.radius),
          CGPoint(x: end.center.x - normal.x * end.radius, y: end.center.y - normal.y * end.radius),
          CGPoint(
            x: start.center.x - normal.x * start.radius, y: start.center.y - normal.y * start.radius
          ),
        ]
        let area = zip(corners, corners.dropFirst() + corners.prefix(1)).reduce(CGFloat(0)) {
          $0 + ($1.0.x * $1.1.y - $1.1.x * $1.0.y)
        }
        if area < 0 { corners.reverse() }
        path.addLines(between: corners)
        path.closeSubpath()
      }
    }
    return path
  }

  /// The `index`-th pick (0-based) of a random sequence over `count`
  /// timelines: `floor(random(seed, index) · count)`, moved on by one when it
  /// would repeat the previous pick.
  public static func sequencePick(seed: Double, index: Int, count: Int, previous: Int?) -> Int {
    guard count > 0 else { return 0 }
    var pick = min(
      Int((BBASplitMix64.value(seed: seed, index: Double(index)) * Double(count)).rounded(.down)),
      count - 1)
    if count > 1, pick == previous { pick = (pick + 1) % count }
    return pick
  }
}

/// Timelines played back to back in seeded random order, forever.
public struct BBASequence: Sendable, Equatable {
  public let random: [String]
  public let seed: BBANumberOrString
}

extension BBADocument {
  /// A sequence's seed for `params`.
  public func sequenceSeed(_ name: String, params: [String: Double] = [:]) throws -> Double {
    guard let sequence = sequences[name] else {
      throw BBAPrepareError(issues: [
        BBAIssue(path: "sequences", message: "No sequence named \"\(name)\"")
      ])
    }
    switch sequence.seed {
    case .number(let value): return value
    case .string(let text):
      var scope: [String: Double] = ["unit": 1]
      for (key, param) in self.params { scope[key] = param.defaultValue }
      scope.merge(params) { _, new in new }
      return try BBAExpression.evaluate(text, scope: scope)
    }
  }
}
