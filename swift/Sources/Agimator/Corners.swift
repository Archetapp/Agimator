import Foundation

#if canImport(CoreGraphics)
  import CoreGraphics
#endif

/// Rounded-rect outlines for every `cornerStyle` (spec components.md §3.7), ported number for
/// number from the reference `web/src/corners.ts`; `fixtures/corners/corners.expected.json`
/// checks all three runtimes draw the same outline.
public enum BBACorners {
  /// One outline command in points.
  public enum Segment: Equatable {
    case move(Double, Double)
    case line(Double, Double)
    case curve(Double, Double, Double, Double, Double, Double)
    case close
  }

  typealias Point = (u: Double, v: Double)

  /// A quarter circle's cubic handle as a fraction of the radius.
  static let kappa = 0.5522847498
  /// How far Apple's continuous corner reaches along each edge, in radii.
  static let reach = 1.528665
  static let appleSide: [Point] = [
    (reach, 0), (1.08849296, 0), (0.86840694, 0), (0.63149379, 0.07491139),
  ]
  static let appleMiddle: Point = (0.37282383, 0.16905956)
  static let pillLong: [Point] = [(1.06974281, 0), (0.84965679, 0), (0.61274364, 0.07491139)]
  static let pillMiddle: [Point] = [(0.2448578, 0.2088109), (0, 0.5585041), (0, 0.95)]
  static let pillEnd = 1.50991483
  /// Core Animation's middle handle by `[this side's t][the other side's t]`.
  static let layerMiddle: [String: Point] = [
    "11": appleMiddle, "10": (0.25273972, 0.22578691), "01": (0.59057, 0), "00": (1 - kappa, 0),
  ]

  /// True for the styles drawn as an outline rather than the platform's circular rounding.
  public static func isContinuous(_ style: String?) -> Bool {
    style == "continuous" || style == "continuousPath"
  }

  static func lerp(_ a: Point, _ b: Point, _ t: Double) -> Point {
    (a.u + (b.u - a.u) * t, a.v + (b.v - a.v) * t)
  }

  static func scaled(_ points: [Point], _ k: Double) -> [Point] {
    points.map { ($0.u * k, $0.v * k) }
  }

  static func swap(_ p: Point) -> Point { (p.v, p.u) }

  static func circular(_ r: Double) -> [Point] {
    [(r, 0), (r * (1 - kappa), 0), (0, r * (1 - kappa)), (0, r)]
  }

  static func apple(_ r: Double) -> [Point] {
    let side = appleSide + [appleMiddle]
    return scaled(side + side.map(swap).reversed(), r)
  }

  static func layerTransition(_ q: Double) -> Double { max(0, min(1, (q - 1) / (reach - 1))) }

  static func layerSide(_ t: Double, _ other: Double) -> [Point] {
    let side = appleSide.map { lerp((1, 0), $0, t) }
    let middle = lerp(
      lerp(layerMiddle["00"]!, layerMiddle["10"]!, t),
      lerp(layerMiddle["01"]!, layerMiddle["11"]!, t),
      other)
    return side + [middle]
  }

  static func layerCorner(_ r: Double, _ arriving: Double, _ leaving: Double) -> [Point] {
    guard r > 0 else { return circular(0) }
    let tIn = layerTransition(arriving / r)
    let tOut = layerTransition(leaving / r)
    return scaled(layerSide(tIn, tOut) + layerSide(tOut, tIn).map(swap).reversed(), r)
  }

  static func pathCorner(_ r: Double, _ arriving: Double, _ leaving: Double) -> [Point] {
    guard r > 0 else { return circular(0) }
    let far = reach * r
    let shortIn = arriving < far
    let shortOut = leaving < far
    if !shortIn && !shortOut { return apple(r) }
    if shortIn && shortOut { return circular(min(arriving, leaving)) }
    let h = min(arriving, leaving)
    let longFirst: [Point] =
      [(far, 0)] + scaled(pillLong + pillMiddle, h) + [(0, 0.95 * h), (0, h), (0, h)]
    if !shortIn { return longFirst }
    var mirrored = Array(longFirst.map(swap).reversed())
    mirrored[mirrored.count - 1] = (0, pillEnd * h)
    return mirrored
  }

