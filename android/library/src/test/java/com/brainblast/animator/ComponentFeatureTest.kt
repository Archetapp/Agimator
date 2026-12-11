package com.brainblast.animator

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2

/** Ellipses, paths, clip, view angle, color references, lighting and component timelines, ported from `web/test/component-features.test.ts`. */
class ComponentFeatureTest {
    private val coin = """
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

    @Test
    fun ellipsesPathsClipViewAngleColorReferencesAndTimelinesWorkTogether() {
        val component = Document.load(coin).component!!
        val props = ComponentResolver.resolveProps(component)
        val blue: ColorResolver = { token -> if (token == "shared.progress.fill") listOf(28 / 255.0, 176 / 255.0, 246 / 255.0, 1.0) else listOf(1.0, 1.0, 1.0, 1.0) }
        val layout = ComponentLayoutEngine.layout(component, props, 320.0, 200.0) { _, _, _, _ -> 0.0 to 0.0 }
        assertEquals("an 84 x 64 face on a 10pt ledge", 84.0 to 74.0, layout.width to layout.height)
        assertEquals("a path hugs its view box, centered on the face", PartFrame(37.0, 26.0, 10.0, 12.0), layout.frames["lock"])
        val looks = ComponentResolver.looks(component, props, "idle", blue)
        assertEquals(LookValue.Num(1.0), looks["face"]!!["clip"])
        assertEquals(acos(64.0 / 84), (looks["face"]!!["viewAngle"] as LookValue.Num).value, 1e-12)
        assertEquals(LookValue.Txt("M0 0 L10 0 L10 12 Z"), looks["lock"]!!["d"])
        val ledge = (looks["face"]!!["extrudeFill"] as LookValue.Vec).parts
        assertEquals("the tonal ledge, as iOS LevelPalette.tonal", listOf(23L, 143L, 200L, 255L), ledge.map { Math.round(it * 255) })
        assertEquals(0.75, ColorRef.parse("token:shared.progress.fill alpha(0.75)")!!.resolve(blue)[3], 1e-12)
        assertNull(ColorRef.parse("token:shared.progress.fill darker(1)"))

        val view = acos(64.0 / 84)
        val headOn = SolidGeometry.of(84.0, 64.0, listOf(0.0, 0.0, 0.0, 0.0), 0.5, 0.5, 10.0, 10.0, -view, 0.0, view, true)
        assertEquals("head on, the oval is a true circle", 84.0, headOn.outline.maxOf { it.second } - headOn.outline.minOf { it.second }, 0.5)
        assertEquals(84.0, headOn.outline.maxOf { it.first } - headOn.outline.minOf { it.first }, 0.5)

        val fall = ComponentTimeline.prepare(component, props, "fall", 60.0, mapOf("flips" to 1.0))
        val start = fall.sample(0.0)
        assertEquals("translations on one field add", -170.0, start["face"]!!["translateY"]!!, 1e-12)
        assertEquals("params override their defaults", -2 * PI, start["face"]!!["tiltX"]!!, 1e-12)
        assertEquals("the later of two keys on a frame wins", 3.0, fall.sample(44.0)["face"]!!["extrude"]!!, 1e-12)
        val shown = ComponentTimeline.apply(fall.sample(22.0), looks)
        assertTrue((shown["face"]!!["translateY"] as LookValue.Num).value < 0)
        assertEquals("a frame overrides only animated fields", looks["face"]!!["fill"], shown["face"]!!["fill"])
        val cues = fall.cues(-1.0, 54.0)
        assertEquals("cues fire in frame order", listOf("haptic.start", "landed"), cues.map { it.emit })
        assertEquals(0.55, cues.first().value!!, 1e-12)
    }

    @Test
    fun solidsAreLitFromAboveAndLookAsDesignedAtRest() {
        val view = acos(64.0 / 84)
        fun coin(tiltX: Double, tiltY: Double = 0.0, extrude: Double = 10.0) =
            SolidGeometry.of(84.0, 64.0, listOf(0.0, 0.0, 0.0, 0.0), 0.5, 0.5, extrude, 10.0, tiltX, tiltY, view, true)
        val rest = coin(0.0)
        assertEquals("the face at rest is its fill", 1.0, rest.faceShade, 1e-12)
        assertTrue(rest.walls.isNotEmpty() && rest.walls.all { abs(it.shade - 1) < 1e-12 })
        assertNull(rest.back)
        assertTrue("turned at the light, brighter", coin(atan2(0.8, 0.6) - view).faceShade > 1)
        assertTrue("turned to the ground, darker", coin(-PI / 2 - view + 0.3).faceShade < 0.7)
        assertTrue("turned over, the back shows", coin(PI).back!!.points.isNotEmpty())
        assertTrue("tipped forward, the top of the rim lights up", coin(-view - 0.6).walls.any { it.shade > 1.5 })
        assertTrue("a flattened solid has no walls", coin(0.0, 0.0, 0.0).walls.isEmpty())
    }

    @Test
    fun pathDataParsesEveryCommand() {
        assertEquals(
            listOf(
                PathData.Command.Move(7.0, 10.0), PathData.Command.Line(7.0, 7.5), PathData.Command.Cubic(7.0, 4.739, 9.239, 2.5, 12.0, 2.5),
                PathData.Command.Line(14.0, 2.5), PathData.Command.Line(14.0, 4.5), PathData.Command.Line(13.0, 4.5), PathData.Command.Close,
            ),
            PathData.parse("M7 10 V7.5 C7 4.739 9.239 2.5 12 2.5 H14 v2 h-1 Z").commands,
        )
        assertEquals(
            "implicit lines and packed numbers",
            listOf(PathData.Command.Move(1.0, 1.0), PathData.Command.Line(3.0, 1.0), PathData.Command.Line(2.0, 0.5), PathData.Command.Line(2.5, 1.0), PathData.Command.Close),
            PathData.parse("m1 1 2 0-1-.5.5.5z").commands,
        )
        val smooth = PathData.parse("M0 0 Q 3 3 6 0 T 12 0 S 14 2 16 0").commands
        val reflected = smooth[2] as PathData.Command.Cubic
        assertEquals("T reflects the last quadratic control", listOf(8.0, -2.0, 12.0), listOf(reflected.x1, reflected.y1, reflected.x))
        val arc = PathData.parse("M0 0 A5 5 0 0 1 10 0").commands
        assertEquals("a half circle is two cubic quarters", 3, arc.size)
        val middle = arc[1] as PathData.Command.Cubic
        assertEquals(5.0, middle.x, 1e-9)
        assertEquals("sweeping clockwise on screen passes above", -5.0, middle.y, 1e-9)
        assertEquals("stops at the first bad command", listOf(PathData.Command.Move(0.0, 0.0)), PathData.parse("M0 0 L1 hello").commands)
        val (scale, _, ty) = PathData.fit(listOf(0.0, 0.0, 24.0, 24.0), 30.0, 40.0)
        assertEquals(1.25, scale, 1e-12)
        assertEquals("fitted inside and centered", 5.0, ty, 1e-12)
    }

    @Test
    fun declarativeTriggersAndTapLocationParams() {
        val json = """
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
        val component = Document.load(json).component!!
        assertTrue(component.hasRootTapTrigger)
        val props = ComponentResolver.resolveProps(component)

