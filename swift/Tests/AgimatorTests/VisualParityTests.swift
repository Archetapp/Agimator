#if canImport(UIKit)
  import Agimator
  import UIKit
  import XCTest

  /// Cross-runtime visual parity (fixtures/visual): every case rendered by `BBAComponentView` alone on a clear background
  /// at the suite's scale, against the web runtime's golden, with `tools/bba/visual.ts` `compareImages` and `PARITY`.
  /// Renders go to `AGIMATOR_VISUAL_OUT` (default `<root>/build/visual-ios`) for inspection.
  @MainActor
  final class VisualParityTests: XCTestCase {
    struct Diff {
      var sameSize: Bool
      var differing: Double
      var mean: Double
      var max: Double
      var coverage: Double
    }

    /// Premultiplied 8-bit RGBA pixels in sRGB.
    struct Pixels {
      let width: Int
      let height: Int
      let data: [UInt8]
    }

    static func pixels(_ image: CGImage) -> Pixels {
      let width = image.width
      let height = image.height
      var data = [UInt8](repeating: 0, count: width * height * 4)
      let space = CGColorSpace(name: CGColorSpace.sRGB)!
      data.withUnsafeMutableBytes { raw in
        let context = CGContext(
          data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
          space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      }
      return Pixels(width: width, height: height, data: data)
    }

    /// `compareImages` from tools/bba/visual.ts, on premultiplied pixels.
    static func compare(_ a: Pixels, _ b: Pixels, threshold: Double = 24) -> Diff {
      let width = Swift.max(a.width, b.width)
      let height = Swift.max(a.height, b.height)
      var differing = 0
      var total = 0.0
      var largest = 0.0
      var union = 0
      var intersection = 0
      func pixel(_ image: Pixels, _ x: Int, _ y: Int) -> [Double] {
        guard x < image.width, y < image.height else { return [0, 0, 0, 0] }
        let o = (y * image.width + x) * 4
        return (0..<4).map { Double(image.data[o + $0]) }
      }
      for y in 0..<height {
        for x in 0..<width {
          let p = pixel(a, x, y)
          let q = pixel(b, x, y)
          let diff = (0..<4).map { abs(p[$0] - q[$0]) }.max()!
          total += diff
          largest = Swift.max(largest, diff)
          let inA = p[3] >= 128
          let inB = q[3] >= 128
          if inA || inB { union += 1 }
          if inA && inB { intersection += 1 }
          if diff > threshold { differing += 1 }
        }
      }
      let count = Double(Swift.max(1, width * height))
      return Diff(
        sameSize: a.width == b.width && a.height == b.height, differing: Double(differing) / count,
        mean: total / count, max: largest, coverage: union == 0 ? 1 : Double(intersection) / Double(union))
    }

    func testEveryVisualCaseMatchesTheWebGolden() throws {
      let root = ConformanceTests.root
      let suiteURL = root.appendingPathComponent("fixtures/visual/cases.json")
      let suite = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: suiteURL)) as? [String: Any])
      let scale = (suite["scale"] as? NSNumber)?.doubleValue ?? 2
      let colors = (suite["colors"] as? [String: [NSNumber]] ?? [:]).mapValues { $0.map(\.doubleValue) }
      let cases = try XCTUnwrap(suite["cases"] as? [[String: Any]])
      XCTAssertGreaterThanOrEqual(cases.count, 8)
      let env = ProcessInfo.processInfo.environment
      let out = URL(fileURLWithPath: env["AGIMATOR_VISUAL_OUT"] ?? root.appendingPathComponent("build/visual-ios").path)
      try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
      var report: [String] = []
      for item in cases {
        let name = try XCTUnwrap(item["name"] as? String)
        let docPath = try XCTUnwrap(item["doc"] as? String)
        let document = try BBADocument(json: String(contentsOf: root.appendingPathComponent(docPath), encoding: .utf8))
        var props: [String: BBAPropValue] = [:]
        for (key, value) in item["props"] as? [String: Any] ?? [:] {
          if let flag = value as? Bool, CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID() {
            props[key] = .bool(flag)
          } else if let number = value as? NSNumber {
            props[key] = .number(number.doubleValue)
          } else if let text = value as? String {
            props[key] = .text(text)
          }
        }
        let view = try BBAComponentView(
          document: document, props: props,
          resolveColor: { token in
            let c = colors[token] ?? [1, 0, 1, 1]
            return (c[0], c[1], c[2], c[3])
          },
          reduceMotion: true)
        if item["direction"] as? String == "rtl" { view.preferredLayoutDirection = .rightToLeft }
        let size = view.sizeThatFits(CGSize(width: 10_000, height: 10_000))
        view.frame = CGRect(origin: .zero, size: size)
        view.backgroundColor = .clear
        view.layoutIfNeeded()
        if let state = item["state"] as? String { view.showState(state) }
        if let timeline = item["timeline"] as? String {
          let params = (item["params"] as? [String: NSNumber] ?? [:]).mapValues(\.doubleValue)
          try view.showTimelineFrame(timeline, frame: (item["frame"] as? NSNumber)?.doubleValue ?? 0, params: params)
        }
        view.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
          view.layer.render(in: context.cgContext)
        }
        let png = try XCTUnwrap(image.pngData())
        try png.write(to: out.appendingPathComponent("\(name).png"))
        let golden = root.appendingPathComponent("fixtures/visual/web/\(name).png")
        let web = try XCTUnwrap(UIImage(contentsOfFile: golden.path)?.cgImage, "missing golden \(golden.path)")
        let diff = Self.compare(Self.pixels(try XCTUnwrap(image.cgImage)), Self.pixels(web))
        let line = String(
          format: "%@: differing %.4f coverage %.4f mean %.3f max %.0f size %@", name, diff.differing, diff.coverage,
          diff.mean, diff.max, diff.sameSize ? "same" : "DIFFERENT")
        report.append(line)
        XCTAssertTrue(diff.sameSize, "\(name): size \(image.size) × \(scale) vs \(web.width)×\(web.height)")
        XCTAssertLessThanOrEqual(diff.differing, 0.03, line)
        XCTAssertGreaterThanOrEqual(diff.coverage, 0.97, line)
        XCTAssertLessThanOrEqual(diff.mean, 6, line)
      }
      print("VISUAL PARITY\n" + report.joined(separator: "\n"))
      try? report.joined(separator: "\n").write(to: out.appendingPathComponent("report.txt"), atomically: true, encoding: .utf8)
    }
  }
