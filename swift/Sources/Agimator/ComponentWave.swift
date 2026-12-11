import Foundation
#if canImport(CoreGraphics)
  import CoreGraphics
#endif

/// Procedural harmonic radial wave contour on a `path` part (spec §3.8).
/// Matches `web/src/component-wave.ts`.
public enum BBAWaveContour {
  public static let animatableFields: Set<String> = [
    "wave.lobes",
    "wave.baseRadius",
    "wave.amplitude",
    "wave.phase",
    "wave.secondaryLobes",
    "wave.secondaryAmplitude",
    "wave.secondaryPhase",
  ]

  public static let staticFields: Set<String> = [
    "wave.centerX",
    "wave.centerY",
    "wave.samples",
  ]

  /// Default `[x, y, width, height]` viewBox when `viewBox` is omitted on a wave path.
  public static func defaultViewBox(
    baseRadius: Double,
    amplitude: Double = 0,
    secondaryAmplitude: Double = 0,
    centerX: Double? = nil,
    centerY: Double? = nil
  ) -> [Double] {
    let extent = max(0.001, abs(baseRadius) + abs(amplitude) + abs(secondaryAmplitude))
    let cx = centerX ?? extent
    let cy = centerY ?? extent
    return [cx - extent, cy - extent, extent * 2, extent * 2]
  }

  /// Default closed-contour segment count for a wave's lobe frequencies.
  public static func defaultSamples(lobes: Double, secondaryLobes: Double) -> Int {
    let maxLobes = max(abs(lobes), max(abs(secondaryLobes), 3.0))
    return max(24, min(128, Int((maxLobes * 8).rounded())))
  }

  private static func fmt(_ value: Double) -> String {
    let rounded = (value * 1000).rounded() / 1000
    let clean = rounded == 0 ? 0.0 : rounded
    if clean.rounded() == clean && abs(clean) < 1e12 {
      return String(Int64(clean))
    }
    var s = String(format: "%.3f", clean)
    while s.contains(".") && (s.hasSuffix("0") || s.hasSuffix(".")) {
      s.removeLast()
    }
    return s
  }

  /// Synthesizes a closed C1-continuous Hermite cubic Bézier SVG path string (spec §3.8).
  public static func pathData(
    lobes: Double,
    baseRadius: Double,
    amplitude: Double,
    phase: Double,
    secondaryLobes: Double = 0,
    secondaryAmplitude: Double = 0,
    secondaryPhase: Double = 0,
    centerX: Double,
    centerY: Double,
    samples: Int
  ) -> String {
    let n = max(8, min(256, samples > 0 ? samples : defaultSamples(lobes: lobes, secondaryLobes: secondaryLobes)))
    let dt = (2.0 * Double.pi) / Double(n)
    let scale = dt / 3.0

    var pts: [(x: Double, y: Double, dx: Double, dy: Double)] = []
    pts.reserveCapacity(n)
    for i in 0..<n {
      let theta = Double(i) * dt
      let rawR = baseRadius + amplitude * cos(lobes * theta + phase)
        + secondaryAmplitude * cos(secondaryLobes * theta + secondaryPhase)
      let r = max(0.001, rawR)
      let dr = rawR > 0.001
        ? -amplitude * lobes * sin(lobes * theta + phase)
          - secondaryAmplitude * secondaryLobes * sin(secondaryLobes * theta + secondaryPhase)
        : 0.0
      let c = cos(theta)
      let s = sin(theta)
      pts.append((
        x: centerX + r * c,
        y: centerY + r * s,
        dx: dr * c - r * s,
        dy: dr * s + r * c
      ))
    }

    let first = pts[0]
    var out = "M\(fmt(first.x)) \(fmt(first.y))"
    for i in 0..<n {
      let a = pts[i]
      let b = pts[(i + 1) % n]
      let c1x = a.x + a.dx * scale
      let c1y = a.y + a.dy * scale
      let c2x = b.x - b.dx * scale
      let c2y = b.y - b.dy * scale
      out += " C\(fmt(c1x)) \(fmt(c1y)) \(fmt(c2x)) \(fmt(c2y)) \(fmt(b.x)) \(fmt(b.y))"
    }
    return out + " Z"
  }

  /// True when `look` carries a procedural wave contour.
  public static func isWaveLook(_ look: BBALook) -> Bool {
    (look["wave.baseRadius"]?.number ?? 0) > 0
  }

