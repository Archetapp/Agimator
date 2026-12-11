import Foundation

#if canImport(UIKit)
  import UIKit
#endif

/// The app's colors and text styles, which `token:` values resolve against. See `spec/bundle.md`.
public struct BBATheme: Sendable {
  /// A light or dark rendering of the theme.
  public enum Appearance: String, Sendable {
    case light
    case dark
  }

  /// A text style with its iOS font family (`rounded`, `default`, `serif`, `monospaced` or a font name).
  public struct TextStyle: Sendable, Equatable {
    public let family: String
    public let size: Double
    public let weight: Double
    public let lineHeight: Double
    public let scalesWith: String?
    /// Extra space after each character, in points (UIKit `kern`, SwiftUI `tracking`).
    public let tracking: Double
  }

  /// A global elevation / shadow preset token.
  public struct ShadowToken: Sendable, Equatable {
    public let color: String
    public let opacity: Double
    public let radius: Double
    public let offsetX: Double
    public let offsetY: Double

    public init(color: String, opacity: Double, radius: Double, offsetX: Double, offsetY: Double) {
      self.color = color
      self.opacity = opacity
      self.radius = radius
      self.offsetX = offsetX
      self.offsetY = offsetY
    }
  }

  /// A global motion / transition preset token.
  public struct MotionToken: Sendable, Equatable {
    public let duration: Double
    public let easing: String

    public init(duration: Double, easing: String) {
      self.duration = duration
      self.easing = easing
    }
  }

  public let name: String
  public let appearances: [Appearance]
  let colors: [String: [Appearance: [Double]]]
  public let textStyles: [String: TextStyle]
  public let radii: [String: Double]
  public let spacing: [String: Double]
  public let shadows: [String: ShadowToken]
  public let motion: [String: MotionToken]
  /// 3D surface presets (`materials`), flattened through their `use` chains; scene materials start from them with `use`.
  public let materials: [String: BBARawScene3DMaterial]

  public init(
    name: String,
    appearances: [Appearance],
    colors: [String: [Appearance: [Double]]] = [:],
    textStyles: [String: TextStyle] = [:],
    radii: [String: Double] = [:],
    spacing: [String: Double] = [:],
    shadows: [String: ShadowToken] = [:],
    motion: [String: MotionToken] = [:],
    materials: [String: BBARawScene3DMaterial] = [:]
  ) {
    self.name = name
    self.appearances = appearances
    self.colors = colors
    self.textStyles = textStyles
    self.radii = radii
    self.spacing = spacing
    self.shadows = shadows
    self.motion = motion
    self.materials = materials
  }

  /// A scalar token's numeric value from `radii` or `spacing` (without `token:`), or nil.
  public func scalar(_ token: String) -> Double? {
    radii[token] ?? spacing[token]
  }

  /// The appearance every component and animation uses; nil follows the system (the default).
  nonisolated(unsafe) public static var appearanceOverride: Appearance? {
    didSet { NotificationCenter.default.post(name: appearanceDidChange, object: nil) }
  }

  /// Posted when `appearanceOverride` changes.
  public static let appearanceDidChange = Notification.Name("BBAThemeAppearanceDidChange")

  /// The appearance in effect for `traits` (or the current traits).
  #if canImport(UIKit)
    public static func appearance(for traits: UITraitCollection = .current) -> Appearance {
      appearanceOverride ?? (traits.userInterfaceStyle == .dark ? .dark : .light)
    }
  #else
    public static func appearance() -> Appearance { appearanceOverride ?? .light }
  #endif

  /// The color for `token` (without `token:`), or nil when the theme has none.
  public func color(_ token: String, appearance: Appearance) -> BBARGBA? {
    guard let byAppearance = colors[token],
      let parts = byAppearance[appearance] ?? appearances.first.flatMap({ byAppearance[$0] })
    else { return nil }
    return (parts[0], parts[1], parts[2], parts[3])
  }

  /// A color resolver for `appearance`. An unknown token resolves to clear.
  public func colorResolver(_ appearance: Appearance) -> BBAColorResolver {
    let theme = self
    return { token in theme.color(token, appearance: appearance) ?? (0, 0, 0, 0) }
  }