        assertEquals(
            ComponentTimeline.ResolvedTrigger("celebrate", emptyMap()),
            ComponentTimeline.resolveTrigger(component, "patHead", props, "idle", 60.0, 200.0 to 200.0),
        )
        assertEquals(
            ComponentTimeline.ResolvedTrigger("twist", mapOf("dir" to -1.0)),
            ComponentTimeline.resolveTrigger(component, "pokeLeft", props, "idle", 60.0, 200.0 to 200.0),
        )
        val rightTap = ComponentTimeline.resolveTrigger(
            component, "tap", props, "idle", 60.0, 200.0 to 200.0,
            ComponentTimeline.TapLocation(0.75, 0.25),
        )!!
        assertEquals("poke", rightTap.timeline)
        assertEquals(mapOf("tapX" to 0.75, "tapY" to 0.25, "partTapX" to 0.75, "dir" to 0.5), rightTap.params)
        val pokeTl = ComponentTimeline.prepare(component, props, rightTap.timeline, 60.0, rightTap.params, 200.0 to 200.0)
        assertEquals(10.0, pokeTl.sample(9.0)["body"]!!["translateX"]!!, 1e-12)
        assertEquals(-10.0, pokeTl.sample(9.0)["body"]!!["translateY"]!!, 1e-12)

