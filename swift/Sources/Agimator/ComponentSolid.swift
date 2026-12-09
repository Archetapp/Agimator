import Foundation

/// How a rect's or ellipse's solid lands on screen (spec §3.4, §3.5), in its own box with the origin at its anchor. Matches `web/src/component-solid.ts`.
public struct BBASolidGeometry: Equatable, Sendable {
  /// Maps the face as laid out to the face as seen: x' = a·x + c·y + tx, y' = b·x + d·y + ty.
  public var a, b, c, d, tx, ty: Double
  /// Perspective: a face point lands at its mapped spot divided by `1 + px·x + py·y` (both 0 without perspective).
  public var px = 0.0, py = 0.0
  /// The whole solid's outline (face plus walls), for the walls and the shadow.
  public var outline: [(x: Double, y: Double)]
  /// False when the face is turned away from the viewer: the face and its children hide and the back of the slab shows.
  public var facing: Bool
  /// How the light falls on the face now against at rest (1 at rest; spec §3.5); shades the face and its children.
  public var faceShade: Double
  /// The visible strips of the walls, each lit by its own direction; shade 1 is the wall color as designed.
  public var walls: [Surface]
  /// The back of the slab when it faces the viewer, in the face's fill, lit; otherwise nil.
  public var back: Surface?

  /// A visible surface of a solid: its outline on screen (anchor origin) and how lit it is against its rest look.
  public struct Surface: Sendable {
    public var points: [(x: Double, y: Double)]
    public var shade: Double
  }

  /// The light every solid is shaded by (spec §3.5), in screen space (x right, y down, z toward the viewer): from above and in front.
  public static let light: (Double, Double, Double) = (0, -0.8, 0.6)
  private static let ambient = 0.6
  private static let diffuse = 0.4
  private static let ovalSteps = 128

  /// Lambert shading for a unit normal in screen space.
  static func lit(_ normal: (Double, Double, Double)) -> Double {
    ambient + diffuse * max(0, normal.0 * light.0 + normal.1 * light.1 + normal.2 * light.2)
  }

  public static func == (lhs: Self, rhs: Self) -> Bool {
    [lhs.a, lhs.b, lhs.c, lhs.d, lhs.tx, lhs.ty, lhs.px, lhs.py]
      == [rhs.a, rhs.b, rhs.c, rhs.d, rhs.tx, rhs.ty, rhs.px, rhs.py]
      && lhs.facing == rhs.facing && lhs.faceShade == rhs.faceShade
      && lhs.outline.elementsEqual(rhs.outline) { $0.x == $1.x && $0.y == $1.y }
  }

  /// The viewer looks down on every component from 30° above, so an extruded face's walls show below it.
  public static let viewElevation = Double.pi / 6
  private static let cornerSteps = 24

