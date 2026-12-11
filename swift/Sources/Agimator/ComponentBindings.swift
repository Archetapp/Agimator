import Foundation

/// Normalized pointer position `[0, 1]` within component bounds (spec §7.3).
public struct BBAPointerLocation: Sendable, Equatable {
  public var x: Double
  public var y: Double

  public init(x: Double = 0.5, y: Double = 0.5) {
    self.x = x
    self.y = y
  }
}

/// Physical parameters of a damped harmonic oscillator used for reactive bindings.
public struct BBASpringParams: Sendable, Equatable {
  public let omega: Double
  public let zeta: Double

  public init(omega: Double, zeta: Double) {
    self.omega = omega
    self.zeta = zeta
  }
}

/// Resolved crossfade timing for timeline `blendIn` / `blendOut` (spec §7.1 / §7.2).
public struct BBAResolvedBlend: Sendable {
  public let durationMs: Double
  public let easing: BBAEasing

  public init(durationMs: Double, easing: BBAEasing) {
    self.durationMs = durationMs
    self.easing = easing
  }
}

/// Crossfade duration specification: milliseconds or a theme motion token (`"token:motion.*"`).
public enum BBABlendSpec: Sendable, Equatable {
  case milliseconds(Double)
  case token(String)

  static func from(_ json: JSONValue?) -> BBABlendSpec? {
    guard let json else { return nil }
    switch json {
    case .number(let ms) where ms.isFinite && ms >= 0: return .milliseconds(ms)
    case .string(let ref) where ref.hasPrefix("token:"): return .token(ref)
    default: return nil
    }
  }
}

/// Resolved state-bound timeline metadata from `states.<name>` (spec §5).
public struct BBAStateTimelineBinding: Sendable, Equatable {
  public let timeline: String
  public let blendIn: BBABlendSpec?
  public let blendOut: BBABlendSpec?

  public init(timeline: String, blendIn: BBABlendSpec? = nil, blendOut: BBABlendSpec? = nil) {
    self.timeline = timeline
    self.blendIn = blendIn
    self.blendOut = blendOut
  }
}

/// Stateful per-binding spring tracker.
public struct BBABindingSpringState: Sendable {
  public var value: Double
  public var velocity: Double
  public var engaging: Bool

  public init(value: Double = 0, velocity: Double = 0, engaging: Bool = false) {
    self.value = value
    self.velocity = velocity
    self.engaging = engaging
  }
}

extension BBAComponent {
  private static let defaultAdditiveFields: Set<String> = [
    "translateX", "translateY", "rotate", "tiltX", "tiltY",
  ]
  private static let defaultMultiplicativeFields: Set<String> = [
    "scale", "scaleX", "scaleY",
  ]

  /// Cubic ease-out matching `1 - (1 - t)^3`.
  static let defaultBlendEasing: BBAEasing = .cubic(0, 0, 0.58, 1)

  /// Resolves any state-bound timeline metadata (`timeline`, `blendIn`, `blendOut`) for `state` (spec §5).
  public func stateTimeline(props: [String: BBAPropValue], state: String) -> BBAStateTimelineBinding? {
    var timelineName: String? = nil
    var blendIn: BBABlendSpec? = nil
    var blendOut: BBABlendSpec? = nil

    func apply(_ entries: [(key: String, value: JSONValue)]?) {
      for (key, value) in entries ?? [] {
        if key == "timeline" {
          if case .string(let s) = value { timelineName = s }
          else if case .null = value { timelineName = nil }
        } else if key == "blendIn" {
          blendIn = BBABlendSpec.from(value)
        } else if key == "blendOut" {
          blendOut = BBABlendSpec.from(value)
        }
      }
    }

    apply(states[state])
    for prop in self.props {
      guard let value = props[prop.name],
        let byValue = variants.first(where: { $0.prop == prop.name })?.values
      else { continue }
      if case .list(let items) = value {
        for item in items {
          if let entry = byValue[item] { apply(entry.states[state]) }
        }
      } else if let entry = byValue[value.displayText] {
        apply(entry.states[state])
      }
    }

    guard let name = timelineName, timelines.contains(where: { $0.name == name }) else {
      return nil
    }
    return BBAStateTimelineBinding(timeline: name, blendIn: blendIn, blendOut: blendOut)
  }

