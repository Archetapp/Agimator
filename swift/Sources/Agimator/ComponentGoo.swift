import Foundation

/// Liquid goo (spec components §3.10), ported from `web/src/component-goo.ts`: a container with `blendRadius` > 0
/// draws its childless rect and ellipse children as one silhouette, their signed distance fields merged with a
/// polynomial smooth minimum. Every runtime traces the same marching-squares grid, so outlines match point for point.
public enum BBAGoo {
  /// One blended shape: its laid-out frame in the container, its corner radius and its look's transform.
  public struct Shape: Equatable, Sendable {
    public var oval: Bool
    /// `[x, y, width, height]` in the container's coordinates.
    public var frame: [Double]
    public var cornerRadius: Double
    public var translateX: Double
    public var translateY: Double
    public var rotate: Double
    /// `scale × scaleX`.
    public var scaleX: Double
    /// `scale × scaleY`.
    public var scaleY: Double
    public var anchorX: Double
    public var anchorY: Double

    public init(
      oval: Bool, frame: [Double], cornerRadius: Double = 0, translateX: Double = 0, translateY: Double = 0,
      rotate: Double = 0, scaleX: Double = 1, scaleY: Double = 1, anchorX: Double = 0.5, anchorY: Double = 0.5
    ) {
      self.oval = oval
      self.frame = frame
      self.cornerRadius = cornerRadius
      self.translateX = translateX
      self.translateY = translateY
      self.rotate = rotate
      self.scaleX = scaleX
      self.scaleY = scaleY
      self.anchorX = anchorX
      self.anchorY = anchorY
    }
  }

  /// The finest grid cell, in points.
  public static let minCell = 1.0
  /// The most cells along the grid's longer side.
  public static let maxCells = 128.0

  private static let far = 1e9

  /// `sqrt(x² + y²)`, not `hypot`: correctly rounded everywhere, so fields agree bit for bit across runtimes.
  @inline(__always) private static func length(_ x: Double, _ y: Double) -> Double {
    (x * x + y * y).squareRoot()
  }

  /// A goo shape from a part's kind, laid-out frame and look.
  public static func shape(oval: Bool, frame: [Double], look: BBALook) -> Shape {
    func n(_ field: String, _ fallback: Double) -> Double { look[field]?.number ?? fallback }
    let corners = look["cornerRadius"]?.vector ?? [0, 0, 0, 0]
    let scale = n("scale", 1)
    return Shape(
      oval: oval, frame: frame, cornerRadius: oval ? 0 : max(0, corners.max() ?? 0),
      translateX: n("translateX", 0), translateY: n("translateY", 0), rotate: n("rotate", 0),
      scaleX: scale * n("scaleX", 1), scaleY: scale * n("scaleY", 1),
      anchorX: n("anchorX", 0.5), anchorY: n("anchorY", 0.5))
  }

  /// Polynomial smooth minimum (Quilez): `min(a, b)` rounded off within `k` of where they meet.
  public static func smoothMin(_ a: Double, _ b: Double, _ k: Double) -> Double {
    if k <= 0 { return min(a, b) }
    let h = max(k - abs(a - b), 0) / k
    return min(a, b) - h * h * k * 0.25
  }

