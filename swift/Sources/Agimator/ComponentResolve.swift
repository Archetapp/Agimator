import Foundation

/// A state transition: its length in frames, its easing, and how it mixes colors (RFC-11).
public typealias BBAComponentTransition = (frames: Double, easing: BBAEasing, colors: BBAColorMix)

/// A resolved look field: a number, an RGBA color or four corner radii, or text.
public enum BBALookValue: Sendable, Equatable {
  case number(Double)
  case vector([Double])
  case text(String)

  public var number: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  public var vector: [Double]? {
    if case .vector(let value) = self { return value }
    return nil
  }

  public var text: String? {
    if case .text(let value) = self { return value }
    return nil
  }
}

/// One part's resolved look, by field.
public typealias BBALook = [String: BBALookValue]

/// A problem resolving a component: a wrong prop, a bad expression or token.
public struct BBAComponentError: Error, Sendable, CustomStringConvertible {
  public let description: String
}

extension BBAComponent {
  static let numberFields: Set<String> = Set([
    "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity", "strokeWidth",
    "shadowOpacity",
    "shadowRadius", "shadowOffsetX", "shadowOffsetY", "anchorX", "anchorY", "extrude", "tiltX",
    "tiltY", "viewAngle", "perspective", "trim", "trimStart", "trimEnd", "trimOffset", "blendRadius",
  ]).union(BBAWaveContour.animatableFields).union(BBAWaveContour.staticFields)
  static let colorFields: Set<String> = [
    "fill", "stroke", "shadowColor", "color", "extrudeFill", "backFill",
  ]
  static let baseDefaults: BBALook = [
    "translateX": .number(0), "translateY": .number(0), "scale": .number(1), "scaleX": .number(1),
    "scaleY": .number(1),
    "rotate": .number(0), "opacity": .number(1), "anchorX": .number(0.5), "anchorY": .number(0.5),
  ]
  static let rectDefaults: BBALook = [
    "fill": .vector([0, 0, 0, 0]), "stroke": .vector([0, 0, 0, 0]), "strokeWidth": .number(0),
    "cornerRadius": .vector([0, 0, 0, 0]), "shadowColor": .vector([0, 0, 0, 0]),
    "shadowOpacity": .number(0),
    "shadowRadius": .number(0), "shadowOffsetX": .number(0), "shadowOffsetY": .number(0),
    "extrude": .number(0), "extrudeFill": .vector([0, 0, 0, 0]), "extrudeRest": .number(0),
    "tiltX": .number(0), "tiltY": .number(0), "viewAngle": .number(Double.pi / 6),
    "clip": .number(0), "trim": .number(1), "trimStart": .number(0), "trimEnd": .number(1),
    "trimOffset": .number(0), "gradient": .vector([]),
  ]
  static let pathDefaults: BBALook = [
    "fill": .vector([0, 0, 0, 0]), "d": .text(""), "viewBox": .vector([0, 0, 0, 0]),
    "stroke": .vector([0, 0, 0, 0]), "strokeWidth": .number(0), "trim": .number(1),
    "trimStart": .number(0), "trimEnd": .number(1), "trimOffset": .number(0),
  ]
  /// Containers that can merge their solid children into liquid goo (spec §3.10).
  static let containerDefaults: BBALook = ["blendRadius": .number(0)]
  static let imageDefaults: BBALook = ["src": .text(""), "fit": .text("contain")]

  /// A path's `viewBox` as `[x, y, width, height]`; `[0, 0, 0, 0]` when missing.
  static func viewBox(_ raw: JSONValue?) -> [Double] {
    let values = raw?.array?.compactMap(\.number) ?? []
    return values.count == 4 && raw?.array?.count == 4 ? values : [0, 0, 0, 0]
  }

  /// Resolves a path's resting `viewBox`, deriving one from `wave` when `viewBox` is omitted (spec §3.8).
  static func resolvePathViewBox(
    _ fields: [String: JSONValue]?, _ scope: [String: Double], _ name: String,
    theme: BBATheme? = nil
  ) throws -> [Double] {
    if let raw = fields?["viewBox"] { return viewBox(raw) }
    if let w = fields?["wave"]?.object {
      let baseRadius = try w["baseRadius"].map { try number($0, scope, "\(name).wave.baseRadius", theme: theme) } ?? 0
      let amplitude = try w["amplitude"].map { try number($0, scope, "\(name).wave.amplitude", theme: theme) } ?? 0
      let secondaryAmplitude = try w["secondaryAmplitude"].map { try number($0, scope, "\(name).wave.secondaryAmplitude", theme: theme) } ?? 0
      let centerX = try w["centerX"].map { try number($0, scope, "\(name).wave.centerX", theme: theme) }
      let centerY = try w["centerY"].map { try number($0, scope, "\(name).wave.centerY", theme: theme) }
      return BBAWaveContour.defaultViewBox(
        baseRadius: baseRadius, amplitude: amplitude, secondaryAmplitude: secondaryAmplitude,
        centerX: centerX, centerY: centerY)
    }
    return [0, 0, 0, 0]
  }

