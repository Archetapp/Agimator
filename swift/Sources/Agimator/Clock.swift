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
    private var link: CADisplayLink?
    private var tick: (@MainActor () -> Void)?

    public init() {}

    public var now: TimeInterval { CACurrentMediaTime() }

    public func start(_ tick: @escaping @MainActor () -> Void) {
      stop()
      self.tick = tick
      let link = CADisplayLink(target: Proxy(clock: self), selector: #selector(Proxy.step))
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
      let clock: BBADisplayLinkClock

      init(clock: BBADisplayLinkClock) {
        self.clock = clock
      }

      @objc func step() {
        clock.step()
      }
    }
  }
#else
  /// Ticks 120 times a second with a run-loop timer.
  @MainActor
  public final class BBADisplayLinkClock: BBAClock {
    private var timer: Timer?
    private var tick: (@MainActor () -> Void)?

    public init() {}

    public var now: TimeInterval { CACurrentMediaTime() }

    public func start(_ tick: @escaping @MainActor () -> Void) {
      stop()
      self.tick = tick
      let timer = Timer(timeInterval: 1.0 / 120, repeats: true) { [self] _ in
        MainActor.assumeIsolated { self.tick?() }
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
