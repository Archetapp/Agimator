import Foundation

// Fur motion (spec/scene3d.md §4.1, Fur motion): the Swift port of web/src/scene3d-fur.ts, the reference. Each furry
// node carries two damped springs stepped with the exact closed-form oscillator (`BBAComponent.stepSpring`),
// so the coat moves the same at any frame rate:
//   - a linear one, the bend every strand shares: gravity, the mean wind, and drag from the node's own velocity;
//   - an angular one, the swirl a spinning node gives its strands (a strand rooted at p bends by swirl × p).
// Velocities are measured from the node's world transform between frames. fixtures/scene3d/furMotion.expected.json
// holds the reference trajectory (Scene3DFurTests replays it).

/// A scene's wind (`scene3d.wind`): it bends fur and sends gust ripples across it.
public struct BBAScene3DWind: Sendable, Equatable {
  /// World direction the wind blows toward (normalized on use; zero means no wind).
  public var direction: BBAVec3
  /// Mean bend, in pile lengths, the wind gives the softest fur (0 = no wind).
  public var strength: Double
  /// In [0, 1]: how much the wind gusts above and below its mean, and how strong the ripples are.
  public var gust: Double

  public init(direction: BBAVec3 = (1, 0, 0), strength: Double = 0, gust: Double = 0.5) {
    self.direction = direction
    self.strength = strength
    self.gust = gust
  }

  public static func == (a: BBAScene3DWind, b: BBAScene3DWind) -> Bool {
    a.direction.x == b.direction.x && a.direction.y == b.direction.y && a.direction.z == b.direction.z
      && a.strength == b.strength && a.gust == b.gust
  }

  /// Whether the wind moves anything.
  public var isActive: Bool {
    strength > 0 && (direction.x * direction.x + direction.y * direction.y + direction.z * direction.z).squareRoot() > 1e-9
  }
}

extension BBARawScene3D {
  /// Reads and checks `scene3d.wind` (literal numbers; messages match the web `checkScene3D`).
  static func loadWind(_ root: [String: JSONValue], issues: inout [BBAIssue]) -> BBAScene3DWind? {
    guard let raw = root["wind"] else { return nil }
    guard let entries = raw.entries else {
      issues.append(BBAIssue(path: "scene3d.wind", message: "Must be an object"))
      return nil
    }
    var wind = BBAScene3DWind()
    for (key, value) in entries {
      switch key {
      case "direction":
        if let parts = value.array?.compactMap(\.number), parts.count == 3, value.array?.count == 3, parts.allSatisfy(\.isFinite) {
          wind.direction = (parts[0], parts[1], parts[2])
        } else {
          issues.append(BBAIssue(path: "scene3d.wind.direction", message: "Must be [x, y, z] numbers"))
        }
      case "strength":
        if let n = value.number, n >= 0 { wind.strength = n } else {
          issues.append(BBAIssue(path: "scene3d.wind.strength", message: "Must be a number >= 0"))
        }
      case "gust":
        if let n = value.number, n >= 0, n <= 1 { wind.gust = n } else {
          issues.append(BBAIssue(path: "scene3d.wind.gust", message: "Must be a number from 0 to 1"))
        }
      default:
        issues.append(BBAIssue(path: "scene3d.wind.\(key)", message: "Unknown field \"\(key)\""))
      }
    }
    return wind
  }
}

/// The fur fields of a material that shape its motion.
public struct BBAScene3DFurMotionMaterial: Sendable, Equatable {
  public var furStiffness: Double
  public var furDamping: Double
  public var furFlow: Double
  public var furFlowRotation: Double

  public init(furStiffness: Double = 0.5, furDamping: Double = 0.35, furFlow: Double = 0, furFlowRotation: Double = 0) {
    self.furStiffness = furStiffness
    self.furDamping = furDamping
    self.furFlow = furFlow
    self.furFlowRotation = furFlowRotation
  }

  public init(_ m: BBAScene3DMaterial) {
    self.init(furStiffness: m.furStiffness, furDamping: m.furDamping, furFlow: m.furFlow, furFlowRotation: m.furFlowRotation)
  }
}

/// The vertex stage's motion uniforms (scene3d-fur.glsl BbaFurMotion), in the node's local space.
public struct BBAScene3DFurMotionUniforms: Sendable, Equatable {
  /// (bend, flowRotation)
  public var bend: SIMD4<Double>
  /// (swirl, flow)
  public var swirl: SIMD4<Double>
  /// (gust, phase)
  public var wind: SIMD4<Double>

  public static let zero = BBAScene3DFurMotionUniforms(bend: .zero, swirl: .zero, wind: .zero)
}

/// Fur motion constants and helpers shared with every runtime (web `SCENE3D_FUR_MOTION` and friends).
public enum BBAScene3DFur {
  /// Bend gravity gives the softest fur (stiffness 0); it falls with (1 − stiffness)².
  public static let gravity = 0.9
  /// Bend per scene unit per second of the strand roots' speed, for the softest fur; falls to 0.2× when stiff.
  public static let drag = 0.45
  /// Spring response (seconds per oscillation) of the softest and the stiffest fur.
  public static let responseSoft = 0.45
  public static let responseStiff = 0.15
  /// Gust ripples: their share of the wind's strength, and how fast their crests travel (radians per second).
  public static let ripple = 0.5
  public static let rippleSpeed = 2 * Double.pi * 0.9
  /// A gap between frames longer than this (seconds) restarts the motion at rest instead of measuring a velocity.
  public static let maxGap = 0.25
  /// Shells drawn over a furry surface: one per ~1.25 px of projected pile, from 16 up to 32.
  public static let minShells = 16
  public static let maxShells = 32