  #if canImport(UIKit)
    /// The font for a text style token, scaled with Dynamic Type when the style names a text style.
    public func font(_ token: String) -> UIFont {
      guard let style = textStyles[token] else { return .preferredFont(forTextStyle: .body) }
      let weights: [(Double, UIFont.Weight)] = [
        (100, .ultraLight), (200, .thin), (300, .light), (400, .regular), (500, .medium),
        (600, .semibold), (700, .bold),
        (800, .heavy), (900, .black),
      ]
      let weight =
        weights.min { abs($0.0 - style.weight) < abs($1.0 - style.weight) }?.1 ?? .regular
      let size = CGFloat(style.size)
      let base: UIFont
      switch style.family {
      case "default": base = .systemFont(ofSize: size, weight: weight)
      case "rounded", "serif", "monospaced":
        let system = UIFont.systemFont(ofSize: size, weight: weight)
        let design: UIFontDescriptor.SystemDesign =
          style.family == "rounded" ? .rounded : style.family == "serif" ? .serif : .monospaced
        base =
          system.fontDescriptor.withDesign(design).map { UIFont(descriptor: $0, size: size) }
          ?? system
      default:
        base = UIFont(name: style.family, size: size) ?? .systemFont(ofSize: size, weight: weight)
      }
      guard let scalesWith = style.scalesWith else { return base }
      return UIFontMetrics(
        forTextStyle: UIFont.TextStyle(
          rawValue: "UICTFontTextStyle" + scalesWith.prefix(1).uppercased() + scalesWith.dropFirst()
        )
      )
      .scaledFont(for: base)
    }
  #endif
}

extension BBATheme {
  static func load(_ json: JSONValue) throws -> BBATheme {
    func fail(_ message: String) -> BBALoadError {
      BBALoadError(issues: [BBAIssue(path: "theme", message: message)])
    }
    guard let root = json.object, root["bbaTheme"]?.number == 0 else {
      throw fail("This runtime reads theme version 0")
    }
    let appearances = (root["appearances"]?.array ?? []).compactMap {
      $0.string.flatMap(Appearance.init(rawValue:))
    }
    guard !appearances.isEmpty else { throw fail("Needs appearances") }
    var colors: [String: [Appearance: [Double]]] = [:]
    for (token, value) in root["colors"]?.entries ?? [] {
      var byAppearance: [Appearance: [Double]] = [:]
      for appearance in appearances {
        guard let hex = value.object?[appearance.rawValue]?.string, let parts = Self.parseHex(hex)
        else {
          throw fail("\(token) needs a #rrggbb or #rrggbbaa \(appearance.rawValue) color")
        }
        byAppearance[appearance] = parts
      }
      colors[token] = byAppearance
    }
    let fonts = root["fonts"]?.object ?? [:]
    var textStyles: [String: TextStyle] = [:]
    for (token, value) in root["textStyles"]?.entries ?? [] {
      guard let style = value.object, let font = style["font"]?.string,
        let size = style["size"]?.number,
        let weight = style["weight"]?.number, let lineHeight = style["lineHeight"]?.number
      else { throw fail("\(token) needs font, size, weight and lineHeight") }
      textStyles[token] = TextStyle(
        family: fonts[font]?.object?["ios"]?.string ?? "default", size: size, weight: weight,
        lineHeight: lineHeight,
        scalesWith: style["scalesWith"]?.string, tracking: style["tracking"]?.number ?? 0)
    }
    var radii: [String: Double] = [:]
    for (token, value) in root["radii"]?.entries ?? [] {
      guard let number = value.object?["value"]?.number else {
        throw fail("radii.\(token) needs a numeric value")
      }
      radii[token] = number
    }
    var spacing: [String: Double] = [:]
    for (token, value) in root["spacing"]?.entries ?? [] {
      guard let number = value.object?["value"]?.number else {
        throw fail("spacing.\(token) needs a numeric value")
      }
      spacing[token] = number
    }
    var shadows: [String: ShadowToken] = [:]
    for (token, value) in root["shadows"]?.entries ?? [] {
      guard let obj = value.object, let color = obj["color"]?.string,
        let opacity = obj["opacity"]?.number, let radius = obj["radius"]?.number,
        let offsetX = obj["offsetX"]?.number, let offsetY = obj["offsetY"]?.number
      else { throw fail("shadows.\(token) needs color, opacity, radius, offsetX and offsetY") }
      shadows[token] = ShadowToken(
        color: color, opacity: opacity, radius: radius, offsetX: offsetX, offsetY: offsetY)
    }
    var motion: [String: MotionToken] = [:]
    for (token, value) in root["motion"]?.entries ?? [] {
      guard let obj = value.object, let duration = obj["duration"]?.number,
        let easing = obj["easing"]?.string
      else { throw fail("motion.\(token) needs duration and easing") }
      motion[token] = MotionToken(duration: duration, easing: easing)
    }
    let materialObjects = (root["materials"]?.object ?? [:]).compactMapValues(\.object)
    var materials: [String: BBARawScene3DMaterial] = [:]
    for token in materialObjects.keys {
      materials[token] = BBARawScene3DMaterial.parse(Self.flattenMaterial(token, in: materialObjects))
    }
    return BBATheme(
      name: root["name"]?.string ?? "", appearances: appearances, colors: colors,
      textStyles: textStyles, radii: radii, spacing: spacing, shadows: shadows, motion: motion,
      materials: materials)
  }

