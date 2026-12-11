import Agimator
import Foundation
import XCTest

/// The component contract, ported from `web/test/components.test.ts`: each
/// case's state, frames and looks within 1e-4 with the stub text engine,
/// and each transition's sampled looks.
final class ComponentConformanceTests: XCTestCase {
  static let root = ConformanceTests.root
  static let tolerance = 1e-4

  /// The stub text engine conformance files use (spec/components.md §8).
  static func stubMeasurer(perChar: Double, lineHeight: Double) -> BBATextMeasurer {
    { text, _, maxWidth, hugLines in
      let width = Double(text.count) * perChar
      if width <= maxWidth || maxWidth <= 0 { return (width, lineHeight) }
      let lineWidth = hugLines && perChar > 0 ? (maxWidth / perChar).rounded(.down) * perChar : maxWidth
      return (lineWidth, (width / maxWidth).rounded(.up) * lineHeight)
    }
  }

  /// JSONSerialization numbers and bools are both NSNumber; this tells them apart.
  static func propValue(_ value: Any) -> BBAPropValue? {
    if let number = value as? NSNumber {
      if CFGetTypeID(number) == CFBooleanGetTypeID() { return .bool(number.boolValue) }
      return .number(number.doubleValue)
    }
    if let text = value as? String { return .text(text) }
    if let items = value as? [String] { return .list(items) }
    return nil
  }

  static func split(_ settings: [String: Any]) -> (
    props: [String: BBAPropValue], inputs: [String: Bool]
  ) {
    var props: [String: BBAPropValue] = [:]
    var inputs: [String: Bool] = [:]
    for (name, value) in settings {
      if BBAComponent.inputs.contains(name) {
        inputs[name] = (value as? NSNumber)?.boolValue ?? false
      } else if let prop = propValue(value) {
        props[name] = prop
      }
    }
    return (props, inputs)
  }

  private func close(_ actual: BBALookValue?, _ expected: Any, _ where_: String) {
    if let text = expected as? String {
      XCTAssertEqual(actual?.text, text, where_)
    } else if let numbers = expected as? [Double] {
      let got = actual?.vector ?? []
      XCTAssertEqual(got.count, numbers.count, "\(where_): part count")
      for (index, (value, want)) in zip(got, numbers).enumerated() {
        XCTAssertEqual(value, want, accuracy: Self.tolerance, "\(where_)[\(index)]")
      }
    } else if let number = (expected as? NSNumber)?.doubleValue {
      XCTAssertEqual(actual?.number ?? .nan, number, accuracy: Self.tolerance, where_)
    } else {
      XCTFail("\(where_): unexpected expected value \(expected)")
    }
  }

  private func closeLooks(_ actual: [String: BBALook], _ expected: [String: Any], _ where_: String)
  {
    for (part, look) in expected {
      for (field, value) in look as? [String: Any] ?? [:] {
        close(actual[part]?[field], value, "\(where_) \(part).\(field)")
      }
    }
  }

  func testEveryComponentFixtureMatches() throws {
    let folder = Self.root.appendingPathComponent("fixtures/components")
    let files = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter {
      $0.hasSuffix(".bba.json")
    }.sorted()
    XCTAssertGreaterThanOrEqual(files.count, 2, "component fixtures not found at \(folder.path)")
    for file in files { try checkFixture(folder.appendingPathComponent(file)) }
  }

  func testEveryAppComponentMatches() throws {
    let folder = Self.root.appendingPathComponent("fixtures/app-components")
    let files = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter {
      $0.hasSuffix(".expected.json")
    }.sorted()
    XCTAssertGreaterThanOrEqual(files.count, 1, "app component fixtures not found at \(folder.path)")
    for file in files {
      let source = Self.root.appendingPathComponent("components")
        .appendingPathComponent(file.replacingOccurrences(of: ".expected.json", with: ".bba.json"))
      try checkFixture(source, expected: folder.appendingPathComponent(file))
    }
  }

