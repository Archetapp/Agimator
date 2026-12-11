@testable import Agimator
import Foundation
import ImageIO
import XCTest

#if canImport(SceneKit)
  import SceneKit
#endif
#if canImport(UniformTypeIdentifiers)
  import UniformTypeIdentifiers
#endif

/// RFC-11 color science (#21), ported from `web/test/color-science.test.ts` and `web/test/scene3d-tonemap.test.ts`:
/// every entry of `fixtures/color/color.expected.json`, validation of `colorSpace` / `hueMode` / `toneMapping`,
/// perceptual component transitions, and the toneLab scene rendered by SceneKit.
final class ColorScienceTests: XCTestCase {
  static let root = ConformanceTests.root

  private func close(_ actual: [Double], _ expected: [Double], _ tolerance: Double, _ label: String) {
    XCTAssertEqual(actual.count, expected.count, "\(label): count")
    for (index, (value, want)) in zip(actual, expected).enumerated() {
      XCTAssertEqual(value, want, accuracy: tolerance, "\(label)[\(index)]")
    }
  }

  private static func numbers(_ value: Any?) -> [Double] {
    (value as? [Any] ?? []).compactMap { ($0 as? NSNumber)?.doubleValue }
  }

  // MARK: - fixtures/color/color.expected.json

  func testEveryColorFixtureEntryMatches() throws {
    let url = Self.root.appendingPathComponent("fixtures/color/color.expected.json")
    let fixture = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let conversions = fixture["conversions"] as? [[String: Any]] ?? []
    let mixes = fixture["mixes"] as? [[String: Any]] ?? []
    let toneMapping = fixture["toneMapping"] as? [[String: Any]] ?? []
    let tonescale = fixture["tonescale"] as? [[String: Any]] ?? []
    let dither = fixture["dither"] as? [[String: Any]] ?? []
    XCTAssertGreaterThanOrEqual(conversions.count, 9)
    XCTAssertGreaterThanOrEqual(mixes.count, 13)
    XCTAssertGreaterThanOrEqual(toneMapping.count, 11)
    XCTAssertGreaterThanOrEqual(tonescale.count, 5)
    XCTAssertGreaterThanOrEqual(dither.count, 3)
    var checked = 0

    for item in conversions {
      let srgb = Self.numbers(item["srgb"])
      let label = "conversion \(srgb)"
      close(srgb.map(BBAColorMath.srgbToLinear), Self.numbers(item["linear"]), 1e-4, "\(label) linear")
      let lab = BBAColorMath.srgbToOklab(srgb[0], srgb[1], srgb[2])
      close(lab, Self.numbers(item["oklab"]), 1e-4, "\(label) oklab")
      close(BBAColorMath.oklabToOklch(lab[0], lab[1], lab[2]), Self.numbers(item["oklch"]), 1e-4, "\(label) oklch")
      checked += 1
    }
    for item in mixes {
      let space = try XCTUnwrap(BBAColorSpace(rawValue: item["space"] as? String ?? ""), "\(item)")
      let hueMode = (item["hueMode"] as? String).flatMap(BBAHueMode.init(rawValue:)) ?? .shorter
      let result = BBAColorMath.mixColor(
        Self.numbers(item["from"]), Self.numbers(item["to"]), (item["t"] as? NSNumber)?.doubleValue ?? 0,
        space: space, hueMode: hueMode)
      close(result, Self.numbers(item["result"]), 1e-4, "mix \(item)")
      checked += 1
    }
    for item in toneMapping {
      let rgb = Self.numbers(item["rgb"])
      let headroom = (item["headroom"] as? NSNumber)?.doubleValue ?? 1
      for mapping in BBAToneMapping.allCases {
        close(
          BBAToneMath.toneMap(mapping, rgb[0], rgb[1], rgb[2], headroom: headroom),
          Self.numbers(item[mapping.rawValue]), 1e-4, "\(mapping) \(rgb) @\(headroom)")
        checked += 1
      }
    }
    for item in tonescale {
      let x = (item["x"] as? NSNumber)?.doubleValue ?? 0
      let headroom = (item["headroom"] as? NSNumber)?.doubleValue ?? 1
      XCTAssertEqual(
        BBAToneMath.aces2Tonescale(x, headroom: headroom), (item["value"] as? NSNumber)?.doubleValue ?? .nan,
        accuracy: 1e-4, "tonescale \(x) @\(headroom)")
      checked += 1
    }
    for item in dither {
      let x = (item["x"] as? NSNumber)?.doubleValue ?? 0
      let y = (item["y"] as? NSNumber)?.doubleValue ?? 0
      XCTAssertEqual(
        BBAToneMath.ditherOffset(x, y), (item["value"] as? NSNumber)?.doubleValue ?? .nan, accuracy: 1e-6,
        "dither \(x),\(y)")
      checked += 1
    }
    XCTAssertEqual(
      checked, conversions.count + mixes.count + toneMapping.count * 4 + tonescale.count + dither.count)
  }