#endif

#if canImport(UIKit)
  import Agimator
  import UIKit
  import XCTest

  /// The goo layer on a live view (#20): it draws while `blendRadius` > 0, hides the blended children, and gives
  /// them back when the radius returns to 0; a timeline that animates `blendRadius` bakes path keyframes.
  @MainActor
  final class GooViewTests: XCTestCase {
    private func lab(reduceMotion: Bool = true) throws -> BBAComponentView {
      let url = ConformanceTests.root.appendingPathComponent("fixtures/visual/docs/gooLab.bba.json")
      let view = try BBAComponentView(
        document: BBADocument(json: String(contentsOf: url, encoding: .utf8)),
        resolveColor: { _ in (0.1, 0.1, 0.1, 1) }, reduceMotion: reduceMotion)
      view.frame = CGRect(origin: .zero, size: view.sizeThatFits(CGSize(width: 1000, height: 1000)))
      view.layoutIfNeeded()
      return view
    }

    private func gooLayer(_ view: BBAComponentView, _ container: String) throws -> CAShapeLayer {
      let layer = try XCTUnwrap(view.view(forPart: container)?.layer.sublayers?.first { ($0 as? CAShapeLayer)?.fillRule == .evenOdd })
      return try XCTUnwrap(layer as? CAShapeLayer)
    }

    func testGooDrawsWhileBlendingAndHandsChildrenBack() throws {
      let view = try lab()
      let goo = try gooLayer(view, "island")
      XCTAssertFalse(try XCTUnwrap(goo.path).isEmpty)
      XCTAssertEqual(view.view(forPart: "pill")?.layer.isHidden, true)
      XCTAssertEqual(view.view(forPart: "drop")?.layer.isHidden, true)
      view.showState("hard")
      XCTAssertTrue(goo.path?.isEmpty ?? true, "blendRadius 0 draws no goo")
      XCTAssertEqual(view.view(forPart: "pill")?.layer.isHidden, false)
      XCTAssertEqual(view.view(forPart: "drop")?.layer.isHidden, false)
      view.showState("merged")
      let merged = try XCTUnwrap(goo.path).boundingBoxOfPath
      view.showState("apart")
      let apart = try XCTUnwrap(goo.path).boundingBoxOfPath
      XCTAssertGreaterThan(apart.width, merged.width, "the drop moved back out")
    }

    func testABlendRadiusTimelineBakesGooPathKeyframes() throws {
      let view = try lab(reduceMotion: false)
      try view.play("squeeze")
      let goo = try gooLayer(view, "island")
      let keys = goo.animationKeys() ?? []
      XCTAssertTrue(keys.contains { $0.hasSuffix("path") }, "keys: \(keys)")
      view.stopTimeline()
    }
  }
#endif