  /// A rect or ellipse seen as a solid: a slab `extrudeRest / sin(viewAngle)`
  /// deep standing on the ground, seen from `viewAngle` above, turned by
  /// `tiltY` about its own upright axis, then tipped by `tiltX`. Any angle
  /// works; past 90° the back shows. A `perspective` above 0 puts the eye that
  /// many points in front of the anchor (flat solids only).
  public init(
    width: Double, height: Double, corners: [Double], anchorX: Double, anchorY: Double,
    extrude: Double, extrudeRest: Double, tiltX: Double, tiltY: Double,
    viewAngle: Double = Self.viewElevation, oval: Bool = false, perspective: Double = 0,
    lighting: Bool = true, cornerStyle: String = "circular"
  ) {
    let elevation = viewAngle + tiltX
    let sinE = sin(elevation)
    let cosE = cos(elevation)
    let sinT = sin(tiltY)
    let cosT = cos(tiltY)
    let stretch = 1 / cos(viewAngle)
    let depthScale = 1 / sin(viewAngle)
    func at(_ depth: Double) -> (Double, Double) {
      (-depth * depthScale * sinT, depth * depthScale * cosT * sinE)
    }
    let (a, b, c, d) = (cosT, sinT * sinE, 0.0, cosE * stretch)
    (self.a, self.b, self.c, self.d) = (a, b, c, d)
    let (px, py) =
      perspective > 0 ? (sinT * cosE / perspective, -sinE * stretch / perspective) : (0.0, 0.0)
    (self.px, self.py) = (px, py)
    let front = at(max(0, extrudeRest - extrude))
    let backOffset = at(max(0, extrudeRest))
    tx = front.0
    ty = front.1
    let shape =
      oval
      ? Self.ovalOutline(width, height, anchorX * width, anchorY * height)
      : BBACorners.isContinuous(cornerStyle)
        ? BBACorners.sample(
          BBACorners.outline(
            x: 0, y: 0, width: width, height: height, corners: corners, style: cornerStyle)
        ).map { (x: $0.x - anchorX * width, y: $0.y - anchorY * height) }
        : Self.roundedOutline(width, height, corners, anchorX * width, anchorY * height)
    func project(_ point: (x: Double, y: Double), _ offset: (Double, Double)) -> (
      x: Double, y: Double
    ) {
      let w = max(1e-3, 1 + px * point.x + py * point.y)
      return ((a * point.x + c * point.y) / w + offset.0, (b * point.x + d * point.y) / w + offset.1)
    }
    outline = Self.hull(shape.map { project($0, front) } + shape.map { project($0, backOffset) })
    facing = cosT * cosE > 1e-9
    func toScreen(_ u: Double, _ v: Double, _ z: Double) -> (Double, Double, Double) {
      (
        cosT * u + sinT * z, sinT * sinE * u + cosE * v - cosT * sinE * z,
        -sinT * cosE * u + sinE * v + cosT * cosE * z
      )
    }
    let frontRest = Self.lit((0, -sin(viewAngle), cos(viewAngle)))
    let wallRest = Self.lit((0, cos(viewAngle), sin(viewAngle)))
    let normal = toScreen(0, 0, 1)
    faceShade = Self.lit(normal) / frontRest
    var walls: [Surface] = []
    if max(0, extrude) > 1e-9 {
      for index in shape.indices {
        let p = shape[index]
        let q = shape[(index + 1) % shape.count]
        let dx = q.x - p.x
        let dy = (q.y - p.y) * stretch
        let length = (dx * dx + dy * dy).squareRoot()
        if length < 1e-9 { continue }
        let wallNormal = toScreen(dy / length, -dx / length, 0)
        if wallNormal.2 <= 1e-6 { continue }
        walls.append(
          Surface(
            points: [
              project(p, front), project(q, front), project(q, backOffset), project(p, backOffset),
            ], shade: Self.lit(wallNormal) / wallRest))
      }
    }
    self.walls = walls
    back =
      facing
      ? nil
      : Surface(
        points: shape.map { project($0, backOffset) },
        shade: Self.lit((-normal.0, -normal.1, -normal.2)) / frontRest)
    if !lighting {
      faceShade = 1
      self.walls = walls.map { Surface(points: $0.points, shade: 1) }
      back?.shade = 1
    }
  }

  /// An ellipse filling the box, sampled, relative to the anchor at `(ox, oy)`.
  private static func ovalOutline(_ width: Double, _ height: Double, _ ox: Double, _ oy: Double)
    -> [(x: Double, y: Double)]
  {
    (0..<ovalSteps).map { step in
      let angle = Double(step) / Double(ovalSteps) * 2 * Double.pi
      return (width / 2 + width / 2 * cos(angle) - ox, height / 2 + height / 2 * sin(angle) - oy)
    }
  }

  private static func roundedOutline(
    _ width: Double, _ height: Double, _ corners: [Double], _ ox: Double, _ oy: Double
  ) -> [(x: Double, y: Double)] {
    let limit = min(width, height) / 2
    let r = (0..<4).map { min(limit, max(0, $0 < corners.count ? corners[$0] : 0)) }
    let arcs: [(Double, Double, Double, Double)] = [
      (r[0], r[0], r[0], Double.pi), (width - r[1], r[1], r[1], 1.5 * Double.pi),
      (width - r[2], height - r[2], r[2], 0), (r[3], height - r[3], r[3], 0.5 * Double.pi),
    ]
    var points: [(x: Double, y: Double)] = []
    for (cx, cy, radius, start) in arcs {
      for step in 0...cornerSteps {
        let angle = start + Double(step) / Double(cornerSteps) * (Double.pi / 2)
        points.append((cx + radius * cos(angle) - ox, cy + radius * sin(angle) - oy))
      }
    }
    return points
  }

  private static func hull(_ points: [(x: Double, y: Double)]) -> [(x: Double, y: Double)] {
    let sorted = points.sorted { $0.x != $1.x ? $0.x < $1.x : $0.y < $1.y }
    guard sorted.count >= 3 else { return sorted }
    func cross(
      _ o: (x: Double, y: Double), _ p: (x: Double, y: Double), _ q: (x: Double, y: Double)
    ) -> Double {
      (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
    }
    func chain(_ list: [(x: Double, y: Double)]) -> [(x: Double, y: Double)] {
      var out: [(x: Double, y: Double)] = []
      for point in list {
        while out.count >= 2 && cross(out[out.count - 2], out[out.count - 1], point) <= 1e-9 {
          out.removeLast()
        }
        out.append(point)
      }
      out.removeLast()
      return out
    }
    return chain(sorted) + chain(sorted.reversed())
  }
}