  func testOklabMatchesReferenceAndRoundTrips() {
    close(BBAColorMath.srgbToOklab(1, 0, 0), [0.627955, 0.224863, 0.125846], 1e-5, "red")
    close(BBAColorMath.srgbToOklab(0, 1, 0), [0.86644, -0.233888, 0.179498], 1e-5, "green")
    close(BBAColorMath.srgbToOklab(0, 0, 1), [0.452014, -0.032457, -0.311528], 1e-5, "blue")
    for r in stride(from: 0.0, through: 1, by: 0.25) {
      for g in stride(from: 0.0, through: 1, by: 0.25) {
        for b in stride(from: 0.0, through: 1, by: 0.25) {
          let lab = BBAColorMath.srgbToOklab(r, g, b)
          close(BBAColorMath.oklabToSrgb(lab[0], lab[1], lab[2]), [r, g, b], 5e-6, "\(r),\(g),\(b)")
        }
      }
    }
    for value in [-0.5, 0, 0.02, 0.04045, 0.5, 1, 1.3] {
      XCTAssertEqual(BBAColorMath.linearToSrgb(BBAColorMath.srgbToLinear(value)), value, accuracy: 1e-7)
    }
  }

  func testPerceptualFadesKeepLightnessAndEndpointsAndUnchangedColors() {
    let blue = [0.1, 0.25, 0.95, 1.0]
    let yellow = [0.98, 0.85, 0.1, 1.0]
    let lightness = { (c: [Double]) in BBAColorMath.srgbToOklab(c[0], c[1], c[2])[0] }
    let expected = (lightness(blue) + lightness(yellow)) / 2
    XCTAssertEqual(lightness(BBAColorMath.mixColor(blue, yellow, 0.5, space: .oklab)), expected, accuracy: 0.01)
    XCTAssertEqual(lightness(BBAColorMath.mixColor(blue, yellow, 0.5, space: .oklch)), expected, accuracy: 0.01)
    XCTAssertGreaterThan(abs(lightness(BBAColorMath.mixColor(blue, yellow, 0.5)) - expected), 0.02, "srgb goes muddy")
    for space in BBAColorSpace.allCases {
      XCTAssertEqual(BBAColorMath.mixColor(blue, yellow, 0, space: space), blue, "\(space) t=0")
      XCTAssertEqual(BBAColorMath.mixColor(blue, blue, 0.37, space: space), blue, "\(space) unchanged")
    }
    XCTAssertEqual(BBAColorMath.mixColor(blue, yellow, 1, space: .oklch), yellow)
  }

  // MARK: - Validation

  static func issue(path: String, message: String) -> String { "\(path): \(message)" }

  /// Load issues as `path: message`.
  private func loadIssues(_ json: String) -> [String] {
    do {
      _ = try BBADocument(json: json)
      return []
    } catch let error as BBALoadError {
      return error.issues.map(\.description)
    } catch {
      return ["unexpected: \(error)"]
    }
  }

