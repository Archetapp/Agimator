import Foundation

/// scene3d `toneMapping` (RFC-11, spec format §8.8): how lit linear radiance becomes display light. A line-for-line
/// port of `web/src/tone-mapping.ts`; `fixtures/color/color.expected.json` checks it, and the SceneKit shader
/// (`Scene3DToneMappingShader`) runs the same math per fragment.
public enum BBAToneMapping: String, Sendable, Equatable, CaseIterable {
  case pbrNeutral
  case agx
  case aces2
  case none
}

public enum BBAToneMath {
  /// Khronos PBR Neutral, with its white point at `headroom`.
  public static func pbrNeutral(_ r: Double, _ g: Double, _ b: Double, headroom: Double = 1) -> [Double] {
    let startCompression = 0.8 - 0.04
    let desaturation = 0.15
    let x = min(r, g, b)
    let offset = x < 0.08 ? x - 6.25 * x * x : 0.04
    var cr = r - offset
    var cg = g - offset
    var cb = b - offset
    let peak = max(cr, cg, cb)
    let white = max(1, headroom)
    let start = startCompression * white
    if peak < start { return [cr, cg, cb] }
    let d = white - start
    let newPeak = white - (d * d) / (peak + d - start)
    let scale = newPeak / peak
    cr *= scale
    cg *= scale
    cb *= scale
    let blend = 1 - 1 / (desaturation * (peak - newPeak) + 1)
    return [cr * (1 - blend) + newPeak * blend, cg * (1 - blend) + newPeak * blend, cb * (1 - blend) + newPeak * blend]
  }

  // three.js r162+ AgX (Blender 4 "base" look). Matrices are GLSL `mat3(col0, col1, col2)` columns.
  static let srgbToRec2020: [[Double]] = [[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.088], [0.0433, 0.0113, 0.8956]]
  static let rec2020ToSrgb: [[Double]] = [[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]]
  static let agxInset: [[Double]] = [
    [0.856627153315983, 0.137318972929847, 0.11189821299995],
    [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
    [0.0482516061458583, 0.101439036467562, 0.811302368396859],
  ]
  static let agxOutset: [[Double]] = [
    [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
    [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
    [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
  ]
  static let agxMinEV = -12.47393
  static let agxMaxEV = 4.026069

  /// Column-major mat3 × vec3, as GLSL multiplies a `mat3(…)` built from these columns.
  static func mulColumns(_ m: [[Double]], _ r: Double, _ g: Double, _ b: Double) -> [Double] {
    [
      m[0][0] * r + m[1][0] * g + m[2][0] * b,
      m[0][1] * r + m[1][1] * g + m[2][1] * b,
      m[0][2] * r + m[1][2] * g + m[2][2] * b,
    ]
  }

  static func agxContrast(_ x: Double) -> Double {
    let x2 = x * x
    let x4 = x2 * x2
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232
  }

  /// AgX base look; returns display-referred linear sRGB in 0…1.
  public static func agx(_ r: Double, _ g: Double, _ b: Double) -> [Double] {
    let wide = mulColumns(srgbToRec2020, r, g, b)
    let inset = mulColumns(agxInset, wide[0], wide[1], wide[2])
    let curved = inset.map { value -> Double in
      let ev = log2(max(value, 1e-10))
      return agxContrast(min(1, max(0, (ev - agxMinEV) / (agxMaxEV - agxMinEV))))
    }
    let outset = mulColumns(agxOutset, curved[0], curved[1], curved[2]).map { pow(max(0, $0), 2.2) }
    return mulColumns(rec2020ToSrgb, outset[0], outset[1], outset[2]).map { min(1, max(0, $0)) }
  }

  /// The ACES 2.0 tonescale for a display whose peak is `headroom` × SDR white (100 nits). Returns display light
  /// where 1.0 is SDR white.
  public static func aces2Tonescale(_ x: Double, headroom: Double = 1) -> Double {
    let curve = aces2Curve(headroom: headroom)
    let xs = max(0, x)
    let f = curve.m2 * pow(xs / (xs + curve.s2), 1.15)
    return max(0, (f * f) / (f + 0.04))
  }

  /// The tonescale's two headroom-dependent coefficients (`m2`, `s2`); the shader bakes them as constants.
  public static func aces2Curve(headroom: Double = 1) -> (m2: Double, s2: Double) {
    let peak = 100 * max(1, headroom)
    let nr = 100.0
    let g = 1.15
    let c = 0.18
    let cd = 10.013
    let wg = 0.14
    let t1 = 0.04
    let rHit = 128 + (896 - 128) * (log(peak / nr) / log(10000.0 / 100))
    let m0 = peak / nr
    let m1 = 0.5 * (m0 + (m0 * (m0 + 4 * t1)).squareRoot())
    let u = pow(rHit / m1 / (rHit / m1 + 1), g)
    let m = m1 / u
    let wi = log2(peak / 100)
    let ct = (cd / nr) * (1 + wi * wg)
    let gip = 0.5 * (ct + (ct * (ct + 4 * t1)).squareRoot())
    let ratio = pow(gip / m, 1 / g)
    let gipp2 = -(m1 * ratio) / (ratio - 1)
    let w2 = c / gipp2
    let s2 = w2 * m1
    let u2 = pow(rHit / m1 / (rHit / m1 + w2), g)
    let m2 = m1 / u2
    return (m2, s2)
  }

  /// `aces2`: the ACES 2.0 tonescale on luminance with hue kept; colors over the peak lose chroma toward their gray.
  public static func aces2(_ r: Double, _ g: Double, _ b: Double, headroom: Double = 1) -> [Double] {
    let peak = max(1, headroom)
    let cr = max(0, r)
    let cg = max(0, g)
    let cb = max(0, b)
    let y = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
    if y <= 0 { return [0, 0, 0] }
    let yt = min(peak, aces2Tonescale(y, headroom: headroom))
    let scale = yt / y
    var out = [cr * scale, cg * scale, cb * scale]
    let top = max(out[0], out[1], out[2])
    if top > peak && top > yt {
      let t = (top - peak) / (top - yt)
      out = out.map { $0 + (yt - $0) * t }
    }
    return out.map { min(peak, max(0, $0)) }
  }

  /// Applies `mapping` to linear radiance; the result is linear display light in 0…headroom.
  public static func toneMap(_ mapping: BBAToneMapping, _ r: Double, _ g: Double, _ b: Double, headroom: Double = 1) -> [Double] {
    let white = max(1, headroom)
    switch mapping {
    case .pbrNeutral:
      return pbrNeutral(max(0, r), max(0, g), max(0, b), headroom: white).map { min(white, max(0, $0)) }
    case .agx:
      return agx(r, g, b)
    case .aces2:
      return aces2(r, g, b, headroom: white)
    case .none:
      return [r, g, b].map { min(white, max(0, $0)) }
    }
  }

  /// Triangular-PDF dither for one 8-bit channel at pixel `(x, y)`, added to the sRGB-encoded color before output.
  public static func ditherOffset(_ x: Double, _ y: Double) -> Double {
    func ign(_ px: Double, _ py: Double) -> Double {
      let v = 52.9829189 * (0.06711056 * px + 0.00583715 * py).truncatingRemainder(dividingBy: 1)
      return v - floor(v)
    }
    return (ign(x, y) + ign(x + 5.588238, y + 5.588238) - 1) / 255
  }
}
