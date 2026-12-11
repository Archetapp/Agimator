import Foundation

/// Perceptual color interpolation (RFC-11, spec format §5.1). A line-for-line port of `web/src/color-space.ts`;
/// `fixtures/color/color.expected.json` checks it. Colors are straight-alpha sRGB `[r, g, b, a]` in 0…1.
public enum BBAColorSpace: String, Sendable, Equatable, CaseIterable {
  case srgb
  case linearSrgb
  case oklab
  case oklch
}

/// Which way an `oklch` fade turns its hue.
public enum BBAHueMode: String, Sendable, Equatable, CaseIterable {
  case shorter
  case longer
}

/// How a fade mixes colors: a track's or transition's `colorSpace` and `hueMode`.
public struct BBAColorMix: Sendable, Equatable {
  public var colorSpace: BBAColorSpace?
  public var hueMode: BBAHueMode?

  public init(colorSpace: BBAColorSpace? = nil, hueMode: BBAHueMode? = nil) {
    self.colorSpace = colorSpace
    self.hueMode = hueMode
  }

  /// True when the mix changes anything from the plain sRGB mix.
  public var isPerceptual: Bool { colorSpace != nil && colorSpace != .srgb }

  /// Mixes `from` and `to` at `t` with this mix's space and hue mode.
  public func mix(_ from: [Double], _ to: [Double], _ t: Double) -> [Double] {
    BBAColorMath.mixColor(from, to, t, space: colorSpace ?? .srgb, hueMode: hueMode ?? .shorter)
  }
}

public enum BBAColorMath {
  /// Chroma under which an OKLCH color has no meaningful hue.
  public static let achromatic = 1e-4
  /// Steps `gamutMapOklch` halves the chroma interval in.
  public static let gamutSteps = 20
  static let gamutEpsilon = 1e-6

  /// One sRGB-encoded component to linear light; extended to negatives by symmetry.
  public static func srgbToLinear(_ value: Double) -> Double {
    let magnitude = abs(value)
    let linear = magnitude <= 0.04045 ? magnitude / 12.92 : pow((magnitude + 0.055) / 1.055, 2.4)
    return value < 0 ? -linear : linear
  }

  /// One linear-light component to sRGB encoding.
  public static func linearToSrgb(_ value: Double) -> Double {
    let magnitude = abs(value)
    let encoded = magnitude <= 0.0031308 ? magnitude * 12.92 : 1.055 * pow(magnitude, 1 / 2.4) - 0.055
    return value < 0 ? -encoded : encoded
  }

