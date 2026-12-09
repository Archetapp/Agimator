import Agimator
import Foundation
import XCTest

/// Ellipses, paths, clip, view angle, lighting and component timelines,
/// ported from `web/test/component-features.test.ts`.
final class ComponentFeatureTests: XCTestCase {
  static let coin = """
    {
      "bba": 0, "name": "testCoin", "fps": 60,
      "component": {
        "width": "hug", "height": "hug",
        "parts": {
          "face": {
            "type": "ellipse", "width": 84, "height": 64, "viewAngle": "acos(64 / 84)", "extrude": 10,
            "clip": true, "fill": "token:shared.progress.fill",
            "extrudeFill": "token:shared.progress.fill brightness(-0.18)",
            "children": {
              "lock": { "type": "path", "d": "M0 0 L10 0 L10 12 Z", "viewBox": [0, 0, 10, 12], "fill": "token:shared.text.overlay" }
            }
          }
        },
        "states": { "idle": {}, "pressed": { "face.extrude": 3 } },
        "machine": [{ "when": { "pressed": true }, "state": "pressed" }, { "state": "idle" }],
        "timelines": {
          "fall": {
            "duration": 54,
            "params": { "flips": { "default": 2 } },
            "tracks": [
              { "part": "face", "field": "translateY", "keys": [[0, -170, "cubic(.55,0,.9,.6)"], [44, 0]] },
              { "part": "face", "field": "translateY", "keys": [[0, 0], [22, -10], [44, 0]] },
              { "part": "face", "field": "tiltX", "keys": [[0, "-2*pi*flips", "cubic(.25,.5,.45,1)"], [44, 0]] },
              { "part": "face", "field": "extrude", "keys": [[0, 10], [44, 10, "hold"], [44, 3, "hold"], [54, 10]] }
            ],
            "cues": [{ "at": 44, "emit": "landed" }, { "at": 0, "emit": "haptic.start", "value": 0.55 }]
          }
        }
      }
    }
    """

  func testEllipsesPathsClipViewAngleAndTimelinesWorkTogether() throws {
    let component = try XCTUnwrap(try BBADocument(json: Self.coin).component)
    let props = try component.resolveProps()
    let blue: BBAColorResolver = { token in
      token == "shared.progress.fill" ? (28 / 255, 176 / 255, 246 / 255, 1) : (1, 1, 1, 1)
    }
    let layout = try component.layout(props: props, proposed: (320, 200)) { _, _, _, _ in (0, 0) }
    XCTAssertEqual(layout.size.width, 84)
    XCTAssertEqual(layout.size.height, 74, "an 84 x 64 face on a 10pt ledge")
    XCTAssertEqual(
      layout.frames["lock"], BBAPartFrame(x: 37, y: 26, width: 10, height: 12),
      "a path hugs its view box, centered on the face")
    let looks = try component.looks(props: props, state: "idle", resolveColor: blue)
    XCTAssertEqual(looks["face"]?["clip"]?.number, 1)
    XCTAssertEqual(looks["face"]?["viewAngle"]?.number ?? 0, acos(64 / 84), accuracy: 1e-12)
    XCTAssertEqual(looks["lock"]?["d"]?.text, "M0 0 L10 0 L10 12 Z")
    XCTAssertEqual(looks["lock"]?["viewBox"]?.vector, [0, 0, 10, 12])
    let ledge = try XCTUnwrap(looks["face"]?["extrudeFill"]?.vector)
    XCTAssertEqual(ledge.map { ($0 * 255).rounded() }, [23, 143, 200, 255], "the tonal ledge")

    let view = acos(64.0 / 84)
    let headOn = BBASolidGeometry(
      width: 84, height: 64, corners: [0, 0, 0, 0], anchorX: 0.5, anchorY: 0.5, extrude: 10,
      extrudeRest: 10, tiltX: -view, tiltY: 0, viewAngle: view, oval: true)
    let xs = headOn.outline.map(\.x)
    let ys = headOn.outline.map(\.y)
    XCTAssertEqual(ys.max()! - ys.min()!, 84, accuracy: 0.5, "head on, the oval is a true circle")
    XCTAssertEqual(xs.max()! - xs.min()!, 84, accuracy: 0.5)

    let fall = try component.prepareTimeline("fall", props: props, fps: 60, params: ["flips": 1])
    let start = fall.sample(atFrame: 0)
    XCTAssertEqual(start["face"]?["translateY"], -170, "translations on one field add")
    XCTAssertEqual(start["face"]?["tiltX"] ?? 0, -2 * Double.pi, accuracy: 1e-12)
    XCTAssertEqual(
      fall.sample(atFrame: 44)["face"]?["extrude"], 3, "the later of two keys on a frame wins")
    let shown = BBAComponentTimeline.apply(fall.sample(atFrame: 22), to: looks)
    XCTAssertLessThan(shown["face"]?["translateY"]?.number ?? 0, 0)
    XCTAssertEqual(
      shown["face"]?["fill"], looks["face"]?["fill"], "a frame overrides only animated fields")
    let cues = fall.cues(after: -1, through: 54)
    XCTAssertEqual(cues.map(\.emit), ["haptic.start", "landed"], "cues fire in frame order")
    XCTAssertEqual(cues.first?.value, 0.55)
    XCTAssertThrowsError(try component.prepareTimeline("rise", props: props, fps: 60))
  }

