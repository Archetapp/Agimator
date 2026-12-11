import Foundation

// Scene3D character rigging (spec/scene3d.md §5.5, §6.3.1): pivots, joint world matrices, linear-blend skinning,
// two-bone IK, world pins and damped-spring secondary motion.
//
// A line-for-line port of the web reference `web/src/scene3d-rig.ts`: column-major 4×4 matrices as 16 Doubles,
// quaternions as (x, y, z, w), Euler angles composed as R = Rz · Ry · Rx (SceneKit order, the same as every
// renderer's TRS), with the same arithmetic in the same order so results match web and Android to 1e-4.

/// Per-vertex joint influences: `k` slots per vertex, joint indices into `skin.joints` and weights summing to 1.
public struct BBAScene3DSkinWeights: Sendable {
  public let k: Int
  public let joints: [Int]
  public let weights: [Double]
}

/// Lazily computed rig data of one prepared scene (skin weights), shared by copies of the scene value.
public final class BBAScene3DRigCache: @unchecked Sendable {
  private let lock = NSLock()
  private var weights: [String: BBAScene3DSkinWeights] = [:]

  public init() {}

  func skinWeights(_ key: String, make: () -> BBAScene3DSkinWeights) -> BBAScene3DSkinWeights {
    lock.lock()
    if let w = weights[key] {
      lock.unlock()
      return w
    }
    lock.unlock()
    let w = make()
    lock.lock()
    weights[key] = w
    lock.unlock()
    return w
  }
}

/// Persistent state of a rig across frames: spring particles and the fixed-step time accumulator. A renderer keeps
/// one; a stateless solve (inspection, raycasts) leaves every spring at rest on its goal.
public final class BBAScene3DRigState {
  struct SpringParticle {
    var p: BBAVec3
    var v: BBAVec3
  }

  var springs: [Int: SpringParticle] = [:]
  public internal(set) var accumulator: Double = 0
  /// False while a `springFollow` is still moving toward rest.
  public internal(set) var settled = true
  private var lastTimeSec: Double?

  public init() {}

  /// Seconds since the previous call (0 on the first), clamped to `[0, 0.05]`.
  public func advance(_ timeSec: Double) -> Double {
    let dt = lastTimeSec.map { min(0.05, max(0, timeSec - $0)) } ?? 0
    lastTimeSec = timeSec
    return dt
  }

  public func reset() {
    springs.removeAll()
    accumulator = 0
    settled = true
    lastTimeSec = nil
  }
}

public enum BBAScene3DRig {
  public typealias Mat4 = [Double]
  typealias Quat = (x: Double, y: Double, z: Double, w: Double)

  /// Fixed simulation step for `springFollow` (s): every runtime steps the same, so springs match across platforms.
  public static let springStep = 1.0 / 240.0
  /// Most substeps one solve runs (0.2 s of simulation); a longer gap drops the rest.
  public static let springMaxSteps = 48
  /// Normalized influences under this share are dropped from auto-weights, so far joints don't drag a surface.
  public static let skinWeightCutoff = 0.01

  // MARK: - Matrix and quaternion helpers

  static func identity() -> Mat4 {
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  }

  static func mul(_ a: Mat4, _ b: Mat4) -> Mat4 {
    var out = [Double](repeating: 0, count: 16)
    for c in 0..<4 {
      for r in 0..<4 {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
      }
    }
    return out
  }

