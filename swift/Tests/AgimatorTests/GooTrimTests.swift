import XCTest

@testable import Agimator

/// Liquid goo contours and stroke trim windows (#20), against `fixtures/goo` and `fixtures/trim` from the web reference.
final class GooTrimTests: XCTestCase {
  private func fixture(_ path: String) throws -> [[String: Any]] {
    let url = ComponentConformanceTests.root.appendingPathComponent(path)
    let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    return try XCTUnwrap(json["cases"] as? [[String: Any]])
  }

  private func look(_ raw: [String: Any]) -> BBALook {
    var look: BBALook = [:]
    for (key, value) in raw { if let number = (value as? NSNumber)?.doubleValue { look[key] = .number(number) } }
    return look
  }

  func testTrimWindowsMatchFixtures() throws {
    let cases = try fixture("fixtures/trim/trim.expected.json")
    XCTAssertGreaterThanOrEqual(cases.count, 12)
    for item in cases {
      let raw = try XCTUnwrap(item["look"] as? [String: Any])
      let look = look(raw)
      let at = "\(raw)"
      let solid = try XCTUnwrap(item["solid"] as? [String: Double])
      let window = BBATrim.solidTrim(look)
      XCTAssertEqual(window.start, solid["start"]!, accuracy: 1e-9, at)
      XCTAssertEqual(window.length, solid["length"]!, accuracy: 1e-9, at)
      let pieces = try XCTUnwrap(item["path"] as? [[Double]])
      let got = BBATrim.pathTrimSegments(look)
      XCTAssertEqual(got.count, pieces.count, at)
      for (piece, want) in zip(got, pieces) {
        XCTAssertEqual(piece.start, want[0], accuracy: 1e-9, at)
        XCTAssertEqual(piece.end, want[1], accuracy: 1e-9, at)
      }
    }
  }

  func testTrimKeepsOldFilesExact() {
    XCTAssertEqual(BBATrim.solidTrim(["trimStart": .number(0.9), "trim": .number(1.15)]).length, 1.15 - 0.9)
    XCTAssertEqual(BBATrim.pathTrimSegments(["trimStart": .number(-0.25), "trim": .number(0.5)]).map { [$0.start, $0.end] }, [[0, 0.5]])
    XCTAssertEqual(BBATrim.trimEndValue(["trimEnd": .number(0.4)]), BBATrim.trimEndValue(["trim": .number(0.4)]))
    XCTAssertEqual(BBATrim.wrapUnit(-0.25), 0.75)
    XCTAssertEqual(BBATrim.wrapUnit(3), 0)
  }

  func testGooContoursMatchFixtures() throws {
    let cases = try fixture("fixtures/goo/goo.expected.json")
    XCTAssertGreaterThanOrEqual(cases.count, 10)
    for item in cases {
      let name = try XCTUnwrap(item["name"] as? String)
      let radius = try XCTUnwrap((item["blendRadius"] as? NSNumber)?.doubleValue)
      let shapes = try XCTUnwrap(item["shapes"] as? [[String: Any]]).map { raw -> BBAGoo.Shape in
        func n(_ key: String) -> Double { (raw[key] as? NSNumber)?.doubleValue ?? 0 }
        return BBAGoo.Shape(
          oval: raw["oval"] as? Bool ?? false, frame: (raw["frame"] as? [NSNumber] ?? []).map(\.doubleValue),
          cornerRadius: n("cornerRadius"), translateX: n("translateX"), translateY: n("translateY"),
          rotate: n("rotate"), scaleX: n("scaleX"), scaleY: n("scaleY"), anchorX: n("anchorX"), anchorY: n("anchorY"))
      }
      let want = try XCTUnwrap(item["loops"] as? [[Double]])
      let loops = BBAGoo.contours(shapes, blendRadius: radius)
      XCTAssertEqual(loops.count, want.count, "\(name): loop count")
      for (index, (loop, expected)) in zip(loops, want).enumerated() {
        XCTAssertEqual(loop.count, expected.count, "\(name)[\(index)]: point count")
        for (at, (value, wanted)) in zip(loop, expected).enumerated() where abs(value - wanted) >= 1e-4 {
          XCTFail("\(name)[\(index)][\(at)]: \(value) != \(wanted)")
          break
        }
      }
    }
  }

  func testGooFieldBehaves() {
    let circle = BBAGoo.Shape(oval: true, frame: [10, 10, 20, 20])
    XCTAssertLessThan(BBAGoo.field([circle], 0, 20, 20), 0)
    var moved = circle
    moved.translateX = 30
    XCTAssertEqual(BBAGoo.field([moved], 0, 50, 20), -10, accuracy: 1e-9)
    var gone = circle
    gone.scaleX = 0
    gone.scaleY = 0
    XCTAssertTrue(BBAGoo.contours([gone], blendRadius: 8).isEmpty)
    XCTAssertEqual(BBAGoo.smoothMin(3, 9, 4), 3)
    XCTAssertLessThan(BBAGoo.smoothMin(2, 2, 4), 2)
  }
}