  private func checkFixture(_ url: URL, expected expectedFile: URL? = nil) throws {
    let name = url.lastPathComponent
    let document = try BBADocument(json: String(contentsOf: url, encoding: .utf8))
    let component = try XCTUnwrap(document.component, "\(name) has no component")
    let expectedURL = expectedFile ?? URL(
      fileURLWithPath: url.path.replacingOccurrences(of: ".bba.json", with: ".expected.json"))
    let expected = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: expectedURL)) as? [String: Any])
    let tokens = expected["tokens"] as? [String: [Double]] ?? [:]
    let resolveColor: BBAColorResolver = { token in
      let parts = tokens[token] ?? [1, 0, 1, 1]
      return (parts[0], parts[1], parts[2], parts[3])
    }
    let fixtureTheme: BBATheme? = {
      let radii = expected["radii"] as? [String: Double] ?? [:]
      let spacing = expected["spacing"] as? [String: Double] ?? [:]
      var shadows: [String: BBATheme.ShadowToken] = [:]
      for (key, value) in expected["shadows"] as? [String: [String: Any]] ?? [:] {
        if let color = value["color"] as? String {
          shadows[key] = BBATheme.ShadowToken(
            color: color,
            opacity: (value["opacity"] as? NSNumber)?.doubleValue ?? 0,
            radius: (value["radius"] as? NSNumber)?.doubleValue ?? 0,
            offsetX: (value["offsetX"] as? NSNumber)?.doubleValue ?? 0,
            offsetY: (value["offsetY"] as? NSNumber)?.doubleValue ?? 0)
        }
      }
      var motion: [String: BBATheme.MotionToken] = [:]
      for (key, value) in expected["motion"] as? [String: [String: Any]] ?? [:] {
        if let easing = value["easing"] as? String {
          motion[key] = BBATheme.MotionToken(
            duration: (value["duration"] as? NSNumber)?.doubleValue ?? 0, easing: easing)
        }
      }
      if radii.isEmpty && spacing.isEmpty && shadows.isEmpty && motion.isEmpty { return nil }
      return BBATheme(
        name: "fixture", appearances: [.light], radii: radii, spacing: spacing, shadows: shadows,
        motion: motion)
    }()
    let stub = try XCTUnwrap(expected["measure"] as? [String: Double])
    let measure = Self.stubMeasurer(
      perChar: stub["perChar"] ?? 0, lineHeight: stub["lineHeight"] ?? 0)

    for (index, entry) in (expected["cases"] as? [[String: Any]] ?? []).enumerated() {
      let where_ = "\(name) case \(index)"
      let props = try component.resolveProps(
        Self.split(entry["props"] as? [String: Any] ?? [:]).props)
      let inputs = (entry["inputs"] as? [String: Bool]) ?? [:]
      let state = component.state(props: props, inputs: inputs)
      XCTAssertEqual(state, entry["state"] as? String, "\(where_): state")
      let size = try XCTUnwrap(entry["size"] as? [Double])
      let direction = BBALayoutDirection(rawValue: entry["direction"] as? String ?? "ltr") ?? .leftToRight
      let layout = try component.layout(
        props: props, proposed: (size[0], size[1]), theme: fixtureTheme, direction: direction,
        measure: measure)
      let measured = try XCTUnwrap(entry["measured"] as? [Double])
      XCTAssertEqual(layout.size.width, measured[0], accuracy: Self.tolerance, "\(where_): width")
      XCTAssertEqual(layout.size.height, measured[1], accuracy: Self.tolerance, "\(where_): height")
      for (part, frame) in entry["frames"] as? [String: [Double]] ?? [:] {
        let got = try XCTUnwrap(layout.frames[part], "\(where_): no frame for \(part)")
        for (value, want) in zip([got.x, got.y, got.width, got.height], frame) {
          XCTAssertEqual(value, want, accuracy: Self.tolerance, "\(where_): \(part) frame")
        }
      }
      let looks = try component.looks(
        props: props, state: state, resolveColor: resolveColor, theme: fixtureTheme)
      closeLooks(
        direction == .rightToLeft ? BBAMirror.looks(looks, component: component) : looks,
        entry["looks"] as? [String: Any] ?? [:], where_)
    }

    for (index, entry) in (expected["transitions"] as? [[String: Any]] ?? []).enumerated() {
      let where_ = "\(name) transition \(index)"
      let base = entry["props"] as? [String: Any] ?? [:]
      let before = Self.split(
        base.merging(entry["from"] as? [String: Any] ?? [:]) { _, new in new })
      let after = Self.split(base.merging(entry["to"] as? [String: Any] ?? [:]) { _, new in new })
      let fromProps = try component.resolveProps(before.props)
      let toProps = try component.resolveProps(after.props)
      let fromState = component.state(props: fromProps, inputs: before.inputs)
      let toState = component.state(props: toProps, inputs: after.inputs)
      XCTAssertEqual([fromState, toState], entry["states"] as? [String], "\(where_): states")
      let transition = component.transition(
        from: fromState, to: toState, fps: document.fps, theme: fixtureTheme)
      XCTAssertEqual(
        transition?.frames ?? 0, (entry["frames"] as? Double) ?? 0, accuracy: Self.tolerance,
        "\(where_): frames")
      let fromLooks = try component.looks(
        props: fromProps, state: fromState, resolveColor: resolveColor, theme: fixtureTheme)
      let toLooks = try component.looks(
        props: toProps, state: toState, resolveColor: resolveColor, theme: fixtureTheme)
      for sample in entry["samples"] as? [[String: Any]] ?? [] {
        let frame = (sample["frame"] as? Double) ?? 0
        let looks =
          transition.map {
            BBAComponent.sample($0, from: fromLooks, to: toLooks, frame: frame, fps: document.fps)
          } ?? toLooks
        closeLooks(looks, sample["looks"] as? [String: Any] ?? [:], "\(where_) @\(frame)")
      }
    }
    try checkTimelines(
      component, fps: document.fps, expected["timelines"] as? [[String: Any]] ?? [], name)
  }

  private func checkTimelines(
    _ component: BBAComponent, fps: Double, _ entries: [[String: Any]], _ name: String
  ) throws {
    for (index, entry) in entries.enumerated() {
      let where_ = "\(name) timeline \(index)"
      let props = try component.resolveProps(
        Self.split(entry["props"] as? [String: Any] ?? [:]).props)
      let params = (entry["params"] as? [String: Double]) ?? [:]
      let size = (entry["size"] as? [Double]) ?? [0, 0]
      let timeline = try component.prepareTimeline(
        try XCTUnwrap(entry["timeline"] as? String), props: props, fps: fps, params: params,
        size: (size[0], size[1]))
      XCTAssertEqual(
        timeline.duration, (entry["duration"] as? Double) ?? 0, accuracy: Self.tolerance,
        "\(where_): duration")
      for sample in entry["samples"] as? [[String: Any]] ?? [] {
        let frame = (sample["frame"] as? Double) ?? 0
        let values = timeline.sample(atFrame: frame)
        for (part, fields) in sample["values"] as? [String: [String: Double]] ?? [:] {
          for (field, want) in fields {
            XCTAssertEqual(
              values[part]?[field] ?? .nan, want, accuracy: Self.tolerance,
              "\(where_) @\(frame) \(part).\(field)")
          }
        }
      }
      let cues = timeline.cues(after: -1, through: timeline.duration)
      let expected = entry["cues"] as? [[String: Any]] ?? []
      XCTAssertEqual(cues.map(\.emit), expected.compactMap { $0["emit"] as? String }, "\(where_): cues")
      for (cue, want) in zip(cues, expected) {
        XCTAssertEqual(cue.frame, (want["frame"] as? Double) ?? .nan, accuracy: Self.tolerance)
        XCTAssertEqual(cue.value, want["value"] as? Double, "\(where_): cue value")
      }
    }
  }

  func testTheDepthButtonLoadsAndPresses() throws {
    let url = Self.root.appendingPathComponent("components/depthButton.bba.json")
    let themeURL = Self.root.appendingPathComponent("theme/agimator.theme.json")
    let theme = try BBATheme(json: String(contentsOf: themeURL, encoding: .utf8))
    let component = try XCTUnwrap(
      try BBADocument(json: String(contentsOf: url, encoding: .utf8)).component)
    let props = try component.resolveProps(["title": .text("UNLOCK NOW")])
    let layout = try component.layout(props: props, proposed: (343, 800), theme: theme) { text, _, _, _ in
      (Double(text.count) * 10, 22)
    }
    XCTAssertEqual(layout.size.width, 343)
    XCTAssertEqual(layout.size.height, 54)
    XCTAssertEqual(layout.frames["face"], BBAPartFrame(x: 0, y: 0, width: 343, height: 48))
    XCTAssertEqual(component.state(props: props, inputs: ["pressed": true]), "pressed")
    let grey: BBAColorResolver = { _ in (0.5, 0.5, 0.5, 1) }
    let pressed = try component.looks(props: props, state: "pressed", resolveColor: grey, theme: theme)
    XCTAssertEqual(pressed["face"]?["extrude"]?.number, 0)
    XCTAssertEqual(pressed["face"]?["extrudeRest"]?.number, 6)
    XCTAssertEqual(
      component.transition(from: "idle", to: "pressed", fps: 60, theme: theme)?.frames ?? 0, 6, accuracy: 1e-9)
    XCTAssertNil(component.transition(from: "idle", to: "disabled", fps: 60, theme: theme))
    let disabled = try component.resolveProps(["enabled": .bool(false)])
    XCTAssertTrue(component.isDisabled(props: disabled))
    XCTAssertEqual(component.accessibility.focusRing?.part, "face")
    XCTAssertThrowsError(try component.resolveProps(["role": .text("tertiary")]))
  }

  func testAnExtrudedRectIsASolidThatTilts() {
    func solid(_ extrude: Double, _ tiltX: Double, _ tiltY: Double) -> BBASolidGeometry {
      BBASolidGeometry(
        width: 343, height: 48, corners: [14, 14, 14, 14], anchorX: 0.5, anchorY: 0.5,
        extrude: extrude, extrudeRest: 6, tiltX: tiltX, tiltY: tiltY)
    }
    func bounds(_ geometry: BBASolidGeometry) -> [Double] {
      let xs = geometry.outline.map(\.x), ys = geometry.outline.map(\.y)
      return [xs.min()!, ys.min()!, xs.max()!, ys.max()!]
    }
    let rest = solid(6, 0, 0)
    for (value, expected) in zip([rest.a, rest.b, rest.c, rest.d, rest.tx, rest.ty], [1.0, 0, 0, 1, 0, 0]) {
      XCTAssertEqual(value, expected, accuracy: 1e-9)
    }
    for (value, expected) in zip(bounds(rest), [-171.5, -24, 171.5, 30]) {
      XCTAssertEqual(value, expected, accuracy: 1e-9)
    }
    XCTAssertEqual(solid(0, 0, 0).ty, 6, accuracy: 1e-9)
    let headOn = solid(6, -Double.pi / 6, 0)
    XCTAssertEqual(bounds(headOn)[3], 24 / cos(Double.pi / 6), accuracy: 1e-9)
    let turned = solid(6, 0, Double.pi / 6)
    XCTAssertEqual(turned.a, cos(Double.pi / 6), accuracy: 1e-9)
    XCTAssertEqual(turned.b, 0.25, accuracy: 1e-9)
    XCTAssertLessThan(bounds(turned)[0], -171.5 * cos(Double.pi / 6) - 1)
    XCTAssertTrue(rest.facing && turned.facing)
    XCTAssertFalse(solid(6, 0, Double.pi).facing)
    let spun = solid(6, 0, 2 * Double.pi)
    for (value, expected) in zip([spun.a, spun.b, spun.c, spun.d, spun.tx, spun.ty], [rest.a, rest.b, rest.c, rest.d, rest.tx, rest.ty]) {
      XCTAssertEqual(value, expected, accuracy: 1e-9)
    }
  }
}