  /// The outline of a `width` × `height` rect at `(x, y)` with `corners`
  /// `[topLeft, topRight, bottomRight, bottomLeft]`, each clamped to half the shorter side:
  /// from 12 o'clock clockwise (y down), closed.
  public static func outline(
    x: Double, y: Double, width: Double, height: Double, corners: [Double], style: String
  ) -> [Segment] {
    let w = max(0, width)
    let h = max(0, height)
    let limit = min(w, h) / 2
    func radius(_ index: Int) -> Double {
      max(0, min(limit, index < corners.count ? corners[index] : 0))
    }
    let halfW = w / 2
    let halfH = h / 2
    let frames:
      [(
        origin: (Double, Double), u: (Double, Double), v: (Double, Double), r: Double,
        arriving: Double, leaving: Double
      )] = [
        ((x + w, y), (-1, 0), (0, 1), radius(1), halfW, halfH),
        ((x + w, y + h), (0, -1), (-1, 0), radius(2), halfH, halfW),
        ((x, y + h), (1, 0), (0, -1), radius(3), halfW, halfH),
        ((x, y), (0, 1), (1, 0), radius(0), halfH, halfW),
      ]
    var out: [Segment] = [.move(x + halfW, y)]
    for frame in frames {
      let local: [Point]
      switch style {
      case "continuous": local = layerCorner(frame.r, frame.arriving, frame.leaving)
      case "continuousPath": local = pathCorner(frame.r, frame.arriving, frame.leaving)
      default: local = circular(frame.r)
      }
      let points = local.map { p -> (Double, Double) in
        (
          frame.origin.0 + frame.u.0 * p.u + frame.v.0 * p.v,
          frame.origin.1 + frame.u.1 * p.u + frame.v.1 * p.v
        )
      }
      out.append(.line(points[0].0, points[0].1))
      var index = 1
      while index + 2 < points.count {
        let (a, b, c) = (points[index], points[index + 1], points[index + 2])
        out.append(.curve(a.0, a.1, b.0, b.1, c.0, c.1))
        index += 3
      }
    }
    out.append(.line(x + halfW, y))
    out.append(.close)
    return out
  }

  /// The outline sampled into points (each cubic at `steps` points), for solids' walls and shadows.
  public static func sample(_ outline: [Segment], steps: Int = 6) -> [(x: Double, y: Double)] {
    var points: [(x: Double, y: Double)] = []
    var current = (x: 0.0, y: 0.0)
    for segment in outline {
      switch segment {
      case .move(let x, let y), .line(let x, let y):
        current = (x, y)
        points.append(current)
      case .curve(let x1, let y1, let x2, let y2, let x, let y):
        for step in 1...steps {
          let t = Double(step) / Double(steps)
          let s = 1 - t
          points.append(
            (
              s * s * s * current.x + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * x,
              s * s * s * current.y + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * y
            ))
        }
        current = (x, y)
      case .close:
        break
      }
    }
    return points
  }

  #if canImport(CoreGraphics)
    /// The outline as a `CGPath`; `closed: false` leaves it open at 12 o'clock, for a trimmed stroke.
    public static func path(_ outline: [Segment], closed: Bool = true) -> CGPath {
      let path = CGMutablePath()
      for segment in outline {
        switch segment {
        case .move(let x, let y): path.move(to: CGPoint(x: x, y: y))
        case .line(let x, let y): path.addLine(to: CGPoint(x: x, y: y))
        case .curve(let x1, let y1, let x2, let y2, let x, let y):
          path.addCurve(
            to: CGPoint(x: x, y: y), control1: CGPoint(x: x1, y: y1),
            control2: CGPoint(x: x2, y: y2))
        case .close: if closed { path.closeSubpath() }
        }
      }
      return path
    }
  #endif
}
