import Foundation

/// Checks a file's structure and builds a `BBADocument`. Matches `web/src/load.ts`.
enum BBALoader {
  static func load(_ text: String) throws -> BBADocument {
    let json: JSONValue
    do {
      json = try JSONValue.parse(text)
    } catch {
      throw BBALoadError(issues: [BBAIssue(path: "", message: "Not valid JSON: \(error)")])
    }
    return try load(json: json)
  }

  static func load(json: JSONValue) throws -> BBADocument {
    var checker = Checker()
    guard let document = checker.document(json) else { throw BBALoadError(issues: checker.issues) }
    var issues: [BBAIssue] = []
    for name in document.timelines.keys.sorted() {
      var extraParams: [String: Double] = [:]
      if let s3d = document.scene3d {
        for act in s3d.actions.values where act.timeline == name {
          if let ap = act.params {
            for (k, v) in ap {
              if case .number(let n) = v { extraParams[k] = n } else { extraParams[k] = 0 }
            }
          }
        }
        for tap in s3d.tapRules {
          if let actName = tap.action, let act = s3d.actions[actName], act.timeline == name, let tp = tap.params {
            for (k, v) in tp where extraParams[k] == nil {
              if case .number(let n) = v { extraParams[k] = n } else { extraParams[k] = 0 }
            }
          }
        }
      }
      issues += BBAPreparer.prepare(document, timeline: name, params: extraParams, resolveColor: nil).issues
    }
    guard issues.isEmpty else { throw BBALoadError(issues: issues) }
    return document
  }

  static func isIdentifier(_ text: String) -> Bool {
    guard let first = text.first, first.isASCII, first.isLowercase else { return false }
    return text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
  }

  static func isCueName(_ text: String) -> Bool {
    let parts = text.split(separator: ".", omittingEmptySubsequences: false)
    return !parts.isEmpty && parts.allSatisfy { isIdentifier(String($0)) }
  }

  struct Checker {
    var issues: [BBAIssue] = []

    mutating func fail(_ path: String, _ message: String) {
      issues.append(BBAIssue(path: path, message: message))
    }

    mutating func allowOnly(_ object: [String: JSONValue], _ allowed: Set<String>, _ path: String) {
      for key in object.keys.sorted() where !allowed.contains(key) {
        fail(path.isEmpty ? key : "\(path).\(key)", "Unknown field \"\(key)\"")
      }
    }

    mutating func document(_ json: JSONValue) -> BBADocument? {
      guard let root = json.object else {
        fail("", "A file must be a JSON object")
        return nil
      }
      allowOnly(
        root,
        ["$schema", "agim", "bba", "name", "doc", "fps", "params", "targets", "nodes", "timelines", "sequences", "reduceMotion", "component", "scene3d"],
        "")
      let formatVersion = root["agim"]?.number ?? root["bba"]?.number
      if formatVersion != 0 { fail(root["agim"] != nil ? "agim" : "bba", "This runtime reads format version 0") }
      let name = root["name"]?.string ?? ""
      if !BBALoader.isIdentifier(name) { fail("name", "Needs a camelCase name") }
      let fps = root["fps"]?.number ?? 0
      if fps <= 0 { fail("fps", "Needs a frame rate above 0") }
      let params = self.params(root["params"])
      let hasNodes = !(root["nodes"]?.entries ?? []).isEmpty
      let isComponent = root["component"] != nil
      let isScene3D = root["scene3d"] != nil
      let component = root["component"].flatMap { BBAComponent.load($0, issues: &issues) }
      let targets = (isComponent || isScene3D) && root["targets"] == nil ? [:] : self.targets(root["targets"], hasNodes: hasNodes)
      let nodeEntries = self.nodes(root["nodes"], targets: Set(targets.keys))
      let timelineObjects = root["timelines"]?.object ?? [:]
      if timelineObjects.isEmpty, !isComponent, !isScene3D { fail("timelines", "Needs at least one timeline") }
      var timelines: [String: BBARawTimeline] = [:]
      for (key, value) in timelineObjects.sorted(by: { $0.key < $1.key }) {
        if !BBALoader.isIdentifier(key) { fail("timelines.\(key)", "\"\(key)\" must be camelCase") }
        if let timeline = timeline(value, "timelines.\(key)") { timelines[key] = timeline }
      }
      let scene3d = root["scene3d"].flatMap { BBARawScene3D.load($0, timelines: Set(timelineObjects.keys), issues: &issues) }
      let sequences = self.sequences(root["sequences"], timelines: Set(timelineObjects.keys))
      let reduceMotion = self.reduceMotion(
        root["reduceMotion"], timelines: Set(timelineObjects.keys))
      guard issues.isEmpty else { return nil }
      return BBADocument(
        name: name, doc: root["doc"]?.string, fps: fps, params: params, targets: targets,
        nodes: Dictionary(nodeEntries.map { ($0.name, $0.node) }, uniquingKeysWith: { _, last in last }),
        nodeOrder: nodeEntries.map(\.name), timelines: timelines, sequences: sequences, reduceMotion: reduceMotion,
        component: component, scene3d: scene3d)
    }