  /// A rect's resting depth (spec §3.3): its `extrude` with variants but no state.
  static func restingDepth(
    _ fields: [String: JSONValue]?, _ scope: [String: Double], _ name: String,
    theme: BBATheme? = nil
  )
    throws -> Double
  {
    guard let raw = fields?["extrude"] else { return 0 }
    return max(0, try number(raw, scope, "\(name).extrude", theme: theme))
  }

  /// Every prop with the host's values over the file's defaults. Throws on a wrong type or unknown name.
  public func resolveProps(_ given: [String: BBAPropValue] = [:]) throws -> [String: BBAPropValue] {
    var resolved = Dictionary(uniqueKeysWithValues: props.map { ($0.name, $0.defaultValue) })
    for (name, value) in given {
      guard let prop = props.first(where: { $0.name == name }) else {
        throw BBAComponentError(description: "No prop named \"\(name)\"")
      }
      let fits: Bool
      switch (prop.kind, value) {
      case (.text, .text), (.number, .number), (.bool, .bool): fits = true
      case (.enumeration(let values), .text(let text)): fits = values.contains(text)
      case (.list(let values), .list(let items)): fits = items.allSatisfy { values.contains($0) }
      default: fits = false
      }
      guard fits else { throw BBAComponentError(description: "\"\(name)\" can't be \(value)") }
      resolved[name] = value
    }
    return resolved
  }

  /// Number and bool props as an expression scope (bools are 1 and 0), plus `unit` = 1.
  static func scope(_ props: [String: BBAPropValue]) -> [String: Double] {
    var scope: [String: Double] = ["unit": 1]
    for (name, value) in props {
      switch value {
      case .number(let number): scope[name] = number
      case .bool(let flag): scope[name] = flag ? 1 : 0
      case .text, .list: break
      }
    }
    return scope
  }

  func matches(
    _ when: [(name: String, value: BBAPropValue)]?, _ props: [String: BBAPropValue],
    _ inputs: [String: Bool]
  ) -> Bool {
    guard let when else { return true }
    return when.allSatisfy { name, value in
      if let prop = props[name] { return prop == value }
      return BBAPropValue.bool(inputs[name] ?? false) == value
    }
  }

  /// The state the machine picks for these props and inputs.
  public func state(props: [String: BBAPropValue], inputs: [String: Bool] = [:]) -> String {
    machine.first { matches($0.when, props, inputs) }?.state ?? stateNames.first ?? ""
  }

  /// True when `accessibility.disabledWhen` matches: no presses, no `tap`.
  public func isDisabled(props: [String: BBAPropValue]) -> Bool {
    guard let when = accessibility.disabledWhen else { return false }
    return matches(when, props, [:])
  }

  /// The root's `width` and `height` after variants (spec §5): a variant's own `width` or `height` replaces the component's.
  func rootSize(props: [String: BBAPropValue]) -> (width: JSONValue?, height: JSONValue?) {
    var size = (width: width, height: height)
    for prop in self.props {
      guard let value = props[prop.name],
        let entry = variants.first(where: { $0.prop == prop.name })?.values[value.displayText]
      else { continue }
      for (key, raw) in entry.fields {
        if key == "width" { size.width = raw }
        if key == "height" { size.height = raw }
      }
    }
    return size
  }