  /// Smooth, deterministic gusting in [−1, 1]: three incommensurate sines of the time in seconds.
  public static func windGust(_ timeSec: Double) -> Double {
    (sin(1.3 * timeSec) + 0.6 * sin(2.9 * timeSec + 1.7) + 0.3 * sin(6.1 * timeSec + 0.4)) / 1.9
  }

  /// The spring every furry node's motion follows, from its stiffness and damping.
  public static func spring(_ mat: BBAScene3DFurMotionMaterial) -> BBASpringParams {
    let k = clamp01(mat.furStiffness)
    let response = responseSoft + (responseStiff - responseSoft) * k
    return BBASpringParams(omega: (2 * Double.pi) / response, zeta: min(max(mat.furDamping, 0.05), 1.5))
  }

  /// Bend (world, pile lengths) gravity and the mean wind give fur at rest at `timeSec`.
  public static func restBend(_ mat: BBAScene3DFurMotionMaterial, wind: BBAScene3DWind?, timeSec: Double) -> SIMD3<Double> {
    let k = clamp01(mat.furStiffness)
    let g = gravity * (1 - k) * (1 - k)
    var out = SIMD3<Double>(0, -g, 0)
    if let wind, wind.isActive {
      let dir = normalize(SIMD3(wind.direction.x, wind.direction.y, wind.direction.z))
      let mean = wind.strength * (1 + clamp01(wind.gust) * windGust(timeSec)) * (1 - 0.6 * k)
      out += dir * mean
    }
    return out
  }

  /// Number of fur shells for a pile `pileLength` world units long (the material's fur × the node's world scale), seen
  /// from `distance` world units through a camera of vertical field of view `fovDeg` on a viewport `viewportHeight`
  /// pixels tall: enough that neighboring shells sit about 1.25 px apart, between the minimum and the maximum.
  public static func shellCount(pileLength: Double, distance: Double, fovDeg: Double, viewportHeight: Double) -> Int {
    shellCount(pileLength: pileLength, distance: distance, fovDeg: fovDeg, viewportHeight: viewportHeight, minimum: minShells)
  }

  static func shellCount(pileLength: Double, distance: Double, fovDeg: Double, viewportHeight: Double, minimum: Int) -> Int {
    let pixels = (pileLength * viewportHeight) / (2 * tan((fovDeg * Double.pi) / 360) * max(distance, 1e-3))
    return min(maxShells, max(minimum, Int(jsRound(pixels / 1.25))))
  }

  // MARK: Groom (spec/scene3d.md §4.1, Fur groom)

  /// A solid the fur of other nodes stops at (web `Scene3DFurCollider`): an ellipsoid (sphere, waveSphere), a box (box,
  /// roundedBoard), a y-axis cylinder or a torus around y, in its node's world placement.
  public struct Collider: Sendable, Equatable {
    public enum Kind: String, Sendable { case ellipsoid, box, cylinder, torus }
    public var node: String
    public var kind: Kind
    /// World → the node's local space (the inverse of its world matrix), column-major.
    public var inverse: [Double]
    /// World length of the node's local x, y and z axes.
    public var scale: SIMD3<Double>
    /// Local size: ellipsoid radii, box half extents, cylinder (radius, half height, 0), torus (radius, tube radius, 0).
    public var size: SIMD3<Double>
  }

  /// The solids fur stops at (web `scene3dFurColliders`): every sphere, waveSphere, box, roundedBoard, cylinder and
  /// torus node, placed by its world matrix (column-major, from `BBAScene3DEvaluator.nodeWorldMatrices`) in the scene's
  /// starting pose, in depth-first document order. Other shapes are ignored.
  public static func colliders(nodes: [BBAScene3DNode], worlds: [String: [Double]]) -> [Collider] {
    var out: [Collider] = []
    func walk(_ node: BBAScene3DNode) {
      var kind: Collider.Kind?
      var size = SIMD3<Double>(0, 0, 0)
      switch node.type {
      case .sphere:
        kind = .ellipsoid
        size = SIMD3(node.radius, node.radius, node.radius)
      case .waveSphere:
        kind = .ellipsoid
        size = SIMD3(node.radiusXY, node.radiusXY, node.radiusZ)
      case .box, .roundedBoard:
        kind = .box
        size = SIMD3(node.width * 0.5, node.height * 0.5, node.depth * 0.5)
      case .cylinder:
        kind = .cylinder
        size = SIMD3(node.radius, node.height * 0.5, 0)
      case .torus:
        kind = .torus
        size = SIMD3(node.radius, node.tubeRadius, 0)
      default:
        break
      }
      if let kind, let world = worlds[node.name], let inverse = invertMat4(world) {
        out.append(Collider(
          node: node.name, kind: kind, inverse: inverse,
          scale: SIMD3(hypot3(world[0], world[1], world[2]), hypot3(world[4], world[5], world[6]), hypot3(world[8], world[9], world[10])),
          size: size))
      }
      for child in node.children { walk(child) }
    }
    for node in nodes { walk(node) }
    return out
  }