  /// General 4×4 inverse (cofactor expansion); returns identity for a singular matrix.
  static func invert(_ m: Mat4) -> Mat4 {
    let a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3]
    let a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7]
    let a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11]
    let a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15]
    let b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10
    let b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12
    let b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30
    let b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
    if abs(det) < 1e-12 { return identity() }
    let inv = 1 / det
    var out = [Double](repeating: 0, count: 16)
    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * inv
    out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * inv
    out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * inv
    out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * inv
    out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * inv
    out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * inv
    out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * inv
    out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * inv
    out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * inv
    out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * inv
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * inv
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * inv
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * inv
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * inv
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * inv
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * inv
    return out
  }

  static func xformPoint(_ m: Mat4, _ p: BBAVec3) -> BBAVec3 {
    (
      m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
      m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
      m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14]
    )
  }

  static func xformDir(_ m: Mat4, _ v: BBAVec3) -> BBAVec3 {
    (
      m[0] * v.x + m[4] * v.y + m[8] * v.z,
      m[1] * v.x + m[5] * v.y + m[9] * v.z,
      m[2] * v.x + m[6] * v.y + m[10] * v.z
    )
  }

  static func sub(_ a: BBAVec3, _ b: BBAVec3) -> BBAVec3 { (a.x - b.x, a.y - b.y, a.z - b.z) }
  static func add(_ a: BBAVec3, _ b: BBAVec3) -> BBAVec3 { (a.x + b.x, a.y + b.y, a.z + b.z) }
  static func scale(_ a: BBAVec3, _ s: Double) -> BBAVec3 { (a.x * s, a.y * s, a.z * s) }
  static func dot(_ a: BBAVec3, _ b: BBAVec3) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }
  static func cross(_ a: BBAVec3, _ b: BBAVec3) -> BBAVec3 {
    (a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
  }
  static func len(_ a: BBAVec3) -> Double { sqrt(dot(a, a)) }
  static func normalize(_ a: BBAVec3) -> BBAVec3 {
    let l = len(a)
    return l > 1e-12 ? (a.x / l, a.y / l, a.z / l) : (0, 0, 0)
  }

  static func quatMul(_ a: Quat, _ b: Quat) -> Quat {
    (
      a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
      a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
      a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
      a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
    )
  }

  static func quatConj(_ q: Quat) -> Quat { (-q.x, -q.y, -q.z, q.w) }

  static func quatNormalize(_ q: Quat) -> Quat {
    let l = sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w)
    return l > 1e-12 ? (q.x / l, q.y / l, q.z / l, q.w / l) : (0, 0, 0, 1)
  }

  /// Quaternion for R = Rz(rz) · Ry(ry) · Rx(rx).
  static func quatFromEuler(_ rx: Double, _ ry: Double, _ rz: Double) -> Quat {
    let qx: Quat = (sin(rx / 2), 0, 0, cos(rx / 2))
    let qy: Quat = (0, sin(ry / 2), 0, cos(ry / 2))
    let qz: Quat = (0, 0, sin(rz / 2), cos(rz / 2))
    return quatMul(quatMul(qz, qy), qx)
  }

  /// Row-major 3×3 rotation matrix of a unit quaternion.
  static func quatToMat3(_ q: Quat) -> [Double] {
    let x = q.x, y = q.y, z = q.z, w = q.w
    return [
      1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
    ]
  }

  /// Quaternion of a row-major orthonormal 3×3 rotation matrix (Shepperd's method).
  static func quatFromMat3(_ r: [Double]) -> Quat {
    let m00 = r[0], m01 = r[1], m02 = r[2], m10 = r[3], m11 = r[4], m12 = r[5], m20 = r[6], m21 = r[7], m22 = r[8]
    let tr = m00 + m11 + m22
    let q: Quat
    if tr > 0 {
      let s = sqrt(tr + 1) * 2
      q = ((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s)
    } else if m00 > m11 && m00 > m22 {
      let s = sqrt(1 + m00 - m11 - m22) * 2
      q = (0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s)
    } else if m11 > m22 {
      let s = sqrt(1 + m11 - m00 - m22) * 2
      q = ((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s)
    } else {
      let s = sqrt(1 + m22 - m00 - m11) * 2
      q = ((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s)
    }
    return quatNormalize(q)
  }

  /// JavaScript `Math.round`: halves round toward +∞.
  private static func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

  /// Euler angles (R = Rz · Ry · Rx) of a unit quaternion, each wrapped to the value nearest `near`.
  static func eulerFromQuat(_ q: Quat, near: BBAVec3) -> BBAVec3 {
    let r = quatToMat3(q)
    let r20 = max(-1, min(1, r[6]))
    let rx: Double, rz: Double
    let ry = -asin(r20)
    if abs(r20) < 0.999999 {
      rx = atan2(r[7], r[8])
      rz = atan2(r[3], r[0])
    } else {
      // Gimbal lock: fold all roll into X.
      rx = atan2(-r[5], r[4])
      rz = 0
    }
    let tau = Double.pi * 2
    func wrapNear(_ a: Double, _ ref: Double) -> Double { a + jsRound((ref - a) / tau) * tau }
    return (wrapNear(rx, near.x), wrapNear(ry, near.y), wrapNear(rz, near.z))
  }

  /// Shortest-arc rotation taking direction `from` onto direction `to`.
  static func quatBetween(_ from: BBAVec3, _ to: BBAVec3) -> Quat {
    let a = normalize(from), b = normalize(to)
    let d = dot(a, b)
    if d > 0.999999 { return (0, 0, 0, 1) }
    if d < -0.999999 {
      var axis = cross((1, 0, 0), a)
      if len(axis) < 1e-6 { axis = cross((0, 1, 0), a) }
      axis = normalize(axis)
      return (axis.x, axis.y, axis.z, 0)
    }
    let c = cross(a, b)
    return quatNormalize((c.x, c.y, c.z, 1 + d))
  }

  static func quatAngle(_ q: Quat) -> Double {
    2 * acos(min(1, abs(q.w)))
  }

  /// Scales a rotation's angle by `t` (slerp from identity).
  static func quatScaleAngle(_ q: Quat, _ t: Double) -> Quat {
    if t >= 1 { return q }
    let half = acos(max(-1, min(1, q.w)))
    let s = sin(half)
    if s < 1e-9 { return (0, 0, 0, 1) }
    let nh = half * max(0, t)
    let k = sin(nh) / s
    return (q.x * k, q.y * k, q.z * k, cos(nh))
  }

  /// Rotation part of a matrix's linear 3×3 with per-column scale removed (row-major).
  static func rotationRows(_ m: Mat4) -> [Double] {
    let c0 = normalize((m[0], m[1], m[2]))
    let c1 = normalize((m[4], m[5], m[6]))
    let c2 = normalize((m[8], m[9], m[10]))
    return [c0.x, c1.x, c2.x, c0.y, c1.y, c2.y, c0.z, c1.z, c2.z]
  }

  // MARK: - Local and world matrices (pivot-aware)

  /// A node's local matrix: `T(position) · T(pivot) · Rz · Ry · Rx · S · T(-pivot)`. Rotation and scale turn about
  /// `pivot`, which a renderer with a plain TRS gets by using `pivotTranslation` as the translation.
  public static func localMatrix(node: BBAScene3DNode?, _ t: BBAScene3DNodeTransform) -> Mat4 {
    let cx = cos(t.rotateX), sx = sin(t.rotateX)
    let cy = cos(t.rotateY), sy = sin(t.rotateY)
    let cz = cos(t.rotateZ), sz = sin(t.rotateZ)
    let r00 = cz * cy, r01 = cz * sy * sx - sz * cx, r02 = cz * sy * cx + sz * sx
    let r10 = sz * cy, r11 = sz * sy * sx + cz * cx, r12 = sz * sy * cx - cz * sx
    let r20 = -sy, r21 = cy * sx, r22 = cy * cx
    var m = [Double](repeating: 0, count: 16)
    m[0] = r00 * t.scaleX; m[1] = r10 * t.scaleX; m[2] = r20 * t.scaleX
    m[4] = r01 * t.scaleY; m[5] = r11 * t.scaleY; m[6] = r21 * t.scaleY
    m[8] = r02 * t.scaleZ; m[9] = r12 * t.scaleZ; m[10] = r22 * t.scaleZ
    let tr = pivotTranslationFromLinear(node?.pivot, m, t)
    m[12] = tr.x; m[13] = tr.y; m[14] = tr.z; m[15] = 1
    return m
  }

  private static func pivotTranslationFromLinear(_ pivot: BBAVec3?, _ m: Mat4, _ t: BBAScene3DNodeTransform) -> BBAVec3 {
    guard let pivot, !(pivot.x == 0 && pivot.y == 0 && pivot.z == 0) else { return (t.translateX, t.translateY, t.translateZ) }
    let px = pivot.x, py = pivot.y, pz = pivot.z
    return (
      t.translateX + px - (m[0] * px + m[4] * py + m[8] * pz),
      t.translateY + py - (m[1] * px + m[5] * py + m[9] * pz),
      t.translateZ + pz - (m[2] * px + m[6] * py + m[10] * pz)
    )
  }

  /// The translation a plain `T · Rz·Ry·Rx · S` must use so the node turns about its `pivot`: `t + p − R·S·p`.
  public static func pivotTranslation(node: BBAScene3DNode?, _ t: BBAScene3DNodeTransform) -> BBAVec3 {
    guard let node, !(node.pivot.x == 0 && node.pivot.y == 0 && node.pivot.z == 0) else {
      return (t.translateX, t.translateY, t.translateZ)
    }
    let m = localMatrix(node: node, t)
    return (m[12], m[13], m[14])
  }

  /// World matrices of every node under `roots` at `nodes` (missing node transforms fall back to the node's `base`).
  public static func worldMatrices(roots: [BBAScene3DNode], nodes: [String: BBAScene3DNodeTransform]?) -> [String: Mat4] {
    var out: [String: Mat4] = [:]
    func walk(_ list: [BBAScene3DNode], _ parent: Mat4) {
      for n in list {
        let t = nodes?[n.name] ?? n.base
        let w = mul(parent, localMatrix(node: n, t))
        out[n.name] = w
        walk(n.children, w)
      }
    }
    walk(roots, identity())
    return out
  }

  /// World matrices of every node at `nodes` (missing node transforms fall back to the node's bind `base`).
  public static func worldMatrices(_ scene: BBAScene3D, nodes: [String: BBAScene3DNodeTransform]?) -> [String: Mat4] {
    worldMatrices(roots: scene.nodes, nodes: nodes)
  }

  /// Bind-pose (rest) world matrices: every node at its declared `base` transform.
  public static func bindMatrices(_ scene: BBAScene3D) -> [String: Mat4] {
    scene.rigBindMatrices.isEmpty ? worldMatrices(scene, nodes: nil) : scene.rigBindMatrices
  }

  /// World position of a node's pivot (a joint's head).
  public static func nodeHead(_ node: BBAScene3DNode, world: Mat4) -> BBAVec3 {
    xformPoint(world, node.pivot)
  }

  /// World position of a joint's tail: the head of its first child `joint`, else `length` along local `+Y` from the
  /// pivot, else the head itself (a zero-length bone).
  public static func nodeTail(_ scene: BBAScene3D, node: BBAScene3DNode, worlds: [String: Mat4]) -> BBAVec3 {
    let world = worlds[node.name] ?? identity()
    if let childJoint = node.children.first(where: { $0.type == .joint }) {
      return nodeHead(childJoint, world: worlds[childJoint.name] ?? identity())
    }
    if node.length > 0 { return xformPoint(world, (node.pivot.x, node.pivot.y + node.length, node.pivot.z)) }
    return nodeHead(node, world: world)
  }

  // MARK: - Linear-blend skinning

  private static func distanceToSegment(_ p: BBAVec3, _ a: BBAVec3, _ b: BBAVec3) -> Double {
    let ab = sub(b, a)
    let l2 = dot(ab, ab)
    if l2 < 1e-12 { return len(sub(p, a)) }
    let t = max(0, min(1, dot(sub(p, a), ab) / l2))
    return len(sub(p, add(a, scale(ab, t))))
  }

  /// Keeps the `k` largest weights (earlier joint wins a tie) and renormalizes them to sum to 1; with `cutoff`, then
  /// zeroes any share under it and renormalizes again.
  private static func topInfluences(
    _ raw: [Double], _ k: Int, _ outJoints: inout [Int], _ outWeights: inout [Double], _ offset: Int, cutoff: Double = 0
  ) {
    let order = raw.indices.sorted { a, b in raw[a] != raw[b] ? raw[a] > raw[b] : a < b }
    var sum = 0.0
    for s in 0..<k {
      let j: Int? = s < order.count ? order[s] : nil
      let w = j.map { max(0, raw[$0]) } ?? 0
      outJoints[offset + s] = j ?? 0
      outWeights[offset + s] = w
      sum += w
    }
    if sum <= 1e-12 {
      for s in 0..<k { outWeights[offset + s] = s == 0 ? 1 : 0 }
      outJoints[offset] = 0
      return
    }
    for s in 0..<k { outWeights[offset + s] = outWeights[offset + s] / sum }
    if cutoff <= 0 { return }
    var kept = 0.0
    for s in 0..<k {
      if outWeights[offset + s] < cutoff { outWeights[offset + s] = 0 }
      kept += outWeights[offset + s]
    }
    for s in 0..<k { outWeights[offset + s] = outWeights[offset + s] / kept }
  }

  /// Automatic weights from bone proximity (spec/scene3d.md §5.5): each vertex, in bind-pose world space, weighs joint
  /// `j` by `1 / max(d_j, 1e-4)^falloff`, where `d_j` is its distance to the joint's bone segment (head → tail), then
  /// keeps the `influences` largest, normalizes them, drops any share under `skinWeightCutoff` and normalizes again.
  public static func autoWeights(_ scene: BBAScene3D, node: BBAScene3DNode, positions: [Double]) -> BBAScene3DSkinWeights {
    guard let skin = node.skin else { return BBAScene3DSkinWeights(k: 0, joints: [], weights: []) }
    let bind = bindMatrices(scene)
    let nodeBind = bind[node.name] ?? identity()
    let segments: [(BBAVec3, BBAVec3)] = skin.joints.map { jn in
      guard let j = scene.nodeMap[jn], let jb = bind[jn] else { return ((0, 0, 0), (0, 0, 0)) }
      return (nodeHead(j, world: jb), nodeTail(scene, node: j, worlds: bind))
    }
    let k = min(skin.influences, skin.joints.count)
    let count = positions.count / 3
    var joints = [Int](repeating: 0, count: count * k)
    var weights = [Double](repeating: 0, count: count * k)
    var raw = [Double](repeating: 0, count: skin.joints.count)
    for v in 0..<count {
      let p = xformPoint(nodeBind, (positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]))
      for j in 0..<segments.count {
        let d = max(distanceToSegment(p, segments[j].0, segments[j].1), 1e-4)
        raw[j] = 1 / pow(d, skin.falloff)
      }
      topInfluences(raw, k, &joints, &weights, v * k, cutoff: skinWeightCutoff)
    }
    return BBAScene3DSkinWeights(k: k, joints: joints, weights: weights)
  }

  /// Explicit `mesh` weights: output vertex `i` takes the row of the first source vertex at exactly the same position
  /// (flat shading splits one source vertex into several output vertices), else of the nearest source vertex.
  private static func explicitWeights(node: BBAScene3DNode, positions: [Double]) -> BBAScene3DSkinWeights {
    guard let skin = node.skin, let rows = skin.weights else { return BBAScene3DSkinWeights(k: 0, joints: [], weights: []) }
    let k = min(skin.influences, skin.joints.count)
    let count = positions.count / 3
    var joints = [Int](repeating: 0, count: count * k)
    var weights = [Double](repeating: 0, count: count * k)
    var exact: [ExactPositionKey: Int] = [:]
    exact.reserveCapacity(node.vertices.count)
    for s in node.vertices.indices.reversed() {
      exact[ExactPositionKey(node.vertices[s])] = s
    }
    for v in 0..<count {
      let p: BBAVec3 = (positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
      var best = exact[ExactPositionKey(p)] ?? -1
      if best < 0 {
        var bestD = Double.infinity
        best = 0
        for s in 0..<node.vertices.count {
          let d = len(sub(p, node.vertices[s]))
          if d < bestD {
            bestD = d
            best = s
          }
        }
      }
      topInfluences(best < rows.count ? rows[best] : [1], k, &joints, &weights, v * k)
    }
    return BBAScene3DSkinWeights(k: k, joints: joints, weights: weights)
  }

  /// A vertex position keyed on its exact coordinates (web keys on `"x,y,z"`; `0` and `-0` match there and here).
  private struct ExactPositionKey: Hashable {
    let x: Double, y: Double, z: Double
    init(_ p: BBAVec3) { (x, y, z) = (p.0, p.1, p.2) }
  }

  /// Skin weights for one submesh, cached per node, material slot and vertex count.
  public static func skinWeights(_ scene: BBAScene3D, node: BBAScene3DNode, slot: Int, positions: [Double]) -> BBAScene3DSkinWeights {
    let key = "\(node.name):\(slot):\(positions.count)"
    return scene.rigCache.skinWeights(key) {
      node.skin?.weights != nil && node.type == .mesh
        ? explicitWeights(node: node, positions: positions)
        : autoWeights(scene, node: node, positions: positions)
    }
  }

  /// Skin matrices, one per joint: `S_j = M⁻¹ · W_j · B_j⁻¹ · M_bind`, where `M` is the skinned node's world matrix,
  /// `W_j` the joint's world matrix at the pose and `B_j` at bind. A vertex `v` of the node lands at `Σ w_j S_j v` in
  /// the node's own space, so the surface follows the joints whatever the node's own transform (as in glTF).
  public static func skinMatrices(_ scene: BBAScene3D, node: BBAScene3DNode, worlds: [String: Mat4]) -> [Mat4] {
    let bind = bindMatrices(scene)
    let m = worlds[node.name] ?? identity()
    let mInv = invert(m)
    let mBind = bind[node.name] ?? identity()
    return (node.skin?.joints ?? []).map { jn in
      guard let w = worlds[jn], let b = bind[jn] else { return identity() }
      return mul(mul(mul(mInv, w), invert(b)), mBind)
    }
  }

  /// Deforms a skinned node's meshes to `pose` (which should already be rig-solved): positions by `Σ w_j S_j v`,
  /// normals by the weighted cofactor (inverse-transpose) of each `S_j`'s linear part, renormalized.
  /// `restMeshes` supplies bind-pose vertex positions for weights when the topology matches.
  public static func skinMeshes(
    _ scene: BBAScene3D,
    node: BBAScene3DNode,
    pose: BBAScene3DEvaluatedPose,
    meshes: [BBAScene3DEvaluator.IndexedMesh],
    restMeshes: (() -> [BBAScene3DEvaluator.IndexedMesh])? = nil
  ) -> [BBAScene3DEvaluator.IndexedMesh] {
    guard let skin = node.skin, !skin.joints.isEmpty else { return meshes }
    let worlds = worldMatrices(scene, nodes: pose.nodes)
    let mats = skinMatrices(scene, node: node, worlds: worlds)
    let cof: [[Double]] = mats.map { s in
      // Cofactor matrix of the linear part (det · inverse-transpose), sign-corrected for mirrored joints.
      let a = s[0], b = s[4], c = s[8], d = s[1], e = s[5], f = s[9], g = s[2], h = s[6], i = s[10]
      let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
      let sg: Double = det < 0 ? -1 : 1
      return [
        sg * (e * i - f * h), sg * (f * g - d * i), sg * (d * h - e * g),
        sg * (c * h - b * i), sg * (a * i - c * g), sg * (b * g - a * h),
        sg * (b * f - c * e), sg * (c * d - a * f), sg * (a * e - b * d),
      ]
    }
    var rest: [BBAScene3DEvaluator.IndexedMesh]? = nil
    return meshes.enumerated().map { mi, mesh in
      var source = mesh.positions
      if let restMeshes {
        if rest == nil { rest = restMeshes() }
        if let r = rest, mi < r.count, r[mi].positions.count == mesh.positions.count { source = r[mi].positions }
      }
      let sw = skinWeights(scene, node: node, slot: mesh.materialSlot * 1000 + mi, positions: source)
      let n = mesh.positions.count / 3
      var positions = [Double](repeating: 0, count: mesh.positions.count)
      var normals = [Double](repeating: 0, count: mesh.normals.count)
      let mp = mesh.positions, mn = mesh.normals
      for v in 0..<n {
        let px = mp[v * 3], py = mp[v * 3 + 1], pz = mp[v * 3 + 2]
        let nx = v * 3 < mn.count ? mn[v * 3] : 0
        let ny = v * 3 + 1 < mn.count ? mn[v * 3 + 1] : 0
        let nz = v * 3 + 2 < mn.count ? mn[v * 3 + 2] : 0
        var ox = 0.0, oy = 0.0, oz = 0.0, qx = 0.0, qy = 0.0, qz = 0.0
        for s in 0..<sw.k {
          let w = sw.weights[v * sw.k + s]
          if w == 0 { continue }
          let j = sw.joints[v * sw.k + s]
          let m = mats[j]
          ox += w * (m[0] * px + m[4] * py + m[8] * pz + m[12])
          oy += w * (m[1] * px + m[5] * py + m[9] * pz + m[13])
          oz += w * (m[2] * px + m[6] * py + m[10] * pz + m[14])
          let c = cof[j]
          qx += w * (c[0] * nx + c[1] * ny + c[2] * nz)
          qy += w * (c[3] * nx + c[4] * ny + c[5] * nz)
          qz += w * (c[6] * nx + c[7] * ny + c[8] * nz)
        }
        positions[v * 3] = ox; positions[v * 3 + 1] = oy; positions[v * 3 + 2] = oz
        if v * 3 + 2 < normals.count {
          var nl = sqrt(qx * qx + qy * qy + qz * qz)
          if nl == 0 { nl = 1 }
          normals[v * 3] = qx / nl; normals[v * 3 + 1] = qy / nl; normals[v * 3 + 2] = qz / nl
        }
      }
      return BBAScene3DEvaluator.IndexedMesh(
        positions: positions, normals: normals, uvs: mesh.uvs, indices: mesh.indices, materialSlot: mesh.materialSlot)
    }
  }

  // MARK: - Rig constraints (ik, pin, springFollow)

  /// Rotates node `name` by world-space rotation `q` about its pivot, by rewriting its local Euler angles.
  private static func rotateNodeWorld(
    _ scene: BBAScene3D,
    _ nodes: inout [String: BBAScene3DNodeTransform],
    _ worlds: [String: Mat4],
    _ name: String,
    _ q: Quat
  ) {
    guard let node = scene.nodeMap[name] else { return }
    var t = nodes[name] ?? node.base
    let pw = scene.rigParents[name].flatMap { worlds[$0] }
    let rp: Quat = pw.map { quatFromMat3(rotationRows($0)) } ?? (0, 0, 0, 1)
    let ql = quatFromEuler(t.rotateX, t.rotateY, t.rotateZ)
    let next = quatNormalize(quatMul(quatMul(quatMul(quatConj(rp), q), rp), ql))
    let e = eulerFromQuat(next, near: (t.rotateX, t.rotateY, t.rotateZ))
    t.rotateX = e.x; t.rotateY = e.y; t.rotateZ = e.z
    nodes[name] = t
  }

  /// Two-bone analytic IK (spec/scene3d.md §6.3.1).
  private static func solveTwoBoneIK(
    _ scene: BBAScene3D,
    _ nodes: inout [String: BBAScene3DNodeTransform],
    _ c: BBAScene3DRigConstraint
  ) {
    guard let chain = c.chain, let targetName = c.target else { return }
    let upperName = chain.0, lowerName = chain.1
    guard let upper = scene.nodeMap[upperName], let lower = scene.nodeMap[lowerName], let target = scene.nodeMap[targetName]
    else { return }
    var worlds = worldMatrices(scene, nodes: nodes)
    let a = nodeHead(upper, world: worlds[upperName]!)
    let b = nodeHead(lower, world: worlds[lowerName]!)
    let endNode = c.end.flatMap { scene.nodeMap[$0] }
    let cEnd = endNode.map { nodeHead($0, world: worlds[$0.name]!) } ?? nodeTail(scene, node: lower, worlds: worlds)
    let tgt = nodeHead(target, world: worlds[target.name]!)
    let la = len(sub(b, a)), lb = len(sub(cEnd, b))
    if la < 1e-6 || lb < 1e-6 { return }
    let toT = sub(tgt, a)
    let rawDist = len(toT)
    if rawDist < 1e-6 { return }
    let dir = scale(toT, 1 / rawDist)
    let dist = max(abs(la - lb) + 1e-5, min(la + lb - 1e-5, rawDist))
    // The bend direction: toward the pole if any, else toward the current elbow/knee; degenerate falls back to the
    // current chain plane's normal crossed with the reach direction.
    var bend: BBAVec3
    if let poleName = c.pole, let pole = scene.nodeMap[poleName] {
      bend = sub(nodeHead(pole, world: worlds[poleName]!), a)
    } else {
      bend = sub(b, a)
    }
    bend = sub(bend, scale(dir, dot(bend, dir)))
    if len(bend) < 1e-6 {
      let planeN = cross(sub(b, a), sub(cEnd, b))
      bend = len(planeN) > 1e-6 ? cross(planeN, dir) : sub(b, a)
      bend = sub(bend, scale(dir, dot(bend, dir)))
      if len(bend) < 1e-6 { return }
    }
    let perp = normalize(bend)
    let cosA = max(-1, min(1, (la * la + dist * dist - lb * lb) / (2 * la * dist)))
    let sinA = sqrt(max(0, 1 - cosA * cosA))
    let bTarget = add(a, add(scale(dir, la * cosA), scale(perp, la * sinA)))
    let cTarget = add(a, scale(dir, dist))
    let w = c.weight

    let q1 = quatScaleAngle(quatBetween(sub(b, a), sub(bTarget, a)), w)
    rotateNodeWorld(scene, &nodes, worlds, upperName, q1)
    worlds = worldMatrices(scene, nodes: nodes)
    let b2 = nodeHead(lower, world: worlds[lowerName]!)
    let c2 = endNode.map { nodeHead($0, world: worlds[$0.name]!) } ?? nodeTail(scene, node: lower, worlds: worlds)
    let q2 = quatScaleAngle(quatBetween(sub(c2, b2), sub(cTarget, b2)), w)
    rotateNodeWorld(scene, &nodes, worlds, lowerName, q2)
  }

  /// Holds a node's pivot at a world position (plus its own animated offset) while its parents move.
  private static func solvePin(
    _ scene: BBAScene3D,
    _ nodes: inout [String: BBAScene3DNodeTransform],
    _ c: BBAScene3DRigConstraint
  ) {
    guard let node = scene.nodeMap[c.node] else { return }
    var t = nodes[c.node] ?? node.base
    nodes[c.node] = t
    let worlds = worldMatrices(scene, nodes: nodes)
    let bind = bindMatrices(scene)
    let anchor = c.position ?? nodeHead(node, world: bind[c.node] ?? identity())
    let own: BBAVec3 = (t.translateX - node.base.translateX, t.translateY - node.base.translateY, t.translateZ - node.base.translateZ)
    let desired = add(anchor, own)
    let current = nodeHead(node, world: worlds[c.node]!)
    let axes = c.axes
    let goal: BBAVec3 = (
      axes.contains("x") ? desired.x : current.x,
      axes.contains("y") ? desired.y : current.y,
      axes.contains("z") ? desired.z : current.z
    )
    let pInv = scene.rigParents[c.node].flatMap { worlds[$0] }.map(invert) ?? identity()
    let local = sub(xformPoint(pInv, goal), node.pivot)
    let w = c.weight
    t.translateX += (local.x - t.translateX) * w
    t.translateY += (local.y - t.translateY) * w
    t.translateZ += (local.z - t.translateZ) * w
    nodes[c.node] = t
  }

  /// Local tip a `springFollow` tracks: `tip`, else the first child joint's head, else `length` (or 0.25) along `+Y`.
  private static func springTipLocal(_ node: BBAScene3DNode, _ c: BBAScene3DRigConstraint) -> BBAVec3 {
    if let tip = c.tip { return tip }
    if let childJoint = node.children.first(where: { $0.type == .joint }) {
      return (
        childJoint.base.translateX + childJoint.pivot.x,
        childJoint.base.translateY + childJoint.pivot.y,
        childJoint.base.translateZ + childJoint.pivot.z
      )
    }
    return (node.pivot.x, node.pivot.y + (node.length > 0 ? node.length : 0.25), node.pivot.z)
  }

  private static func solveSpringFollow(
    _ scene: BBAScene3D,
    _ nodes: inout [String: BBAScene3DNodeTransform],
    _ c: BBAScene3DRigConstraint,
    _ index: Int,
    _ state: BBAScene3DRigState?,
    _ steps: Int
  ) -> Bool {
    guard let node = scene.nodeMap[c.node], let state else { return true }
    let worlds = worldMatrices(scene, nodes: nodes)
    let world = worlds[c.node]!
    let goal = xformPoint(world, springTipLocal(node, c))
    var sp = state.springs[index] ?? BBAScene3DRigState.SpringParticle(p: goal, v: (0, 0, 0))
    let k = c.stiffness, damping = c.damping, mass = max(1e-3, c.mass)
    let h = springStep
    for _ in 0..<steps {
      let ax = (k * (goal.x - sp.p.x) - damping * sp.v.x) / mass
      let ay = (k * (goal.y - sp.p.y) - damping * sp.v.y) / mass
      let az = (k * (goal.z - sp.p.z) - damping * sp.v.z) / mass
      sp.v = (sp.v.x + ax * h, sp.v.y + ay * h, sp.v.z + az * h)
      sp.p = (sp.p.x + sp.v.x * h, sp.p.y + sp.v.y * h, sp.p.z + sp.v.z * h)
    }
    state.springs[index] = sp
    let settled = len(sp.v) < 1e-3 && len(sub(sp.p, goal)) < 1e-4
    let w = c.weight
    if c.mode == "translate" {
      var off = sub(sp.p, goal)
      let maxD = c.maxDistance
      let ol = len(off)
      if ol > maxD { off = scale(off, maxD / ol) }
      off = scale(off, w)
      var t = nodes[c.node] ?? node.base
      let local = scene.rigParents[c.node].flatMap { worlds[$0] }.map { xformDir(invert($0), off) } ?? off
      t.translateX += local.x; t.translateY += local.y; t.translateZ += local.z
      nodes[c.node] = t
    } else {
      let origin = nodeHead(node, world: world)
      var q = quatBetween(sub(goal, origin), sub(sp.p, origin))
      let maxA = c.maxAngle
      let ang = quatAngle(q)
      if ang > maxA { q = quatScaleAngle(q, maxA / ang) }
      rotateNodeWorld(scene, &nodes, worlds, c.node, quatScaleAngle(q, w))
    }
    return settled
  }

  /// Solves the scene's rig constraints (`ik`, `pin`, `springFollow`) in document order on a copy of `pose`. Run it
  /// once per rendered frame, after layers, bindings and channel constraints. With `state` and `dt`, springs advance
  /// by whole fixed steps of `springStep`; without `state` they rest on their goals.
  public static func solve(
    _ scene: BBAScene3D,
    pose: BBAScene3DEvaluatedPose,
    state: BBAScene3DRigState? = nil,
    dt: Double = 0
  ) -> BBAScene3DEvaluatedPose {
    if scene.rigConstraints.isEmpty || pose.rigSolved { return pose }
    var nodes = pose.nodes
    var steps = 0
    if let state {
      state.accumulator += max(0, dt)
      steps = Int((state.accumulator / springStep + 1e-9).rounded(.down))
      state.accumulator -= Double(steps) * springStep
      if steps > springMaxSteps {
        steps = springMaxSteps
        state.accumulator = 0
      }
    }
    var settled = true
    for (i, c) in scene.rigConstraints.enumerated() {
      switch c.type {
      case .ik: solveTwoBoneIK(scene, &nodes, c)
      case .pin: solvePin(scene, &nodes, c)
      case .springFollow: settled = solveSpringFollow(scene, &nodes, c, i, state, steps) && settled
      }
    }
    state?.settled = settled
    var out = pose
    out.nodes = nodes
    out.rigSolved = true
    return out
  }

  /// True when the scene has anything that deforms at render time (rig constraints or skins).
  public static func hasRig(_ scene: BBAScene3D) -> Bool {
    !scene.rigConstraints.isEmpty || scene.nodeMap.values.contains { $0.skin != nil }
  }

  /// A key of a skinned node's skin matrices at `pose`, so a renderer re-skins only when its joints moved.
  public static func skinKey(_ scene: BBAScene3D, node: BBAScene3DNode, pose: BBAScene3DEvaluatedPose) -> String {
    let worlds = worldMatrices(scene, nodes: pose.nodes)
    let mats = skinMatrices(scene, node: node, worlds: worlds)
    var key = ""
    key.reserveCapacity(mats.count * 12 * 8)
    for m in mats {
      for i in 0..<16 where i % 4 != 3 {
        key += String(Int((m[i] * 100000).rounded()))
        key += ","
      }
    }
    return key
  }
}