  /// Every part's raw fields after the override layers (spec §5); with `state` nil, only base and variants.
  func fields(props: [String: BBAPropValue], state: String?) -> [String: [String: JSONValue]] {
    var fields: [String: [String: JSONValue]] = [:]
    for part in parts {
      fields[part.name] = Dictionary(
        part.fields.map { ($0.key, $0.value) }, uniquingKeysWith: { _, last in last })
    }
    func apply(_ overrides: [(key: String, value: JSONValue)]?, index: Int? = nil) {
      for (key, value) in overrides ?? [] {
        guard let dot = key.firstIndex(of: ".") else { continue }
        let rawPart = String(key[..<dot])
        let partName = index.map { rawPart.replacingOccurrences(of: "{i}", with: String($0)) } ?? rawPart
        guard fields[partName] != nil else { continue }
        fields[partName]![String(key[key.index(after: dot)...])] = value
      }
    }
    var entries: [(overrides: Overrides, index: Int?)] = []
    if !props.isEmpty {
      for prop in self.props {
        guard let value = props[prop.name],
          let byValue = variants.first(where: { $0.prop == prop.name })?.values
        else { continue }
        if case .list(let items) = value {
          for (idx, item) in items.enumerated() {
            if let entry = byValue[item] { entries.append((entry, idx + 1)) }
          }
        } else if let entry = byValue[value.displayText] {
          entries.append((entry, nil))
        }
      }
    }
    for (entry, idx) in entries { apply(entry.fields, index: idx) }
    if let state {
      apply(states[state])
      for (entry, idx) in entries { apply(entry.states[state], index: idx) }
    }
    return fields
  }

  static func number(
    _ raw: JSONValue, _ scope: [String: Double], _ path: String, theme: BBATheme? = nil
  ) throws -> Double {
    switch raw {
    case .number(let value): return value
    case .string(let source):
      if source.hasPrefix("token:") {
        return theme?.scalar(String(source.dropFirst("token:".count))) ?? 0
      }
      return try BBAExpression.evaluate(source, scope: scope)
    default: throw BBAComponentError(description: "\(path) needs a number")
    }
  }

  static func color(_ raw: JSONValue, _ resolveColor: BBAColorResolver, _ path: String) throws
    -> [Double]
  {
    guard let text = raw.string, let ref = BBAColorRef.parsed(text) else {
      throw BBAComponentError(description: "\(path) needs a color token")
    }
    return ref.resolve(resolveColor)
  }

  /// A gradient (spec §3.1) as the flat look value every runtime shares:
  /// `[radial, startX, startY, endX, endY]`, then `location, r, g, b, a` per color.
  static func gradient(_ raw: JSONValue, _ resolveColor: BBAColorResolver, _ path: String) throws
    -> [Double]
  {
    guard let object = raw.object, let colors = object["colors"]?.array, colors.count >= 2 else {
      throw BBAComponentError(description: "\(path) needs two or more colors")
    }
    let locations = object["locations"]?.array?.compactMap(\.number)
    let start = object["start"]?.array?.compactMap(\.number) ?? [0.5, 0]
    let end = object["end"]?.array?.compactMap(\.number) ?? [0.5, 1]
    guard start.count == 2, end.count == 2, locations == nil || locations?.count == colors.count
    else {
      throw BBAComponentError(description: "\(path) needs [x, y] points and one location per color")
    }
    var value = [object["radial"]?.bool == true ? 1 : 0, start[0], start[1], end[0], end[1]]
    for (index, color) in colors.enumerated() {
      value.append(locations?[index] ?? Double(index) / Double(colors.count - 1))
      value += try Self.color(color, resolveColor, "\(path).colors[\(index)]")
    }
    return value
  }

  static func text(_ raw: JSONValue?, _ props: [String: BBAPropValue]) -> String {
    guard let source = raw?.string else { return "" }
    if source.hasPrefix("=") { return props[String(source.dropFirst())]?.displayText ?? "" }
    return source
  }