  /// Resolves a `blendIn` / `blendOut` spec (ms number or `"token:motion.*"`) into duration and easing.
  public static func resolveBlendConfig(_ spec: BBABlendSpec?, theme: BBATheme? = nil) -> BBAResolvedBlend? {
    guard let spec else { return nil }
    switch spec {
    case .milliseconds(let ms):
      guard ms.isFinite && ms > 0 else { return nil }
      return BBAResolvedBlend(durationMs: ms, easing: defaultBlendEasing)
    case .token(let ref):
      let token = String(ref.dropFirst("token:".count))
      if let preset = theme?.motion[token], preset.duration > 0 {
        let easing = (try? BBAEasing(parsing: preset.easing)) ?? defaultBlendEasing
        return BBAResolvedBlend(durationMs: preset.duration * 1000.0, easing: easing)
      }
      return BBAResolvedBlend(durationMs: 180.0, easing: defaultBlendEasing)
    }
  }

  /// Resolves a binding's `spring` spec into oscillator parameters.
  static func resolveBindingSpring(_ spec: JSONValue?, theme: BBATheme? = nil) -> BBASpringParams? {
    guard let spec else { return nil }
    let fallback = BBASpringParams(omega: (2.0 * Double.pi) / 0.28, zeta: 0.85)
    if let obj = spec.object {
      if obj["duration"] != nil || obj["bounce"] != nil {
        let duration = max(0.02, obj["duration"]?.number ?? 0.28)
        let bounce = min(max(obj["bounce"]?.number ?? 0.0, -1.0), 0.95)
        return BBASpringParams(omega: (2.0 * Double.pi) / duration, zeta: max(0.05, 1.0 - bounce))
      }
      let response = max(0.02, obj["response"]?.number ?? 0.28)
      let zeta = max(0.05, obj["damping"]?.number ?? 0.85)
      return BBASpringParams(omega: (2.0 * Double.pi) / response, zeta: zeta)
    }
    switch spec {
    case .string(let str):
      func parseEasingSpring(_ raw: String, durationSec: Double?) -> BBASpringParams? {
        let compact = raw.filter { !$0.isWhitespace }
        if compact.hasPrefix("springResponse(") && compact.hasSuffix(")") {
          let inner = compact.dropFirst("springResponse(".count).dropLast()
          let parts = inner.split(separator: ",").compactMap { Double($0) }
          if parts.count == 2 && parts[0] > 0 && parts[1] > 0 {
            return BBASpringParams(omega: (2.0 * Double.pi) / max(0.02, parts[0]), zeta: max(0.05, parts[1]))
          }
        }
        if compact.hasPrefix("springBounce(") && compact.hasSuffix(")") {
          let inner = compact.dropFirst("springBounce(".count).dropLast()
          let parts = inner.split(separator: ",").compactMap { Double($0) }
          if parts.count >= 2 && parts[0] > 0 && parts[1] >= -1 && parts[1] < 1 {
            return BBASpringParams(omega: (2.0 * Double.pi) / max(0.02, parts[0]), zeta: max(0.05, 1.0 - parts[1]))
          }
        }
        if compact.hasPrefix("spring(") && compact.hasSuffix(")") {
          let inner = compact.dropFirst("spring(".count).dropLast()
          let parts = inner.split(separator: ",").compactMap { Double($0) }
          if let damping = parts.first, damping > 0 {
            let zeta = min(max(damping, 0.05), 1.5)
            let dur = max(0.05, (durationSec ?? 0) > 0 ? durationSec! : 0.35)
            return BBASpringParams(omega: 4.6 / (min(zeta, 0.999) * dur), zeta: zeta)
          }
        }
        return nil
      }
      if str.hasPrefix("token:") {
        let token = String(str.dropFirst("token:".count))
        guard let preset = theme?.motion[token] else { return fallback }
        if let parsed = parseEasingSpring(preset.easing, durationSec: preset.duration) { return parsed }
        let response = max(0.05, preset.duration > 0 ? preset.duration : 0.28)
        return BBASpringParams(omega: (2.0 * Double.pi) / response, zeta: 1.0)
      }
      return parseEasingSpring(str, durationSec: nil) ?? fallback
    default:
      return nil
    }
  }

