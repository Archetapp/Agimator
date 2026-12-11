import Foundation

/// A prop value the host passes to a component. Enum values are `.text`; list props are `.list`.
public enum BBAPropValue: Sendable, Equatable, Hashable {
  case text(String)
  case number(Double)
  case bool(Bool)
  case list([String])

  /// The value as JavaScript's `String()` would write it, for `"=name"` text.
  public var displayText: String {
    switch self {
    case .text(let value): return value
    case .bool(let value): return value ? "true" : "false"
    case .number(let value):
      if value.rounded() == value, abs(value) < 1e15 { return String(Int64(value)) }
      return String(value)
    case .list(let values): return values.joined(separator: ",")
    }
  }
}

/// One of the app's elements, as written in a file's `component` block. See `spec/components.md`.
public struct BBAComponent: Sendable {
  /// A typed input from the host.
  public struct Prop: Sendable {
    public enum Kind: Sendable, Equatable {
      case text
      case number
      case bool
      case enumeration([String])
      case list([String])
    }

    public let name: String
    public let kind: Kind
    public let defaultValue: BBAPropValue
    public let doc: String?
  }

  /// A part in the tree, with its own fields in file order.
  public struct Part: Sendable {
    public enum Kind: String, Sendable {
      case group
      case rect
      case ellipse
      case path
      case text
      case image

      /// Rects and ellipses are solids: filled, stroked, shadowed, extruded and tilted (spec §3.3, §3.4).
      public var isSolid: Bool { self == .rect || self == .ellipse }
    }

    public let name: String
    public let kind: Kind
    public let parent: String?
    public let children: [String]
    let fields: [(key: String, value: JSONValue)]

    /// The event this part sends when it is tapped on its own (spec §7), if it is a button inside the component.
    public var tap: String? { fields.first { $0.key == "tap" }?.value.string }
  }

  /// `part.field` overrides in file order, plus per-state overrides for variant entries.
  struct Overrides: Sendable {
    let fields: [(key: String, value: JSONValue)]
    let states: [String: [(key: String, value: JSONValue)]]
  }

  /// A machine entry: the state shown when every `when` value matches.
  public struct MachineEntry: Sendable {
    public let when: [(name: String, value: BBAPropValue)]?
    public let state: String
  }

  /// A transition between states; `duration` is in frames, or resolved from a `motion` theme token.
  struct Transition: Sendable {
    let from: String
    let to: String
    let duration: JSONValue?
    let easing: String?
    let motion: String?
    /// RFC-11: how colors and gradient stops mix during the transition (plain sRGB when left out).
    var colors = BBAColorMix()
  }

  /// The keyboard focus ring drawn around one part.
  public struct FocusRing: Sendable {
    public let part: String
    public let color: String
    public let width: Double
    public let offset: Double
  }

  /// Role, label, when it is disabled, and its focus ring.
  public struct Accessibility: Sendable {
    public let role: String
    public let label: String?
    public let disabledWhen: [(name: String, value: BBAPropValue)]?
    public let focusRing: FocusRing?
  }

  /// A timeline the component plays on its own parts (spec §7.1), as written; `prepareTimeline` resolves it.
  struct Timeline: Sendable {
    struct TrackRepeat: Sendable {
      let from: JSONValue?
      let to: JSONValue?
      let count: JSONValue?
      let variable: String
    }

    struct Track: Sendable {
      let part: String
      let field: String
      let keys: [(frame: JSONValue, value: JSONValue, easing: String?)]
      let `repeat`: TrackRepeat?
    }

    struct Cue: Sendable {
      let at: JSONValue
      let emit: String
      let value: Double?
    }

    let duration: JSONValue
    let loop: Bool
    let hold: Bool
    let blendIn: BBABlendSpec?
    let blendOut: BBABlendSpec?
    let params: [(name: String, defaultValue: Double)]
    let tracks: [Track]
    let cues: [Cue]
  }