  /// Signed distance from `(x, y)` (container coordinates) to one shape: negative inside.
  public static func distance(_ shape: Shape, _ x: Double, _ y: Double) -> Double {
    let fx = shape.frame[0], fy = shape.frame[1], fw = shape.frame[2], fh = shape.frame[3]
    if fw <= 0 || fh <= 0 { return far }
    let sx = shape.scaleX
    let sy = shape.scaleY
    if abs(sx) < 1e-6 || abs(sy) < 1e-6 { return far }
    let ox = fx + shape.anchorX * fw
    let oy = fy + shape.anchorY * fh
    let qx = x - ox - shape.translateX
    let qy = y - oy - shape.translateY
    let c = cos(shape.rotate)
    let s = sin(shape.rotate)
    let rx = (c * qx + s * qy) / sx
    let ry = (-s * qx + c * qy) / sy
    let px = rx + ox - (fx + fw / 2)
    let py = ry + oy - (fy + fh / 2)
    let hx = fw / 2
    let hy = fh / 2
    var d: Double
    if shape.oval {
      if abs(hx - hy) < 1e-9 {
        d = length(px, py) - hx
      } else {
        let k0 = length(px / hx, py / hy)
        let k1 = length(px / (hx * hx), py / (hy * hy))
        d = k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -min(hx, hy)
      }
    } else {
      let r = min(shape.cornerRadius, hx, hy)
      let ax = abs(px) - hx + r
      let ay = abs(py) - hy + r
      d = length(max(ax, 0), max(ay, 0)) + min(max(ax, ay), 0) - r
    }
    return d * min(abs(sx), abs(sy))
  }

  /// The merged field at `(x, y)`: every shape's distance, folded left to right with `smoothMin`.
  public static func field(_ shapes: [Shape], _ blendRadius: Double, _ x: Double, _ y: Double) -> Double {
    var value = far
    for (index, shape) in shapes.enumerated() {
      let d = distance(shape, x, y)
      value = index == 0 ? d : smoothMin(value, d, blendRadius)
    }
    return value
  }

  private static func bounds(_ shapes: [Shape]) -> (Double, Double, Double, Double)? {
    var minX = Double.infinity, minY = Double.infinity, maxX = -Double.infinity, maxY = -Double.infinity
    for shape in shapes {
      let fx = shape.frame[0], fy = shape.frame[1], fw = shape.frame[2], fh = shape.frame[3]
      if fw <= 0 || fh <= 0 || abs(shape.scaleX) < 1e-6 || abs(shape.scaleY) < 1e-6 { continue }
      let ox = fx + shape.anchorX * fw
      let oy = fy + shape.anchorY * fh
      let c = cos(shape.rotate)
      let s = sin(shape.rotate)
      for (cx, cy) in [(fx, fy), (fx + fw, fy), (fx + fw, fy + fh), (fx, fy + fh)] {
        let lx = (cx - ox) * shape.scaleX
        let ly = (cy - oy) * shape.scaleY
        let wx = ox + shape.translateX + c * lx - s * ly
        let wy = oy + shape.translateY + s * lx + c * ly
        minX = min(minX, wx)
        minY = min(minY, wy)
        maxX = max(maxX, wx)
        maxY = max(maxY, wy)
      }
    }
    return minX <= maxX && minY <= maxY ? (minX, minY, maxX, maxY) : nil
  }

  // Cell edges: 0 top, 1 right, 2 bottom, 3 left. Corners a (8) top-left, b (4) top-right, c (2) bottom-right, d (1) bottom-left.
  private static let segments: [Int: [(Int, Int)]] = [
    1: [(2, 3)], 2: [(1, 2)], 3: [(1, 3)], 4: [(0, 1)], 6: [(0, 2)], 7: [(0, 3)], 8: [(0, 3)],
    9: [(0, 2)], 11: [(0, 1)], 12: [(1, 3)], 13: [(1, 2)], 14: [(2, 3)],
  ]

