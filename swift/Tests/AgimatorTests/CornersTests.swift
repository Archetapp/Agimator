import XCTest

@testable import Agimator

/// Every corner outline in `fixtures/corners/corners.expected.json` (spec components.md §3.7), ported from `web/test/corners.test.ts`.
final class CornersTests: XCTestCase {
  func testEveryCornerOutlineMatches() throws {
    let url = ComponentConformanceTests.root.appendingPathComponent("fixtures/corners/corners.expected.json")
    let fixture = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let cases = try XCTUnwrap(fixture["cases"] as? [[String: Any]])
    XCTAssertGreaterThanOrEqual(cases.count, 10)
    for item in cases {
      let style = try XCTUnwrap(item["style"] as? String)
      let size = try XCTUnwrap(item["size"] as? [Double])
      let corners = try XCTUnwrap(item["corners"] as? [Double])
      let expected = try XCTUnwrap(item["outline"] as? [[Any]])
      let outline = BBACorners.outline(
        x: 0, y: 0, width: size[0], height: size[1], corners: corners, style: style)
      let at = "\(style) \(size) \(corners)"
      XCTAssertEqual(outline.count, expected.count, "\(at): segment count")
      for (index, (segment, want)) in zip(outline, expected).enumerated() {
        let (op, values): (String, [Double]) = {
          switch segment {
          case .move(let x, let y): return ("M", [x, y])
          case .line(let x, let y): return ("L", [x, y])
          case .curve(let a, let b, let c, let d, let e, let f): return ("C", [a, b, c, d, e, f])
          case .close: return ("Z", [])
          }
        }()
        XCTAssertEqual(op, want.first as? String, "\(at)[\(index)]")
        for (value, wanted) in zip(values, want.dropFirst().compactMap { $0 as? Double }) {
          XCTAssertEqual(value, wanted, accuracy: 1e-4, "\(at)[\(index)]")
        }
      }
    }
  }
}
