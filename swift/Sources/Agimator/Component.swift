import Foundation

/// A prop value the host passes to a component. Enum values are `.text`.
public enum BBAPropValue: Sendable, Equatable, Hashable {
  case text(String)
  case number(Double)
  case bool(Bool)

  /// The value as JavaScript's `String()` would write it, for `"=name"` text.
  public var displayText: String {
    switch self {
    case .text(let value): return value
    case .bool(let value): return value ? "true" : "false"
    case .number(let value):
      if value.rounded() == value, abs(value) < 1e15 { return String(Int64(value)) }
      return String(value)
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
    struct Track: Sendable {
      let part: String
      let field: String
      let keys: [(frame: JSONValue, value: JSONValue, easing: String?)]
    }

    struct Cue: Sendable {
      let at: JSONValue
      let emit: String
      let value: Double?
    }

    let duration: JSONValue
    let loop: Bool
    let hold: Bool
    let params: [(name: String, defaultValue: Double)]
    let tracks: [Track]
    let cues: [Cue]
  }

  public let props: [Prop]
  /// Every part, parents before children, in file order.
  public let parts: [Part]
  /// The root's own children.
  public let rootParts: [String]
  public let stateNames: [String]
  public let machine: [MachineEntry]
  public let events: [String]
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
      default:
        fail("component.props.\(name).type", "Must be text, number, bool or enum")
        continue
      }
      let fallback: BBAPropValue
      switch kind {
      case .text: fallback = .text(prop["default"]?.string ?? "")
      case .number: fallback = .number(prop["default"]?.number ?? 0)
      case .bool: fallback = .bool(prop["default"].flatMap(\.bool) ?? false)
      case .enumeration(let values): fallback = .text(prop["default"]?.string ?? values.first ?? "")
      }
      props.append(Prop(name: name, kind: kind, defaultValue: fallback, doc: prop["doc"]?.string))
    }

    var parts: [Part] = []
    func visit(_ children: JSONValue?, parent: String?, path: String) -> [String] {
      guard let entries = children?.entries else {
        fail(path, "Must be an object of parts")
        return []
      }
      var names: [String] = []
      for (name, value) in entries {
        guard let fields = value.entries, let type = value.object?["type"]?.string,
          let kind = Part.Kind(rawValue: type)
        else {
          fail("\(path).\(name)", "Needs a \"type\": group, rect, ellipse, path or text")
          continue
        }
        let index = parts.count
        parts.append(
          Part(
            name: name, kind: kind, parent: parent, children: [],
            fields: fields.filter { $0.key != "children" && $0.key != "type" }))
        let children =
          value.object?["children"] == nil
          ? [] : visit(value.object?["children"], parent: name, path: "\(path).\(name).children")
        parts[index] = Part(
          name: name, kind: kind, parent: parent, children: children, fields: parts[index].fields)
        names.append(name)
      }
      return names
    }
    let rootParts = visit(root["parts"], parent: nil, path: "component.parts")
    let partIndex = Dictionary(
      parts.enumerated().map { ($1.name, $0) }, uniquingKeysWith: { first, _ in first })

    func overrideFields(_ json: JSONValue?, path: String, isVariant: Bool = false) -> [(
      key: String, value: JSONValue
    )] {
      let entries = (json?.entries ?? []).filter { $0.key != "states" }
      for (key, _) in entries {
        if key == "width" || key == "height" {
          if !isVariant { fail("\(path).\(key)", "States can't change the root's \(key); use a variant") }
          continue
        }
        let part = key.split(separator: ".", maxSplits: 1).first.map(String.init) ?? ""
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
      var values: [String: Overrides] = [:]
      for (value, entry) in byValue.entries ?? [] {
        let path = "component.variants.\(prop).\(value)"
        var stateOverrides: [String: [(key: String, value: JSONValue)]] = [:]
        for (state, overrides) in entry.object?["states"]?.entries ?? [] {
          stateOverrides[state] = overrideFields(overrides, path: "\(path).states.\(state)")
        }
        values[value] = Overrides(
          fields: overrideFields(entry, path: path, isVariant: true), states: stateOverrides)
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
      transitions.append(
        Transition(
          from: object["from"]?.string ?? "*", to: object["to"]?.string ?? "*",
          duration: duration, easing: object["easing"]?.string, motion: motion))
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

    guard issues.count == before else { return nil }
    return BBAComponent(
      props: props, parts: parts, rootParts: rootParts, stateNames: stateEntries.map(\.key),
      machine: machine,
      events: (root["events"]?.entries ?? []).map(\.key), accessibility: accessibility,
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
        guard let part = track.object?["part"]?.string, partIndex[part] != nil,
          let field = track.object?["field"]?.string
        else {
          fail("\(path).tracks[\(index)]", "Needs a known \"part\" and a \"field\"")
          continue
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
        tracks.append(Timeline.Track(part: part, field: field, keys: keys))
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
            hold: object["hold"]?.bool ?? false, params: params, tracks: tracks,
            cues: cues)))
    }
    return timelines
  }
}
