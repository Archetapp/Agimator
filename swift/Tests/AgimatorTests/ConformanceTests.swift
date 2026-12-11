import Agimator
import Foundation
import XCTest

/// The cross-platform contract, ported from `web/test/conformance.test.ts`:
/// every fixture's samples within 1e-4 and its cues in exactly the listed order.
final class ConformanceTests: XCTestCase {
  /// The repository root; `AGIMATOR_ROOT` overrides it (the iOS Simulator can't read ~/Documents, so tests run from a copy).
  static let root: URL = {
    if let override = ProcessInfo.processInfo.environment["AGIMATOR_ROOT"], !override.isEmpty {
      return URL(fileURLWithPath: override)
    }
    return URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
  }()
  static let tolerance = 1e-4

  func testEveryFixtureMatchesItsExpectedValues() throws {
    let folder = Self.root.appendingPathComponent("fixtures")
    let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
      .filter { $0.hasSuffix(".bba.json") }
      .sorted()
    XCTAssertGreaterThanOrEqual(files.count, 10, "fixtures folder not found at \(folder.path)")
    for file in files {
      try checkFixture(folder.appendingPathComponent(file))
    }
  }

  private func checkShape(_ shape: BBAShape, _ expected: [String: Any], _ where_: String) throws {
    XCTAssertEqual(shape.isEllipse, (expected["type"] as? String) == "ellipse", where_)
    XCTAssertEqual(shape.width, try XCTUnwrap(expected["width"] as? Double), accuracy: Self.tolerance, "\(where_) width")
    XCTAssertEqual(shape.height, try XCTUnwrap(expected["height"] as? Double), accuracy: Self.tolerance, "\(where_) height")
    XCTAssertEqual(
      shape.cornerRadius, try XCTUnwrap(expected["cornerRadius"] as? Double), accuracy: Self.tolerance, "\(where_) cornerRadius")
    let fill = try XCTUnwrap(expected["fill"] as? [Double])
    XCTAssertEqual(shape.fill.count, fill.count, where_)
    for (got, want) in zip(shape.fill, fill) { XCTAssertEqual(got, want, accuracy: Self.tolerance, "\(where_) fill") }
    XCTAssertEqual(shape.isStrokes, (expected["type"] as? String) == "strokes", where_)
    if let widthScale = expected["widthScale"] as? Double {
      XCTAssertEqual(shape.widthScale, widthScale, accuracy: Self.tolerance, "\(where_) widthScale")
    }
  }

  private func checkScene(_ timeline: BBATimeline, want: [String: Any], name: String) throws {
    let nodes = want["nodes"] as? [[String: Any]] ?? []
    XCTAssertEqual(timeline.nodes.count, nodes.count, "\(name): node count")
    for (node, expected) in zip(timeline.nodes, nodes) {
      XCTAssertEqual(node.name, expected["name"] as? String)
      XCTAssertEqual(node.x, try XCTUnwrap(expected["x"] as? Double), accuracy: Self.tolerance, "\(name) \(node.name).x")
      XCTAssertEqual(node.y, try XCTUnwrap(expected["y"] as? Double), accuracy: Self.tolerance, "\(name) \(node.name).y")
      try checkShape(node.shape, try XCTUnwrap(expected["shape"] as? [String: Any]), "\(name) \(node.name)")
    }
    let particles = want["particles"] as? [[String: Any]] ?? []
    XCTAssertEqual(timeline.particles.count, particles.count, "\(name): particle count")
    for (particle, expected) in zip(timeline.particles, particles) {
      let where_ = "\(name) \(particle.emitter)[\(particle.index)]"
      XCTAssertEqual(particle.emitter, expected["emitter"] as? String)
      XCTAssertEqual(particle.index, expected["i"] as? Int)
      XCTAssertEqual(particle.start, try XCTUnwrap(expected["start"] as? Double), accuracy: Self.tolerance, "\(where_).start")
      XCTAssertEqual(particle.life, try XCTUnwrap(expected["life"] as? Double), accuracy: Self.tolerance, "\(where_).life")
      try checkShape(particle.shape, try XCTUnwrap(expected["shape"] as? [String: Any]), where_)
      for sample in try XCTUnwrap(expected["samples"] as? [[String: Any]]) {
        let frame = try XCTUnwrap(sample["frame"] as? Double)
        let values = try particle.values(atSeconds: frame / timeline.fps)
        guard let wanted = sample["values"] as? [String: Double] else {
          XCTAssertNil(values, "\(where_)@\(frame): should be hidden")
          continue
        }
        let got = try XCTUnwrap(values, "\(where_)@\(frame): should be alive")
        for (prop, value) in wanted {
          XCTAssertEqual(got[prop] ?? .nan, value, accuracy: Self.tolerance, "\(where_)@\(frame).\(prop)")
        }
      }
    }
  }