  /// Resolves the SVG path `d` string for a `path` part look: synthesizes the wave contour if active, else returns `look["d"]`.
  public static func resolvedPathData(_ look: BBALook) -> String {
    guard isWaveLook(look), let baseRadius = look["wave.baseRadius"]?.number else {
      return look["d"]?.text ?? ""
    }
    let viewBox = look["viewBox"]?.vector ?? [0, 0, 0, 0]
    let vx = viewBox.count >= 4 ? viewBox[0] : 0
    let vy = viewBox.count >= 4 ? viewBox[1] : 0
    let vw = viewBox.count >= 4 ? viewBox[2] : 0
    let vh = viewBox.count >= 4 ? viewBox[3] : 0
    let lobes = look["wave.lobes"]?.number ?? 6
    let amplitude = look["wave.amplitude"]?.number ?? 0
    let phase = look["wave.phase"]?.number ?? 0
    let secondaryLobes = look["wave.secondaryLobes"]?.number ?? 0
    let secondaryAmplitude = look["wave.secondaryAmplitude"]?.number ?? 0
    let secondaryPhase = look["wave.secondaryPhase"]?.number ?? 0
    let centerX = look["wave.centerX"]?.number ?? (vx + vw / 2)
    let centerY = look["wave.centerY"]?.number ?? (vy + vh / 2)
    let samples = look["wave.samples"]?.number.map { Int($0.rounded()) }
      ?? defaultSamples(lobes: lobes, secondaryLobes: secondaryLobes)
    return pathData(
      lobes: lobes,
      baseRadius: baseRadius,
      amplitude: amplitude,
      phase: phase,
      secondaryLobes: secondaryLobes,
      secondaryAmplitude: secondaryAmplitude,
      secondaryPhase: secondaryPhase,
      centerX: centerX,
      centerY: centerY,
      samples: samples
    )
  }

  #if canImport(CoreGraphics)
    /// Synthesizes a wave contour directly as a fitted `CGPath` without SVG string serialization or re-parsing.
    public static func cgPath(for look: BBALook, bounds: CGRect) -> CGPath? {
      guard isWaveLook(look), let baseRadius = look["wave.baseRadius"]?.number else { return nil }
      let viewBox = look["viewBox"]?.vector ?? [0, 0, 0, 0]
      let vx = viewBox.count >= 4 ? viewBox[0] : 0
      let vy = viewBox.count >= 4 ? viewBox[1] : 0
      let vw = viewBox.count >= 4 ? viewBox[2] : 0
      let vh = viewBox.count >= 4 ? viewBox[3] : 0
      let lobes = look["wave.lobes"]?.number ?? 6
      let amplitude = look["wave.amplitude"]?.number ?? 0
      let phase = look["wave.phase"]?.number ?? 0
      let secondaryLobes = look["wave.secondaryLobes"]?.number ?? 0
      let secondaryAmplitude = look["wave.secondaryAmplitude"]?.number ?? 0
      let secondaryPhase = look["wave.secondaryPhase"]?.number ?? 0
      let centerX = look["wave.centerX"]?.number ?? (vx + vw / 2)
      let centerY = look["wave.centerY"]?.number ?? (vy + vh / 2)
      let samples = look["wave.samples"]?.number.map { Int($0.rounded()) }
        ?? defaultSamples(lobes: lobes, secondaryLobes: secondaryLobes)

      let n = max(8, min(256, samples > 0 ? samples : defaultSamples(lobes: lobes, secondaryLobes: secondaryLobes)))
      let dt = (2.0 * Double.pi) / Double(n)
      let handleScale = dt / 3.0
      let fit = BBAPathData.fit(viewBox: viewBox, width: bounds.width, height: bounds.height)

      var pts: [(x: Double, y: Double, dx: Double, dy: Double)] = []
      pts.reserveCapacity(n)
      for i in 0..<n {
        let theta = Double(i) * dt
        let rawR = baseRadius + amplitude * cos(lobes * theta + phase)
          + secondaryAmplitude * cos(secondaryLobes * theta + secondaryPhase)
        let r = max(0.001, rawR)
        let dr = rawR > 0.001
          ? -amplitude * lobes * sin(lobes * theta + phase)
            - secondaryAmplitude * secondaryLobes * sin(secondaryLobes * theta + secondaryPhase)
          : 0.0
        let c = cos(theta)
        let s = sin(theta)
        pts.append((
          x: centerX + r * c,
          y: centerY + r * s,
          dx: dr * c - r * s,
          dy: dr * s + r * c
        ))
      }

      @inline(__always)
      func pt(_ x: Double, _ y: Double) -> CGPoint {
        CGPoint(x: fit.tx + x * fit.scale, y: fit.ty + y * fit.scale)
      }

      let path = CGMutablePath()
      path.move(to: pt(pts[0].x, pts[0].y))
      for i in 0..<n {
        let a = pts[i]
        let b = pts[(i + 1) % n]
        path.addCurve(
          to: pt(b.x, b.y),
          control1: pt(a.x + a.dx * handleScale, a.y + a.dy * handleScale),
          control2: pt(b.x - b.dx * handleScale, b.y - b.dy * handleScale))
      }
      path.closeSubpath()
      return path
    }
  #endif
}
