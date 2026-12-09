import Foundation
import QuartzCore

#if canImport(UIKit)
  import UIKit
#elseif canImport(AppKit)
  import AppKit
#endif

/// Plays one timeline: its layer motion through `BBALayerDriver`, and its
/// cues and per-frame values on the main thread as they come due. Honors
/// the file's Reduce Motion policy. A playing player keeps itself alive
/// until it ends or `stop()` is called.
@MainActor
public final class BBAPlayer {
  public let timeline: BBATimeline
  public let driver: BBALayerDriver
  private let clock: BBAClock
  private let reduceMotion: Bool
  private var cueHandlers: [String: [@MainActor (BBACue) -> Void]] = [:]
  private var endHandlers: [@MainActor () -> Void] = []
  private var frameHandlers: [@MainActor (BBAFrame, Double) -> Void] = []
  private var beginTime: TimeInterval = 0
  private var lastFrame: Double = -1
  public private(set) var isPlaying = false

  /// The system's Reduce Motion setting.
  public static var systemReduceMotion: Bool {
    #if canImport(UIKit)
      UIAccessibility.isReduceMotionEnabled
    #elseif canImport(AppKit)
      NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    #else
      false
    #endif
  }

  /// True for cues that only make sense while motion plays, which Reduce Motion drops.
  public nonisolated static func isSensory(_ emit: String) -> Bool {
    emit.hasPrefix("haptic.") || emit.hasPrefix("sound.")
  }

  /// Prepares `timeline` (or the file's Reduce Motion timeline) for `params`. Throws `BBAPrepareError`.
  public init(
    document: BBADocument,
    timeline name: String,
    layers: [String: CALayer] = [:],
    params: [String: Double] = [:],
    scene: CALayer? = nil,
    resolveColor: BBAColorResolver? = nil,
    reduceMotion: Bool = BBAPlayer.systemReduceMotion,
    clock: BBAClock? = nil
  ) throws {
    var chosen = name
    if reduceMotion, case .timeline(let alternate) = document.reduceMotion { chosen = alternate }
    timeline = try document.timeline(chosen, params: params, resolveColor: resolveColor)
    if scene == nil, !timeline.nodes.isEmpty || !timeline.particles.isEmpty {
      throw BBAPrepareError(issues: [BBAIssue(path: "nodes", message: "\(timeline.animation) draws a scene; pass scene:")])
    }
    driver = BBALayerDriver(layers: layers, scene: scene)
    self.clock = clock ?? BBADisplayLinkClock()
    self.reduceMotion = reduceMotion
  }

  /// The playhead, in frames.
  public var frame: Double { max(lastFrame, 0) }

  /// Calls `handler` for every cue named `emit`, or every cue for `"*"`.
  public func on(_ emit: String, perform handler: @escaping @MainActor (BBACue) -> Void) {
    cueHandlers[emit, default: []].append(handler)
  }

  /// Calls `handler` for cues named by a generated cue enum.
  public func on<Cue: RawRepresentable>(
    _ cue: Cue, perform handler: @escaping @MainActor (BBACue) -> Void
  )
  where Cue.RawValue == String {
    on(cue.rawValue, perform: handler)
  }

  /// Calls `handler` when the timeline finishes, or right away when Reduce Motion skips it.
  public func onEnd(_ handler: @escaping @MainActor () -> Void) {
    endHandlers.append(handler)
  }

  /// Calls `handler` on every tick with all values and the frame, for `x-` properties and debugging.
  public func onFrame(_ handler: @escaping @MainActor (BBAFrame, Double) -> Void) {
    frameHandlers.append(handler)
  }

  /// Plays from the start after `delay` seconds. During the delay the layers show frame 0.
  public func play(after delay: TimeInterval = 0) {
    stopClock()
    driver.remove()
    if reduceMotion, timeline.reduceMotion != .timeline(timeline.name) {
      switch timeline.reduceMotion {
      case .skip:
        finish()
        return
      case .skipToEnd:
        driver.installFinal(timeline)
        lastFrame = timeline.duration
        for cue in timeline.cues(after: -1, through: timeline.duration)
        where !Self.isSensory(cue.emit) {
          emit(cue)
        }
        finish()
        return
      case .timeline:
        break
      }
    }
    lastFrame = -1
    beginTime = clock.now + delay
    isPlaying = true
    driver.install(timeline, beginTime: beginTime)
    clock.start { [self] in tick() }
  }

  /// Stops cues, removes the layer animations and takes the scene down, putting the layers back at rest.
  public func stop() {
    stopClock()
    driver.remove()
    driver.removeScene()
  }

  /// Advances to the clock's current time. Called by the clock; tests call it directly.
  public func tick() {
    let elapsed = clock.now - beginTime
    guard isPlaying, elapsed >= 0 else { return }
    let frame = min(elapsed * timeline.fps, timeline.duration)
    if !frameHandlers.isEmpty {
      let values = timeline.sample(atFrame: frame)
      for handler in frameHandlers { handler(values, frame) }
    }
    let due = timeline.cues(after: lastFrame, through: frame)
    lastFrame = frame
    for cue in due { emit(cue) }
    if frame >= timeline.duration {
      stopClock()
      driver.removeParticles()
      finish()
    }
  }

  private func stopClock() {
    clock.stop()
    isPlaying = false
  }

  private func finish() {
    for handler in endHandlers { handler() }
  }

  private func emit(_ cue: BBACue) {
    for handler in cueHandlers[cue.emit] ?? [] { handler(cue) }
    for handler in cueHandlers["*"] ?? [] { handler(cue) }
  }
}