  /// Linear sRGB to OKLab `[L, a, b]`.
  public static func linearSrgbToOklab(_ r: Double, _ g: Double, _ b: Double) -> [Double] {
    let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ]
  }

  /// OKLab `[L, a, b]` to linear sRGB.
  public static func oklabToLinearSrgb(_ L: Double, _ a: Double, _ b: Double) -> [Double] {
    let l = L + 0.3963377774 * a + 0.2158037573 * b
    let m = L - 0.1055613458 * a - 0.0638541728 * b
    let s = L - 0.0894841775 * a - 1.291485548 * b
    let l3 = l * l * l
    let m3 = m * m * m
    let s3 = s * s * s
    return [
      4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
      -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
      -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
    ]
  }

  public static func srgbToOklab(_ r: Double, _ g: Double, _ b: Double) -> [Double] {
    linearSrgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b))
  }

  public static func oklabToSrgb(_ L: Double, _ a: Double, _ b: Double) -> [Double] {
    oklabToLinearSrgb(L, a, b).map(linearToSrgb)
  }

  /// OKLab to OKLCH `[L, C, h]`, h in degrees 0…360 (0 when achromatic).
  public static func oklabToOklch(_ L: Double, _ a: Double, _ b: Double) -> [Double] {
    let C = (a * a + b * b).squareRoot()
    if C < achromatic { return [L, C, 0] }
    var h = atan2(b, a) * 180 / Double.pi
    if h < 0 { h += 360 }
    return [L, C, h]
  }

  /// OKLCH (h in degrees) to OKLab.
  public static func oklchToOklab(_ L: Double, _ C: Double, _ h: Double) -> [Double] {
    let radians = h * Double.pi / 180
    return [L, C * cos(radians), C * sin(radians)]
  }

  /// A hue mix from `h0` to `h1` at `t` the `shorter` or `longer` way round, in degrees 0…360.
  public static func mixHue(_ h0: Double, _ h1: Double, _ t: Double, _ mode: BBAHueMode) -> Double {
    var delta = h1 - h0
    if mode == .shorter {
      if delta > 180 { delta -= 360 } else if delta < -180 { delta += 360 }
    } else if delta > 0 && delta < 180 {
      delta -= 360
    } else if delta > -180 && delta <= 0 {
      delta += 360
    }
    let h = h0 + delta * t
    return (h.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
  }

  /// Mixes two straight-alpha sRGB colors at `t` (which may run past 0…1) in `space`.
  public static func mixColor(
    _ from: [Double], _ to: [Double], _ t: Double, space: BBAColorSpace = .srgb, hueMode: BBAHueMode = .shorter
  ) -> [Double] {
    func at(_ c: [Double], _ i: Int) -> Double { i < c.count ? c[i] : (i == 3 ? 1 : 0) }
    let a0 = at(from, 3)
    let a1 = at(to, 3)
    if space != .srgb && (0..<3).allSatisfy({ at(from, $0) == at(to, $0) }) && a0 == a1 {
      return [at(from, 0), at(from, 1), at(from, 2), a0]
    }
    if space != .srgb && t == 0 { return [at(from, 0), at(from, 1), at(from, 2), a0] }
    if space != .srgb && t == 1 { return [at(to, 0), at(to, 1), at(to, 2), a1] }
    if space == .srgb { return (0..<4).map { at(from, $0) + (at(to, $0) - at(from, $0)) * t } }
    let alpha = a0 + (a1 - a0) * t
    let unpremultiply = { (value: Double) -> Double in abs(alpha) < 1e-9 ? value : value / alpha }
    if space == .linearSrgb {
      let out = (0..<3).map { index -> Double in
        let p = srgbToLinear(at(from, index)) * a0
        let q = srgbToLinear(at(to, index)) * a1
        return linearToSrgb(unpremultiply(p + (q - p) * t))
      }
      return out + [alpha]
    }
    let lab0 = srgbToOklab(at(from, 0), at(from, 1), at(from, 2))
    let lab1 = srgbToOklab(at(to, 0), at(to, 1), at(to, 2))
    if space == .oklab {
      let mixed = (0..<3).map { unpremultiply(lab0[$0] * a0 + (lab1[$0] * a1 - lab0[$0] * a0) * t) }
      let lch = oklabToOklch(mixed[0], mixed[1], mixed[2])
      return gamutMapOklch(lch[0], lch[1], lch[2]) + [alpha]
    }
    let lch0 = oklabToOklch(lab0[0], lab0[1], lab0[2])
    let lch1 = oklabToOklch(lab1[0], lab1[1], lab1[2])
    var h0 = lch0[2]
    var h1 = lch1[2]
    if lch0[1] < achromatic { h0 = h1 }
    if lch1[1] < achromatic { h1 = h0 }
    let L = unpremultiply(lch0[0] * a0 + (lch1[0] * a1 - lch0[0] * a0) * t)
    let C = unpremultiply(lch0[1] * a0 + (lch1[1] * a1 - lch0[1] * a0) * t)
    let h = mixHue(h0, h1, t, hueMode)
    return gamutMapOklch(L, max(0, C), h) + [alpha]
  }

  static func inSrgbGamut(_ rgb: [Double]) -> Bool {
    rgb.allSatisfy { $0 >= -gamutEpsilon && $0 <= 1 + gamutEpsilon }
  }

  /// An OKLCH color as sRGB, brought into the sRGB gamut keeping lightness and hue (CSS Color 4 style).
  public static func gamutMapOklch(_ L: Double, _ C: Double, _ h: Double) -> [Double] {
    func toSrgb(_ chroma: Double) -> [Double] {
      let lab = oklchToOklab(L, chroma, h)
      return oklabToSrgb(lab[0], lab[1], lab[2])
    }
    var rgb = toSrgb(C)
    if !inSrgbGamut(rgb) {
      var low = 0.0
      var high = C
      for _ in 0..<gamutSteps {
        let middle = (low + high) / 2
        if inSrgbGamut(toSrgb(middle)) { low = middle } else { high = middle }
      }
      rgb = toSrgb(low)
    }
    return rgb.map { min(1, max(0, $0)) }
  }
}