  /// A declarative event-to-timeline trigger (spec §7.2): plays a component timeline when an event fires.
  public struct Trigger: Sendable {
    public let on: String
    public let play: String
    public let when: [(name: String, value: BBAPropValue)]?
    public let space: String
    let params: [(name: String, value: JSONValue)]
    public let blendIn: BBABlendSpec?
    public let blendOut: BBABlendSpec?
    public let then: String?
    public let doc: String?
  }

  /// A continuous reactive field binding on a component part (spec §7.3).
  public struct Binding: Sendable {
    public let part: String
    public let field: String
    let expr: JSONValue
    public let when: [(name: String, value: BBAPropValue)]?
    let spring: JSONValue?
    public let additive: Bool?
    public let doc: String?
  }

  public let props: [Prop]
  /// Every part, parents before children, in file order.
  public let parts: [Part]
  /// The root's own children.
  public let rootParts: [String]
  public let stateNames: [String]
  public let machine: [MachineEntry]
  public let events: [String]
  public let triggers: [Trigger]
  public let bindings: [Binding]
  public let accessibility: Accessibility
  let width: JSONValue?
  let height: JSONValue?
  let variants: [(prop: String, values: [String: Overrides])]
  let states: [String: [(key: String, value: JSONValue)]]
  let transitions: [Transition]
  let partIndex: [String: Int]
  /// The component's own timelines, by name, in file order.
  let timelines: [(name: String, timeline: Timeline)]

  /// The names of the component's timelines, in file order.
  public var timelineNames: [String] { timelines.map(\.name) }

  /// True when any declarative trigger binds the root `"tap"` event.
  public var hasRootTapTrigger: Bool { triggers.contains { $0.on == "tap" } }

  /// True when the component declares continuous reactive bindings (spec §7.3).
  public var hasBindings: Bool { !bindings.isEmpty }

  /// The part named `name`.
  public func part(_ name: String) -> Part? {
    partIndex[name].map { parts[$0] }
  }

  /// Inputs the runtime tracks.
  public static let inputs: Set<String> = ["pressed", "hovered", "focused"]
}

// MARK: - Loading

