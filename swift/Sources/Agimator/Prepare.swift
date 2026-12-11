import Foundation

/// A straight-alpha sRGB color with components from 0 to 1.
public typealias BBARGBA = (red: Double, green: Double, blue: Double, alpha: Double)

/// Turns a theme token path such as `shared.text.primary` into a color.
public typealias BBAColorResolver = @Sendable (String) -> BBARGBA

/// A resolved value: a scalar, or the components of a point or color.
public enum BBAValue: Sendable, Equatable {
  case scalar(Double)
  case vector([Double])
  /// Strokes, each a flat `[x, y, width, …]` list in fractions of the node's box.
  case strokes([[Double]])
  /// Animated SVG path data string (`d`).
  case path(String)

  /// The value as a number, or nil for points, colors, strokes, and paths.
  public var scalar: Double? {
    if case .scalar(let value) = self { return value }
    return nil
  }

  /// The value as an SVG path string, or nil.
  public var pathString: String? {
    if case .path(let d) = self { return d }
    return nil
  }

  /// The parts of a point or color, or the scalar alone.
  public var components: [Double] {
    switch self {
    case .scalar(let value): return [value]
    case .vector(let parts): return parts
    case .strokes(let strokes): return strokes.flatMap { $0 }
    case .path: return []
    }
  }
}

/// A keyframe with its time, value and easing resolved.
public struct BBAKey: Sendable, Equatable {
  public let frame: Double
  public let value: BBAValue
  public let easing: BBAEasing
}

/// A track ready to sample.
public struct BBATrack: Sendable, Equatable {
  public let target: String
  public let prop: String
  public let kind: BBAValueKind
  public let keys: [BBAKey]
  /// RFC-11: the space a color track mixes in (nil = `srgb`).
  public var colorSpace: BBAColorSpace? = nil
  /// RFC-11: which way an `oklch` track turns its hue (nil = `shorter`).
  public var hueMode: BBAHueMode? = nil
}

/// A cue ready to fire.
public struct BBACue: Sendable, Equatable {
  public let frame: Double
  public let emit: String
  public let value: Double?
  public let order: Int
}

/// A timeline with every expression evaluated for one set of params.
public struct BBATimeline: Sendable, Equatable {
  public let animation: String
  public let name: String
  public let fps: Double
  public let duration: Double
  public let tracks: [BBATrack]
  public let cues: [BBACue]
  public let nodes: [BBASceneNode]
  public let particles: [BBAParticle]
  public let reduceMotion: BBAReduceMotionPolicy

  /// Seconds from the start to `frame`.
  public func seconds(atFrame frame: Double) -> TimeInterval { frame / fps }

  /// The frame of the last cue named `emit`, if any.
  public func lastFrame(of emit: String) -> Double? {
    cues.last { $0.emit == emit }?.frame
  }
}

/// Resolves a document's expressions for one timeline. Matches `web/src/prepare.ts`.
enum BBAPreparer {
  static let placeholderColor: BBAColorResolver = { _ in (0.5, 0.5, 0.5, 1) }

  static func isToken(_ text: String) -> Bool {
    guard text.hasPrefix("token:") else { return false }
    let parts = text.dropFirst("token:".count).split(
      separator: ".", omittingEmptySubsequences: false)
    return parts.count >= 2 && parts.allSatisfy { BBALoader.isIdentifier(String($0)) }
  }

