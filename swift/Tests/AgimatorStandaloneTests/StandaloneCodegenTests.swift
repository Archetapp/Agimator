import Agimator
import AgimatorStandaloneCheck
import Foundation
import XCTest

/// `codegen-file` output loads its embedded file and takes the theme the host sets, built against `Agimator` alone.
final class StandaloneCodegenTests: XCTestCase {
  func testEmbeddedDocumentsLoad() throws {
    XCTAssertEqual(try LaunchPulse.document.get().name, "launchPulse")
    XCTAssertEqual(try TabSelection.document.get().name, "tabSelection")
    XCTAssertEqual(try Book.document.get().name, "book")
  }

  func testTheHostSetsTheTheme() throws {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let theme = try BBATheme(json: String(contentsOf: root.appendingPathComponent("theme/agimator.theme.json"), encoding: .utf8))
    TabSelection.theme = theme
    defer { TabSelection.theme = nil }
    XCTAssertNotNil(try TabSelection.document.get().theme)
    TabSelection.theme = nil
    XCTAssertNil(try TabSelection.document.get().theme)
  }
}
