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
    let pixels = (pileLength * viewportHeight) / (2 * tan((fovDeg * Double.pi) / 360) * max(distance, 1e-3))
    return min(maxShells, max(minShells, Int(jsRound(pixels / 1.25))))
  }

  /// Fin geometry for a furry mesh (spec/scene3d.md §4.1, Fur fins): one quad standing on every edge of the mesh.
  public struct Fins: Sendable, Equatable {
    public var positions: [Float] = []
    public var normals: [Float] = []
    public var uvs: [Float] = []
    public var tangents: [Float] = []
    /// Per vertex: (unit local edge direction, height in the pile: 0 at the root, 1 at the tip).
    public var fin: [Float] = []
    public var indices: [UInt32] = []
  }

  /// Silhouette fins for a triangle mesh, exactly as web `buildScene3DFurFins`: every edge (welded by position, so UV
  /// seams get one fin) becomes a quad of four vertices, two at the root and two at the tip, each copying the position,
  /// normal, UV and tangent of the edge's end it stands on. Edges are visited in triangle order.
  public static func buildFins(
    positions: [Double], normals: [Double], uvs: [Double], tangents: [Double], indices: [Int]
  ) -> Fins {
    func key(_ i: Int) -> String {
      "\(jsRoundInt(positions[i * 3] * 1e5)),\(jsRoundInt(positions[i * 3 + 1] * 1e5)),\(jsRoundInt(positions[i * 3 + 2] * 1e5))"
    }
    var seen = Set<String>()
    var edges: [(Int, Int)] = []
    var t = 0
    while t + 2 < indices.count {
      for e in 0..<3 {
        let a = indices[t + e], b = indices[t + (e + 1) % 3]
        let ka = key(a), kb = key(b)
        if ka == kb { continue }
        let id = ka < kb ? "\(ka)|\(kb)" : "\(kb)|\(ka)"
        if !seen.insert(id).inserted { continue }
        edges.append((a, b))
      }
      t += 3
    }
    var out = Fins()
    let n = edges.count * 4
    out.positions.reserveCapacity(n * 3)
    out.normals.reserveCapacity(n * 3)
    out.tangents.reserveCapacity(n * 3)
    out.uvs.reserveCapacity(n * 2)
    out.fin.reserveCapacity(n * 4)
    out.indices.reserveCapacity(edges.count * 6)
    for (e, (a, b)) in edges.enumerated() {
      let dx = positions[b * 3] - positions[a * 3]
      let dy = positions[b * 3 + 1] - positions[a * 3 + 1]
      let dz = positions[b * 3 + 2] - positions[a * 3 + 2]
      var len = (dx * dx + dy * dy + dz * dz).squareRoot()
      if len == 0 { len = 1 }
      // Root a, root b, tip b, tip a.
      for (src, h) in [(a, 0.0), (b, 0.0), (b, 1.0), (a, 1.0)] {
        for k in 0..<3 {
          out.positions.append(Float(positions[src * 3 + k]))
          out.normals.append(Float(normals[src * 3 + k]))
          out.tangents.append(Float(src * 3 + k < tangents.count ? tangents[src * 3 + k] : 0))
        }
        out.uvs.append(Float(src * 2 < uvs.count ? uvs[src * 2] : 0))
        out.uvs.append(Float(src * 2 + 1 < uvs.count ? uvs[src * 2 + 1] : 0))
        out.fin += [Float(dx / len), Float(dy / len), Float(dz / len), Float(h)]
      }
      let base = UInt32(e * 4)
      out.indices += [base, base + 1, base + 2, base, base + 2, base + 3]
    }
    return out
  }

  /// Per-vertex unit direction of growing texture u, projected off the normal (zero where the UVs give none), as web
  /// `computeVertexTangents`: each triangle's dP/du weighted by its UV area, welded across UV seams.
  public static func vertexTangents(positions: [Double], normals: [Double], uvs: [Double], indices: [Int]) -> [Double] {
    let n = positions.count / 3
    var acc = [Double](repeating: 0, count: n * 3)
    func uv(_ i: Int) -> Double { i < uvs.count ? uvs[i] : 0 }
    var t = 0
    while t + 2 < indices.count {
      let i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2]
      t += 3
      let e1 = (0..<3).map { positions[i1 * 3 + $0] - positions[i0 * 3 + $0] }
      let e2 = (0..<3).map { positions[i2 * 3 + $0] - positions[i0 * 3 + $0] }
      let du1 = uv(i1 * 2) - uv(i0 * 2), dv1 = uv(i1 * 2 + 1) - uv(i0 * 2 + 1)
      let du2 = uv(i2 * 2) - uv(i0 * 2), dv2 = uv(i2 * 2 + 1) - uv(i0 * 2 + 1)
      let det = du1 * dv2 - du2 * dv1
      if abs(det) < 1e-12 { continue }
      let s: Double = det > 0 ? 1 : -1
      for i in [i0, i1, i2] {
        for k in 0..<3 { acc[i * 3 + k] += (e1[k] * dv2 - e2[k] * dv1) * s }
      }
    }
    func normal(_ i: Int) -> Double { i < normals.count ? normals[i] : 0 }
    var groups: [String: [Int]] = [:]
    var order: [String] = []
    func q(_ x: Double) -> Int { jsRoundInt(x * 1e4) }
    for i in 0..<n {
      let key = "\(q(positions[i * 3])),\(q(positions[i * 3 + 1])),\(q(positions[i * 3 + 2])),\(q(normal(i * 3))),\(q(normal(i * 3 + 1))),\(q(normal(i * 3 + 2)))"
      if groups[key] == nil { order.append(key) }
      groups[key, default: []].append(i)
    }
    for key in order {
      guard let list = groups[key], list.count > 1 else { continue }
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

  static func normalize(_ v: SIMD3<Double>) -> SIMD3<Double> {
    let l = (v * v).sum().squareRoot()
    return l > 1e-12 ? v / l : .zero
  }

  /// JavaScript's Math.round (halves round up), so keys and counts agree with web.
  static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }
  static func jsRoundInt(_ x: Double) -> Int { Int(jsRound(x)) }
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
