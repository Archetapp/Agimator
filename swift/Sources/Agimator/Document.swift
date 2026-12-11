import Foundation

/// A time, scalar or cue value as written: a number or an expression string.
public enum BBANumberOrString: Sendable, Equatable {
  case number(Double)
  case string(String)
}

/// A keyframe value as written: a number or string, or a list of them for points.
public enum BBARawValue: Sendable, Equatable {
  case single(BBANumberOrString)
  case list([BBANumberOrString])
}

/// A keyframe as written: `[time, value]` or `[time, value, easing]`.
public struct BBARawKey: Sendable, Equatable {
  public let time: BBANumberOrString
  public let value: BBARawValue
  public let easing: String?
}

/// A track as written in a timeline.
public struct BBARawTrack: Sendable, Equatable {
  public let target: String
  public let prop: String
  public let keys: [BBARawKey]
  /// RFC-11: the space a color track mixes in (nil = `srgb`).
  public var colorSpace: BBAColorSpace? = nil
  /// RFC-11: which way an `oklch` track turns its hue (nil = `shorter`).
  public var hueMode: BBAHueMode? = nil
}

/// A cue as written in a timeline.
public struct BBARawCue: Sendable, Equatable {
  public let at: BBANumberOrString
  public let emit: String
  public let value: BBANumberOrString?
}

/// A timeline as written in a file.
public struct BBARawTimeline: Sendable, Equatable {
  public let duration: BBANumberOrString
  public let tracks: [BBARawTrack]
  public let cues: [BBARawCue]
  public let params: [String: BBAParam]

  public init(
    duration: BBANumberOrString,
    tracks: [BBARawTrack],
    cues: [BBARawCue],
    params: [String: BBAParam] = [:]
  ) {
    self.duration = duration
    self.tracks = tracks
    self.cues = cues
    self.params = params
  }
}

/// A number the host can pass at play time.
public struct BBAParam: Sendable, Equatable {
  public let defaultValue: Double
  public let doc: String?
}

/// A host view, layer or scene node the file animates.
public struct BBATargetSpec: Sendable, Equatable {
  public let doc: String?
}

/// What to do when the viewer has Reduce Motion on.
public enum BBAReduceMotionPolicy: Sendable, Equatable {
  case skip
  case skipToEnd
  case timeline(String)
}

/// A whole `.bba.json` document that passed validation.
public struct BBADocument: Sendable {
  public let name: String
  public let doc: String?
  public let fps: Double
  public let params: [String: BBAParam]
  public let targets: [String: BBATargetSpec]
  public let nodes: [String: BBARawNode]
  /// Node names in file order.
  public let nodeOrder: [String]
  public let timelines: [String: BBARawTimeline]
  public let sequences: [String: BBASequence]
  public let reduceMotion: BBAReduceMotionPolicy
  /// One of the app's elements, when the file describes a component. See `spec/components.md`.
  public let component: BBAComponent?
  /// Self-contained 3D scene graph, PBR materials, states, constraints, interactions, and flight. See `spec/scene3d.md`.
  public let scene3d: BBARawScene3D?
  /// The theme `token:` values resolve against, when the document came from a bundle.
  public internal(set) var theme: BBATheme?

  /// This document resolving its tokens against `theme`, for files that arrive outside a bundle (such as live edits).
  public func themed(_ theme: BBATheme?) -> BBADocument {
    var copy = self
    copy.theme = theme
    return copy
  }

  /// Parses and validates a file's text. Throws `BBALoadError` listing every problem.
  public init(json text: String) throws {
    self = try BBALoader.load(text)
  }

  init(
    name: String, doc: String?, fps: Double, params: [String: BBAParam], targets: [String: BBATargetSpec],
    nodes: [String: BBARawNode], nodeOrder: [String], timelines: [String: BBARawTimeline],
    sequences: [String: BBASequence], reduceMotion: BBAReduceMotionPolicy, component: BBAComponent? = nil,
    scene3d: BBARawScene3D? = nil
  ) {
    self.name = name
    self.doc = doc
    self.fps = fps
    self.params = params
    self.targets = targets
    self.nodes = nodes
    self.nodeOrder = nodeOrder
    self.timelines = timelines
    self.sequences = sequences
    self.reduceMotion = reduceMotion
    self.component = component
    self.scene3d = scene3d
  }

  /// Resolves one timeline for a set of params and a theme. Throws `BBAPrepareError`.
  public func timeline(
    _ name: String, params: [String: Double] = [:], resolveColor: BBAColorResolver? = nil
  ) throws -> BBATimeline {
    let result = BBAPreparer.prepare(
      self, timeline: name, params: params, resolveColor: resolveColor)
    guard let timeline = result.timeline, result.issues.isEmpty else {
      throw BBAPrepareError(issues: result.issues)
    }
    return timeline
  }
}

/// A problem found while loading or preparing, with the JSON path it came from.
public struct BBAIssue: Sendable, Equatable, CustomStringConvertible {
  public let path: String
  public let message: String

  public var description: String { "\(path.isEmpty ? "(file)" : path): \(message)" }
}

/// A document that failed to load.
public struct BBALoadError: Error, Sendable, CustomStringConvertible {
  public let issues: [BBAIssue]
  public var description: String { issues.map(\.description).joined(separator: "\n") }
}

/// A timeline that could not be prepared.
public struct BBAPrepareError: Error, Sendable, CustomStringConvertible {
  public let issues: [BBAIssue]
  public var description: String { issues.map(\.description).joined(separator: "\n") }
}