extension BBAComponent {
  /// Reads a `component` block. Deeper checks belong to `bba validate`; this
  /// reports the structural problems that would stop a runtime.
  static func load(_ json: JSONValue, issues: inout [BBAIssue]) -> BBAComponent? {
    func fail(_ path: String, _ message: String) {
      issues.append(BBAIssue(path: path, message: message))
    }
    guard let root = json.object else {
      fail("component", "Must be an object")
      return nil
    }
    let before = issues.count
    var props: [Prop] = []
    for (name, value) in root["props"]?.entries ?? [] {
      guard let prop = value.object, let type = prop["type"]?.string else {
        fail("component.props.\(name)", "Needs a \"type\"")
        continue
      }
      let kind: Prop.Kind
      switch type {
      case "text": kind = .text
      case "number": kind = .number
      case "bool": kind = .bool
      case "enum":
        let values = prop["values"]?.array?.compactMap(\.string) ?? []
        if values.isEmpty { fail("component.props.\(name).values", "An enum needs values") }
        kind = .enumeration(values)
      case "list":
        let values = prop["values"]?.array?.compactMap(\.string) ?? []
        if values.isEmpty { fail("component.props.\(name).values", "A list needs values") }
        kind = .list(values)
      default:
        fail("component.props.\(name).type", "Must be text, number, bool, enum or list")
        continue
      }
      let fallback: BBAPropValue
      switch kind {
      case .text: fallback = .text(prop["default"]?.string ?? "")
      case .number: fallback = .number(prop["default"]?.number ?? 0)
      case .bool: fallback = .bool(prop["default"].flatMap(\.bool) ?? false)
      case .enumeration(let values): fallback = .text(prop["default"]?.string ?? values.first ?? "")
      case .list: fallback = .list(prop["default"]?.array?.compactMap(\.string) ?? [])
      }
      props.append(Prop(name: name, kind: kind, defaultValue: fallback, doc: prop["doc"]?.string))
    }

    let exprFields: Set<String> = [
      "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity",
      "strokeWidth", "shadowOpacity", "shadowRadius", "shadowOffsetX", "shadowOffsetY",
      "anchorX", "anchorY", "extrude", "tiltX", "tiltY", "viewAngle", "perspective",
      "trim", "trimStart", "trimEnd", "trimOffset", "blendRadius", "width", "height", "minWidth", "minHeight", "maxWidth",
      "padding", "gap", "present", "cornerRadius", "outset", "maxLines", "minScale",
    ]
    func isIdentChar(_ ch: Character) -> Bool {
      ch.isLetter || ch.isNumber || ch == "_"
    }
    func substituteIdent(_ expr: String, variable: String, value: Int) -> String {
      if expr == "fill" || expr == "hug" || expr.hasPrefix("token:") { return expr }
      let rep = String(value)
      let braced = expr.replacingOccurrences(of: "{\(variable)}", with: rep)
      let chars = Array(braced)
      let needle = Array(variable)
      var out = ""
      var idx = 0
      while idx < chars.count {
        if idx + needle.count <= chars.count,
          Array(chars[idx..<(idx + needle.count)]) == needle
        {
          let beforeOk = idx == 0 || !isIdentChar(chars[idx - 1])
          let afterOk = idx + needle.count == chars.count || !isIdentChar(chars[idx + needle.count])
          if beforeOk && afterOk {
            out += rep
            idx += needle.count
            continue
          }
        }
        out.append(chars[idx])
        idx += 1
      }
      return out
    }
    func substituteName(_ raw: String, bindings: [(String, Int)]) -> String {
      var out = raw
      for (variable, value) in bindings {
        out = out.replacingOccurrences(of: "{\(variable)}", with: String(value))
      }
      return out
    }
    func substituteFields(
      _ rawFields: [(key: String, value: JSONValue)], bindings: [(String, Int)]
    ) -> [(key: String, value: JSONValue)] {
      guard !bindings.isEmpty else { return rawFields }
      return rawFields.map { key, val in
        if exprFields.contains(key) {
          switch val {
          case .string(let s):
            var next = s
            for (variable, num) in bindings { next = substituteIdent(next, variable: variable, value: num) }
            return (key, .string(next))
          case .array(let arr):
            return (
              key,
              .array(
                arr.map { item in
                  guard case .string(let s) = item else { return item }
                  var next = s
                  for (variable, num) in bindings { next = substituteIdent(next, variable: variable, value: num) }
                  return .string(next)
                }))
          default:
            return (key, val)
          }
        }
        if (key == "text" || key == "src"), case .string(let s) = val {
          return (key, .string(substituteName(s, bindings: bindings)))
        }
        return (key, val)
      }
    }

    var parts: [Part] = []
    func visit(
      _ children: JSONValue?, parent: String?, path: String, bindings: [(String, Int)] = []
    ) -> [String] {
      guard let entries = children?.entries else {
        fail(path, "Must be an object of parts")
        return []
      }
      var names: [String] = []
      func addOne(_ rawName: String, _ value: JSONValue, _ curBindings: [(String, Int)]) {
        guard let rawFields = value.entries, let type = value.object?["type"]?.string,
          let kind = Part.Kind(rawValue: type)
        else {
          fail("\(path).\(rawName)", "Needs a \"type\": group, rect, ellipse, path, text or image")
          return
        }
        let name = substituteName(rawName, bindings: curBindings)
        let index = parts.count
        let filtered = rawFields.filter { $0.key != "children" && $0.key != "type" && $0.key != "repeat" }
        let fields = substituteFields(filtered, bindings: curBindings)
        parts.append(Part(name: name, kind: kind, parent: parent, children: [], fields: fields))
        let childNames =
          value.object?["children"] == nil
          ? []
          : visit(
            value.object?["children"], parent: name, path: "\(path).\(rawName).children",
            bindings: curBindings)
        parts[index] = Part(
          name: name, kind: kind, parent: parent, children: childNames, fields: fields)
        names.append(name)
      }
      for (rawName, value) in entries {
        if let repeatObj = value.object?["repeat"]?.object,
          let countNum = repeatObj["count"]?.number, countNum >= 1
        {
          let count = Int(countNum.rounded())
          let from = Int((repeatObj["from"]?.number ?? 1).rounded())
          let variable = repeatObj["as"]?.string ?? "i"
          for k in 0..<count {
            addOne(rawName, value, bindings + [(variable, from + k)])
          }
        } else {
          addOne(rawName, value, bindings)
        }
      }
      return names
    }
    let rootParts = visit(root["parts"], parent: nil, path: "component.parts")
    let partIndex = Dictionary(
      parts.enumerated().map { ($1.name, $0) }, uniquingKeysWith: { first, _ in first })

    func overrideFields(
      _ json: JSONValue?, path: String, isVariant: Bool = false, indexed: Bool = false
    ) -> [(
      key: String, value: JSONValue
    )] {
      let entries = (json?.entries ?? []).filter { $0.key != "states" }
      for (key, _) in entries {
        if key == "width" || key == "height" {
          if !isVariant { fail("\(path).\(key)", "States can't change the root's \(key); use a variant") }
          continue
        }
        if !isVariant && (key == "timeline" || key == "blendIn" || key == "blendOut") {
          continue
        }
        let part = key.split(separator: ".", maxSplits: 1).first.map(String.init) ?? ""
        if indexed && part.contains("{i}") { continue }
        if !key.contains(".") || partIndex[part] == nil {
          fail("\(path).\(key)", "No part named \"\(part)\"")
        }
      }
      return entries
    }
    var states: [String: [(key: String, value: JSONValue)]] = [:]
    let stateEntries = root["states"]?.entries ?? []
    if stateEntries.isEmpty { fail("component.states", "Needs at least one state") }
    for (name, value) in stateEntries {
      states[name] = overrideFields(value, path: "component.states.\(name)")
    }

    var variants: [(prop: String, values: [String: Overrides])] = []
    for (prop, byValue) in root["variants"]?.entries ?? [] {
      let isIndexed: Bool
      if case .list = props.first(where: { $0.name == prop })?.kind { isIndexed = true } else { isIndexed = false }
      var values: [String: Overrides] = [:]
      for (value, entry) in byValue.entries ?? [] {
        let path = "component.variants.\(prop).\(value)"
        var stateOverrides: [String: [(key: String, value: JSONValue)]] = [:]
        for (state, overrides) in entry.object?["states"]?.entries ?? [] {
          stateOverrides[state] = overrideFields(
            overrides, path: "\(path).states.\(state)", indexed: isIndexed)
        }
        values[value] = Overrides(
          fields: overrideFields(entry, path: path, isVariant: true, indexed: isIndexed),
          states: stateOverrides)
      }
      variants.append((prop, values))
    }

    func whenMap(_ json: JSONValue?) -> [(name: String, value: BBAPropValue)]? {
      guard let entries = json?.entries else { return nil }
      return entries.compactMap { name, value in
        switch value {
        case .bool(let flag): return (name, .bool(flag))
        case .number(let number): return (name, .number(number))
        case .string(let text): return (name, .text(text))
        case .array(let items): return (name, .list(items.compactMap(\.string)))
        default: return nil
        }
      }
    }
    var machine: [MachineEntry] = []
    for (index, entry) in (root["machine"]?.array ?? []).enumerated() {
      guard let state = entry.object?["state"]?.string, states[state] != nil else {
        fail("component.machine[\(index)]", "Needs a known \"state\"")
        continue
      }
      machine.append(MachineEntry(when: whenMap(entry.object?["when"]), state: state))
    }
    if machine.isEmpty { fail("component.machine", "Needs at least one entry") }

    var transitions: [Transition] = []
    for (index, entry) in (root["transitions"]?.array ?? []).enumerated() {
      guard let object = entry.object else {
        fail("component.transitions[\(index)]", "Must be an object")
        continue
      }
      let motion = object["motion"]?.string
      let duration = object["duration"]
      if motion == nil && duration?.numberOrString == nil {
        fail("component.transitions[\(index)].duration", "Needs a duration in frames or a motion token")
        continue
      }
      if let easing = object["easing"]?.string {
        do {
          _ = try BBAEasing(parsing: easing)
        } catch {
          fail("component.transitions[\(index)].easing", "\(error)")
        }
      }
      var colors = BBAColorMix()
      let transitionPath = "component.transitions[\(index)]"
      if let raw = object["colorSpace"] {
        if let space = raw.string.flatMap(BBAColorSpace.init(rawValue:)) {
          colors.colorSpace = space
        } else {
          fail(
            "\(transitionPath).colorSpace",
            "Must be one of " + BBAColorSpace.allCases.map { "\"\($0.rawValue)\"" }.joined(separator: ", "))
        }
      }
      if let raw = object["hueMode"] {
        if let mode = raw.string.flatMap(BBAHueMode.init(rawValue:)) {
          colors.hueMode = mode
          if colors.colorSpace != .oklch {
            fail("\(transitionPath).hueMode", "hueMode only applies to colorSpace \"oklch\"")
          }
        } else {
          fail("\(transitionPath).hueMode", "Must be \"shorter\" or \"longer\"")
        }
      }
      transitions.append(
        Transition(
          from: object["from"]?.string ?? "*", to: object["to"]?.string ?? "*",
          duration: duration, easing: object["easing"]?.string, motion: motion, colors: colors))
    }

    let access = root["accessibility"]?.object
    let ring = access?["focusRing"]?.object.flatMap { ring -> FocusRing? in
      guard let part = ring["part"]?.string, let color = ring["color"]?.string,
        let width = ring["width"]?.number,
        let offset = ring["offset"]?.number
      else { return nil }
      return FocusRing(part: part, color: color, width: width, offset: offset)
    }
    let accessibility = Accessibility(
      role: access?["role"]?.string ?? "none", label: access?["label"]?.string,
      disabledWhen: whenMap(access?["disabledWhen"]), focusRing: ring)

    let timelines = loadTimelines(root["timelines"], partIndex: partIndex, fail: fail)
    let eventNames = (root["events"]?.entries ?? []).map(\.key)
    let timelineNameSet = Set(timelines.map(\.name))
    let allowedEvents = Set(["tap"] + eventNames)
    var triggers: [Trigger] = []
    if let rawTriggers = root["triggers"] {
      if let list = rawTriggers.array {
        for (index, entry) in list.enumerated() {
          let path = "component.triggers[\(index)]"
          guard let obj = entry.object else {
            fail(path, "Must be an object")
            continue
          }
          guard let on = obj["on"]?.string, allowedEvents.contains(on) else {
            fail("\(path).on", "Must be \"tap\" or a declared event")
            continue
          }
          guard let play = obj["play"]?.string, timelineNameSet.contains(play) else {
            fail("\(path).play", "Needs a known timeline name")
            continue
          }
          let space = obj["space"]?.string ?? "component"
          if space != "component" && space != "part" {
            fail("\(path).space", "Must be \"component\" or \"part\"")
            continue
          }
          let params = (obj["params"]?.entries ?? []).map { (name: $0.key, value: $0.value) }
          let thenVal = obj["then"]?.string
          if let thenVal, thenVal != "resumeStateTimeline" && thenVal != "stop" {
            fail("\(path).then", "Must be \"resumeStateTimeline\" or \"stop\"")
            continue
          }
          triggers.append(
            Trigger(
              on: on, play: play, when: whenMap(obj["when"]), space: space, params: params,
              blendIn: BBABlendSpec.from(obj["blendIn"]), blendOut: BBABlendSpec.from(obj["blendOut"]),
              then: thenVal, doc: obj["doc"]?.string))
        }
      } else {
        fail("component.triggers", "Must be a list")
      }
    }

    var bindings: [Binding] = []
    if let rawBindings = root["bindings"] {
      if let list = rawBindings.array {
        for (index, entry) in list.enumerated() {
          let path = "component.bindings[\(index)]"
          guard let obj = entry.object else {
            fail(path, "Must be an object")
            continue
          }
          guard let partName = obj["part"]?.string, partIndex[partName] != nil else {
            fail("\(path).part", "Needs a known part name")
            continue
          }
          guard let fieldName = obj["field"]?.string, !fieldName.isEmpty else {
            fail("\(path).field", "Needs a field name")
            continue
          }
          guard let exprVal = obj["expr"], exprVal.numberOrString != nil else {
            fail("\(path).expr", "Needs a number or expression")
            continue
          }
          bindings.append(
            Binding(
              part: partName, field: fieldName, expr: exprVal, when: whenMap(obj["when"]),
              spring: obj["spring"], additive: obj["additive"]?.bool, doc: obj["doc"]?.string))
        }
      } else {
        fail("component.bindings", "Must be a list")
      }
    }

    guard issues.count == before else { return nil }
    return BBAComponent(
      props: props, parts: parts, rootParts: rootParts, stateNames: stateEntries.map(\.key),
      machine: machine,
      events: eventNames, triggers: triggers, bindings: bindings, accessibility: accessibility,
      width: root["width"],
      height: root["height"], variants: variants, states: states, transitions: transitions,
      partIndex: partIndex, timelines: timelines)
  }