  static func prepare(
    _ doc: BBADocument, timeline name: String, params: [String: Double],
    resolveColor: BBAColorResolver?
  ) -> (timeline: BBATimeline?, issues: [BBAIssue]) {
    let resolveColor = resolveColor ?? doc.theme?.colorResolver(BBATheme.appearance())
    guard let raw = doc.timelines[name] else {
      return (nil, [BBAIssue(path: "timelines", message: "No timeline named \"\(name)\"")])
    }
    var scope: [String: Double] = ["unit": 1]
    for (key, param) in doc.params { scope[key] = param.defaultValue }
    for (key, param) in raw.params { scope[key] = param.defaultValue }
    var work = Work(scope: scope, resolveColor: resolveColor ?? placeholderColor)
    for (key, value) in params.sorted(by: { $0.key < $1.key }) {
      if work.scope[key] == nil {
        if doc.scene3d != nil {
          work.scope[key] = value
        } else {
          work.issues.append(
            BBAIssue(path: "params.\(key)", message: "The file declares no param \"\(key)\""))
        }
      } else {
        work.scope[key] = value
      }
    }
    let path = "timelines.\(name)"
    let duration = work.number(raw.duration, "\(path).duration") ?? 0
    if duration < 0 { work.fail("\(path).duration", "Duration can't be negative") }

    var scene3DNodeNames = Set<String>()
    func collect3DNodes(_ list: [BBARawScene3DNode]) {
      for n in list {
        scene3DNodeNames.insert(n.name)
        collect3DNodes(n.children)
      }
    }
    if let s3d = doc.scene3d { collect3DNodes(s3d.nodes) }

    var seen = Set<String>()
    var tracks: [BBATrack] = []
    for (index, rawTrack) in raw.tracks.enumerated() {
      let trackPath = "\(path).tracks[\(index)]"
      if case .emitter = doc.nodes[rawTrack.target] {
        work.fail("\(trackPath).target", "\"\(rawTrack.target)\" is an emitter; animate its particles with props")
      } else if doc.targets[rawTrack.target] == nil, doc.nodes[rawTrack.target] == nil, !scene3DNodeNames.contains(rawTrack.target) {
        work.fail("\(trackPath).target", "No target or node named \"\(rawTrack.target)\"")
      }
      var isStrokesNode = false
      if case .strokes = doc.nodes[rawTrack.target] { isStrokesNode = true }
      if (rawTrack.prop == "strokes") != isStrokesNode {
        work.fail("\(trackPath).prop", "Only strokes nodes take \"strokes\", and they take nothing else")
      }
      let id = "\(rawTrack.target).\(rawTrack.prop)"
      let composition = BBAProperties.all[rawTrack.prop]?.composition
      if seen.contains(id), composition == nil || composition == .replace {
        work.fail(trackPath, "\"\(id)\" replaces its value, so only one track may animate it")
      }
      seen.insert(id)
      if let track = work.track(rawTrack, trackPath, duration: duration, allowScene3DProps: scene3DNodeNames.contains(rawTrack.target)) {
        tracks.append(track)
      }
    }

    var cues: [BBACue] = []
    for (order, rawCue) in raw.cues.enumerated() {
      let cuePath = "\(path).cues[\(order)]"
      let frame = work.number(rawCue.at, "\(cuePath).at")
      let value = rawCue.value.flatMap { work.number($0, "\(cuePath).value") }
      guard let frame else { continue }
      if frame < 0 || frame > duration {
        work.fail(
          "\(cuePath).at",
          "Frame \(BBAFormat.number(frame)) is outside the timeline (0 to \(BBAFormat.number(duration)))"
        )
      }
      cues.append(BBACue(frame: frame, emit: rawCue.emit, value: value, order: order))
    }
    cues.sort { $0.frame != $1.frame ? $0.frame < $1.frame : $0.order < $1.order }

    var sceneWork = BBASceneWork(resolveColor: resolveColor ?? placeholderColor)
    let scene = sceneWork.prepare(doc, scope: work.scope)
    let timeline = BBATimeline(
      animation: doc.name, name: name, fps: doc.fps, duration: duration, tracks: tracks, cues: cues,
      nodes: scene.nodes, particles: scene.particles, reduceMotion: doc.reduceMotion)
    return (timeline, work.issues + sceneWork.issues)
  }

  struct Work {
    var scope: [String: Double]
    let resolveColor: BBAColorResolver
    var issues: [BBAIssue] = []

    mutating func fail(_ path: String, _ message: String) {
      issues.append(BBAIssue(path: path, message: message))
    }

    mutating func number(_ raw: BBANumberOrString, _ path: String) -> Double? {
      switch raw {
      case .number(let value):
        if value.isFinite { return value }
        fail(path, "Must be a finite number")
        return nil
      case .string(let text):
        do {
          return try BBAExpression.evaluate(text, scope: scope)
        } catch let error as BBAExpressionError {
          fail(path, "\"\(text)\": \(error.message)")
        } catch {
          fail(path, "\"\(text)\": \(error)")
        }
        return nil
      }
    }