    mutating func params(_ json: JSONValue?) -> [String: BBAParam] {
      guard let json else { return [:] }
      guard let object = json.object else {
        fail("params", "Must be an object")
        return [:]
      }
      var params: [String: BBAParam] = [:]
      for (name, value) in object.sorted(by: { $0.key < $1.key }) {
        let path = "params.\(name)"
        if !BBALoader.isIdentifier(name) || BBAExpression.reservedNames.contains(name) {
          fail(path, "\"\(name)\" can't be a param name")
        }
        guard let param = value.object, let defaultValue = param["default"]?.number else {
          fail(path, "Needs a numeric \"default\"")
          continue
        }
        allowOnly(param, ["default", "min", "max", "doc"], path)
        params[name] = BBAParam(defaultValue: defaultValue, doc: param["doc"]?.string)
      }
      return params
    }

    mutating func targets(_ json: JSONValue?, hasNodes: Bool) -> [String: BBATargetSpec] {
      if json == nil, hasNodes { return [:] }
      guard let object = json?.object, !object.isEmpty || hasNodes else {
        fail("targets", "Needs at least one target or node")
        return [:]
      }
      var targets: [String: BBATargetSpec] = [:]
      for (name, value) in object.sorted(by: { $0.key < $1.key }) {
        let path = "targets.\(name)"
        if !BBALoader.isIdentifier(name) { fail(path, "\"\(name)\" must be camelCase") }
        guard let target = value.object else {
          fail(path, "Must be an object")
          continue
        }
        allowOnly(target, ["doc"], path)
        targets[name] = BBATargetSpec(doc: target["doc"]?.string)
      }
      return targets
    }

    mutating func shape(_ json: JSONValue?, _ path: String, allowFillList: Bool, extra: Set<String>) -> BBARawShape? {
      guard let object = json?.object else {
        fail(path, "Must be an object")
        return nil
      }
      allowOnly(object, Set(["type", "width", "height", "cornerRadius", "fill"]).union(extra), path)
      let type = object["type"]?.string
      if type != "rect", type != "ellipse" { fail("\(path).type", "Must be \"rect\" or \"ellipse\"") }
      let width = object["width"]?.numberOrString
      let height = object["height"]?.numberOrString
      if width == nil { fail("\(path).width", "Needs a number or expression") }
      if height == nil { fail("\(path).height", "Needs a number or expression") }
      for field in ["cornerRadius", "x", "y"] where object[field] != nil && object[field]?.numberOrString == nil {
        fail("\(path).\(field)", "Must be a number or expression")
      }
      var fills: [String] = []
      if let single = object["fill"]?.string {
        fills = [single]
      } else if allowFillList, let list = object["fill"]?.array, !list.isEmpty, list.allSatisfy({ $0.string != nil }) {
        fills = list.compactMap(\.string)
      } else {
        fail("\(path).fill", allowFillList ? "Needs a token or a list of tokens" : "Needs a token")
      }
      guard let type, let width, let height else { return nil }
      return BBARawShape(type: type, width: width, height: height, cornerRadius: object["cornerRadius"]?.numberOrString, fills: fills)
    }

    mutating func ordered(_ json: JSONValue?, _ path: String) -> [(String, BBANumberOrString)] {
      guard let json else { return [] }
      guard let entries = json.entries else {
        fail(path, "Must be an object")
        return []
      }
      return entries.compactMap { entry in
        guard let value = entry.value.numberOrString else {
          fail("\(path).\(entry.key)", "Must be a number or expression")
          return nil
        }
        return (entry.key, value)
      }
    }