  /// Exact closed-form critically-damped O(1) inertial offset decay (RFC-01).
  public static func inertialDecay(
    x0: Double, v0: Double, t: Double, durationSec: Double
  ) -> (offset: Double, velocity: Double, settled: Bool) {
    if durationSec <= 0 || t >= durationSec { return (0, 0, true) }
    if t <= 0 {
      let settled = abs(x0) < 1e-4 && abs(v0) < 1e-3
      return settled ? (0, 0, true) : (x0, v0, false)
    }
    let omega = 5.0 / durationSec
    let e = exp(-omega * t)
    let k = v0 + omega * x0
    let offset = e * (x0 + k * t)
    let velocity = e * (v0 - omega * k * t)
    if abs(offset) < 1e-4 && abs(velocity) < 1e-3 {
      return (0, 0, true)
    }
    return (offset, velocity, false)
  }

  /// Exact closed-form damped harmonic oscillator step over `dt` seconds.
  public static func stepSpring(
    value: Double, velocity: Double, target: Double, spring: BBASpringParams, dt: Double
  ) -> (value: Double, velocity: Double, settled: Bool) {
    let step = min(max(dt, 0), 0.05)
    let x0 = value - target
    let v0 = velocity
    if abs(x0) < 1e-4 && abs(v0) < 1e-3 {
      return (target, 0, true)
    }
    if step <= 0 {
      return (value, velocity, false)
    }
    let omega = spring.omega
    let zeta = spring.zeta
    let x: Double
    let v: Double
    if zeta < 1.0 - 1e-4 {
      let wd = omega * sqrt(1.0 - zeta * zeta)
      let e = exp(-zeta * omega * step)
      let c = cos(wd * step)
      let s = sin(wd * step)
      let c1 = x0
      let c2 = (v0 + zeta * omega * x0) / wd
      x = e * (c1 * c + c2 * s)
      v = e * ((-zeta * omega * c1 + wd * c2) * c + (-zeta * omega * c2 - wd * c1) * s)
    } else if abs(zeta - 1.0) <= 1e-4 {
      let e = exp(-omega * step)
      let k = v0 + omega * x0
      x = e * (x0 + k * step)
      v = e * (v0 - k * omega * step)
    } else {
      let wd = omega * sqrt(zeta * zeta - 1.0)
      let r1 = -omega * zeta + wd
      let r2 = -omega * zeta - wd
      let c1 = (v0 - r2 * x0) / (r1 - r2)
      let c2 = x0 - c1
      let e1 = exp(r1 * step)
      let e2 = exp(r2 * step)
      x = c1 * e1 + c2 * e2
      v = c1 * r1 * e1 + c2 * r2 * e2
    }
    if abs(x) < 1e-3 && abs(v) < 1e-2 {
      return (target, 0, true)
    }
    return (target + x, v, false)
  }

  private static func bindingMode(_ binding: Binding) -> String {
    if binding.additive == true { return "add" }
    if binding.additive == false { return "replace" }
    if defaultAdditiveFields.contains(binding.field) { return "add" }
    if defaultMultiplicativeFields.contains(binding.field) { return "multiply" }
    return "replace"
  }

  private func bindingMatches(
    _ when: [(name: String, value: BBAPropValue)]?,
    props: [String: BBAPropValue],
    inputs: [String: Bool],
    state: String
  ) -> Bool {
    guard let when else { return true }
    return when.allSatisfy { name, expected in
      if name == "state" {
        if case .text(let s) = expected { return state == s }
        return false
      }
      if let prop = props[name] { return prop == expected }
      return BBAPropValue.bool(inputs[name] ?? false) == expected
    }
  }

  private func bindingScope(
    props: [String: BBAPropValue],
    inputs: [String: Bool],
    fps: Double,
    size: (width: Double, height: Double),
    pointer: BBAPointerLocation
  ) -> [String: Double] {
    func clampUnit(_ v: Double) -> Double { v.isFinite ? min(1, max(0, v)) : 0.5 }
    var scope = Self.scope(props)
    scope["fps"] = fps
    scope["width"] = size.width
    scope["height"] = size.height
    scope["pointerX"] = clampUnit(pointer.x)
    scope["pointerY"] = clampUnit(pointer.y)
    scope["hovered"] = (inputs["hovered"] ?? false) ? 1 : 0
    scope["pressed"] = (inputs["pressed"] ?? false) ? 1 : 0
    scope["focused"] = (inputs["focused"] ?? false) ? 1 : 0
    for (k, v) in inputs where scope[k] == nil {
      scope[k] = v ? 1 : 0
    }
    return scope
  }