  /// Approximate signed world distance from `p` to a collider's surface (negative inside), as web
  /// `scene3dFurColliderDistance`: the point is taken into the node's local space, its axes are stretched back to
  /// world lengths, and the shape's distance is measured there.
  public static func colliderDistance(_ c: Collider, _ x: Double, _ y: Double, _ z: Double) -> Double {
    let m = c.inverse
    let lx = (m[0] * x + m[4] * y + m[8] * z + m[12]) * c.scale.x
    let ly = (m[1] * x + m[5] * y + m[9] * z + m[13]) * c.scale.y
    let lz = (m[2] * x + m[6] * y + m[10] * z + m[14]) * c.scale.z
    switch c.kind {
    case .ellipsoid:
      let rx = max(c.size.x * c.scale.x, 1e-9), ry = max(c.size.y * c.scale.y, 1e-9), rz = max(c.size.z * c.scale.z, 1e-9)
      let k0 = hypot3(lx / rx, ly / ry, lz / rz)
      let k1 = hypot3(lx / (rx * rx), ly / (ry * ry), lz / (rz * rz))
      return k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -min(rx, ry, rz)
    case .box:
      let qx = abs(lx) - c.size.x * c.scale.x
      let qy = abs(ly) - c.size.y * c.scale.y
      let qz = abs(lz) - c.size.z * c.scale.z
      return hypot3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0)
    case .cylinder:
      let r = c.size.x * (c.scale.x + c.scale.z) * 0.5
      let dx = hypot3(lx, lz, 0) - r
      let dy = abs(ly) - c.size.y * c.scale.y
      return hypot3(max(dx, 0), max(dy, 0), 0) + min(max(dx, dy), 0)
    case .torus:
      let s = (c.scale.x + c.scale.y + c.scale.z) / 3
      return hypot3(hypot3(lx, lz, 0) - c.size.x * s, ly, 0) - c.size.y * s
    }
  }

  /// Bakes a furry mesh's groom (web `buildScene3DFurGroom`): per vertex (local comb direction, length scale), from
  /// the node's world matrix `world` (column-major) in the scene's starting pose.
  ///   - Comb: world down (0, −1, 0) laid onto the skin's tangent plane, in the node's local space, as long as the
  ///     slope is steep (1 on a vertical side, 0 on a top or bottom).
  ///   - Length: how much of the strand, walked `seam` world units out along its groomed direction (the world normal
  ///     leaning down the slope by `comb`, the material's furComb), stays outside every other collider
  ///     (`freeLength`). 0 turns seams off.
  public static func buildGroom(
    positions: [Double], normals: [Double], world: [Double], colliders: [Collider], node: String, seam: Double,
    comb: Double = 0
  ) -> [Float] {
    let n = positions.count / 3
    var out = [Float](repeating: 0, count: n * 4)
    let inv = invertMat4(world)
    let others = seam > 0 ? colliders.filter { $0.node != node } : []
    // Broad phase (web buildScene3DFurGroom): a collider whose bounding sphere stays more than 2 × seam from a root
    // changes no length, so only the ones nearer are walked.
    let bounds = others.map(colliderBound)
    var near: [Collider] = []
    near.reserveCapacity(others.count)
    for i in 0..<n {
      let px = positions[i * 3], py = positions[i * 3 + 1], pz = positions[i * 3 + 2]
      let nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2]
      // World normal: the inverse transpose of the world matrix applied to the local normal.
      var wx = 0.0, wy = 0.0, wz = 0.0
      if let inv {
        wx = inv[0] * nx + inv[1] * ny + inv[2] * nz
        wy = inv[4] * nx + inv[5] * ny + inv[6] * nz
        wz = inv[8] * nx + inv[9] * ny + inv[10] * nz
      }
      let wl = hypot3(wx, wy, wz)
      var cx = 0.0, cy = 0.0, cz = 0.0
      if wl > 1e-12, let inv {
        wx /= wl; wy /= wl; wz /= wl
        // Down minus its normal part: the steepest-descent direction on the skin, |c| = sin of the slope.
        let dn = -wy
        let gx = -wx * dn, gy = -1 - wy * dn, gz = -wz * dn
        let gl = hypot3(gx, gy, gz)
        if gl > 1e-6 {
          // Into local space, then rescaled to the slope's strength.
          var lx = inv[0] * gx + inv[4] * gy + inv[8] * gz
          var ly = inv[1] * gx + inv[5] * gy + inv[9] * gz
          var lz = inv[2] * gx + inv[6] * gy + inv[10] * gz
          let ll = hypot3(lx, ly, lz)
          if ll > 1e-12 {
            lx /= ll; ly /= ll; lz /= ll
            cx = lx * gl; cy = ly * gl; cz = lz * gl
          }
        }
      }
      var len = 1.0
      if !others.isEmpty {
        let x = world[0] * px + world[4] * py + world[8] * pz + world[12]
        let y = world[1] * px + world[5] * py + world[9] * pz + world[13]
        let z = world[2] * px + world[6] * py + world[10] * pz + world[14]
        // The strand's groomed direction: the normal leaning down the slope by furComb, as the vertex stage bends it.
        var sx = wx, sy = wy, sz = wz
        if comb > 0 && wl > 1e-12 && inv != nil {
          let dn = -wy
          sx += -wx * dn * comb; sy += (-1 - wy * dn) * comb; sz += -wz * dn * comb
          let sl = hypot3(sx, sy, sz)
          sx /= sl; sy /= sl; sz /= sl
        }
        if wl > 1e-12 && inv != nil {
          near.removeAll(keepingCapacity: true)
          for k in 0..<others.count {
            let b = bounds[k]
            let r = b.w + 2 * seam
            let dx = x - b.x, dy = y - b.y, dz = z - b.z
            if dx * dx + dy * dy + dz * dz <= r * r { near.append(others[k]) }
          }
          len = near.isEmpty ? 1 : freeLength(colliders: near, x, y, z, sx, sy, sz, reach: seam)
        }
      }
      out[i * 4] = Float(cx)
      out[i * 4 + 1] = Float(cy)
      out[i * 4 + 2] = Float(cz)
      out[i * 4 + 3] = Float(len)
    }
    return out
  }

  /// A world sphere (center, radius in w) holding a collider's shape, for the groom's broad phase (web
  /// `scene3dFurColliderBound`): centered on the node's origin with the radius of its farthest point in world lengths.
  public static func colliderBound(_ c: Collider) -> SIMD4<Double> {
    let s = c.scale
    let r: Double
    switch c.kind {
    case .ellipsoid: r = max(c.size.x * s.x, c.size.y * s.y, c.size.z * s.z)
    case .box: r = hypot3(c.size.x * s.x, c.size.y * s.y, c.size.z * s.z)
    case .cylinder: r = hypot3(c.size.x * max(s.x, s.z), c.size.y * s.y, 0)
    case .torus: r = (c.size.x + c.size.y) * max(s.x, s.y, s.z)
    }
    guard let w = invertMat4(c.inverse) else { return SIMD4(0, 0, 0, .infinity) }
    return SIMD4(w[12], w[13], w[14], r)
  }

  /// Samples along a strand in `freeLength`.
  public static let seamSteps = 8

  /// How much of a strand rooted at world point (x, y, z), growing along unit world normal (nx, ny, nz), stays outside
  /// every collider, as a share of `reach` (the seam width), as web `scene3dFurFreeLength`: the strand is walked in
  /// `seamSteps` steps and stops where it first enters another piece (the crossing interpolated linearly), then eased
  /// with a smoothstep. A root inside another piece gives 0.
  public static func freeLength(
    colliders: [Collider], _ x: Double, _ y: Double, _ z: Double, _ nx: Double, _ ny: Double, _ nz: Double, reach: Double
  ) -> Double {
    func dist(_ px: Double, _ py: Double, _ pz: Double) -> Double {
      var d = Double.infinity
      for c in colliders { d = min(d, colliderDistance(c, px, py, pz)) }
      return d
    }
    var prev = dist(x, y, z)
    if prev <= 0 { return 0 }
    for i in 1...seamSteps {
      let s = (Double(i) / Double(seamSteps)) * reach
      let d = dist(x + nx * s, y + ny * s, z + nz * s)
      if d <= 0 {
        let free = (Double(i - 1) + prev / (prev - d)) / Double(seamSteps)
        return smoothstep(0, 1, free)
      }
      prev = d
    }
    return 1
  }

  /// Inverse of a column-major 4×4 matrix, or nil when it is singular (web `invertMat4`).
  static func invertMat4(_ m: [Double]) -> [Double]? {
    let a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3]
    let a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7]
    let a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11]
    let a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15]
    let b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10
    let b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12
    let b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30
    let b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
    if abs(det) < 1e-18 { return nil }
    let id = 1 / det
    var o = [Double](repeating: 0, count: 16)
    o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * id
    o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * id
    o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * id
    o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * id
    o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * id
    o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * id
    o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * id
    o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * id
    o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * id
    o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * id
    o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * id
    o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * id
    o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * id
    o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * id
    o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * id
    o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * id
    return o
  }

  // MARK: Outline strands (spec/scene3d.md §4.1, Fur strands)

  /// Ribbon segments per outline strand.
  public static let strandSegments = 4
  /// Most outline strands one mesh grows.
  public static let maxStrands = 16000

  /// Outline strand geometry (web `Scene3DFurStrands`): ribbons the vertex stage bends, curls and turns toward the
  /// camera.
  public struct Strands: Sendable, Equatable {
    /// Per vertex: the root's local position, normal, UV and tangent (every vertex of a strand shares them).
    public var positions: [Float] = []
    public var normals: [Float] = []
    public var uvs: [Float] = []
    public var tangents: [Float] = []
    /// Per vertex: (side −1 or 1, height along the strand 0..1, seed 0..1, length scale).
    public var strand: [Float] = []
    /// Per vertex: the root's groom, interpolated like its normal.
    public var groom: [Float] = []
    public var indices: [UInt32] = []
    public var count = 0
    /// Per strand: the corner vertices (a, b, c) of the triangle its root sits on.
    public var rootCorners: [Int] = []
    /// Per strand: the root's barycentric weights (u, v, w) on those corners.
    public var rootWeights: [Double] = []
  }

  /// A uniform hash of two integers into [0, 1) (web `scene3dFurHash`: murmur3's finalizer over a mix of both), in
  /// exact 32-bit integer arithmetic (wrapping multiplies, as JavaScript's Math.imul), so every runtime draws the same
  /// strands.
  public static func hash(_ a: Int, _ b: Int) -> Double {
    let ua = UInt32(truncatingIfNeeded: a)
    let ub = UInt32(truncatingIfNeeded: b &+ 0x632be5ab)
    var h = (ua &* 0x9e3779b1) ^ (ub &* 0x85ebca77)
    h ^= h >> 15
    h = h &* 0x2c1b3c6d
    h ^= h >> 12
    h = h &* 0x297a2d39
    h ^= h >> 15
    return Double(h) / 4294967296
  }

  /// Seeds outline strands over a furry mesh, exactly as web `buildScene3DFurStrands`: (density / 3)² strands per local
  /// unit², carried from triangle to triangle in index order, at hashed points (`hash` of the triangle and the strand's
  /// index in it). Each strand is a ribbon of `strandSegments` segments whose vertices all sit at the root; the vertex
  /// stage lifts them along the bent strand. Its seed sets its curl phase and its length scale (0.55 to 1) varies the
  /// outline. `groom` (4 per vertex) is interpolated to each root; without one, roots get (0, 0, 0, 1).
  public static func buildStrands(
    positions: [Double], normals: [Double], uvs: [Double], tangents: [Double], indices: [Int], density: Double,
    groom: [Float]? = nil
  ) -> Strands {
    struct Root { var a: Int, b: Int, c: Int, u: Double, v: Double, w: Double, seed: Double, length: Double }
    let rate = (density / 3) * (density / 3)
    var roots: [Root] = []
    var carry = 0.0
    var t = 0, tri = 0
    while t + 2 < indices.count && roots.count < maxStrands {
      let a = indices[t], b = indices[t + 1], c = indices[t + 2]
      let ex = positions[b * 3] - positions[a * 3], ey = positions[b * 3 + 1] - positions[a * 3 + 1], ez = positions[b * 3 + 2] - positions[a * 3 + 2]
      let fx = positions[c * 3] - positions[a * 3], fy = positions[c * 3 + 1] - positions[a * 3 + 1], fz = positions[c * 3 + 2] - positions[a * 3 + 2]
      let area = 0.5 * hypot3(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx)
      carry += area * rate
      let count = Int(carry.rounded(.down))
      carry -= Double(count)
      var k = 0
      while k < count && roots.count < maxStrands {
        let r1 = hash(tri, k * 4).squareRoot()
        let r2 = hash(tri, k * 4 + 1)
        roots.append(Root(
          a: a, b: b, c: c, u: 1 - r1, v: r1 * (1 - r2), w: r1 * r2,
          seed: hash(tri, k * 4 + 2), length: 0.55 + 0.45 * hash(tri, k * 4 + 3)))
        k += 1
      }
      t += 3
      tri += 1
    }
    let rows = strandSegments + 1
    let perStrand = rows * 2
    let n = roots.count * perStrand
    var out = Strands()
    out.count = roots.count
    out.positions.reserveCapacity(n * 3)
    out.normals.reserveCapacity(n * 3)
    out.tangents.reserveCapacity(n * 3)
    out.uvs.reserveCapacity(n * 2)
    out.strand.reserveCapacity(n * 4)
    out.groom.reserveCapacity(n * 4)
    out.indices.reserveCapacity(roots.count * strandSegments * 6)
    func at(_ src: [Double], _ i: Int) -> Double { i < src.count ? src[i] : 0 }
    out.rootCorners.reserveCapacity(roots.count * 3)
    out.rootWeights.reserveCapacity(roots.count * 3)
    for (s, r) in roots.enumerated() {
      out.rootCorners += [r.a, r.b, r.c]
      out.rootWeights += [r.u, r.v, r.w]
      func lerp3(_ src: [Double], _ k: Int) -> Double {
        at(src, r.a * 3 + k) * r.u + at(src, r.b * 3 + k) * r.v + at(src, r.c * 3 + k) * r.w
      }
      let p = [lerp3(positions, 0), lerp3(positions, 1), lerp3(positions, 2)].map(Float.init)
      let nn = normalize(SIMD3(lerp3(normals, 0), lerp3(normals, 1), lerp3(normals, 2)))
      let nf = [Float(nn.x), Float(nn.y), Float(nn.z)]
      let tg = [lerp3(tangents, 0), lerp3(tangents, 1), lerp3(tangents, 2)].map(Float.init)
      let uv = [
        Float(at(uvs, r.a * 2) * r.u + at(uvs, r.b * 2) * r.v + at(uvs, r.c * 2) * r.w),
        Float(at(uvs, r.a * 2 + 1) * r.u + at(uvs, r.b * 2 + 1) * r.v + at(uvs, r.c * 2 + 1) * r.w),
      ]
      var g: [Float] = [0, 0, 0, 1]
      if let groom {
        for k in 0..<4 {
          g[k] = Float(Double(groom[r.a * 4 + k]) * r.u + Double(groom[r.b * 4 + k]) * r.v + Double(groom[r.c * 4 + k]) * r.w)
        }
      }
      for row in 0..<rows {
        for side in 0..<2 {
          out.positions += p
          out.normals += nf
          out.tangents += tg
          out.uvs += uv
          out.strand += [side == 0 ? -1 : 1, Float(Double(row) / Double(strandSegments)), Float(r.seed), Float(r.length)]
          out.groom += g
        }
      }
      for seg in 0..<strandSegments {
        let v0 = UInt32(s * perStrand + seg * 2)
        out.indices += [v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2]
      }
    }
    return out
  }

  /// Moves grown outline strands onto a deformed copy of the surface they grew on (web
  /// `updateScene3DFurStrandSurface`): each root keeps its triangle and barycentric weights and takes that triangle's
  /// new interpolated position, normal and tangent, and with `groom` its interpolated groom.
  public static func updateStrandSurface(
    _ strands: inout Strands, positions: [Double], normals: [Double], tangents: [Double], groom: [Float]? = nil
  ) {
    let perStrand = (strandSegments + 1) * 2
    func at(_ src: [Double], _ i: Int) -> Double { i < src.count ? src[i] : 0 }
    for s in 0..<strands.count {
      let a = strands.rootCorners[s * 3], b = strands.rootCorners[s * 3 + 1], c = strands.rootCorners[s * 3 + 2]
      let u = strands.rootWeights[s * 3], v = strands.rootWeights[s * 3 + 1], w = strands.rootWeights[s * 3 + 2]
      func lerp3(_ src: [Double], _ k: Int) -> Double { at(src, a * 3 + k) * u + at(src, b * 3 + k) * v + at(src, c * 3 + k) * w }
      let p = (Float(lerp3(positions, 0)), Float(lerp3(positions, 1)), Float(lerp3(positions, 2)))
      var nx = lerp3(normals, 0), ny = lerp3(normals, 1), nz = lerp3(normals, 2)
      let nl = hypot3(nx, ny, nz)
      if nl > 1e-12 { nx /= nl; ny /= nl; nz /= nl }
      let t = (Float(lerp3(tangents, 0)), Float(lerp3(tangents, 1)), Float(lerp3(tangents, 2)))
      var g: [Float] = []
      if let groom {
        g = (0..<4).map { k in Float(Double(groom[a * 4 + k]) * u + Double(groom[b * 4 + k]) * v + Double(groom[c * 4 + k]) * w) }
      }
      for k in 0..<perStrand {
        let o = (s * perStrand + k) * 3
        strands.positions[o] = p.0; strands.positions[o + 1] = p.1; strands.positions[o + 2] = p.2
        strands.normals[o] = Float(nx); strands.normals[o + 1] = Float(ny); strands.normals[o + 2] = Float(nz)
        strands.tangents[o] = t.0; strands.tangents[o + 1] = t.1; strands.tangents[o + 2] = t.2
        if !g.isEmpty {
          let o4 = (s * perStrand + k) * 4
          for ch in 0..<4 { strands.groom[o4 + ch] = g[ch] }
        }
      }
    }
  }

  /// The seam groups `vertexTangents` welds (web `scene3dTangentWeld`): vertices sharing a position and normal (to
  /// 1e-4), two or more to a group, in first-seen order. They depend only on how a mesh is built, so a mesh that deforms
  /// without tearing (a skin) can keep its own.
  public static func tangentWeld(positions: [Double], normals: [Double]) -> [[Int]] {
    let n = positions.count / 3
    func normal(_ i: Int) -> Double { i < normals.count ? normals[i] : 0 }
    var groups: [String: [Int]] = [:]
    var order: [String] = []
    func q(_ x: Double) -> Int { jsRoundInt(x * 1e4) }
    for i in 0..<n {
      let key = "\(q(positions[i * 3])),\(q(positions[i * 3 + 1])),\(q(positions[i * 3 + 2])),\(q(normal(i * 3))),\(q(normal(i * 3 + 1))),\(q(normal(i * 3 + 2)))"
      if groups[key] == nil { order.append(key) }
      groups[key, default: []].append(i)
    }
    return order.compactMap { key in groups[key].flatMap { $0.count > 1 ? $0 : nil } }
  }

  /// Per-vertex unit direction of growing texture u, projected off the normal (zero where the UVs give none), as web
  /// `computeVertexTangents`: each triangle's dP/du weighted by its UV area, welded across UV seams.
  public static func vertexTangents(
    positions: [Double], normals: [Double], uvs: [Double], indices: [Int], weld: [[Int]]? = nil
  ) -> [Double] {
    let n = positions.count / 3
    var acc = [Double](repeating: 0, count: n * 3)
    func uv(_ i: Int) -> Double { i < uvs.count ? uvs[i] : 0 }
    var t = 0
    while t + 2 < indices.count {
      let i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2]
      t += 3
      let e1 = SIMD3(positions[i1 * 3] - positions[i0 * 3], positions[i1 * 3 + 1] - positions[i0 * 3 + 1], positions[i1 * 3 + 2] - positions[i0 * 3 + 2])
      let e2 = SIMD3(positions[i2 * 3] - positions[i0 * 3], positions[i2 * 3 + 1] - positions[i0 * 3 + 1], positions[i2 * 3 + 2] - positions[i0 * 3 + 2])
      let du1 = uv(i1 * 2) - uv(i0 * 2), dv1 = uv(i1 * 2 + 1) - uv(i0 * 2 + 1)
      let du2 = uv(i2 * 2) - uv(i0 * 2), dv2 = uv(i2 * 2 + 1) - uv(i0 * 2 + 1)
      let det = du1 * dv2 - du2 * dv1
      if abs(det) < 1e-12 { continue }
      let s: Double = det > 0 ? 1 : -1
      let tv = (e1 * dv2 - e2 * dv1) * s
      for i in [i0, i1, i2] {
        acc[i * 3] += tv.x
        acc[i * 3 + 1] += tv.y
        acc[i * 3 + 2] += tv.z
      }
    }
    func normal(_ i: Int) -> Double { i < normals.count ? normals[i] : 0 }
    for list in weld ?? tangentWeld(positions: positions, normals: normals) {
      var sum = [0.0, 0.0, 0.0]
      for i in list { for k in 0..<3 { sum[k] += acc[i * 3 + k] } }
      for i in list { for k in 0..<3 { acc[i * 3 + k] = sum[k] } }
    }
    var out = [Double](repeating: 0, count: n * 3)
    for i in 0..<n {
      let nx = normal(i * 3), ny = normal(i * 3 + 1), nz = normal(i * 3 + 2)
      let d = acc[i * 3] * nx + acc[i * 3 + 1] * ny + acc[i * 3 + 2] * nz
      let x = acc[i * 3] - nx * d, y = acc[i * 3 + 1] - ny * d, z = acc[i * 3 + 2] - nz * d
      let l = (x * x + y * y + z * z).squareRoot()
      if l > 1e-9 {
        out[i * 3] = x / l
        out[i * 3 + 1] = y / l
        out[i * 3 + 2] = z / l
      }
    }
    return out
  }

  static func clamp01(_ x: Double) -> Double { min(1, max(0, x)) }

  /// Smoothstep on [e0, e1], as GLSL's.
  static func smoothstep(_ e0: Double, _ e1: Double, _ x: Double) -> Double {
    let t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3 - 2 * t)
  }

  /// JavaScript's Math.hypot of three values.
  static func hypot3(_ x: Double, _ y: Double, _ z: Double) -> Double { (x * x + y * y + z * z).squareRoot() }

  static func normalize(_ v: SIMD3<Double>) -> SIMD3<Double> {
    let l = (v * v).sum().squareRoot()
    return l > 1e-12 ? v / l : .zero
  }

  /// JavaScript's Math.round (halves round up), so keys and counts agree with web.
  static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }
  static func jsRoundInt(_ x: Double) -> Int { Int(jsRound(x)) }
}