    mutating func nodes(_ json: JSONValue?, targets: Set<String>) -> [(name: String, node: BBARawNode)] {
      guard let json else { return [] }
      guard let entries = json.entries else {
        fail("nodes", "Must be an object")
        return []
      }
      var nodes: [(name: String, node: BBARawNode)] = []
      for (name, value) in entries {
        let path = "nodes.\(name)"
        if !BBALoader.isIdentifier(name) { fail(path, "\"\(name)\" must be camelCase") }
        if targets.contains(name) { fail(path, "\"\(name)\" is already a target") }
        guard let object = value.object else {
          fail(path, "Must be an object")
          continue
        }
        if object["type"]?.string == "strokes" {
          allowOnly(object, ["type", "x", "y", "width", "height", "fill", "widthScale", "doc"], path)
          let width = object["width"]?.numberOrString
          let height = object["height"]?.numberOrString
          if width == nil { fail("\(path).width", "Needs a number or expression") }
          if height == nil { fail("\(path).height", "Needs a number or expression") }
          for field in ["x", "y", "widthScale"] where object[field] != nil && object[field]?.numberOrString == nil {
            fail("\(path).\(field)", "Must be a number or expression")
          }
          let fill = object["fill"]?.string
          if fill == nil { fail("\(path).fill", "Needs a token") }
          if let width, let height, let fill {
            let box = BBARawShape(type: "strokes", width: width, height: height, cornerRadius: nil, fills: [fill])
            nodes.append(
              (name, .strokes(box, x: object["x"]?.numberOrString, y: object["y"]?.numberOrString, widthScale: object["widthScale"]?.numberOrString)))
          }
          continue
        }
        if object["type"]?.string != "emitter" {
          if let shape = shape(value, path, allowFillList: false, extra: ["x", "y", "doc"]) {
            nodes.append((name, .shape(shape, x: object["x"]?.numberOrString, y: object["y"]?.numberOrString)))
          }
          continue
        }
        allowOnly(object, ["type", "count", "seed", "start", "life", "let", "shape", "props", "doc"], path)
        let count = object["count"]?.numberOrString
        let seed = object["seed"]?.numberOrString
        let life = object["life"]?.numberOrString
        if count == nil { fail("\(path).count", "Needs a number or expression") }
        if seed == nil { fail("\(path).seed", "Needs a number or expression") }
        if life == nil { fail("\(path).life", "Needs a number or expression") }
        if object["start"] != nil, object["start"]?.numberOrString == nil { fail("\(path).start", "Must be a number or expression") }
        let lets = ordered(object["let"], "\(path).let")
        for (letName, _) in lets where !BBALoader.isIdentifier(letName) || BBAExpression.reservedNames.contains(letName) {
          fail("\(path).let.\(letName)", "\"\(letName)\" can't be a let name")
        }
        let props = ordered(object["props"], "\(path).props")
        if props.isEmpty { fail("\(path).props", "Needs at least one prop") }
        let shape = shape(object["shape"], "\(path).shape", allowFillList: true, extra: [])
        guard let count, let seed, let life, let shape else { continue }
        nodes.append(
          (name, .emitter(BBARawEmitter(count: count, seed: seed, start: object["start"]?.numberOrString, life: life, lets: lets, shape: shape, props: props))))
      }
      return nodes
    }

    mutating func timeline(_ json: JSONValue, _ path: String) -> BBARawTimeline? {
      guard let object = json.object else {
        fail(path, "Must be an object")
        return nil
      }
      allowOnly(object, ["duration", "tracks", "cues", "params", "doc"], path)
      let duration = object["duration"]?.numberOrString
      if duration == nil { fail("\(path).duration", "Needs a duration in frames") }
      let tlParams = self.params(object["params"])
      if let tracks = object["tracks"], tracks.array == nil {
        fail("\(path).tracks", "Must be a list")
      }
      if let cues = object["cues"], cues.array == nil { fail("\(path).cues", "Must be a list") }
      let tracks = (object["tracks"]?.array ?? []).enumerated().compactMap {
        track($1, "\(path).tracks[\($0)]")
      }
      let cues = (object["cues"]?.array ?? []).enumerated().compactMap {
        cue($1, "\(path).cues[\($0)]")
      }
      guard let duration else { return nil }
      return BBARawTimeline(duration: duration, tracks: tracks, cues: cues, params: tlParams)
    }

    mutating func track(_ json: JSONValue, _ path: String) -> BBARawTrack? {
      guard let object = json.object else {
        fail(path, "Must be an object")
        return nil
      }
      allowOnly(object, ["target", "prop", "keys", "colorSpace", "hueMode", "doc"], path)
      let mix = colorMix(object, path)
      let target = object["target"]?.string
      let prop = object["prop"]?.string
      if target == nil { fail("\(path).target", "Needs a target name") }
      if prop == nil { fail("\(path).prop", "Needs a property name") }
      guard let rawKeys = object["keys"]?.array, !rawKeys.isEmpty else {
        fail("\(path).keys", "Needs at least one key")
        return nil
      }
      var keys: [BBARawKey] = []
      for (index, rawKey) in rawKeys.enumerated() {
        if let key = key(rawKey, "\(path).keys[\(index)]") { keys.append(key) }
      }
      guard let target, let prop else { return nil }
      return BBARawTrack(target: target, prop: prop, keys: keys, colorSpace: mix.colorSpace, hueMode: mix.hueMode)
    }

