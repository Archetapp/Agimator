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
    let isStateTimeline: Bool
    let blendOut: BBABlendSpec?
    let then: String

    init(
      _ timeline: BBAComponentTimeline, params: [String: Double], start: CFTimeInterval,
      completion: (() -> Void)?,
      isStateTimeline: Bool = false,
      blendOut: BBABlendSpec? = nil,
      then: String = "resumeStateTimeline"
    ) {
      self.timeline = timeline
      self.params = params
      self.start = start
      self.completion = completion
      self.isStateTimeline = isStateTimeline
      self.blendOut = blendOut
      self.then = then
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
      try play(name, params: params, blendIn: nil, blendOut: nil, then: nil, isStateTimeline: false, completion: completion)
    }

    public func play(
      _ name: String,
      params: [String: Double] = [:],
      blendIn: BBABlendSpec? = nil,
      blendOut: BBABlendSpec? = nil,
      then: String? = nil,
      isStateTimeline: Bool = false,
      completion: (() -> Void)? = nil
    ) throws {
      let timeline = try component.prepareTimeline(
        name, props: props, fps: document.fps, params: params, size: laidOutSize)
      let blendInSpec = blendIn ?? timeline.blendIn
      let blendOutSpec = blendOut ?? timeline.blendOut
      let thenMode = then ?? "resumeStateTimeline"
      let capturedFrom = basePoseWithBlend(currentStateLooks())
      let stagedBlend = timelineBlend

      playing?.clock.stop()
      playing = nil
      frozen = nil
      if hasTimelineAnimations {
        removeAnimations(prefix: Self.timelineKeyPrefix)
        hasTimelineAnimations = false
      }

      if !reduceMotion, let spec = blendInSpec {
        if let resolved = BBAComponent.resolveBlendConfig(spec, theme: document.theme) {
          timelineBlend = (capturedFrom, CACurrentMediaTime(), resolved.durationMs, resolved.easing)
        } else {
          timelineBlend = nil
        }
      } else if !reduceMotion, let stagedBlend {
        timelineBlend = stagedBlend
      } else {
        timelineBlend = nil
      }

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
        timeline, params: params, start: CACurrentMediaTime(), completion: completion,
        isStateTimeline: isStateTimeline, blendOut: blendOutSpec, then: thenMode)
      playing = run
      if usesLiveClock {
        if hasTransitionAnimations {
          removeAnimations(prefix: "bba.")
          hasTransitionAnimations = false
        }
        overlayClock.stop()
        apply(currentRenderedLooks(currentStateLooks()))
      } else {
        refresh()
      }
      run.clock.start { [weak self] in self?.timelineTick() }
      timelineTick()
    }

    /// Synchronizes any state-bound looping timeline (`states.<name>.timeline`) on mount or state change (spec §5).
    func syncStateTimeline(initial: Bool, previousState: String? = nil) {
      if let run = playing, !run.isStateTimeline { return }
      let nextBind = component.stateTimeline(props: props, state: current)
      let prevBind = previousState.flatMap { component.stateTimeline(props: props, state: $0) }
      if let nextBind {
        if let run = playing, run.isStateTimeline, run.timeline.name == nextBind.timeline { return }
        if reduceMotion { return }
        let blendIn: BBABlendSpec? = initial ? .milliseconds(0) : (nextBind.blendIn ?? prevBind?.blendOut)
        try? play(
          nextBind.timeline, params: [:], blendIn: blendIn, blendOut: nextBind.blendOut,
          then: "resumeStateTimeline", isStateTimeline: true)
      } else if let run = playing, run.isStateTimeline {
        let endPose = basePoseWithBlend(currentStateLooks())
        let outSpec = prevBind?.blendOut ?? run.blendOut ?? run.timeline.blendOut
        run.clock.stop()
        playing = nil
        if hasTimelineAnimations {
          removeAnimations(prefix: Self.timelineKeyPrefix)
          hasTimelineAnimations = false
        }
        if !reduceMotion, let outBlend = BBAComponent.resolveBlendConfig(outSpec, theme: document.theme) {
          timelineBlend = (endPose, CACurrentMediaTime(), outBlend.durationMs, outBlend.easing)
        } else {
          timelineBlend = nil
        }
        apply(currentRenderedLooks(currentStateLooks()))
      }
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
      let wasShowing = playing != nil || frozen != nil || timelineBlend != nil
      playing?.clock.stop()
      playing = nil
      frozen = nil
      timelineBlend = nil
      if hasTimelineAnimations {
        removeAnimations(prefix: Self.timelineKeyPrefix)
        hasTimelineAnimations = false
      }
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
      guard let run = playing, !usesLiveClock else { return }
      if hasTimelineAnimations {
        removeAnimations(prefix: Self.timelineKeyPrefix)
        hasTimelineAnimations = false
      }
      let timeline = run.timeline
      let animated = Set(timeline.tracks.map(\.target)).union(timeline.pathTracks.map(\.target))
      let moving = animated.filter { name in
        timeline.pathTracks.allSatisfy { $0.target != name }
          && timeline.tracks.allSatisfy { $0.target != name || Self.moveFields.contains($0.prop) }
      }
      if timeline.loop {
        let cycle = timeline.duration / timeline.fps
        guard cycle > 0 else { return }
        let count = max(2, Int((cycle * 120).rounded(.up)) + 1)
        let samples = (0..<count).map { index in
          timeline.apply(atFrame: timeline.duration * Double(index) / Double(count - 1), to: shown)
        }
        if run.lastFrame < 0 || run.pending != nil {
          hold(run, samples, seconds: cycle, from: 0, parts: animated, moving: moving)
          return
        }
        addKeyframes(
          samples, duration: cycle, prefix: Self.timelineKeyPrefix, repeats: true,
          begin: run.start, parts: animated, moving: moving)
        hasTimelineAnimations = true
        return
      }
      let from = run.frame
      let seconds = (timeline.duration - from) / timeline.fps
      guard seconds > 0 else { return }
      let count = max(2, Int((seconds * 120).rounded(.up)) + 1)
      let samples = (0..<count).map { index in
        let frame = from + (timeline.duration - from) * Double(index) / Double(count - 1)
        return timeline.apply(atFrame: frame, to: shown)
      }
      if run.lastFrame < 0 || run.pending != nil {
        hold(run, samples, seconds: seconds, from: from, parts: animated, moving: moving)
        return
      }
      addKeyframes(
        samples, duration: seconds, prefix: Self.timelineKeyPrefix,
        begin: run.start + from / timeline.fps, parts: animated, moving: moving)
      hasTimelineAnimations = true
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
      hasTimelineAnimations = true
      run.pending = (baked, seconds, from)
    }

    /// Starts a held run's keyframes now and sets its clock from here.
    private func startPending(_ run: PlayingTimeline) {
      guard let pending = run.pending else { return }
      let now = CACurrentMediaTime()
      addKeyframes(
        pending.baked, duration: pending.seconds, prefix: Self.timelineKeyPrefix,
        repeats: run.timeline.loop, begin: now)
      hasTimelineAnimations = true
      run.start = now - pending.from / run.timeline.fps
      run.pending = nil
    }

    /// Fires the cues due since the last tick and finishes the timeline at its end.
    func timelineTick() {
      guard let run = playing else { return }
      if usesLiveClock {
        if hasTimelineAnimations {
          removeAnimations(prefix: Self.timelineKeyPrefix)
          hasTimelineAnimations = false
        }
        if hasTransitionAnimations {
          removeAnimations(prefix: "bba.")
          hasTransitionAnimations = false
        }
        run.pending = nil
        apply(currentRenderedLooks(currentStateLooks()))
      } else if run.lastFrame >= 0 {
        if run.pending != nil {
          startPending(run)
        } else if !hasTimelineAnimations {
          restartTimelineAnimations()
        }
      }
      let frame = run.frame
      var cues = run.timeline.cues(after: run.lastFrame, through: frame)
      if run.timeline.loop && frame < run.lastFrame {
        cues =
          run.timeline.cues(after: run.lastFrame, through: run.timeline.duration)
          + run.timeline.cues(after: -1, through: frame)
      }
      run.lastFrame = frame
      if !run.timeline.loop && frame >= run.timeline.duration {
        let endPose = basePoseWithBlend(currentStateLooks())
        run.clock.stop()
        playing = nil
        if hasTimelineAnimations {
          removeAnimations(prefix: Self.timelineKeyPrefix)
          hasTimelineAnimations = false
        }
        if run.timeline.hold { frozen = (run.timeline, run.timeline.duration, run.params) }
        let resumeBind = !run.timeline.hold && run.then != "stop"
          ? component.stateTimeline(props: props, state: current)
          : nil
        let outSpec = !run.timeline.hold ? (run.blendOut ?? resumeBind?.blendIn) : nil
        let willSmoothExit = !run.timeline.hold && (resumeBind != nil || BBAComponent.resolveBlendConfig(outSpec, theme: document.theme) != nil)
        if !willSmoothExit {
          apply(currentRenderedLooks(run.timeline.hold ? settled : currentStateLooks()))
        }
        for cue in cues { emit(cue.emit, value: cue.value) }
        run.completion?()
        if playing == nil && willSmoothExit {
          if let resumeBind {
            let blendCfg = BBAComponent.resolveBlendConfig(run.blendOut ?? resumeBind.blendIn, theme: document.theme)
            if let blendCfg, !reduceMotion {
              timelineBlend = (endPose, CACurrentMediaTime(), blendCfg.durationMs, blendCfg.easing)
            }
            try? play(
              resumeBind.timeline, params: [:], blendIn: blendCfg != nil ? nil : .milliseconds(0),
              blendOut: resumeBind.blendOut, then: "resumeStateTimeline", isStateTimeline: true)
          } else if let outCfg = BBAComponent.resolveBlendConfig(outSpec, theme: document.theme), !reduceMotion {
            timelineBlend = (endPose, CACurrentMediaTime(), outCfg.durationMs, outCfg.easing)
            apply(currentRenderedLooks(currentStateLooks()))
          } else {
            apply(currentRenderedLooks(currentStateLooks()))
          }
        }
        return
      }
      for cue in cues { emit(cue.emit, value: cue.value) }
    }
  }
#endif
