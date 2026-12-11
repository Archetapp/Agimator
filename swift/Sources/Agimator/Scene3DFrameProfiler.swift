import QuartzCore

public struct BBAScene3DFrameSample: Codable, Sendable {
  public var phases: [String: Double]
  public var counters: [String: Int]
}

@MainActor
public final class BBAScene3DFrameProfiler {
  private var ring: [BBAScene3DFrameSample] = []
  private let capacity: Int
  private var cursor = 0
  private var frame: BBAScene3DFrameSample?
  private var stack: [(name: String, start: Double)] = []
  private var start = 0.0

  public init(capacity: Int = 120) {
    precondition(capacity > 0)
    self.capacity = capacity
  }

  public var samples: [BBAScene3DFrameSample] {
    Array(ring[cursor...] + ring[..<cursor])
  }

  // Nested callers share the frame. Only the caller that opened it can close it.
  func beginFrame() -> Bool {
    guard frame == nil else { return false }
    frame = BBAScene3DFrameSample(phases: [:], counters: [:])
    start = CACurrentMediaTime()
    return true
  }

  func endFrame(_ opened: Bool) {
    guard opened, var sample = frame else { return }
    sample.phases["total"] = (CACurrentMediaTime() - start) * 1_000
    if cursor == ring.count { ring.append(sample) } else { ring[cursor] = sample }
    cursor = (cursor + 1) % capacity
    frame = nil
    stack.removeAll(keepingCapacity: true)
  }

  func begin(_ phase: String) {
    guard frame != nil else { return }
    let now = CACurrentMediaTime()
    accrue(now)
    stack.append((phase, now))
  }

  func end() {
    guard !stack.isEmpty else { return }
    let now = CACurrentMediaTime()
    accrue(now)
    stack.removeLast()
    if !stack.isEmpty { stack[stack.count - 1].start = now }
  }

  private func accrue(_ now: Double) {
    guard let span = stack.last else { return }
    frame?.phases[span.name, default: 0] += (now - span.start) * 1_000
  }

  func count(_ name: String, _ amount: Int = 1) {
    frame?.counters[name, default: 0] += amount
  }
}
