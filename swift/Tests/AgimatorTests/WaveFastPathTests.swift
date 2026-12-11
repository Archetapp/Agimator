import Agimator
import CoreGraphics
import Foundation
import XCTest

/// The direct `CGPath` wave contour and the cached path morph match the SVG string reference path.
final class WaveFastPathTests: XCTestCase {
  private func points(_ path: CGPath) -> [CGPoint] {
    var out: [CGPoint] = []
    path.applyWithBlock { element in
      let e = element.pointee
      let count: Int
      switch e.type {
      case .moveToPoint, .addLineToPoint: count = 1
      case .addQuadCurveToPoint: count = 2
      case .addCurveToPoint: count = 3
      case .closeSubpath: count = 0
      @unknown default: count = 0
      }
      for i in 0..<count { out.append(e.points[i]) }
    }
    return out
  }

  private func referencePath(_ data: String, viewBox: [Double], bounds: CGRect) -> CGPath {
    let fit = BBAPathData.fit(viewBox: viewBox, width: bounds.width, height: bounds.height)
    func p(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: fit.tx + x * fit.scale, y: fit.ty + y * fit.scale) }
    let path = CGMutablePath()
    for command in BBAPathData(data).commands {
      switch command {
      case .move(let x, let y): path.move(to: p(x, y))
      case .line(let x, let y): path.addLine(to: p(x, y))
      case .cubic(let x1, let y1, let x2, let y2, let x, let y): path.addCurve(to: p(x, y), control1: p(x1, y1), control2: p(x2, y2))
      case .close: path.closeSubpath()
      }
    }
    return path
  }

  func testDirectWaveCGPathMatchesSerializedContour() throws {
    let looks: [BBALook] = [
      ["viewBox": .vector([0, 0, 100, 100]), "wave.baseRadius": .number(38), "wave.lobes": .number(7),
       "wave.amplitude": .number(4.5), "wave.phase": .number(1.3), "wave.secondaryLobes": .number(5),
       "wave.secondaryAmplitude": .number(2), "wave.secondaryPhase": .number(-0.7)],
      ["viewBox": .vector([-10, -20, 120, 80]), "wave.baseRadius": .number(25), "wave.lobes": .number(3),
       "wave.amplitude": .number(30), "wave.samples": .number(48)],
    ]
    for (i, look) in looks.enumerated() {
      let viewBox = look["viewBox"]!.vector!
      let bounds = CGRect(x: 0, y: 0, width: 240, height: 180)
      let fast = try XCTUnwrap(BBAWaveContour.cgPath(for: look, bounds: bounds), "look \(i)")
      let reference = referencePath(BBAWaveContour.resolvedPathData(look), viewBox: viewBox, bounds: bounds)
      let a = points(fast)
      let b = points(reference)
      XCTAssertEqual(a.count, b.count, "look \(i) point count")
      for (pa, pb) in zip(a, b) {
        XCTAssertEqual(pa.x, pb.x, accuracy: 0.01, "look \(i)")
        XCTAssertEqual(pa.y, pb.y, accuracy: 0.01, "look \(i)")
      }
    }
    XCTAssertNil(BBAWaveContour.cgPath(for: ["d": .text("M0 0 L1 1")], bounds: .init(x: 0, y: 0, width: 10, height: 10)))
  }

  func testCachedMorphIsStableAndSerializesCompactNumbers() {
    let from = "M0 0 L10 0 L10 10 L0 10 Z"
    let to = "M5 -2.5 C8 0 10 5 5 12.125 C0 5 2 0 5 -2.5 Z"
    let first = BBAPathData.interpolate(from, to, progress: 0.37)
    let second = BBAPathData.interpolate(from, to, progress: 0.37)
    XCTAssertEqual(first, second)
    XCTAssertEqual(BBAPathData.interpolate(from, to, progress: 1), to)
    let serialized = BBAPathData.serialize(BBAPathData.parseCubicSubpaths("M-0.5 0.00004 C1.25 -3.10000 0.0001 2 -12345.67891 7 Z"))
    XCTAssertTrue(serialized.hasPrefix("M-0.5 0 C1.25 -3.1 0.0001 2 -12345.6789 7"), serialized)
  }
}
