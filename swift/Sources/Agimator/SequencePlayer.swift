import Foundation
import QuartzCore

/// Plays a sequence's timelines back to back, forever, in seeded random
/// order (`BBAStrokes.sequencePick`), each with a fresh `BBAPlayer` on the
/// same layers and scene. Under Reduce Motion with a `skip` policy nothing
/// plays. Keeps itself alive until `stop()`.
@MainActor
public final class BBASequencePlayer {
  public let document: BBADocument
  public let sequence: String
  private let layers: [String: CALayer]
  private let scene: CALayer?
  private let params: [String: Double]
  private let resolveColor: BBAColorResolver?
  private let reduceMotion: Bool
  private let makeClock: @MainActor () -> BBAClock
  private let seed: Double
  private var handlers: [(String, @MainActor (BBACue) -> Void)] = []
  private var player: BBAPlayer?
  private var index = 0
  private var previous: Int?
  private var running = false

  /// The timeline on screen, if any.
  public var current: String? { player?.timeline.name }

  public init(
    document: BBADocument,
    sequence: String,
    layers: [String: CALayer] = [:],
    params: [String: Double] = [:],
    scene: CALayer? = nil,
    resolveColor: BBAColorResolver? = nil,
    reduceMotion: Bool = BBAPlayer.systemReduceMotion,
    clock: (@MainActor () -> BBAClock)? = nil
  ) throws {
    self.document = document
    self.sequence = sequence
    self.layers = layers
    self.scene = scene
    self.params = params
    self.resolveColor = resolveColor
    self.reduceMotion = reduceMotion
    self.makeClock = clock ?? { BBADisplayLinkClock() }
    seed = try document.sequenceSeed(sequence, params: params)
  }

  /// Calls `handler` for cues named `emit` (or `"*"`) from every timeline played.
  public func on(_ emit: String, perform handler: @escaping @MainActor (BBACue) -> Void) {
    handlers.append((emit, handler))
    player?.on(emit, perform: handler)
  }

  /// Starts from the sequence's first pick.
  public func play() {
    stop()
    running = true
    index = 0
    previous = nil
    next()
  }

  /// Stops and takes the scene down.
  public func stop() {
    running = false
    player?.stop()
    player = nil
  }

  private func next() {
    guard running, let timelines = document.sequences[sequence]?.random, !timelines.isEmpty else { return }
    let pick = BBAStrokes.sequencePick(seed: seed, index: index, count: timelines.count, previous: previous)
    index += 1
    previous = pick
    player?.stop()
    guard
      let player = try? BBAPlayer(
        document: document, timeline: timelines[pick], layers: layers, params: params, scene: scene,
        resolveColor: resolveColor, reduceMotion: reduceMotion, clock: makeClock())
    else {
      running = false
      return
    }
    for (emit, handler) in handlers { player.on(emit, perform: handler) }
    self.player = player
    player.onEnd { [weak self] in
      guard let self, !self.reduceMotion else { return }
      self.next()
    }
    player.play()
  }
}