  /// Every part's look for a state (spec §3.1), with defaults filled in.
  public func looks(
    props: [String: BBAPropValue], state: String, resolveColor: BBAColorResolver,
    theme: BBATheme? = nil
  )
    throws -> [String: BBALook]
  {
    let scope = Self.scope(props)
    var looks: [String: BBALook] = [:]
    let resting = self.fields(props: props, state: nil)
    for (name, fields) in self.fields(props: props, state: state) {
      guard let part = part(name) else { continue }
      var look = Self.baseDefaults
      if part.kind.isSolid {
        look.merge(Self.rectDefaults) { _, rect in rect }
        look["extrudeRest"] = .number(try Self.restingDepth(resting[name], scope, name, theme: theme))
      } else if part.kind == .path {
        look.merge(Self.pathDefaults) { _, path in path }
      } else if part.kind == .image {
        look.merge(Self.imageDefaults) { _, image in image }
      }
      if part.kind == .group || part.kind == .rect {
        look.merge(Self.containerDefaults) { _, container in container }
      }
      if let shadowRef = fields["shadow"]?.string, shadowRef.hasPrefix("token:") {
        let token = String(shadowRef.dropFirst("token:".count))
        if let preset = theme?.shadows[token] {
          if preset.color.hasPrefix("#"), let hex = BBATheme.parseHex(preset.color) {
            look["shadowColor"] = .vector(hex)
          } else {
            look["shadowColor"] = .vector(
              try Self.color(.string(preset.color), resolveColor, "\(name).shadow"))
          }
          look["shadowOpacity"] = .number(preset.opacity)
          look["shadowRadius"] = .number(preset.radius)
          look["shadowOffsetX"] = .number(preset.offsetX)
          look["shadowOffsetY"] = .number(preset.offsetY)
        }
      }
      if part.kind == .path, let w = fields["wave"]?.object {
        let lobes = try w["lobes"].map { try Self.number($0, scope, "\(name).wave.lobes", theme: theme) } ?? 6
        let secondaryLobes = try w["secondaryLobes"].map { try Self.number($0, scope, "\(name).wave.secondaryLobes", theme: theme) } ?? 0
        look["wave.lobes"] = .number(lobes)
        look["wave.baseRadius"] = .number(try w["baseRadius"].map { try Self.number($0, scope, "\(name).wave.baseRadius", theme: theme) } ?? 0)
        look["wave.amplitude"] = .number(try w["amplitude"].map { try Self.number($0, scope, "\(name).wave.amplitude", theme: theme) } ?? 0)
        look["wave.phase"] = .number(try w["phase"].map { try Self.number($0, scope, "\(name).wave.phase", theme: theme) } ?? 0)
        look["wave.secondaryLobes"] = .number(secondaryLobes)
        look["wave.secondaryAmplitude"] = .number(try w["secondaryAmplitude"].map { try Self.number($0, scope, "\(name).wave.secondaryAmplitude", theme: theme) } ?? 0)
        look["wave.secondaryPhase"] = .number(try w["secondaryPhase"].map { try Self.number($0, scope, "\(name).wave.secondaryPhase", theme: theme) } ?? 0)
        if let cx = w["centerX"] { look["wave.centerX"] = .number(try Self.number(cx, scope, "\(name).wave.centerX", theme: theme)) }
        if let cy = w["centerY"] { look["wave.centerY"] = .number(try Self.number(cy, scope, "\(name).wave.centerY", theme: theme)) }
        let samples = try w["samples"].map { try Self.number($0, scope, "\(name).wave.samples", theme: theme) }
          ?? Double(BBAWaveContour.defaultSamples(lobes: lobes, secondaryLobes: secondaryLobes))
        look["wave.samples"] = .number(samples)
        if fields["viewBox"] == nil {
          look["viewBox"] = .vector(try Self.resolvePathViewBox(resting[name], scope, name, theme: theme))
        }
      }
      for (field, raw) in fields {
        if field == "shadow" || field == "wave" { continue }
        let path = "\(name).\(field)"
        if Self.numberFields.contains(field) {
          look[field] = .number(try Self.number(raw, scope, path, theme: theme))
        } else if Self.colorFields.contains(field) {
          look[field] = .vector(try Self.color(raw, resolveColor, path))
        } else if field == "cornerRadius" {
          if let corners = raw.array {
            look[field] = .vector(
              try corners.enumerated().map { try Self.number($1, scope, "\(path)[\($0)]", theme: theme) })
          } else {
            look[field] = .vector(
              Array(repeating: try Self.number(raw, scope, path, theme: theme), count: 4))
          }
        } else if field == "text" {
          look[field] = .text(Self.text(raw, props))
        } else if field == "style", let style = raw.string {
          look[field] = .text(String(style.dropFirst("token:".count)))
        } else if field == "clip" {
          look[field] = .number(raw.bool == true ? 1 : 0)
        } else if field == "lit" {
          look[field] = .number(raw.bool == false ? 0 : 1)
        } else if field == "d" {
          look[field] = .text(raw.string ?? "")
        } else if field == "viewBox" {
          look[field] = .vector(Self.viewBox(raw))
        } else if field == "gradient" {
          look[field] = .vector(try Self.gradient(raw, resolveColor, path))
        } else if field == "src" {
          look[field] = .text(Self.text(raw, props))
        } else if field == "fit" {
          look[field] = .text(raw.string ?? "contain")
        } else if field == "maxLines" {
          look[field] = .number(try Self.number(raw, scope, path, theme: theme))
        } else if field == "textAlign" {
          look[field] = .text(raw.string ?? "start")
        } else if field == "strokeAlign" {
          look[field] = .text(raw.string ?? "inside")
        } else if field == "cornerStyle" {
          look[field] = .text(raw.string ?? "circular")
        } else if field == "hugLines" {
          look[field] = .number(raw.bool == true ? 1 : 0)
        } else if field == "minScale" {
          look[field] = .number(try Self.number(raw, scope, path, theme: theme))
        } else if field == "mirrorInRTL" {
          look[field] = .number(raw.bool == true ? 1 : 0)
        }
      }
      if let presentRaw = fields["present"],
        try Self.number(presentRaw, scope, "\(name).present", theme: theme) <= 0
      {
        look["opacity"] = .number(0)
      }
      looks[name] = look
    }
    return looks
  }