    mutating func value(_ raw: BBARawValue, kind: BBAValueKind, _ path: String) -> BBAValue? {
      switch (kind, raw) {
      case (.path, .single(.string(let text))):
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.first == "M" || trimmed.first == "m" else {
          fail(path, "Path data must be a valid SVG path string starting with M/m")
          return nil
        }
        return .path(text)
      case (.path, _):
        fail(path, "Path data must be a valid SVG path string")
        return nil
      case (.strokes, .single(.string(let text))):
        do {
          return .strokes(try BBAStrokes.parse(text))
        } catch let error as BBAStrokesError {
          fail(path, error.message)
        } catch {
          fail(path, "\(error)")
        }
        return nil
      case (.strokes, _):
        fail(path, "Strokes are written as a string of x,y,width triples")
        return nil
      case (.color, .single(.string(let text))) where BBAPreparer.isToken(text):
        let color = resolveColor(String(text.dropFirst("token:".count)))
        return .vector([color.red, color.green, color.blue, color.alpha])
      case (.color, _):
        fail(path, "Colors must be theme tokens like \"token:shared.text.primary\"")
        return nil
      case (.point, .list(let parts)) where parts.count >= 2:
        let numbers = parts.enumerated().map { number($1, "\(path)[\($0)]") }
        guard numbers.allSatisfy({ $0 != nil }) else { return nil }
        return .vector(numbers.compactMap { $0 })
      case (.point, _):
        fail(path, "Points must be a list of at least two numbers")
        return nil
      case (.scalar, .list):
        fail(path, "Expected a single number, not a list")
        return nil
      case (.scalar, .single(.string(let text))) where text.hasPrefix("token:"):
        fail(path, "A color token can't animate a number property")
        return nil
      case (.scalar, .single(let single)):
        return number(single, path).map(BBAValue.scalar)
      }
    }

    mutating func track(_ raw: BBARawTrack, _ path: String, duration: Double, allowScene3DProps: Bool = false) -> BBATrack? {
      guard let kind = BBAProperties.kind(of: raw, allowScene3DProps: allowScene3DProps) else {
        fail("\(path).prop", "Unknown property \"\(raw.prop)\"; custom ones start with \"x-\"")
        return nil
      }
      if (raw.colorSpace != nil || raw.hueMode != nil) && kind != .color {
        fail(
          "\(path).\(raw.colorSpace != nil ? "colorSpace" : "hueMode")",
          "Only color tracks mix in a color space; \"\(raw.prop)\" isn't a color"
        )
      }
      if raw.hueMode != nil && raw.colorSpace != .oklch {
        fail("\(path).hueMode", "hueMode only applies to colorSpace \"oklch\"")
      }
      let holdOnly = BBAProperties.all[raw.prop]?.holdOnly == true
      var keys: [BBAKey] = []
      for (index, rawKey) in raw.keys.enumerated() {
        let keyPath = "\(path).keys[\(index)]"
        let frame = number(rawKey.time, "\(keyPath)[0]")
        let value = self.value(rawKey.value, kind: kind, "\(keyPath)[1]")
        var easing = BBAEasing.linear
        do {
          easing = try BBAEasing(parsing: rawKey.easing)
        } catch let error as BBAEasingError {
          fail("\(keyPath)[2]", error.message)
        } catch {
          fail("\(keyPath)[2]", "\(error)")
        }
        guard let frame, let value else { continue }
        if let previous = keys.last, frame < previous.frame {
          fail(
            "\(keyPath)[0]",
            "Key at frame \(BBAFormat.number(frame)) comes before the previous key at \(BBAFormat.number(previous.frame))"
          )
        }
        if frame < 0 || frame > duration {
          fail(
            "\(keyPath)[0]",
            "Frame \(BBAFormat.number(frame)) is outside the timeline (0 to \(BBAFormat.number(duration)))"
          )
        }
        if holdOnly, rawKey.easing != nil, rawKey.easing != "hold", index < raw.keys.count - 1 {
          fail("\(keyPath)[2]", "\"\(raw.prop)\" only supports \"hold\"")
        }
        if kind == .point, case .vector(let parts) = value, let previous = keys.last,
          case .vector(let before) = previous.value,
          parts.count != before.count
        {
          fail("\(keyPath)[1]", "Every point in a track needs the same number of parts")
        }
        keys.append(BBAKey(frame: frame, value: value, easing: holdOnly ? .hold : easing))
      }
      return BBATrack(
        target: raw.target, prop: raw.prop, kind: kind, keys: keys, colorSpace: raw.colorSpace, hueMode: raw.hueMode
      )
    }
  }
}

/// Number formatting that matches JavaScript's for messages.
enum BBAFormat {
  static func number(_ value: Double) -> String {
    value == value.rounded() && abs(value) < 1e15 ? String(Int64(value)) : String(value)
  }
}