  private func checkFixture(_ url: URL) throws {
    let name = url.lastPathComponent
    let doc = try BBADocument(json: String(contentsOf: url, encoding: .utf8))
    let expectedURL = url.deletingLastPathComponent()
      .appendingPathComponent(name.replacingOccurrences(of: ".bba.json", with: ".expected.json"))
    let expected = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: expectedURL)) as? [String: Any])
    let params = expected["params"] as? [String: Double] ?? [:]
    let tokens = (expected["tokens"] as? [String: [Double]]) ?? [:]
    let resolve: BBAColorResolver = { token in
      let parts = tokens[token] ?? [0, 0, 0, 0]
      return (parts[0], parts[1], parts[2], parts[3])
    }
    for (sequence, picks) in expected["sequences"] as? [String: [String]] ?? [:] {
      let seed = try doc.sequenceSeed(sequence, params: params)
      let names = try XCTUnwrap(doc.sequences[sequence]?.random)
      var previous: Int?
      var played: [String] = []
      for index in picks.indices {
        let pick = BBAStrokes.sequencePick(seed: seed, index: index, count: names.count, previous: previous)
        previous = pick
        played.append(names[pick])
      }
      XCTAssertEqual(played, picks, "\(name) \(sequence): pick order")
    }
    let timelines = try XCTUnwrap(expected["timelines"] as? [String: [String: Any]])
    XCTAssertEqual(Set(timelines.keys), Set(doc.timelines.keys), name)

    for (timelineName, want) in timelines {
      let timeline = try doc.timeline(timelineName, params: params, resolveColor: resolve)
      for sample in try XCTUnwrap(want["samples"] as? [[String: Any]]) {
        let frame = try XCTUnwrap(sample["frame"] as? Double)
        let values = timeline.sample(atFrame: frame)
        for (key, value) in try XCTUnwrap(sample["values"] as? [String: Any]) {
          let dot = try XCTUnwrap(key.firstIndex(of: "."))
          let target = String(key[..<dot])
          let prop = String(key[key.index(after: dot)...])
          let where_ = "\(name) \(timelineName)@\(frame) \(key)"
          let actual = try XCTUnwrap(values[target]?[prop], "\(where_): missing")
          if let strokes = value as? [[Double]] {
            guard case .strokes(let got) = actual else {
              XCTFail("\(where_): expected strokes")
              continue
            }
            XCTAssertEqual(got.count, strokes.count, where_)
            for (gotStroke, wantStroke) in zip(got, strokes) {
              XCTAssertEqual(gotStroke.count, wantStroke.count, where_)
              for (a, b) in zip(gotStroke, wantStroke) { XCTAssertEqual(a, b, accuracy: Self.tolerance, where_) }
            }
            continue
          }
          let wanted = try (value as? [Double]) ?? [XCTUnwrap(value as? Double)]
          XCTAssertEqual(actual.components.count, wanted.count, where_)
          for (got, want) in zip(actual.components, wanted) {
            XCTAssertEqual(got, want, accuracy: Self.tolerance, where_)
          }
        }
      }

      let cues = timeline.cues(after: -1, through: timeline.duration)
      let wantedCues = try XCTUnwrap(want["cues"] as? [[Any]])
      XCTAssertEqual(
        cues.map(\.emit), wantedCues.map { $0[1] as? String ?? "" },
        "\(name) \(timelineName): cue order")
      for (cue, wanted) in zip(cues, wantedCues) {
        XCTAssertEqual(
          cue.frame, wanted[0] as? Double ?? .nan, accuracy: Self.tolerance,
          "\(name) cue \(cue.emit)")
        if wanted.count > 2 {
          XCTAssertEqual(
            cue.value ?? .nan, wanted[2] as? Double ?? .nan, accuracy: Self.tolerance,
            "\(name) cue \(cue.emit)")
        } else {
          XCTAssertNil(cue.value, "\(name) cue \(cue.emit)")
        }
      }

      try checkScene(timeline, want: want, name: "\(name) \(timelineName)")

      var stepped: [String] = []
      var frame = -1.0
      while frame < timeline.duration {
        stepped += timeline.cues(after: frame, through: min(frame + 1, timeline.duration)).map(
          \.emit)
        frame += 1
      }
      XCTAssertEqual(
        stepped, cues.map(\.emit), "\(name) \(timelineName): stepping fires the same cues")
    }
  }
}