        val cheek = ComponentTimeline.resolveTrigger(
            component, "pokeCheek", props, "idle", 60.0, 200.0 to 200.0,
            ComponentTimeline.TapLocation(0.9, 0.8, 0.25, 0.75),
        )!!
        assertEquals(mapOf("tapX" to 0.25, "tapY" to 0.75, "partTapX" to 0.25, "dir" to -0.5), cheek.params)

        val lockedProps = ComponentResolver.resolveProps(component, mapOf("locked" to PropValue.Bool(true)))
        assertEquals(
            ComponentTimeline.ResolvedTrigger("shake", emptyMap()),
            ComponentTimeline.resolveTrigger(component, "tap", lockedProps, "idle", 60.0, 200.0 to 200.0),
        )
        assertEquals(
            ComponentTimeline.ResolvedTrigger("celebrate", emptyMap()),
            ComponentTimeline.resolveTrigger(component, "tap", props, "happy", 60.0, 200.0 to 200.0),
        )
    }

    @Test
    fun waveContoursPointerBindingsAndStateTimelines() {
        val doc = Document.load(
            """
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
            """.trimIndent(),
        )
        val component = doc.component!!
        val props = ComponentResolver.resolveProps(component)
        val laid = ComponentLayoutEngine.layout(component, props, 300.0, 300.0) { _, _, _, _ -> 0.0 to 0.0 }
        assertEquals(119.2, laid.width, 1e-6)

        val idleLooks = ComponentResolver.looks(component, props, "idle", { listOf(0.1, 0.2, 0.4, 1.0) })
        val d0 = ComponentWave.resolvedPathData(idleLooks["bodyCloud"]!!)
        assertTrue(d0.startsWith("M") && d0.contains(" C") && d0.endsWith(" Z"))
        val tl = ComponentTimeline.prepare(component, props, "breathe", 60.0, emptyMap(), laid.width to laid.height)
        val midLooks = ComponentTimeline.apply(tl.sample(45.0), idleLooks)
        assertNotEquals(d0, ComponentWave.resolvedPathData(midLooks["bodyCloud"]!!))

        val hovered = ComponentBindings.evaluate(
            component, idleLooks, props, mapOf("hovered" to true), "idle", 60.0,
            laid.width to laid.height, PointerLocation(1.0, 0.0),
        )
        assertEquals(16.0, (hovered["eyeGaze"]!!["translateX"] as LookValue.Num).value, 1e-6)
        assertEquals(-13.0, (hovered["eyeGaze"]!!["translateY"] as LookValue.Num).value, 1e-6)

        val springStates = mutableListOf<BindingSpringState>()
        var (steppedLooks, active) = ComponentBindings.step(
            component, idleLooks, springStates, props, mapOf("hovered" to true), "idle", 60.0,
            laid.width to laid.height, PointerLocation(1.0, 0.0), 0.016, false,
        )
        assertTrue(active)
        repeat(80) {
            val pair = ComponentBindings.step(
                component, idleLooks, springStates, props, mapOf("hovered" to true), "idle", 60.0,
                laid.width to laid.height, PointerLocation(1.0, 0.0), 0.016, false,
            )
            steppedLooks = pair.first
            active = pair.second
        }
        assertFalse(active)
        assertEquals(16.0, (steppedLooks["eyeGaze"]!!["translateX"] as LookValue.Num).value, 1e-2)

        assertEquals(
            StateTimelineBinding("breathe", BlendSpec.Token("token:motion.release"), null),
            ComponentBindings.stateTimeline(component, props, "idle"),
        )
        assertEquals(
            ComponentTimeline.ResolvedTrigger(
                "twist", mapOf("dir" to 1.0),
                BlendSpec.Milliseconds(120.0), BlendSpec.Milliseconds(220.0), "resumeStateTimeline",
            ),
            ComponentTimeline.resolveTrigger(component, "pokeRight", props, "idle", 60.0, laid.width to laid.height),
        )
    }

    @Test
    fun animatableSvgPathMorphingInStatesTransitionsAndTimelines() {
        val pill = "M 14 2 C 18 2 21 6 21 14 C 21 22 18 26 14 26 C 10 26 7 22 7 14 C 7 6 10 2 14 2 Z"
        val happy = "M 4 17 C 7 8 21 8 24 17 C 20 13 8 13 4 17 Z"
        val sleepy = "M 4 11 C 7 20 21 20 24 11 C 20 15 8 15 4 11 Z"

        // Exact cross-platform byte-for-byte parity with Web/TS, Swift, and Flutter/Dart
        assertEquals(pill, PathData.interpolate(pill, happy, 0.0))
        assertEquals(happy, PathData.interpolate(pill, happy, 1.0))
        assertEquals(
            "M14 6.125 C18.125 6.125 21.75 9.25 22.5 15.5 C21.5 18.5 18 20 14 20 C10 20 6.5 18.5 5.5 15.5 C6.25 9.25 9.875 6.125 14 6.125 Z",
            PathData.interpolate(pill, happy, 0.5),
        )
        assertEquals(
            "M14 8 C18 8 21.5 9.5 22.5 12.5 C21.75 18.75 18.125 21.875 14 21.875 C9.875 21.875 6.25 18.75 5.5 12.5 C6.5 9.5 10 8 14 8 Z",
            PathData.interpolate(pill, sleepy, 0.5),
        )
        assertEquals(
            "M4 14 C7.5 11.5 20.5 11.5 24 14 C20.5 16.5 7.5 16.5 4 14 Z",
            PathData.interpolate(happy, sleepy, 0.5),
        )

        val json = """
            {
              "bba": 0,
              "name": "morphEyeAndroid",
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
                    "d": "$pill",
                    "fill": "token:shared.surfaces.page"
                  }
                },
                "states": {
                  "idle": {},
                  "happy": { "leftEye.d": "$happy" },
                  "sleepy": { "leftEye.d": "$sleepy" }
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
                          [0, "$pill", "linear"],
                          [12, "$happy", "linear"],
                          [24, "$sleepy"]
                        ]
                      }
                    ]
                  }
                }
              }
            }
        """.trimIndent()

        val doc = Document.load(json)
        val component = doc.component!!
        val resolveColor: ColorResolver = { listOf(0.5, 0.5, 0.5, 1.0) }
        val idleLooks = ComponentResolver.looks(component, ComponentResolver.resolveProps(component, mapOf("mood" to PropValue.Text("idle"))), "idle", resolveColor)
        val happyLooks = ComponentResolver.looks(component, ComponentResolver.resolveProps(component, mapOf("mood" to PropValue.Text("happy"))), "happy", resolveColor)
        val tr = ComponentResolver.transition(component, "idle", "happy", 60.0)!!
        val midState = ComponentResolver.sample(tr, idleLooks, happyLooks, 6.0, 60.0)
        assertEquals(
            PathData.interpolate(pill, happy, 0.5),
            (midState["leftEye"]!!["d"] as LookValue.Txt).value,
        )

        val wink = ComponentTimeline.prepare(component, ComponentResolver.resolveProps(component), "wink", 60.0, emptyMap(), 28.0 to 28.0)
        assertEquals(PathData.interpolate(pill, happy, 0.5), wink.samplePaths(6.0)["leftEye"])
        assertEquals(PathData.interpolate(happy, sleepy, 0.5), wink.samplePaths(18.0)["leftEye"])
        val applied = wink.apply(18.0, idleLooks)
        assertEquals(PathData.interpolate(happy, sleepy, 0.5), (applied["leftEye"]!!["d"] as LookValue.Txt).value)
    }
}