  /// A theme material's fields with its `use` chain applied (later entries win), without `use` or `doc`.
  static func flattenMaterial(_ token: String, in objects: [String: [String: JSONValue]]) -> [String: JSONValue] {
    var chain: [[String: JSONValue]] = []
    var seen: Set<String> = []
    var name: String? = token
    while let current = name, let obj = objects[current], !seen.contains(current) {
      seen.insert(current)
      chain.insert(obj, at: 0)
      name = obj["use"]?.string.flatMap { $0.hasPrefix("token:") ? String($0.dropFirst(6)) : nil }
    }
    var out: [String: JSONValue] = [:]
    for obj in chain {
      for (key, value) in obj where key != "use" && key != "doc" { out[key] = value }
    }
    return out
  }

  /// Parses and checks an `agimator.theme.json` file's text. Throws `BBALoadError`.
  public init(json text: String) throws {
    let json: JSONValue
    do {
      json = try JSONValue.parse(text)
    } catch {
      throw BBALoadError(issues: [BBAIssue(path: "theme", message: "Not valid JSON: \(error)")])
    }
    self = try Self.load(json)
  }

  static func parseHex(_ hex: String) -> [Double]? {
    guard hex.hasPrefix("#"), hex.count == 7 || hex.count == 9,
      let value = UInt64(hex.dropFirst(), radix: 16)
    else { return nil }
    let hasAlpha = hex.count == 9
    let shift: UInt64 = hasAlpha ? 8 : 0
    func channel(_ offset: UInt64) -> Double { Double((value >> (offset + shift)) & 0xff) / 255 }
    return [channel(16), channel(8), channel(0), hasAlpha ? Double(value & 0xff) / 255 : 1]
  }
}

/// The app's one animator file: its theme and every component and animation. See `spec/bundle.md`.
public struct BBABundle: Sendable {
  public let version: String
  public let theme: BBATheme
  public let documents: [String: BBADocument]

  /// Parses and checks an `agimator.bundle.json` file's text; every document gets the bundle's theme. Throws `BBALoadError`.
  public init(json text: String) throws {
    let json: JSONValue
    do {
      json = try JSONValue.parse(text)
    } catch {
      throw BBALoadError(issues: [BBAIssue(path: "", message: "Not valid JSON: \(error)")])
    }
    guard let root = json.object, root["bbaBundle"]?.number == 0 else {
      throw BBALoadError(issues: [
        BBAIssue(path: "bbaBundle", message: "This runtime reads bundle version 0")
      ])
    }
    let theme = try BBATheme.load(root["theme"] ?? .null)
    var documents: [String: BBADocument] = [:]
    for (name, value) in root["documents"]?.entries ?? [] {
      do {
        var document = try BBALoader.load(json: value)
        document.theme = theme
        documents[name] = document
      } catch let error as BBALoadError {
        throw BBALoadError(
          issues: error.issues.map {
            BBAIssue(path: "documents.\(name).\($0.path)", message: $0.message)
          })
      }
    }
    version = root["version"]?.string ?? ""
    self.theme = theme
    self.documents = documents
  }

  /// The named document, or nil.
  public func document(named name: String) -> BBADocument? { documents[name] }
}
