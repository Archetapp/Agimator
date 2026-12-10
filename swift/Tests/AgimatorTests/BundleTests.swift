import Agimator
import AgimatorLibrary
import Foundation
import XCTest

/// The embedded bundle matches `dist/agimator.bundle.json`, loads every document with its theme, and resolves colors per appearance.
final class BundleTests: XCTestCase {
  func testTheEmbeddedBundleIsTheBuiltOne() throws {
    let built = try String(contentsOf: ConformanceTests.root.appendingPathComponent("dist/agimator.bundle.json"), encoding: .utf8)
    XCTAssertEqual(BBALibrary.bundleText, built.trimmingCharacters(in: .newlines))
  }

  func testEveryDocumentLoadsWithTheTheme() throws {
    let bundle = try BBALibrary.bundle.get()
    for name in BBALibrary.names + BBALibrary.componentNames {
      let document = try XCTUnwrap(bundle.document(named: name), name)
      XCTAssertNotNil(document.theme, name)
    }
    XCTAssertNotNil(try DepthButton.document.get().component)
  }

  func testEveryComponentTimelinePreparesAndSamples() throws {
    let bundle = try BBALibrary.bundle.get()
    for name in BBALibrary.componentNames {
      let document = try XCTUnwrap(bundle.document(named: name), name)
      let component = try XCTUnwrap(document.component, name)
      for timeline in component.timelineNames {
        let defaults = Dictionary(uniqueKeysWithValues: component.props.map { ($0.name, $0.defaultValue) })
        let prepared = try component.prepareTimeline(
          timeline, props: defaults, fps: document.fps, size: (320, 200))
        XCTAssertGreaterThan(prepared.duration, 0, "\(name).\(timeline)")
        for step in 0...8 {
          _ = prepared.sample(atFrame: prepared.duration * Double(step) / 8)
        }
      }
    }
  }

  func testBundledImagesLoadOnceTheBundleDoes() throws {
    _ = try BBALibrary.bundle.get()
    let unlit = try XCTUnwrap(BBAImages.cgImage(named: "flameGrey"))
    XCTAssertEqual(unlit.width, 500)
    XCTAssertNotNil(BBAImages.cgImage(named: "flame"))
    XCTAssertNil(BBAImages.cgImage(named: "noSuchImage"))
    XCTAssertNil(BBAImages.cgImage(named: ""))
  }

  func testColorsResolvePerAppearance() throws {
    let theme = try BBALibrary.bundle.get().theme
    let primary = try XCTUnwrap(theme.color("shared.button.primaryBackground", appearance: .light))
    XCTAssertEqual(primary.red, 42.0 / 255, accuracy: 1e-9)
    XCTAssertEqual(primary.blue, 1, accuracy: 1e-9)
    let page = try XCTUnwrap(theme.color("shared.surfaces.page", appearance: .dark))
    XCTAssertEqual(page.red, 23.0 / 255, accuracy: 1e-9)
    XCTAssertEqual(try XCTUnwrap(theme.color("shared.border.default", appearance: .dark)).alpha, Double(0x2e) / 255, accuracy: 1e-9)
    XCTAssertNil(theme.color("shared.nothing.here", appearance: .light))
    let button = try XCTUnwrap(theme.textStyles["type.button"])
    XCTAssertEqual([button.family, button.scalesWith], ["rounded", "headline"])
    XCTAssertEqual([button.size, button.weight, button.lineHeight, button.tracking], [17, 700, 22, 0])
    XCTAssertEqual(theme.textStyles["type.stamp"]?.tracking, 2)
  }

  func testBundledTimelinesTakeThemeColors() throws {
    let lightning = try CoinLightning.document.get()
    BBATheme.appearanceOverride = .dark
    defer { BBATheme.appearanceOverride = nil }
    let fill = try lightning.timeline("strike0").nodes[0].shape.fill
    XCTAssertEqual(fill[0], Double(0x6d) / 255, accuracy: 1e-9)
    XCTAssertEqual(fill[1], Double(0xfc) / 255, accuracy: 1e-9)
  }
}