extension BBAScene3DEvaluator {
  /// Every node's world matrix (column-major 4×4) in `pose`, keyed by node name (web `scene3dNodeWorldMatrices`): each
  /// node's translate, rotate and scale composed under its parent's, as the renderers and `raycast` place it.
  /// Invisible nodes are included.
  public static func nodeWorldMatrices(_ scene: BBAScene3D, pose: BBAScene3DEvaluatedPose) -> [String: [Double]] {
    func trs(_ t: BBAScene3DNodeTransform) -> [Double] {
      let cx = cos(t.rotateX), sx = sin(t.rotateX)
      let cy = cos(t.rotateY), sy = sin(t.rotateY)
      let cz = cos(t.rotateZ), sz = sin(t.rotateZ)
      let r00 = cz * cy, r01 = cz * sy * sx - sz * cx, r02 = cz * sy * cx + sz * sx
      let r10 = sz * cy, r11 = sz * sy * sx + cz * cx, r12 = sz * sy * cx - cz * sx
      let r20 = -sy, r21 = cy * sx, r22 = cy * cx
      return [
        r00 * t.scaleX, r10 * t.scaleX, r20 * t.scaleX, 0,
        r01 * t.scaleY, r11 * t.scaleY, r21 * t.scaleY, 0,
        r02 * t.scaleZ, r12 * t.scaleZ, r22 * t.scaleZ, 0,
        t.translateX, t.translateY, t.translateZ, 1,
      ]
    }
    func mul(_ a: [Double], _ b: [Double]) -> [Double] {
      var o = [Double](repeating: 0, count: 16)
      for c in 0..<4 {
        for r in 0..<4 {
          o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
        }
      }
      return o
    }
    var out: [String: [Double]] = [:]
    func walk(_ node: BBAScene3DNode, _ parent: [Double]) {
      let world = mul(parent, trs(pose.nodes[node.name] ?? node.base))
      out[node.name] = world
      for child in node.children { walk(child, world) }
    }
    let identity: [Double] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    for node in scene.nodes { walk(node, identity) }
    return out
  }
}

