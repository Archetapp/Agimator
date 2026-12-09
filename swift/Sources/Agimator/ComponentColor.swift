import Foundation

/// A color reference (spec/components.md §3.1): a theme token, optionally
/// adjusted in HSB, like `token:shared.progress.fill brightness(-0.18)`.
/// Matches `web/src/component-color.ts`.
public struct BBAColorRef: Equatable, Sendable {
  public var token: String
  public var brightness: Double = 0
  public var saturation: Double = 0
  public var alpha: Double = 1

  /// Parses a reference, or returns nil when it isn't one.
  public init?(_ raw: String) {
    let words = raw.split(whereSeparator: { $0 == " " || $0 == "\t" || $0 == "\n" }).map(
      String.init)
    guard let head = words.first, head.hasPrefix("token:") else { return nil }
    let path = String(head.dropFirst("token:".count))
    let segments = path.split(separator: ".", omittingEmptySubsequences: false)
    guard segments.count >= 2, segments.allSatisfy({ Self.isIdentifier($0) }) else { return nil }
    token = path
    for word in words.dropFirst() {
      guard let open = word.firstIndex(of: "("), word.hasSuffix(")") else { return nil }
      let name = word[..<open]
      guard let amount = Double(word[word.index(after: open)..<word.index(before: word.endIndex)])
      else { return nil }
      switch name {
      case "brightness": brightness += amount
      case "saturation": saturation += amount
      case "alpha": alpha *= amount
      default: return nil
      }
    }
  }

  /// The reference `raw` names, read once per distinct text; nil when it isn't one.
  public static func parsed(_ raw: String) -> BBAColorRef? {
    cache.value(raw) { BBAColorRef($0) }
  }

  private static let cache = BBAParseCache<BBAColorRef?>()

  private static func isIdentifier(_ text: Substring) -> Bool {
    guard let first = text.first, first.isLowercase, first.isASCII else { return false }
    return text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
  }

  /// The reference's RGBA (0–1) through `resolveColor`.
  public func resolve(_ resolveColor: BBAColorResolver) -> [Double] {
    let base = resolveColor(token)
    guard brightness != 0 || saturation != 0 else {
      return [base.red, base.green, base.blue, min(1, base.alpha * alpha)]
    }
    let (h, s, v) = Self.hsb(base.red, base.green, base.blue)
    let clamp = { (value: Double) in min(1, max(0, value)) }
    let (r, g, b) = Self.rgb(h, clamp(s + saturation), clamp(v + brightness))
    return [r, g, b, min(1, base.alpha * alpha)]
  }

  /// RGB (0–1) to hue, saturation and brightness (0–1), as `UIColor.getHue` does.
  static func hsb(_ r: Double, _ g: Double, _ b: Double) -> (Double, Double, Double) {
    let maxValue = max(r, g, b)
    let minValue = min(r, g, b)
    let delta = maxValue - minValue
    var hue = 0.0
    if delta > 0 {
      if maxValue == r {
        hue = ((g - b) / delta).truncatingRemainder(dividingBy: 6)
      } else if maxValue == g {
        hue = (b - r) / delta + 2
      } else {
        hue = (r - g) / delta + 4
      }
      hue /= 6
      if hue < 0 { hue += 1 }
    }
    return (hue, maxValue == 0 ? 0 : delta / maxValue, maxValue)
  }

  static func rgb(_ h: Double, _ s: Double, _ v: Double) -> (Double, Double, Double) {
    let sector = (h * 6).truncatingRemainder(dividingBy: 6)
    let chroma = v * s
    let x = chroma * (1 - abs(sector.truncatingRemainder(dividingBy: 2) - 1))
    let m = v - chroma
    let (r, g, b): (Double, Double, Double)
    switch sector {
    case ..<1: (r, g, b) = (chroma, x, 0)
    case ..<2: (r, g, b) = (x, chroma, 0)
    case ..<3: (r, g, b) = (0, chroma, x)
    case ..<4: (r, g, b) = (0, x, chroma)
    case ..<5: (r, g, b) = (x, 0, chroma)
    default: (r, g, b) = (chroma, 0, x)
    }
    return (r + m, g + m, b + m)
  }
}