  /// Reads `component.timelines`: tracks on known parts with `[frame, value, easing?]` keys, and cues.
  private static func loadTimelines(
    _ json: JSONValue?, partIndex: [String: Int], fail: (String, String) -> Void
  ) -> [(name: String, timeline: Timeline)] {
    var timelines: [(name: String, timeline: Timeline)] = []
    for (name, value) in json?.entries ?? [] {
      let path = "component.timelines.\(name)"
      guard let object = value.object, let duration = object["duration"],
        duration.numberOrString != nil
      else {
        fail("\(path).duration", "Needs a duration in frames")
        continue
      }
      let params = (object["params"]?.entries ?? []).map { param, spec in
        (name: param, defaultValue: spec.object?["default"]?.number ?? 0)
      }
      var tracks: [Timeline.Track] = []
      for (index, track) in (object["tracks"]?.array ?? []).enumerated() {
        guard let part = track.object?["part"]?.string,
          part.contains("{") || partIndex[part] != nil,
          let field = track.object?["field"]?.string
        else {
          fail("\(path).tracks[\(index)]", "Needs a known \"part\" and a \"field\"")
          continue
        }
        let trackRepeat: Timeline.TrackRepeat? = track.object?["repeat"]?.object.map { r in
          Timeline.TrackRepeat(
            from: r["from"], to: r["to"], count: r["count"], variable: r["as"]?.string ?? "i")
        }
        var keys: [(frame: JSONValue, value: JSONValue, easing: String?)] = []
        for (keyIndex, key) in (track.object?["keys"]?.array ?? []).enumerated() {
          guard let items = key.array, items.count >= 2 else {
            fail("\(path).tracks[\(index)].keys[\(keyIndex)]", "Must be [frame, value, easing?]")
            continue
          }
          let easing = items.count > 2 ? items[2].string : nil
          do {
            _ = try BBAEasing(parsing: easing)
          } catch {
            fail("\(path).tracks[\(index)].keys[\(keyIndex)][2]", "\(error)")
          }
          keys.append((items[0], items[1], easing))
        }
        if keys.isEmpty { fail("\(path).tracks[\(index)].keys", "Needs at least one key") }
        tracks.append(Timeline.Track(part: part, field: field, keys: keys, repeat: trackRepeat))
      }
      let cues = (object["cues"]?.array ?? []).enumerated().compactMap { index, cue -> Timeline.Cue? in
        guard let at = cue.object?["at"], let emit = cue.object?["emit"]?.string else {
          fail("\(path).cues[\(index)]", "Needs \"at\" and \"emit\"")
          return nil
        }
        return Timeline.Cue(at: at, emit: emit, value: cue.object?["value"]?.number)
      }
      timelines.append(
        (
          name,
          Timeline(
            duration: duration, loop: object["loop"]?.bool ?? false,
            hold: object["hold"]?.bool ?? false,
            blendIn: BBABlendSpec.from(object["blendIn"]), blendOut: BBABlendSpec.from(object["blendOut"]),
            params: params, tracks: tracks,
            cues: cues)))
    }
    return timelines
  }
}
