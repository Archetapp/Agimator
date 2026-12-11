import Foundation

/// One keyframe on a component timeline path morph track (`path.d`, spec §3.9).
public struct BBAComponentPathKey: Sendable {
  public let frame: Double
  public let value: String
  public let easing: BBAEasing

  public init(frame: Double, value: String, easing: BBAEasing) {
    self.frame = frame
    self.value = value
    self.easing = easing
  }
}

/// A component timeline track animating a `path` part's SVG `d` string.
public struct BBAComponentPathTrack: Sendable {
  public let target: String
  public let prop: String
  public let keys: [BBAComponentPathKey]

  public init(target: String, prop: String = "d", keys: [BBAComponentPathKey]) {
    self.target = target
    self.prop = prop
    self.keys = keys
  }

  /// The path string at `frame`, matching `BBATrack.value(atFrame:fps:)` key/hold/easing semantics.
  public func value(atFrame frame: Double, fps: Double) -> String {
    var low = 0
    var high = keys.count - 1
    var found: Int?
    while low <= high {
      let mid = (low + high) / 2
      if keys[mid].frame <= frame {
        found = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    guard let index = found else { return keys[0].value }
    if index == keys.count - 1 { return keys[index].value }
    let start = keys[index]
    let end = keys[index + 1]
    if start.easing.isHold { return start.value }
    let length = end.frame - start.frame
    let progress = start.easing.progress(
      (frame - start.frame) / length, segmentSeconds: length / fps)
    return BBAPathData.interpolate(start.value, end.value, progress: progress)
  }
}

/// A component timeline ready to sample (spec §7.1). Matches `web/src/component-timeline.ts`.
public struct BBAComponentTimeline: Sendable {
  public let name: String
  public let fps: Double
  public let duration: Double
  /// Plays again from the start at its end, forever, until stopped (spec §7.1).
  public let loop: Bool
  /// Keeps its last frame on screen when it ends, until the host plays again or stops it (spec §7.1).
  public let hold: Bool
  /// Optional crossfade duration in ms or `"token:motion.*"` when entering this timeline.
  public let blendIn: BBABlendSpec?
  /// Optional crossfade duration in ms or `"token:motion.*"` when leaving this timeline.
  public let blendOut: BBABlendSpec?
  /// Scalar tracks on the component's own parts: `target` is the part, `prop` the field.
  public let tracks: [BBATrack]
  /// Path morph tracks (`field == "d"`), sampled via normalized cubic Bézier interpolation (spec §3.9).
  public let pathTracks: [BBAComponentPathTrack]
  /// Cues in time order, ties in file order.
  public let cues: [BBACue]

  /// True when any track animates a procedural wave contour field.
  public var hasWaveTracks: Bool {
    tracks.contains { BBAWaveContour.animatableFields.contains($0.prop) }
  }

  static let adds: Set<String> = ["translateX", "translateY"]
  static let multiplies: Set<String> = ["scale", "scaleX", "scaleY"]

  /// Every track's value at `frame`, by part then field. Tracks on one field stack: translations add, scales multiply, others take the later track.
  public func sample(atFrame frame: Double) -> [String: [String: Double]] {
    var values: [String: [String: Double]] = [:]
    for track in tracks {
      guard let next = track.value(atFrame: frame, fps: fps).scalar else { continue }
      let previous = values[track.target]?[track.prop]
      let value: Double
      if let previous, Self.adds.contains(track.prop) {
        value = previous + next
      } else if let previous, Self.multiplies.contains(track.prop) {
        value = previous * next
      } else {
        value = next
      }
      values[track.target, default: [:]][track.prop] = value
    }
    return values
  }

  /// Sampled SVG path `d` strings by part at `frame`.
  public func samplePaths(atFrame frame: Double) -> [String: String] {
    guard !pathTracks.isEmpty else { return [:] }
    var values: [String: String] = [:]
    for track in pathTracks {
      values[track.target] = track.value(atFrame: frame, fps: fps)
    }
    return values
  }

  /// Samples both scalar and path morph tracks at `frame` and applies them on top of `looks`.
  public func apply(atFrame frame: Double, to looks: [String: BBALook]) -> [String: BBALook] {
    Self.apply(sample(atFrame: frame), paths: samplePaths(atFrame: frame), to: looks)
  }

  /// Cues in `(from, to]`; pass `from = -1` at the start so frame-0 cues fire.
  public func cues(after from: Double, through to: Double) -> [BBACue] {
    cues.filter { $0.frame > from && $0.frame <= to }
  }

  /// The looks with a timeline frame on top: translations add to the state's, scales multiply it, other fields replace it.
  public static func apply(
    _ frame: [String: [String: Double]], paths: [String: String] = [:], to looks: [String: BBALook]
  )
    -> [String: BBALook]
  {
    var result = looks
    for (part, values) in frame {
      guard var look = result[part] else { continue }
      for (field, amount) in values {
        let base = look[field]?.number
        if adds.contains(field) {
          look[field] = .number((base ?? 0) + amount)
        } else if multiplies.contains(field) {
          look[field] = .number((base ?? 1) * amount)
        } else {
          look[field] = .number(amount)
        }
      }
      result[part] = look
    }
    for (part, pathData) in paths {
      guard var look = result[part] else { continue }
      look["d"] = .text(pathData)
      result[part] = look
    }
    return result
  }
}

extension BBAComponent {
  /// Resolves the timeline `name` with these props and params (over the
  /// timeline's defaults). Keys and cue frames may be expressions over the
  /// number and bool props, the params, `fps`, and `width` and `height`: the
  /// component's laid-out `size`, so a motion can scale with the element.
  public func prepareTimeline(
    _ name: String, props: [String: BBAPropValue], fps: Double, params: [String: Double] = [:],
    size: (width: Double, height: Double) = (0, 0)
  ) throws -> BBAComponentTimeline {
    guard let raw = timelines.first(where: { $0.name == name })?.timeline else {
      throw BBAComponentError(description: "No timeline named \"\(name)\"")
    }
    var scope = Self.scope(props)
    scope["fps"] = fps
    scope["width"] = size.width
    scope["height"] = size.height
    for param in raw.params { scope[param.name] = params[param.name] ?? param.defaultValue }
    let path = "component.timelines.\(name)"
    func interpolatePart(_ template: String, _ iterScope: [String: Double], _ where_: String) throws -> String {
      var out = ""
      var idx = template.startIndex
      while idx < template.endIndex {
        if template[idx] == "{",
          let close = template[template.index(after: idx)...].firstIndex(of: "}")
        {
          let expr = String(template[template.index(after: idx)..<close]).trimmingCharacters(in: .whitespaces)
          let val = try BBAExpression.evaluate(expr, scope: iterScope)
          guard val.isFinite else {
            throw BBAComponentError(description: "\(where_) part template \"\(template)\" evaluated to non-finite number")
          }
          out += String(Int(val.rounded()))
          idx = template.index(after: close)
        } else {
          out.append(template[idx])
          idx = template.index(after: idx)
        }
      }
      return out
    }
    var tracks: [BBATrack] = []
    var pathTracks: [BBAComponentPathTrack] = []
    for (index, track) in raw.tracks.enumerated() {
      let trackPath = "\(path).tracks[\(index)]"
      func emit(_ iterScope: [String: Double]) throws {
        let dynamic = track.part.contains("{")
        let target = dynamic ? try interpolatePart(track.part, iterScope, trackPath) : track.part
        if dynamic && partIndex[target] == nil { return }
        if track.field == "d" {
          let keys = try track.keys.enumerated().map { keyIndex, key -> BBAComponentPathKey in
            guard let pathData = key.value.string else {
              throw BBAComponentError(description: "\(trackPath).keys[\(keyIndex)][1] needs SVG path data")
            }
            return BBAComponentPathKey(
              frame: try Self.number(key.frame, iterScope, "\(trackPath).keys[\(keyIndex)][0]"),
              value: pathData,
              easing: try BBAEasing(parsing: key.easing))
          }
          pathTracks.append(
            BBAComponentPathTrack(
              target: target, prop: "d",
              keys: keys.enumerated().sorted {
                $0.element.frame != $1.element.frame
                  ? $0.element.frame < $1.element.frame : $0.offset < $1.offset
              }.map(\.element)))
          return
        }
        let keys = try track.keys.enumerated().map { keyIndex, key in
          BBAKey(
            frame: try Self.number(key.frame, iterScope, "\(trackPath).keys[\(keyIndex)][0]"),
            value: .scalar(
              try Self.number(key.value, iterScope, "\(trackPath).keys[\(keyIndex)][1]")),
            easing: try BBAEasing(parsing: key.easing))
        }
        tracks.append(
          BBATrack(
            target: target, prop: track.field, kind: .scalar,
            keys: keys.enumerated().sorted {
              $0.element.frame != $1.element.frame
                ? $0.element.frame < $1.element.frame : $0.offset < $1.offset
            }.map(\.element)))
      }
      if let rep = track.repeat {
        let fromVal =
          rep.from == nil
          ? 1 : Int((try Self.number(rep.from!, scope, "\(trackPath).repeat.from")).rounded())
        let toVal: Int
        if let toJson = rep.to {
          toVal = Int((try Self.number(toJson, scope, "\(trackPath).repeat.to")).rounded())
        } else if let countJson = rep.count {
          toVal =
            fromVal + Int((try Self.number(countJson, scope, "\(trackPath).repeat.count")).rounded())
            - 1
        } else {
          toVal = fromVal - 1
        }
        let limit = min(toVal, fromVal + 199)
        if fromVal <= limit {
          for v in fromVal...limit {
            var iterScope = scope
            iterScope[rep.variable] = Double(v)
            try emit(iterScope)
          }
        }
      } else {
        try emit(scope)
      }
    }
    let cues = try raw.cues.enumerated().map { order, cue in
      BBACue(
        frame: try Self.number(cue.at, scope, "\(path).cues[\(order)].at"), emit: cue.emit,
        value: cue.value, order: order)
    }.sorted { $0.frame != $1.frame ? $0.frame < $1.frame : $0.order < $1.order }
    return BBAComponentTimeline(
      name: name, fps: fps, duration: try Self.number(raw.duration, scope, "\(path).duration"),
      loop: raw.loop, hold: raw.hold, blendIn: raw.blendIn, blendOut: raw.blendOut,
      tracks: tracks, pathTracks: pathTracks, cues: cues)
  }

  /// Resolves the first matching declarative trigger for `event` (spec §7.2).
  public func resolveTrigger(
    for event: String, props: [String: BBAPropValue], state: String, fps: Double,
    size: (width: Double, height: Double) = (0, 0), tap: BBATapLocation = BBATapLocation()
  ) throws -> BBAResolvedTrigger? {
    func clampUnit(_ value: Double) -> Double {
      value.isFinite ? min(1, max(0, value)) : 0.5
    }
    let compX = clampUnit(tap.x)
    let compY = clampUnit(tap.y)
    let partX = clampUnit(tap.partX)
    let partY = clampUnit(tap.partY)

    for (index, trigger) in triggers.enumerated() {
      guard trigger.on == event else { continue }
      if let when = trigger.when {
        let matched = when.allSatisfy { name, expected in
          if name == "state" {
            if case .text(let s) = expected { return state == s }
            return false
          }
          return props[name] == expected
        }
        if !matched { continue }
      }
      guard let rawTimeline = timelines.first(where: { $0.name == trigger.play })?.timeline else {
        continue
      }
      let tapX = trigger.space == "part" ? partX : compX
      let tapY = trigger.space == "part" ? partY : compY
      var scope = Self.scope(props)
      scope["fps"] = fps
      scope["width"] = size.width
      scope["height"] = size.height
      scope["tapX"] = tapX
      scope["tapY"] = tapY
      scope["partTapX"] = partX
      scope["partTapY"] = partY

      var resolvedParams: [String: Double] = [:]
      let declared = Set(rawTimeline.params.map(\.name))
      for key in ["tapX", "tapY", "partTapX", "partTapY"] where declared.contains(key) {
        resolvedParams[key] = scope[key]
      }
      for (paramName, rawVal) in trigger.params {
        resolvedParams[paramName] = try Self.number(
          rawVal, scope, "component.triggers[\(index)].params.\(paramName)")
      }
      return BBAResolvedTrigger(
        timeline: trigger.play, params: resolvedParams,
        blendIn: trigger.blendIn, blendOut: trigger.blendOut, then: trigger.then)
    }
    return nil
  }
}

/// Normalized tap location passed to trigger resolution (spec §7.2).
public struct BBATapLocation: Sendable, Equatable {
  public let x: Double
  public let y: Double
  public let partX: Double
  public let partY: Double

  public init(x: Double = 0.5, y: Double = 0.5, partX: Double? = nil, partY: Double? = nil) {
    self.x = x
    self.y = y
    self.partX = partX ?? x
    self.partY = partY ?? y
  }
}

/// A matched declarative trigger ready to pass to `BBAComponentView.play(_:params:)` (spec §7.2).
public struct BBAResolvedTrigger: Sendable, Equatable {
  public let timeline: String
  public let params: [String: Double]
  public let blendIn: BBABlendSpec?
  public let blendOut: BBABlendSpec?
  public let then: String?

  public init(
    timeline: String, params: [String: Double],
    blendIn: BBABlendSpec? = nil, blendOut: BBABlendSpec? = nil, then: String? = nil
  ) {
    self.timeline = timeline
    self.params = params
    self.blendIn = blendIn
    self.blendOut = blendOut
    self.then = then
  }
}
