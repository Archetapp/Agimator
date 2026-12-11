import Foundation
import QuartzCore

/// A source of frame callbacks on the main thread, timed in media time
/// (`CACurrentMediaTime`), so cues line up with Core Animation.
@MainActor
public protocol BBAClock: AnyObject {
  var now: TimeInterval { get }
  func start(_ tick: @escaping @MainActor () -> Void)
  func stop()
}

#if canImport(UIKit)
  /// Ticks once per display refresh with `CADisplayLink`.
  @MainActor
  public final class BBADisplayLinkClock: BBAClock {
    nonisolated(unsafe) private var link: CADisplayLink?
    private var tick: (@MainActor () -> Void)?

    public init() {}

    deinit {
      link?.invalidate()
    }

    public var isRunning: Bool { link != nil }

    public var now: TimeInterval { CACurrentMediaTime() }

    public func start(_ tick: @escaping @MainActor () -> Void) {
      stop()
      self.tick = tick
      let link = CADisplayLink(target: Proxy(clock: self), selector: #selector(Proxy.step(_:)))
      link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
      link.add(to: .main, forMode: .common)
      self.link = link
    }

    public func stop() {
      link?.invalidate()
      link = nil
      tick = nil
    }

    fileprivate func step() {
      tick?()
    }

    @MainActor
    private final class Proxy: NSObject {
      weak var clock: BBADisplayLinkClock?

      init(clock: BBADisplayLinkClock) {
        self.clock = clock
      }

      @objc func step(_ link: CADisplayLink) {
        guard let clock else {
          link.invalidate()
          return
        }
        clock.step()
      }
    }
  }
#else
  /// Ticks 120 times a second with a run-loop timer.
  @MainActor
  public final class BBADisplayLinkClock: BBAClock {
    nonisolated(unsafe) private var timer: Timer?
    private var tick: (@MainActor () -> Void)?

    public init() {}

    deinit {
      timer?.invalidate()
    }

    public var isRunning: Bool { timer != nil }

    public var now: TimeInterval { CACurrentMediaTime() }

    public func start(_ tick: @escaping @MainActor () -> Void) {
      stop()
      self.tick = tick
      let timer = Timer(timeInterval: 1.0 / 120, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.tick?() }
      }
      RunLoop.main.add(timer, forMode: .common)
      self.timer = timer
    }

    public func stop() {
      timer?.invalidate()
      timer = nil
      tick = nil
    }
  }
#endif
