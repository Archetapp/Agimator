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

  func testDeclarativeTriggersAndTapLocationParams() throws {
    let json = """
      {
        "bba": 0, "name": "orbi", "fps": 60,
        "component": {
          "width": 200, "height": 200,
          "props": {
            "locked": { "type": "bool", "default": false },
            "strength": { "type": "number", "default": 2 }
          },
          "events": {
            "patHead": { "doc": "Top tapped" },
            "pokeLeft": { "doc": "Left cheek tapped" },
            "pokeCheek": { "doc": "Cheek tapped" }
          },
          "parts": {
            "body": { "type": "ellipse", "width": 200, "height": 200, "fill": "token:shared.progress.fill" },
            "zoneHead": { "type": "rect", "width": 120, "height": 60, "alignY": "start", "tap": "patHead" },
            "zoneLeft": { "type": "rect", "width": 60, "height": 100, "alignX": "start", "tap": "pokeLeft" },
            "zoneCheek": { "type": "rect", "width": 80, "height": 80, "alignX": "end", "alignY": "end", "tap": "pokeCheek" }
          },
          "states": { "idle": {}, "happy": { "body.scale": 1.05 } },
          "machine": [{ "state": "idle" }],
          "timelines": {
            "celebrate": {
              "duration": 20,
              "tracks": [{ "part": "body", "field": "scale", "keys": [[0, 1], [10, 1.2], [20, 1]] }]
            },
            "twist": {
              "duration": 24,
              "params": { "dir": { "default": 1 } },
              "tracks": [{ "part": "body", "field": "rotate", "keys": [[0, 0], [12, "dir * 0.5"], [24, 0]] }]
            },
            "poke": {
              "duration": 18,
              "params": {
                "tapX": { "default": 0.5 },
                "tapY": { "default": 0.5 },
                "partTapX": { "default": 0.5 },
                "dir": { "default": 0 }
              },
              "tracks": [
                { "part": "body", "field": "translateX", "keys": [[0, 0], [9, "dir * 20"], [18, 0]] },
                { "part": "body", "field": "translateY", "keys": [[0, 0], [9, "(tapY - 0.5) * 40"], [18, 0]] }
              ]
            },
            "shake": {
              "duration": 12,
              "tracks": [{ "part": "body", "field": "translateX", "keys": [[0, 0], [6, 8], [12, 0]] }]
            }
          },
          "triggers": [
            { "on": "patHead", "play": "celebrate" },
            { "on": "pokeLeft", "play": "twist", "params": { "dir": -1 } },
            { "on": "pokeCheek", "play": "poke", "space": "part", "params": { "dir": "(tapX - 0.5) * strength" } },
            { "on": "tap", "when": { "locked": true }, "play": "shake" },
            { "on": "tap", "when": { "state": "happy" }, "play": "celebrate" },
            { "on": "tap", "play": "poke", "params": { "dir": "tapX * 2 - 1" } }
          ]
        }
      }
      """
    let component = try XCTUnwrap(try BBADocument(json: json).component)
    XCTAssertTrue(component.hasRootTapTrigger)
    let props = try component.resolveProps()

    let head = try component.resolveTrigger(for: "patHead", props: props, state: "idle", fps: 60, size: (200, 200))
    XCTAssertEqual(head, BBAResolvedTrigger(timeline: "celebrate", params: [:]))

    let left = try component.resolveTrigger(for: "pokeLeft", props: props, state: "idle", fps: 60, size: (200, 200))
    XCTAssertEqual(left, BBAResolvedTrigger(timeline: "twist", params: ["dir": -1]))

    let rightTap = try component.resolveTrigger(
      for: "tap", props: props, state: "idle", fps: 60, size: (200, 200),
      tap: BBATapLocation(x: 0.75, y: 0.25))
    XCTAssertEqual(
      rightTap,
      BBAResolvedTrigger(timeline: "poke", params: ["tapX": 0.75, "tapY": 0.25, "partTapX": 0.75, "dir": 0.5]))
    let pokeTl = try component.prepareTimeline(
      rightTap!.timeline, props: props, fps: 60, params: rightTap!.params, size: (200, 200))
    XCTAssertEqual(pokeTl.sample(atFrame: 9)["body"]?["translateX"] ?? 0, 10, accuracy: 1e-12)
    XCTAssertEqual(pokeTl.sample(atFrame: 9)["body"]?["translateY"] ?? 0, -10, accuracy: 1e-12)

    let cheek = try component.resolveTrigger(
      for: "pokeCheek", props: props, state: "idle", fps: 60, size: (200, 200),
      tap: BBATapLocation(x: 0.9, y: 0.8, partX: 0.25, partY: 0.75))
    XCTAssertEqual(
      cheek,
      BBAResolvedTrigger(timeline: "poke", params: ["tapX": 0.25, "tapY": 0.75, "partTapX": 0.25, "dir": -0.5]))

    let lockedProps = try component.resolveProps(["locked": .bool(true)])
    XCTAssertEqual(
      try component.resolveTrigger(for: "tap", props: lockedProps, state: "idle", fps: 60, size: (200, 200)),
      BBAResolvedTrigger(timeline: "shake", params: [:]))
    XCTAssertEqual(
      try component.resolveTrigger(for: "tap", props: props, state: "happy", fps: 60, size: (200, 200)),
      BBAResolvedTrigger(timeline: "celebrate", params: [:]))
  }

  func testWaveContoursPointerBindingsAndStateTimelines() throws {
    let json = """
      {
        "bba": 0,
        "name": "orbiFull",
        "fps": 60,
        "component": {
          "width": "hug",
          "height": "hug",
          "events": { "pokeRight": {} },
          "parts": {
            "bodyCloud": {
              "type": "path",
              "wave": {
                "lobes": 7,
                "baseRadius": 50.8,
                "amplitude": 6.4,
                "phase": 0,
                "secondaryLobes": 5,
                "secondaryAmplitude": 2.4,
                "secondaryPhase": 0
              },
              "fill": "token:shared.text.navy"
            },
            "eyeGaze": { "type": "ellipse", "width": 30, "height": 30, "fill": "token:shared.text.primary" }
          },
          "states": {
            "idle": { "timeline": "breathe", "blendIn": "token:motion.release" }
          },
          "machine": [{ "state": "idle" }],
          "timelines": {
            "breathe": {
              "duration": 180,
              "loop": true,
              "tracks": [
                { "part": "bodyCloud", "field": "wave.phase", "keys": [[0, 0, "linear"], [180, 6.2832]] },
                { "part": "bodyCloud", "field": "wave.secondaryPhase", "keys": [[0, 0, "linear"], [180, -6.2832]] }
              ]
            },
            "twist": {
              "duration": 24,
              "blendIn": 100,
              "blendOut": 200,
              "params": { "dir": { "default": 1 } },
              "tracks": [{ "part": "bodyCloud", "field": "rotate", "keys": [[0, 0], [12, "0.5 * dir"], [24, 0]] }]
            }
          },
          "triggers": [
            { "on": "pokeRight", "play": "twist", "params": { "dir": 1 }, "blendIn": 120, "blendOut": 220, "then": "resumeStateTimeline" }
          ],
          "bindings": [
            { "part": "eyeGaze", "field": "translateX", "expr": "(pointerX - 0.5) * 32", "when": { "hovered": true }, "spring": { "response": 0.2, "damping": 0.85 } },
            { "part": "eyeGaze", "field": "translateY", "expr": "(pointerY - 0.5) * 26", "when": { "hovered": true }, "spring": { "response": 0.2, "damping": 0.85 } }
          ]
        }
      }
      """
    let doc = try BBADocument(json: json)
    let comp = try XCTUnwrap(doc.component)
    let props = try comp.resolveProps()

    // #13 Wave contour layout + path synthesis + animation
    let laid = try comp.layout(props: props, proposed: (300, 300)) { _, _, _, _ in (0, 0) }
    XCTAssertEqual(laid.size.width, 119.2, accuracy: 1e-6)
    let idleLooks = try comp.looks(props: props, state: "idle", resolveColor: { _ in (0.1, 0.2, 0.4, 1) })
    let d0 = BBAWaveContour.resolvedPathData(idleLooks["bodyCloud"]!)
    XCTAssertTrue(d0.hasPrefix("M") && d0.contains(" C") && d0.hasSuffix(" Z"))
    let tl = try comp.prepareTimeline("breathe", props: props, fps: 60, size: laid.size)
    let midLooks = BBAComponentTimeline.apply(tl.sample(atFrame: 45), to: idleLooks)
    let d45 = BBAWaveContour.resolvedPathData(midLooks["bodyCloud"]!)
    XCTAssertNotEqual(d0, d45)

    // #14 Reactive hover pointer bindings + spring smoothing
    let hovered = comp.evaluateBindings(
      looks: idleLooks, props: props, inputs: ["hovered": true], state: "idle", fps: 60,
      size: laid.size, pointer: BBAPointerLocation(x: 1.0, y: 0.0))
    XCTAssertEqual(hovered["eyeGaze"]?["translateX"]?.number ?? 0, 16, accuracy: 1e-6)
    XCTAssertEqual(hovered["eyeGaze"]?["translateY"]?.number ?? 0, -13, accuracy: 1e-6)

    var springStates: [BBABindingSpringState] = []
    var stepRes = comp.stepBindings(
      looks: idleLooks, states: &springStates, props: props, inputs: ["hovered": true],
      state: "idle", fps: 60, size: laid.size, pointer: BBAPointerLocation(x: 1.0, y: 0.0),
      dt: 0.016, reduceMotion: false)
    XCTAssertTrue(stepRes.active)
    for _ in 0..<80 {
      stepRes = comp.stepBindings(
        looks: idleLooks, states: &springStates, props: props, inputs: ["hovered": true],
        state: "idle", fps: 60, size: laid.size, pointer: BBAPointerLocation(x: 1.0, y: 0.0),
        dt: 0.016, reduceMotion: false)
    }
    XCTAssertFalse(stepRes.active)
    XCTAssertEqual(stepRes.looks["eyeGaze"]?["translateX"]?.number ?? 0, 16, accuracy: 1e-2)

    // #15 State-bound timeline + trigger blendIn/blendOut/then
    let st = comp.stateTimeline(props: props, state: "idle")
    XCTAssertEqual(st, BBAStateTimelineBinding(timeline: "breathe", blendIn: .token("token:motion.release")))
    let trig = try comp.resolveTrigger(for: "pokeRight", props: props, state: "idle", fps: 60, size: laid.size)
    XCTAssertEqual(
      trig,
      BBAResolvedTrigger(
        timeline: "twist", params: ["dir": 1],
        blendIn: .milliseconds(120), blendOut: .milliseconds(220), then: "resumeStateTimeline"))
  }

  func testAnimatableSvgPathMorphingInStatesTransitionsAndTimelines() throws {
    let pill = "M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z"
    let happy = "M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z"
    let sleepy = "M 4 11 C 7 20 21 20 24 11 C 20 15 8 15 4 11 Z"

    // Exact cross-platform byte-for-byte parity with Web/TS, Android/Kotlin, and Flutter/Dart
    XCTAssertEqual(BBAPathData.interpolate(pill, happy, progress: 0), pill)
    XCTAssertEqual(BBAPathData.interpolate(pill, happy, progress: 1), happy)
    XCTAssertEqual(
      BBAPathData.interpolate(pill, happy, progress: 0.5),
      "M14 6.125 C18.125 6.125 21.75 9.25 22.5 15.5 C21.5 18.5 18 20 14 20 C10 20 6.5 18.5 5.5 15.5 C6.25 9.25 9.875 6.125 14 6.125 Z")
    XCTAssertEqual(
      BBAPathData.interpolate(pill, sleepy, progress: 0.5),
      "M14 8 C18 8 21.5 9.5 22.5 12.5 C21.75 18.75 18.125 21.875 14 21.875 C9.875 21.875 6.25 18.75 5.5 12.5 C6.5 9.5 10 8 14 8 Z")
    XCTAssertEqual(
      BBAPathData.interpolate(happy, sleepy, progress: 0.5),
      "M4 14 C7.5 11.5 20.5 11.5 24 14 C20.5 16.5 7.5 16.5 4 14 Z")

    let json = """
      {
        "bba": 0,
        "name": "morphEyeSwift",
        "fps": 60,
        "component": {
          "width": 28,
          "height": 28,
          "props": {
            "mood": { "type": "enum", "values": ["idle", "happy", "sleepy"], "default": "idle" }
          },
          "parts": {
            "leftEye": {
              "type": "path",
              "viewBox": [0, 0, 28, 28],
              "d": "\(pill)",
              "fill": "token:shared.surfaces.page"
            }
          },
          "states": {
            "idle": {},
            "happy": { "leftEye.d": "\(happy)" },
            "sleepy": { "leftEye.d": "\(sleepy)" }
          },
          "machine": [
            { "when": { "mood": "happy" }, "state": "happy" },
            { "when": { "mood": "sleepy" }, "state": "sleepy" },
            { "state": "idle" }
          ],
          "transitions": [
            { "from": "*", "to": "*", "duration": 12, "easing": "linear" }
          ],
          "timelines": {
            "wink": {
              "duration": 24,
              "tracks": [
                {
                  "part": "leftEye",
                  "field": "d",
                  "keys": [
                    [0, "\(pill)", "linear"],
                    [12, "\(happy)", "linear"],
                    [24, "\(sleepy)"]
                  ]
                }
              ]
            }
          }
        }
      }
      """
    let doc = try BBADocument(json: json)
    let comp = try XCTUnwrap(doc.component)
    let resolveColor: BBAColorResolver = { _ in (0.5, 0.5, 0.5, 1) }
    let idleLooks = try comp.looks(
      props: try comp.resolveProps(["mood": .text("idle")]), state: "idle", resolveColor: resolveColor)
    let happyLooks = try comp.looks(
      props: try comp.resolveProps(["mood": .text("happy")]), state: "happy", resolveColor: resolveColor)
    let tr = try XCTUnwrap(comp.transition(from: "idle", to: "happy", fps: 60))
    let midState = BBAComponent.sample(tr, from: idleLooks, to: happyLooks, frame: 6, fps: 60)
    XCTAssertEqual(
      midState["leftEye"]?["d"]?.text,
      BBAPathData.interpolate(pill, happy, progress: 0.5))

    let wink = try comp.prepareTimeline("wink", props: try comp.resolveProps(), fps: 60, size: (28, 28))
    XCTAssertEqual(wink.samplePaths(atFrame: 6)["leftEye"], BBAPathData.interpolate(pill, happy, progress: 0.5))
    XCTAssertEqual(wink.samplePaths(atFrame: 18)["leftEye"], BBAPathData.interpolate(happy, sleepy, progress: 0.5))
    let applied = wink.apply(atFrame: 18, to: idleLooks)
    XCTAssertEqual(applied["leftEye"]?["d"]?.text, BBAPathData.interpolate(happy, sleepy, progress: 0.5))
  }
}
