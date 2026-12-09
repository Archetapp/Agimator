import BrainblastAnimator
import BrainblastAnimatorLibrary
import UIKit

/// Times the main-thread work of starting every component timeline and state transition, the
/// moment the runtime bakes them into Core Animation keyframes. Launch with `-measureBakes YES`;
/// results go to the console and to `Documents/bake-benchmark.txt`, slowest first.
@MainActor
enum BakeBenchmark {
  private static let runs = 3

  static func runIfAsked(in window: UIWindow) {
    if let target = UserDefaults.standard.string(forKey: "bakeLoop") {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { loop(target, in: window) }
      return
    }
    guard UserDefaults.standard.bool(forKey: "measureBakes") else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { run(in: window) }
  }

  /// Bakes one `component.timeline` over and over for 15 seconds, for a profiler to sample (`-bakeLoop streakFlame.flicker`).
  private static func loop(_ target: String, in window: UIWindow) {
    let pieces = target.split(separator: ".").map(String.init)
    guard pieces.count == 2, case .success(let document)? = BBALibrary.document(named: pieces[0]),
      let view = makeView(document, in: window)
    else { return }
    let end = CACurrentMediaTime() + 15
    while CACurrentMediaTime() < end {
      try? view.play(pieces[1])
      view.stopTimeline()
    }
    print("BAKE LOOP done")
  }

  private static func milliseconds(_ work: () -> Void) -> Double {
    let start = CACurrentMediaTime()
    work()
    return (CACurrentMediaTime() - start) * 1000
  }

  private static func makeView(_ document: BBADocument, in window: UIWindow) -> BBAComponentView? {
    guard let component = document.component else { return nil }
    var props: [String: BBAPropValue] = [:]
    for prop in component.props where prop.kind == .text && prop.defaultValue == .text("") {
      props[prop.name] = .text("UNLOCK NOW")
    }
    guard let view = try? BBAComponentView(document: document, props: props, reduceMotion: false)
    else { return nil }
    let size = view.sizeThatFits(CGSize(width: 320, height: 10_000))
    view.frame = CGRect(x: 0, y: 0, width: min(size.width, 320), height: size.height)
    window.addSubview(view)
    view.layoutIfNeeded()
    return view
  }

  private static func run(in window: UIWindow) {
    var rows: [(name: String, worst: Double, best: Double)] = []
    for name in BBALibrary.componentNames {
      guard case .success(let document)? = BBALibrary.document(named: name),
        let component = document.component,
        let view = makeView(document, in: window)
      else { continue }
      for timeline in component.timelineNames {
        let times = (0..<runs).map { _ in
          let time = milliseconds { try? view.play(timeline) }
          view.stopTimeline()
          return time
        }
        rows.append(("\(name).\(timeline)", times.max() ?? 0, times.min() ?? 0))
      }
      for state in component.stateNames.dropFirst() {
        let times = (0..<runs).map { _ in
          let time = milliseconds { view.showState(state) }
          view.showState(nil)
          return time
        }
        rows.append(("\(name) → \(state)", times.max() ?? 0, times.min() ?? 0))
      }
      view.removeFromSuperview()
    }
    rows.sort { $0.worst > $1.worst }
    let lines = rows.map {
      String(format: "BAKE %7.2f ms worst  %7.2f ms best  %@", $0.worst, $0.best, $0.name)
    }
    let summary = String(
      format: "BAKE SUMMARY %d runs, %d over 8 ms, %d over 16 ms", rows.count,
      rows.filter { $0.worst > 8 }.count, rows.filter { $0.worst > 16 }.count)
    let text = ([summary] + lines).joined(separator: "\n")
    print(text)
    if let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
      try? text.write(
        to: folder.appendingPathComponent("bake-benchmark.txt"), atomically: true, encoding: .utf8)
    }
  }
}