  func testSolidsAreLitFromAboveAndLookAsDesignedAtRest() {
    let view = acos(64.0 / 84)
    func coin(_ tiltX: Double, _ tiltY: Double = 0, _ extrude: Double = 10) -> BBASolidGeometry {
      BBASolidGeometry(
        width: 84, height: 64, corners: [0, 0, 0, 0], anchorX: 0.5, anchorY: 0.5,
        extrude: extrude, extrudeRest: 10, tiltX: tiltX, tiltY: tiltY, viewAngle: view, oval: true)
    }
    let rest = coin(0)
    XCTAssertEqual(rest.faceShade, 1, accuracy: 1e-12, "the face at rest is its fill")
    XCTAssertFalse(rest.walls.isEmpty)
    XCTAssertTrue(
      rest.walls.allSatisfy { abs($0.shade - 1) < 1e-12 }, "walls at rest are the side color")
    XCTAssertNil(rest.back)
    XCTAssertGreaterThan(coin(atan2(0.8, 0.6) - view).faceShade, 1, "turned at the light, brighter")
    XCTAssertLessThan(
      coin(-Double.pi / 2 - view + 0.3).faceShade, 0.7, "turned to the ground, darker")
    XCTAssertFalse(coin(Double.pi).back?.points.isEmpty ?? true, "turned over, the back shows")
    XCTAssertTrue(
      coin(-view - 0.6).walls.contains { $0.shade > 1.5 },
      "tipped forward, the top of the rim lights up")
    XCTAssertTrue(coin(0, 0, 0).walls.isEmpty, "a flattened solid has no walls")
  }

  func testPathDataParsesEveryCommand() {
    let lock = BBAPathData("M7 10 V7.5 C7 4.739 9.239 2.5 12 2.5 H14 v2 h-1 Z")
    XCTAssertEqual(
      lock.commands,
      [
        .move(7, 10), .line(7, 7.5), .cubic(7, 4.739, 9.239, 2.5, 12, 2.5), .line(14, 2.5),
        .line(14, 4.5), .line(13, 4.5), .close,
      ])
    XCTAssertEqual(
      BBAPathData("m1 1 2 0-1-.5.5.5z").commands,
      [.move(1, 1), .line(3, 1), .line(2, 0.5), .line(2.5, 1), .close],
      "implicit lines and packed numbers")
    let smooth = BBAPathData("M0 0 Q 3 3 6 0 T 12 0 S 14 2 16 0").commands
    XCTAssertEqual(smooth.count, 4)
    guard case .cubic(let x1, let y1, _, _, let x, _) = smooth[2] else {
      return XCTFail("not a curve")
    }
    XCTAssertEqual([x1, y1, x], [8, -2, 12], "T reflects the last quadratic control")
    let arc = BBAPathData("M0 0 A5 5 0 0 1 10 0").commands
    XCTAssertEqual(arc.count, 3, "a half circle is two cubic quarters")
    guard case .cubic(_, _, _, _, let midX, let midY) = arc[1] else {
      return XCTFail("not a curve")
    }
    XCTAssertEqual(midX, 5, accuracy: 1e-9)
    XCTAssertEqual(midY, -5, accuracy: 1e-9, "sweeping clockwise on screen passes above")
    XCTAssertEqual(
      BBAPathData("M0 0 L1 hello").commands, [.move(0, 0)], "stops at the first bad command")
    let fit = BBAPathData.fit(viewBox: [0, 0, 24, 24], width: 30, height: 40)
    XCTAssertEqual(fit.scale, 1.25)
    XCTAssertEqual(fit.ty, 5, "fitted inside and centered")
  }
}