    /// Reads and checks an object's RFC-11 `colorSpace` and `hueMode` (tracks and component transitions).
    mutating func colorMix(_ object: [String: JSONValue], _ path: String) -> BBAColorMix {
      var mix = BBAColorMix()
      if let raw = object["colorSpace"] {
        if let name = raw.string, let space = BBAColorSpace(rawValue: name) {
          mix.colorSpace = space
        } else {
          fail("\(path).colorSpace", "Must be one of " + BBAColorSpace.allCases.map { "\"\($0.rawValue)\"" }.joined(separator: ", "))
        }
      }
      if let raw = object["hueMode"] {
        if let name = raw.string, let mode = BBAHueMode(rawValue: name) {
          mix.hueMode = mode
        } else {
          fail("\(path).hueMode", "Must be \"shorter\" or \"longer\"")
        }
      }
      return mix
    }

    mutating func key(_ json: JSONValue, _ path: String) -> BBARawKey? {
      guard let parts = json.array, (2...3).contains(parts.count) else {
        fail(path, "A key is [time, value] or [time, value, easing]")
        return nil
      }
      let time = parts[0].numberOrString
      if time == nil { fail("\(path)[0]", "Time must be a number or expression") }
      var value: BBARawValue?
      if let single = parts[1].numberOrString {
        value = .single(single)
      } else if let list = parts[1].array, list.allSatisfy({ $0.numberOrString != nil }) {
        value = .list(list.compactMap(\.numberOrString))
      } else {
        fail("\(path)[1]", "Value must be a number, expression, token or list")
      }
      var easing: String?
      if parts.count == 3 {
        easing = parts[2].string
        if easing == nil { fail("\(path)[2]", "Easing must be text") }
      }
      guard let time, let value else { return nil }
      return BBARawKey(time: time, value: value, easing: easing)
    }

    mutating func cue(_ json: JSONValue, _ path: String) -> BBARawCue? {
      guard let object = json.object else {
        fail(path, "Must be an object")
        return nil
      }
      allowOnly(object, ["at", "emit", "value", "doc"], path)
      let at = object["at"]?.numberOrString
      if at == nil { fail("\(path).at", "Needs a frame") }
      let emit = object["emit"]?.string
      if emit.map(BBALoader.isCueName) != true {
        fail("\(path).emit", "Needs a name like \"landed\" or \"haptic.tick\"")
      }
      let value = object["value"]?.numberOrString
      if object["value"] != nil, value == nil {
        fail("\(path).value", "Must be a number or expression")
      }
      guard let at, let emit else { return nil }
      return BBARawCue(at: at, emit: emit, value: value)
    }

    mutating func sequences(_ json: JSONValue?, timelines: Set<String>) -> [String: BBASequence] {
      guard let json else { return [:] }
      guard let entries = json.entries else {
        fail("sequences", "Must be an object")
        return [:]
      }
      var sequences: [String: BBASequence] = [:]
      for (name, value) in entries {
        let path = "sequences.\(name)"
        if !BBALoader.isIdentifier(name) { fail(path, "\"\(name)\" must be camelCase") }
        guard let object = value.object else {
          fail(path, "Must be an object")
          continue
        }
        allowOnly(object, ["random", "seed", "doc"], path)
        let seed = object["seed"]?.numberOrString
        if seed == nil { fail("\(path).seed", "Needs a number or expression") }
        guard let list = object["random"]?.array, !list.isEmpty else {
          fail("\(path).random", "Needs a list of timeline names")
          continue
        }
        for (index, item) in list.enumerated() where !(item.string.map(timelines.contains) ?? false) {
          fail("\(path).random[\(index)]", "No timeline named \(item.string.map { "\"\($0)\"" } ?? "that")")
        }
        if let seed { sequences[name] = BBASequence(random: list.compactMap(\.string), seed: seed) }
      }
      return sequences
    }

    mutating func reduceMotion(_ json: JSONValue?, timelines: Set<String>) -> BBAReduceMotionPolicy
    {
      guard let json else { return .skipToEnd }
      if json.string == "skip" { return .skip }
      if json.string == "skipToEnd" { return .skipToEnd }
      if let name = json.object?["timeline"]?.string {
        if !timelines.contains(name) {
          fail("reduceMotion.timeline", "No timeline named \"\(name)\"")
        }
        return .timeline(name)
      }
      fail("reduceMotion", "Must be \"skip\", \"skipToEnd\" or { \"timeline\": name }")
      return .skipToEnd
    }
  }
}