  /// The merged silhouette's outline as closed loops `[x0, y0, x1, y1, …]` (see `gooContours` in the web reference).
  public static func contours(_ shapes: [Shape], blendRadius: Double) -> [[Double]] {
    guard let b = bounds(shapes) else { return [] }
    let k = max(0, blendRadius)
    let longer = max(b.2 - b.0, b.3 - b.1)
    let cell = max(minCell, longer / maxCells)
    let pad = k / 4 + cell * 2
    let x0 = b.0 - pad
    let y0 = b.1 - pad
    let nx = Int(((b.2 + pad - x0) / cell).rounded(.up)) + 1
    let ny = Int(((b.3 + pad - y0) / cell).rounded(.up)) + 1
    var values = [Double](repeating: 0, count: nx * ny)
    for j in 0..<ny {
      for i in 0..<nx {
        values[j * nx + i] = field(shapes, k, x0 + Double(i) * cell, y0 + Double(j) * cell)
      }
    }
    func value(_ i: Int, _ j: Int) -> Double { values[j * nx + i] }
    func edgeId(_ i: Int, _ j: Int, _ edge: Int) -> Int {
      switch edge {
      case 0: return 2 * (j * nx + i)
      case 2: return 2 * ((j + 1) * nx + i)
      case 3: return 2 * (j * nx + i) + 1
      default: return 2 * (j * nx + i + 1) + 1
      }
    }
    var points: [Int: (Double, Double)] = [:]
    func point(_ id: Int) -> (Double, Double) {
      if let cached = points[id] { return cached }
      let node = id >> 1
      let i = node % nx
      let j = node / nx
      let vertical = (id & 1) == 1
      let v0 = value(i, j)
      let v1 = vertical ? value(i, j + 1) : value(i + 1, j)
      let t = v0 == v1 ? 0.5 : v0 / (v0 - v1)
      let p = vertical
        ? (x0 + Double(i) * cell, y0 + (Double(j) + t) * cell)
        : (x0 + (Double(i) + t) * cell, y0 + Double(j) * cell)
      points[id] = p
      return p
    }
    var segs: [(Int, Int)] = []
    for j in 0..<(ny - 1) {
      for i in 0..<(nx - 1) {
        let a = value(i, j), bv = value(i + 1, j), c = value(i + 1, j + 1), d = value(i, j + 1)
        let index = (a < 0 ? 8 : 0) | (bv < 0 ? 4 : 0) | (c < 0 ? 2 : 0) | (d < 0 ? 1 : 0)
        let pairs: [(Int, Int)]
        if index == 5 || index == 10 {
          let centerInside = (a + bv + c + d) / 4 < 0
          let joinsAC = index == 10 ? centerInside : !centerInside
          pairs = joinsAC ? [(0, 1), (2, 3)] : [(0, 3), (1, 2)]
        } else {
          pairs = segments[index] ?? []
        }
        for (e0, e1) in pairs { segs.append((edgeId(i, j, e0), edgeId(i, j, e1))) }
      }
    }
    var byEdge: [Int: [Int]] = [:]
    for (index, seg) in segs.enumerated() {
      byEdge[seg.0, default: []].append(index)
      byEdge[seg.1, default: []].append(index)
    }
    var visited = [Bool](repeating: false, count: segs.count)
    var loops: [[Double]] = []
    for start in 0..<segs.count where !visited[start] {
      var loop: [Double] = []
      let first = segs[start].0
      var current = start
      var edge = segs[start].1
      let f = point(first)
      loop.append(f.0)
      loop.append(f.1)
      visited[current] = true
      while edge != first {
        let p = point(edge)
        loop.append(p.0)
        loop.append(p.1)
        guard let next = (byEdge[edge] ?? []).first(where: { $0 != current && !visited[$0] }) else { break }
        visited[next] = true
        let (n0, n1) = segs[next]
        edge = n0 == edge ? n1 : n0
        current = next
      }
      if loop.count >= 6 { loops.append(loop) }
    }
    return loops
  }
}

#if canImport(CoreGraphics)
  import CoreGraphics

  extension BBAGoo {
    /// Traced loops as one closed `CGPath`; fill it with the even-odd rule.
    public static func cgPath(_ loops: [[Double]]) -> CGPath {
      let path = CGMutablePath()
      for loop in loops {
        var index = 0
        while index + 1 < loop.count {
          let point = CGPoint(x: loop[index], y: loop[index + 1])
          if index == 0 { path.move(to: point) } else { path.addLine(to: point) }
          index += 2
        }
        path.closeSubpath()
      }
      return path
    }
  }
#endif