  /// Evaluates `component.bindings` synchronously (settled / Reduce Motion) and applies them on top of `looks`.
  public func evaluateBindings(
    looks: [String: BBALook],
    props: [String: BBAPropValue],
    inputs: [String: Bool] = [:],
    state: String,
    fps: Double,
    size: (width: Double, height: Double) = (0, 0),
    pointer: BBAPointerLocation = BBAPointerLocation()
  ) -> [String: BBALook] {
    guard !bindings.isEmpty else { return looks }
    let scope = bindingScope(props: props, inputs: inputs, fps: fps, size: size, pointer: pointer)
    var result = looks
    for binding in bindings {
      guard var look = result[binding.part] else { continue }
      guard bindingMatches(binding.when, props: props, inputs: inputs, state: state) else { continue }
      guard let val = try? Self.number(binding.expr, scope, "component.bindings.\(binding.part).\(binding.field)"),
        val.isFinite
      else { continue }
      let mode = Self.bindingMode(binding)
      if mode == "add" {
        look[binding.field] = .number((look[binding.field]?.number ?? 0) + val)
      } else if mode == "multiply" {
        look[binding.field] = .number((look[binding.field]?.number ?? 1) * val)
      } else {
        look[binding.field] = .number(val)
      }
      result[binding.part] = look
    }
    return result
  }

  /// Advances stateful spring-smoothed bindings by `dt` seconds and applies them on top of `looks`.
  public func stepBindings(
    looks: [String: BBALook],
    states: inout [BBABindingSpringState],
    props: [String: BBAPropValue],
    inputs: [String: Bool],
    state: String,
    fps: Double,
    size: (width: Double, height: Double),
    pointer: BBAPointerLocation,
    dt: Double,
    reduceMotion: Bool,
    theme: BBATheme? = nil
  ) -> (looks: [String: BBALook], active: Bool) {
    guard !bindings.isEmpty else { return (looks, false) }
    let scope = bindingScope(props: props, inputs: inputs, fps: fps, size: size, pointer: pointer)
    var result = looks
    var anyActive = false

    for (i, binding) in bindings.enumerated() {
      guard var look = result[binding.part] else { continue }
      let mode = Self.bindingMode(binding)
      let restVal = mode == "add" ? 0.0 : (mode == "multiply" ? 1.0 : (look[binding.field]?.number ?? 0.0))
      if states.count <= i {
        while states.count <= i { states.append(BBABindingSpringState(value: restVal, velocity: 0, engaging: false)) }
      }
      var st = states[i]
      let matched = bindingMatches(binding.when, props: props, inputs: inputs, state: state)
      var target = restVal
      if matched {
        if let val = try? Self.number(binding.expr, scope, "component.bindings[\(i)].expr"), val.isFinite {
          target = val
        }
        st.engaging = true
      }
      let spring = reduceMotion ? nil : Self.resolveBindingSpring(binding.spring, theme: theme)
      if let spring {
        if mode == "replace" && !matched && !st.engaging {
          st.value = restVal
          st.velocity = 0
        } else {
          let stepped = Self.stepSpring(value: st.value, velocity: st.velocity, target: target, spring: spring, dt: dt)
          st.value = stepped.value
          st.velocity = stepped.velocity
          if !stepped.settled {
            anyActive = true
          } else if !matched && mode == "replace" {
            st.engaging = false
          }
        }
      } else {
        st.value = target
        st.velocity = 0
        if !matched { st.engaging = false }
      }
      states[i] = st

      if mode == "add" {
        if abs(st.value) > 1e-6 {
          look[binding.field] = .number((look[binding.field]?.number ?? 0) + st.value)
          result[binding.part] = look
        }
      } else if mode == "multiply" {
        if abs(st.value - 1.0) > 1e-6 {
          look[binding.field] = .number((look[binding.field]?.number ?? 1) * st.value)
          result[binding.part] = look
        }
      } else if st.engaging {
        look[binding.field] = .number(st.value)
        result[binding.part] = look
      }
    }
    return (result, anyActive)
  }
}