/// Fur motion state of every furry node of one renderer (web `Scene3DFurDynamics`).
public final class BBAScene3DFurDynamics {
  private struct SpringVec {
    var x: SIMD3<Double>
    var v: SIMD3<Double>
  }

  private struct NodeState {
    var time: Double
    var pos: SIMD3<Double>
    /// Rotation part of the world transform, column-major 3×3 (columns normalized).
    var rot: [Double]
    var lin: SpringVec
    var ang: SpringVec
    var settled: Bool
    var uniforms: BBAScene3DFurMotionUniforms
  }

  private var states: [String: NodeState] = [:]
  private var windActive = false

  public init() {}

  /// Steps node `key`'s fur to `timeSec` (once per time: later calls at the same time return the same uniforms) given
  /// its column-major world transform (16 values), and returns the vertex stage's motion uniforms. With
  /// `reduceMotion` the coat only hangs under gravity.
  public func motion(
    key: String,
    world: [Double],
    material mat: BBAScene3DFurMotionMaterial,
    wind: BBAScene3DWind?,
    timeSec: Double,
    reduceMotion: Bool = false
  ) -> BBAScene3DFurMotionUniforms {
    let activeWind = reduceMotion ? nil : wind
    if activeWind?.isActive == true { windActive = true }
    let pos = SIMD3(world[12], world[13], world[14])
    let cols = [0, 4, 8].map { SIMD3(world[$0], world[$0 + 1], world[$0 + 2]) }
    var scale = cols.map { ($0 * $0).sum().squareRoot() }.reduce(0, +) / 3
    if scale == 0 || !scale.isFinite { scale = 1 }
    let rotCols = cols.map(BBAScene3DFur.normalize)
    let rot = rotCols.flatMap { [$0.x, $0.y, $0.z] }
    let rest = BBAScene3DFur.restBend(mat, wind: activeWind, timeSec: timeSec)

    var state: NodeState
    let previous = states[key]
    let dt = previous.map { timeSec - $0.time } ?? 0
    if previous == nil || dt < 0 || dt > BBAScene3DFur.maxGap || reduceMotion {
      // Start (or restart) at rest: gravity and the mean wind, no inertia.
      state = NodeState(
        time: timeSec, pos: pos, rot: rot,
        lin: SpringVec(x: rest, v: .zero), ang: SpringVec(x: .zero, v: .zero),
        settled: true, uniforms: .zero)
    } else if dt > 0, var s = previous {
      let k = BBAScene3DFur.clamp01(mat.furStiffness)
      let drag = BBAScene3DFur.drag * (1 - 0.8 * k)
      let velocity = (pos - s.pos) / dt
      let spin = Self.rotationVector(next: rot, prev: s.rot)
      let linTarget = rest - drag * velocity
      let angTarget = -drag * scale * spin / dt
      let spring = BBAScene3DFur.spring(mat)
      let linSettled = Self.stepSpring(&s.lin, target: linTarget, spring: spring, dt: dt)
      let angSettled = Self.stepSpring(&s.ang, target: angTarget, spring: spring, dt: dt)
      s.settled = linSettled && angSettled && (velocity * velocity).sum().squareRoot() < 1e-6
        && (spin * spin).sum().squareRoot() < 1e-9
      s.time = timeSec
      s.pos = pos
      s.rot = rot
      state = s
    } else {
      return previous!.uniforms
    }

    // World → local directions: the transpose of the rotation.
    func toLocal(_ v: SIMD3<Double>) -> SIMD3<Double> {
      SIMD3(
        rot[0] * v.x + rot[1] * v.y + rot[2] * v.z,
        rot[3] * v.x + rot[4] * v.y + rot[5] * v.z,
        rot[6] * v.x + rot[7] * v.y + rot[8] * v.z)
    }
    let bend = toLocal(state.lin.x)
    let swirl = toLocal(state.ang.x)
    var gust = SIMD3<Double>.zero
    if let w = activeWind, w.isActive {
      let k = BBAScene3DFur.clamp01(mat.furStiffness)
      let amp = w.strength * BBAScene3DFur.clamp01(w.gust) * BBAScene3DFur.ripple * (1 - 0.6 * k)
      gust = toLocal(BBAScene3DFur.normalize(SIMD3(w.direction.x, w.direction.y, w.direction.z)) * amp)
    }
    let phase = (timeSec * BBAScene3DFur.rippleSpeed).truncatingRemainder(dividingBy: 2 * Double.pi)
    state.uniforms = BBAScene3DFurMotionUniforms(
      bend: SIMD4(bend, mat.furFlowRotation),
      swirl: SIMD4(swirl, max(0, mat.furFlow)),
      wind: SIMD4(gust, phase))
    states[key] = state
    return state.uniforms
  }

