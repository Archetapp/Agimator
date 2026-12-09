#if canImport(UIKit)
  import UIKit

  /// A component timeline on screen: baked into keyframes on the render server, with a display link firing its cues on time.
  @MainActor
  final class PlayingTimeline {
    var timeline: BBAComponentTimeline
    let params: [String: Double]
    /// Host time of frame 0.
    var start: CFTimeInterval
    /// A fresh run's baked keyframes, held at their first frame until the first display-link
    /// tick, when they start and `start` is set: whatever else the main thread does before the
    /// next frame (baking other views, layout), the motion starts on screen at frame 0 and the
    /// cues keep time with it.
    var pending: (baked: [BBABakedKeyframes], seconds: Double, from: Double)?
    var lastFrame = -1.0
    let clock = BBADisplayLinkClock()
    let completion: (() -> Void)?

    init(
      _ timeline: BBAComponentTimeline, params: [String: Double], start: CFTimeInterval,
      completion: (() -> Void)?
    ) {
      self.timeline = timeline
      self.params = params
      self.start = start
      self.completion = completion
    }

    /// Frames since the start, across loops.
    var elapsed: Double { pending.map { $0.from } ?? (CACurrentMediaTime() - start) * timeline.fps }

    /// The frame on screen now: within the cycle for a looping timeline.
    var frame: Double {
      timeline.loop && timeline.duration > 0
        ? elapsed.truncatingRemainder(dividingBy: timeline.duration)
        : min(timeline.duration, elapsed)
    }
  }

  // MARK: - Component timelines

  extension BBAComponentView {
    /// The size the component is laid out at, for timelines that scale with it (spec §7.1).
    var laidOutSize: (width: Double, height: Double) {
      let size = bounds.width > 0 ? bounds.size : sizeThatFits(CGSize(width: 10_000, height: 10_000))
      return (Double(size.width), Double(size.height))
    }

    /// The key prefix of a playing timeline's animations.
    static let timelineKeyPrefix = "bbaTimeline."

    /// Plays one of the component's timelines (spec §7.1) on top of its
    /// current state: each frame overrides the fields its tracks animate,
    /// cues fire through `on(_:perform:)` with their value, and at the end the
    /// state's look is back (or the last frame stays, when the timeline holds) and `completion` runs. Playing again restarts;
    /// under Reduce Motion every cue fires at once and nothing moves. Throws
    /// when there is no timeline `name` or a key doesn't resolve.
    public func play(
      _ name: String, params: [String: Double] = [:], completion: (() -> Void)? = nil
    ) throws {
      let timeline = try component.prepareTimeline(
        name, props: props, fps: document.fps, params: params, size: laidOutSize)
      stopTimeline()
      if reduceMotion {
        for cue in timeline.cues(after: -1, through: timeline.duration) {
          emit(cue.emit, value: cue.value)
        }
        if timeline.hold {
          frozen = (timeline, timeline.duration, params)
          refresh()
        }
        completion?()
        return
      }
      let run = PlayingTimeline(
        timeline, params: params, start: CACurrentMediaTime(), completion: completion)
      playing = run
      refresh()
      run.clock.start { [weak self] in self?.timelineTick() }
      timelineTick()
    }

    /// Shows a timeline frozen at `frame`, for previews and screenshots; nil goes back to the state.
    public func showTimelineFrame(
      _ name: String?, frame: Double = 0, params: [String: Double] = [:]
    ) throws {
      let timeline = try name.map {
        try component.prepareTimeline(
          $0, props: props, fps: document.fps, params: params, size: laidOutSize)
      }
      stopTimeline()
      frozen = timeline.map { ($0, min(max(frame, 0), $0.duration), params) }
      refresh()
    }

    /// Stops a playing timeline where it is and shows the state's look; its completion doesn't run.
    public func stopTimeline() {
      let wasShowing = playing != nil || frozen != nil
      playing?.clock.stop()
      playing = nil
      frozen = nil
      removeAnimations(prefix: Self.timelineKeyPrefix)
      if wasShowing { refresh() }
    }

    /// Resolves a playing or frozen timeline again at the size the view is laid out at now, since keys may use `width` and `height`.
    func resizeTimelines() {
      let size = laidOutSize
      func again(_ timeline: BBAComponentTimeline, _ params: [String: Double]) -> BBAComponentTimeline {
        (try? component.prepareTimeline(
          timeline.name, props: props, fps: document.fps, params: params, size: size)) ?? timeline
      }
      if let run = playing { run.timeline = again(run.timeline, run.params) }
      if let current = frozen { frozen = (again(current.timeline, current.params), current.frame, current.params) }
    }

    /// Bakes the playing timeline from the frame on screen to its end into keyframes over the settled looks, at 120 Hz.
    func restartTimelineAnimations() {
      guard let run = playing else { return }
      removeAnimations(prefix: Self.timelineKeyPrefix)
      let timeline = run.timeline
      let animated = Set(timeline.tracks.map(\.target))
      let moving = animated.filter { name in
        timeline.tracks.allSatisfy { $0.target != name || Self.moveFields.contains($0.prop) }
      }
      if timeline.loop {
        let cycle = timeline.duration / timeline.fps
        guard cycle > 0 else { return }
        let count = max(2, Int((cycle * 120).rounded(.up)) + 1)
        let samples = (0..<count).map { index in
          BBAComponentTimeline.apply(
            timeline.sample(atFrame: timeline.duration * Double(index) / Double(count - 1)), to: shown)
        }
        if run.lastFrame < 0 || run.pending != nil {
          hold(run, samples, seconds: cycle, from: 0, parts: animated, moving: moving)
          return
        }
        addKeyframes(
          samples, duration: cycle, prefix: Self.timelineKeyPrefix, repeats: true,
          begin: run.start, parts: animated, moving: moving)
        return
      }
      let from = run.frame
      let seconds = (timeline.duration - from) / timeline.fps
      guard seconds > 0 else { return }
      let count = max(2, Int((seconds * 120).rounded(.up)) + 1)
      let samples = (0..<count).map { index in
        let frame = from + (timeline.duration - from) * Double(index) / Double(count - 1)
        return BBAComponentTimeline.apply(timeline.sample(atFrame: frame), to: shown)
      }
      if run.lastFrame < 0 || run.pending != nil {
        hold(run, samples, seconds: seconds, from: from, parts: animated, moving: moving)
        return
      }
      addKeyframes(
        samples, duration: seconds, prefix: Self.timelineKeyPrefix,
        begin: run.start + from / timeline.fps, parts: animated, moving: moving)
    }

    /// Shows a fresh run's first frame now (its keyframes parked far ahead, filling backwards)
    /// and keeps them for `startPending(_:)`.
    private func hold(
      _ run: PlayingTimeline, _ samples: [[String: BBALook]], seconds: Double, from: Double,
      parts: Set<String>, moving: Set<String>
    ) {
      let baked = bakeKeyframes(samples, parts: parts, moving: moving)
      addKeyframes(
        baked, duration: seconds, prefix: Self.timelineKeyPrefix, repeats: run.timeline.loop,
        begin: CACurrentMediaTime() + 100_000)
      run.pending = (baked, seconds, from)
    }

    /// Starts a held run's keyframes now and sets its clock from here.
    private func startPending(_ run: PlayingTimeline) {
      guard let pending = run.pending else { return }
      let now = CACurrentMediaTime()
      addKeyframes(
        pending.baked, duration: pending.seconds, prefix: Self.timelineKeyPrefix,
        repeats: run.timeline.loop, begin: now)
      run.start = now - pending.from / run.timeline.fps
      run.pending = nil
    }

    /// Fires the cues due since the last tick and finishes the timeline at its end.
    func timelineTick() {
      guard let run = playing else { return }
      if run.lastFrame >= 0 { startPending(run) }
      let frame = run.frame
      var cues = run.timeline.cues(after: run.lastFrame, through: frame)
      if run.timeline.loop && frame < run.lastFrame {
        cues =
          run.timeline.cues(after: run.lastFrame, through: run.timeline.duration)
          + run.timeline.cues(after: -1, through: frame)
      }
      run.lastFrame = frame
      if !run.timeline.loop && frame >= run.timeline.duration {
        run.clock.stop()
        playing = nil
        removeAnimations(prefix: Self.timelineKeyPrefix)
        if run.timeline.hold { frozen = (run.timeline, run.timeline.duration, run.params) }
        apply(settled)
      }
      for cue in cues { emit(cue.emit, value: cue.value) }
      if playing == nil { run.completion?() }
    }
  }
#endif