  func testTrackColorSpaceAndHueModeAreValidated() throws {
    func doc(_ track: String) -> String {
      #"{"bba":0,"name":"t","fps":60,"targets":{"box":{}},"timelines":{"main":{"duration":10,"tracks":["#
        + track + "]}}}"
    }
    let color = ##"{"target":"box","prop":"backgroundColor","colorSpace":"oklch","hueMode":"longer","keys":[[0,"token:brand.red"],[10,"token:brand.blue"]]}"##
    XCTAssertEqual(loadIssues(doc(color)), [])
    XCTAssertEqual(loadIssues(doc(color)), [])

    let badSpace = color.replacingOccurrences(of: #""oklch""#, with: #""hsl""#)
    XCTAssertEqual(
      loadIssues(doc(badSpace)).first,
      Self.issue(
        path: "timelines.main.tracks[0].colorSpace", message: #"Must be one of "srgb", "linearSrgb", "oklab", "oklch""#))
    let badHue = color.replacingOccurrences(of: #""longer""#, with: #""widdershins""#)
    XCTAssertEqual(
      loadIssues(doc(badHue)).first,
      Self.issue(path: "timelines.main.tracks[0].hueMode", message: #"Must be "shorter" or "longer""#))

    let hueWithoutOklch = color.replacingOccurrences(of: #""oklch""#, with: #""oklab""#)
    XCTAssertEqual(
      loadIssues(doc(hueWithoutOklch)),
      [Self.issue(path: "timelines.main.tracks[0].hueMode", message: #"hueMode only applies to colorSpace "oklch""#)])
    let number = #"{"target":"box","prop":"opacity","colorSpace":"oklab","keys":[[0,0],[10,1]]}"#
    XCTAssertEqual(
      loadIssues(doc(number)),
      [
        Self.issue(
          path: "timelines.main.tracks[0].colorSpace",
          message: #"Only color tracks mix in a color space; "opacity" isn't a color"#)
      ])
  }

  func testColorTracksSampleInTheirColorSpace() throws {
    let json = ##"""
      {"bba":0,"name":"t","fps":60,"targets":{"a":{},"b":{}},"timelines":{"main":{"duration":20,"tracks":[
        {"target":"a","prop":"backgroundColor","keys":[[0,"token:brand.blue"],[20,"token:brand.yellow"]]},
        {"target":"b","prop":"backgroundColor","colorSpace":"oklch","keys":[[0,"token:brand.blue"],[20,"token:brand.yellow"]]}]}}}
      """##
    let palette: [String: BBARGBA] = ["brand.blue": (0.1, 0.25, 0.95, 1), "brand.yellow": (0.98, 0.85, 0.1, 1)]
    let timeline = try BBADocument(json: json).timeline("main") { token in
      palette[String(token.dropFirst("token:".count))] ?? palette[token] ?? (0, 0, 0, 1)
    }
    let plain = try XCTUnwrap(timeline.tracks.first { $0.target == "a" })
    let lch = try XCTUnwrap(timeline.tracks.first { $0.target == "b" })
    XCTAssertNil(plain.colorSpace)
    XCTAssertEqual(lch.colorSpace, .oklch)
    let from = plain.value(atFrame: 0, fps: 60).components
    let to = plain.value(atFrame: 20, fps: 60).components
    close(lch.value(atFrame: 10, fps: 60).components, BBAColorMath.mixColor(from, to, 0.5, space: .oklch), 1e-12, "oklch")
    close(plain.value(atFrame: 10, fps: 60).components, BBAColorMath.mixColor(from, to, 0.5), 1e-12, "srgb")
  }

  func testComponentTransitionColorSpaceIsValidated() throws {
    let url = Self.root.appendingPathComponent("fixtures/components/colorFade.bba.json")
    let source = try String(contentsOf: url, encoding: .utf8)
    XCTAssertEqual(loadIssues(source), [])
    let badSpace = source.replacingOccurrences(of: #""colorSpace": "oklab""#, with: #""colorSpace": "lab""#)
    XCTAssertEqual(
      loadIssues(badSpace).map { String($0.prefix(while: { $0 != ":" })) }, ["component.transitions[2].colorSpace"], "\(loadIssues(badSpace))")
    let hueOnOklab = source.replacingOccurrences(
      of: #""colorSpace": "oklab" }"#, with: #""colorSpace": "oklab", "hueMode": "longer" }"#)
    XCTAssertEqual(
      loadIssues(hueOnOklab),
      [Self.issue(path: "component.transitions[2].hueMode", message: #"hueMode only applies to colorSpace "oklch""#)])
  }

  func testPerceptualBlendMixesColorsAndGradientStopsButKeepsUnchangedColors() {
    let blue: BBALookValue = .vector([0.1, 0.25, 0.95, 1])
    let yellow: BBALookValue = .vector([0.98, 0.85, 0.1, 1])
    let gradientA: [Double] = [0, 0, 0, 1, 1, 0, 0.1, 0.25, 0.95, 1, 1, 1, 1, 1, 1]
    let gradientB: [Double] = [0, 0, 0, 1, 1, 0, 0.98, 0.85, 0.1, 1, 1, 0, 0, 0, 1]
    let from: [String: BBALook] = [
      "card": ["fill": blue, "stroke": blue, "opacity": .number(0), "gradient": .vector(gradientA)]
    ]
    let to: [String: BBALook] = [
      "card": ["fill": yellow, "stroke": blue, "opacity": .number(1), "gradient": .vector(gradientB)]
    ]
    let mix = BBAColorMix(colorSpace: .oklch, hueMode: .longer)
    let blended = BBAComponent.blend(from, to, progress: 0.25, colors: mix)["card"]!
    XCTAssertEqual(blended["fill"]?.vector, BBAColorMath.mixColor(blue.vector!, yellow.vector!, 0.25, space: .oklch, hueMode: .longer))
    XCTAssertEqual(blended["stroke"]?.vector, blue.vector, "an unchanged color stays put")
    XCTAssertEqual(blended["opacity"]?.number ?? .nan, 0.25, accuracy: 1e-12)
    let gradient = blended["gradient"]?.vector ?? []
    XCTAssertEqual(gradient.count, gradientA.count)
    XCTAssertEqual(
      Array(gradient[6...9]),
      BBAColorMath.mixColor(Array(gradientA[6...9]), Array(gradientB[6...9]), 0.25, space: .oklch, hueMode: .longer))
    XCTAssertEqual(
      Array(gradient[11...14]),
      BBAColorMath.mixColor(Array(gradientA[11...14]), Array(gradientB[11...14]), 0.25, space: .oklch, hueMode: .longer))
    let plain = BBAComponent.blend(from, to, progress: 0.25)["card"]!
    XCTAssertEqual(plain["fill"]?.vector?[0] ?? .nan, 0.1 + 0.88 * 0.25, accuracy: 1e-12, "no colorSpace keeps sRGB")
  }

  // MARK: - scene3d toneMapping

  private static func toneLabSource(_ fields: String?) throws -> String {
    let url = root.appendingPathComponent("fixtures/visual/docs/toneLab.bba.json")
    let source = try String(contentsOf: url, encoding: .utf8)
    guard let fields else { return source }
    return source.replacingOccurrences(of: #""scene3d": {"#, with: #""scene3d": {"# + fields + ",")
      .replacingOccurrences(of: #""name": "toneLab""#, with: #""name": "toneLabVariant""#)
  }

  func testScene3DToneMappingFieldsParseAndValidate() throws {
    let plain = try XCTUnwrap(BBADocument(json: Self.toneLabSource(nil)).scene3d)
    XCTAssertNil(plain.toneMapping)
    XCTAssertTrue(plain.dither, "dither is on unless the scene turns it off")
    XCTAssertEqual(plain.edrHeadroomMax, 1)
    let mapped = try XCTUnwrap(
      BBADocument(json: Self.toneLabSource(#""toneMapping": "agx", "dither": false, "edrHeadroomMax": 4"#)).scene3d)
    XCTAssertEqual(mapped.toneMapping, .agx)
    XCTAssertFalse(mapped.dither)
    XCTAssertEqual(mapped.edrHeadroomMax, 4)
    for mapping in BBAToneMapping.allCases {
      let raw = try XCTUnwrap(BBADocument(json: Self.toneLabSource(#""toneMapping": "\#(mapping.rawValue)""#)).scene3d)
      XCTAssertEqual(raw.toneMapping, mapping)
    }

    XCTAssertEqual(
      loadIssues(try Self.toneLabSource(#""toneMapping": "filmic""#)),
      [Self.issue(path: "scene3d.toneMapping", message: #"Must be "pbrNeutral", "agx", "aces2", "none""#)])
    XCTAssertEqual(
      loadIssues(try Self.toneLabSource(#""dither": 1"#)),
      ["scene3d.dither" + ": " + "Must be true or false"])
    for bad in ["0.5", "17", "\"2\""] {
      XCTAssertEqual(
        loadIssues(try Self.toneLabSource(#""edrHeadroomMax": \#(bad)"#)),
        ["scene3d.edrHeadroomMax" + ": " + "Must be a number from 1 to 16 (times SDR white)"], bad)
    }
  }

  #if canImport(SceneKit)
    /// Renders toneLab with SceneKit's offscreen `SCNRenderer` (macOS or the iOS Simulator) through the generated
    /// shading modifier, with each view transform. Renders go to `AGIMATOR_VISUAL_OUT` (default
    /// `<root>/build/visual-ios`) as `scene3d-<name>.png`. Cross-runtime pixel parity is the toneLab scenes in
    /// fixtures/scene3d/goldens (Scene3DRenderParityTests); this checks what the operators do to the brand colors.
    @MainActor
    func testToneLabRendersKeepTheBrandHueUnderPbrNeutral() throws {
      let cases: [(name: String, fields: String?)] = [
        ("default", nil),
        ("pbrNeutral", #""toneMapping": "pbrNeutral""#),
        ("agx", #""toneMapping": "agx""#),
        ("aces2", #""toneMapping": "aces2""#),
        ("none", #""toneMapping": "none""#),
        ("noDither", #""dither": false"#),
      ]
      let env = ProcessInfo.processInfo.environment
      let out = URL(fileURLWithPath: env["AGIMATOR_VISUAL_OUT"] ?? Self.root.appendingPathComponent("build/visual-ios").path)
      try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

      var renders: [String: Pixels] = [:]
      for item in cases {
        let document = try BBADocument(json: Self.toneLabSource(item.fields))
        let image = try XCTUnwrap(
          BBAScene3DSnapshotRenderer().snapshot(document: document, pixelSize: CGSize(width: 480, height: 300)),
          item.name)
        let cgImage = try XCTUnwrap(Self.cgImage(image), item.name)
        try Self.writePNG(cgImage, to: out.appendingPathComponent("scene3d-\(item.name).png"))
        renders[item.name] = Pixels(cgImage)
      }

      let brand = Self.lch([0xFA / 255.0, 0x6B / 255.0, 0x36 / 255.0])
      let navy = Self.lch([0x1A / 255.0, 0x2D / 255.0, 0x6B / 255.0])
      // The toneLab ball and cube boxes in 480×300 pixels (web/test/scene3d-tonemap.test.ts).
      let ball = (118, 125, 162, 165)
      let cube = (330, 135, 360, 165)
      let neutral = try XCTUnwrap(renders["pbrNeutral"])
      let ballNeutral = Self.lch(try XCTUnwrap(neutral.mean(ball)))
      let cubeNeutral = Self.lch(try XCTUnwrap(neutral.mean(cube)))
      let ballAgx = Self.lch(try XCTUnwrap(renders["agx"]?.mean(ball)))
      let report = [
        "brand \(Self.describe(brand))", "ball pbrNeutral \(Self.describe(ballNeutral))",
        "ball agx \(Self.describe(ballAgx))", "navy \(Self.describe(navy))",
        "cube pbrNeutral \(Self.describe(cubeNeutral))",
      ].joined(separator: "; ")
      print("toneLab brand fidelity: \(report)")
      try report.write(to: out.appendingPathComponent("scene3d-brand-fidelity.txt"), atomically: true, encoding: .utf8)

      XCTAssertLessThan(Self.hueGap(ballNeutral[2], brand[2]), 4, "PBR Neutral ball hue: \(report)")
      XCTAssertLessThan(Self.hueGap(cubeNeutral[2], navy[2]), 4, "PBR Neutral cube hue: \(report)")
      XCTAssertLessThan(ballAgx[1], ballNeutral[1] * 0.75, "AgX desaturates the lit ball: \(report)")
      XCTAssertEqual(try XCTUnwrap(renders["default"]).difference(neutral), 0, "no toneMapping renders as pbrNeutral")
      for name in ["agx", "aces2", "none"] {
        XCTAssertGreaterThan(try XCTUnwrap(renders[name]).difference(neutral), 0.001, "\(name) changes the render (only highlights, for none)")
      }
      let plain = try XCTUnwrap(renders["noDither"])
      let ditherChange = neutral.difference(plain)
      XCTAssertGreaterThan(ditherChange, 0, "dither adds noise")
      XCTAssertLessThan(ditherChange, 1.0 / 255, "dither stays within ½ LSB on average")
      for (name, pixels) in renders {
        XCTAssertGreaterThan(pixels.coverage, 0.15, "\(name) draws the whole scene")
      }
    }

    @MainActor
    func testScenesWithoutAViewTransformRenderAsPbrNeutral() throws {
      let scene = try BBAScene3DEvaluator.prepare(BBADocument(json: Self.toneLabSource(nil)))
      XCTAssertNil(scene.toneMapping)
      XCTAssertTrue(scene.dither)
      XCTAssertEqual(BBAScene3DShading.toneMapCode(nil), BBAScene3DShading.toneMapCode(.pbrNeutral))
      XCTAssertEqual(
        BBAToneMapping.allCases.map { BBAScene3DShading.toneMapCode($0) }, [1, 2, 3, 0],
        "codes match web toneMapCode (pbrNeutral, agx, aces2, none)")
    }

    struct Pixels {
      let width: Int
      let height: Int
      let bytes: [UInt8]

      init(_ image: CGImage) {
        let w = image.width
        let h = image.height
        var data = [UInt8](repeating: 0, count: w * h * 4)
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        data.withUnsafeMutableBytes { buffer in
          let context = CGContext(
            data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
            space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
          context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        }
        width = w
        height = h
        bytes = data
      }

      /// Mean straight sRGB color of the opaque pixels in a 480×300-space box, scaled to this image.
      func mean(_ box: (Int, Int, Int, Int)) -> [Double]? {
        let sx = Double(width) / 480
        let sy = Double(height) / 300
        var sum = [0.0, 0.0, 0.0]
        var count = 0
        for y in Int(Double(box.1) * sy)..<Int(Double(box.3) * sy) {
          for x in Int(Double(box.0) * sx)..<Int(Double(box.2) * sx) {
            let i = (y * width + x) * 4
            guard bytes[i + 3] >= 250 else { continue }
            for c in 0..<3 { sum[c] += Double(bytes[i + c]) / 255 }
            count += 1
          }
        }
        return count > 0 ? sum.map { $0 / Double(count) } : nil
      }

      var coverage: Double {
        var count = 0
        for i in stride(from: 3, to: bytes.count, by: 4) where bytes[i] > 128 { count += 1 }
        return Double(count) / Double(width * height)
      }

      /// Mean absolute channel difference in 0…1.
      func difference(_ other: Pixels) -> Double {
        guard other.bytes.count == bytes.count else { return 1 }
        var total = 0
        for i in bytes.indices { total += abs(Int(bytes[i]) - Int(other.bytes[i])) }
        return Double(total) / Double(bytes.count) / 255
      }
    }

    static func cgImage(_ image: BBAPlatformImage) -> CGImage? {
      #if canImport(UIKit)
        return image.cgImage
      #else
        return image.cgImage(forProposedRect: nil, context: nil, hints: nil)
      #endif
    }

    static func writePNG(_ image: CGImage, to url: URL) throws {
      let destination = try XCTUnwrap(
        CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil))
      CGImageDestinationAddImage(destination, image, nil)
      XCTAssertTrue(CGImageDestinationFinalize(destination))
    }
  #endif

  static func lch(_ rgb: [Double]) -> [Double] {
    let lab = BBAColorMath.srgbToOklab(rgb[0], rgb[1], rgb[2])
    return BBAColorMath.oklabToOklch(lab[0], lab[1], lab[2])
  }

  static func hueGap(_ a: Double, _ b: Double) -> Double {
    abs((a - b + 540).truncatingRemainder(dividingBy: 360) - 180)
  }

  static func describe(_ lch: [Double]) -> String {
    String(format: "L %.3f C %.3f h %.1f°", lch[0], lch[1], lch[2])
  }
}