  /// The transition for a state change, or nil when the change is instant.
  public func transition(from: String, to: String, fps: Double, theme: BBATheme? = nil)
    -> BBAComponentTransition?
  {
    guard from != to else { return nil }
    guard
      let entry = transitions.first(where: {
        [from, "*"].contains($0.from) && [to, "*"].contains($0.to)
      })
    else { return nil }
    let preset: BBATheme.MotionToken? = entry.motion.flatMap { ref in
      guard ref.hasPrefix("token:") else { return nil }
      return theme?.motion[String(ref.dropFirst("token:".count))]
    }
    let frames: Double
    if let duration = entry.duration {
      guard let parsed = try? Self.number(duration, ["unit": 1, "fps": fps], "transition duration", theme: theme)
      else { return nil }
      frames = parsed
    } else if let preset {
      frames = preset.duration * fps
    } else {
      return nil
    }
    guard frames > 0, let easing = try? BBAEasing(parsing: entry.easing ?? preset?.easing) else {
      return nil
    }
    return (frames, easing, entry.colors)
  }

  /// Looks part way through a transition: numbers and colors eased from `from` to `to`; the rest take `to`. Colors and
  /// gradient stops mix in `colors.colorSpace` (RFC-11; plain sRGB when left out).
  public static func blend(
    _ from: [String: BBALook], _ to: [String: BBALook], progress: Double, colors: BBAColorMix = BBAColorMix()
  ) -> [String: BBALook] {
    let perceptual = colors.isPerceptual
    var blended: [String: BBALook] = [:]
    blended.reserveCapacity(to.count)
    for (name, target) in to {
      let start = from[name] ?? target
      if start == target {
        blended[name] = target
        continue
      }
      var look: BBALook = [:]
      look.reserveCapacity(target.count)
      for (field, value) in target {
        switch (start[field], value) {
        case (.number(let was)?, .number(let now)):
          look[field] = .number(was + (now - was) * progress)
        case (.vector(let was)?, .vector(let now))
        where perceptual && was.count == 4 && now.count == 4 && colorFields.contains(field):
          look[field] = .vector(colors.mix(was, now, progress))
        case (.vector(let was)?, .vector(let now))
        where perceptual && field == "gradient" && was.count == now.count && now.count > 5:
          look[field] = .vector(blendGradient(was, now, progress, colors))
        case (.vector(let was)?, .vector(let now)) where was.count == now.count:
          look[field] = .vector(zip(was, now).map { $0 + ($1 - $0) * progress })
        case (.text(let was)?, .text(let now)) where field == "d":
          look[field] = .text(BBAPathData.interpolate(was, now, progress: progress))
        default:
          look[field] = value
        }
      }
      blended[name] = look
    }
    return blended
  }

  /// A resolved gradient (`[radial, sx, sy, ex, ey, (location, r, g, b, a)…]`) part way to another with as many stops.
  static func blendGradient(_ from: [Double], _ to: [Double], _ progress: Double, _ colors: BBAColorMix) -> [Double] {
    var out = from.indices.map { from[$0] + (to[$0] - from[$0]) * progress }
    var stop = 5
    while stop + 4 < to.count {
      let mixed = colors.mix(Array(from[(stop + 1)...(stop + 4)]), Array(to[(stop + 1)...(stop + 4)]), progress)
      for channel in 0..<4 { out[stop + 1 + channel] = mixed[channel] }
      stop += 5
    }
    return out
  }

  /// Looks `frame` frames into a transition from `from` to `to`.
  public static func sample(
    _ transition: BBAComponentTransition, from: [String: BBALook],
    to: [String: BBALook], frame: Double, fps: Double
  ) -> [String: BBALook] {
    let linear = min(max(frame / transition.frames, 0), 1)
    return blend(
      from, to,
      progress: transition.easing.progress(linear, segmentSeconds: transition.frames / fps),
      colors: transition.colors)
  }
}