  /// Whether the fur still moves: a spring hasn't settled or a wind blows. Hosts keep drawing frames while true.
  public var active: Bool {
    windActive || states.values.contains { !$0.settled }
  }

  /// Forgets nodes not stepped since the last call (removed or no longer furry) and clears the wind flag.
  public func endFrame(seen: Set<String>) {
    for key in states.keys where !seen.contains(key) { states[key] = nil }
    windActive = false
  }

  public func reset() {
    states.removeAll()
    windActive = false
  }

  private static func stepSpring(_ s: inout SpringVec, target: SIMD3<Double>, spring: BBASpringParams, dt: Double) -> Bool {
    var settled = true
    for i in 0..<3 {
      let r = BBAComponent.stepSpring(value: s.x[i], velocity: s.v[i], target: target[i], spring: spring, dt: dt)
      s.x[i] = r.value
      s.v[i] = r.velocity
      settled = settled && r.settled
    }
    return settled
  }

  /// World rotation vector (axis × angle) taking orientation `prev` to `next` (column-major 3×3 rotations).
  private static func rotationVector(next: [Double], prev: [Double]) -> SIMD3<Double> {
    // R = next · prevᵀ, element (row i, column j) = Σk next[k·3 + i] · prev[k·3 + j].
    func r(_ i: Int, _ j: Int) -> Double { next[i] * prev[j] + next[3 + i] * prev[3 + j] + next[6 + i] * prev[6 + j] }
    let sx = r(2, 1) - r(1, 2)
    let sy = r(0, 2) - r(2, 0)
    let sz = r(1, 0) - r(0, 1)
    let c = min(1, max(-1, (r(0, 0) + r(1, 1) + r(2, 2) - 1) / 2))
    let angle = acos(c)
    let sinLen = (sx * sx + sy * sy + sz * sz).squareRoot()
    if sinLen < 1e-12 { return .zero }
    let f = angle / sinLen
    return SIMD3(sx * f, sy * f, sz * f)
  }
}
