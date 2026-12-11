package com.brainblast.animator.playground

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.brainblast.animator.AnimatorScene3D
import com.brainblast.animator.Document
import com.brainblast.animator.rememberScene3DController

const val PRISM_GLASS_TAB = "prismGlass"

@Composable
fun PrismGlassPage(onOpenAllDemos: (() -> Unit)? = null) {
    val doc = remember { Document.load(PRISM_GLASS_MARK_JSON) }
    val controller = rememberScene3DController(doc)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0A0C12)),
    ) {
        // Subtle dot-grid background matching Studio Explore & iOS Playground
        Canvas(Modifier.fillMaxSize()) {
            val step = 20.dp.toPx()
            val dotColor = Color.White.copy(alpha = 0.09f)
            val r = 0.85.dp.toPx()
            var y = step * 0.5f
            while (y < size.height) {
                var x = step * 0.5f
                while (x < size.width) {
                    drawCircle(color = dotColor, radius = r, center = Offset(x, y))
                    x += step
                }
                y += step
            }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    BasicText(
                        "Dispersive Prism Glass",
                        style = TextStyle(color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold),
                    )
                    BasicText(
                        "Drag to orbit · Tap to spin",
                        style = TextStyle(color = Color.White.copy(alpha = 0.55f), fontSize = 13.sp),
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (onOpenAllDemos != null) {
                        BasicText(
                            "Demos",
                            modifier = Modifier
                                .background(Color.White.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                                .clickable { onOpenAllDemos() }
                                .padding(horizontal = 14.dp, vertical = 7.dp),
                            style = TextStyle(color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                        )
                    }
                    BasicText(
                        "Reset",
                        modifier = Modifier
                            .background(Color.White.copy(alpha = 0.12f), RoundedCornerShape(999.dp))
                            .clickable {
                                controller.resetOrbit()
                                controller.transition("resting")
                            }
                            .padding(horizontal = 14.dp, vertical = 7.dp),
                        style = TextStyle(color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                    )
                }
            }

            AnimatorScene3D(
                controller = controller,
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f),
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 18.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            ) {
                for (st in listOf("resting", "profile", "showcase")) {
                    val active = controller.currentState == st
                    BasicText(
                        st,
                        modifier = Modifier
                            .background(
                                if (active) Color(0xFF4F78FF) else Color.White.copy(alpha = 0.11f),
                                RoundedCornerShape(999.dp),
                            )
                            .clickable { controller.transition(st) }
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        style = TextStyle(color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                    )
                }
                BasicText(
                    "▶ spin",
                    modifier = Modifier
                        .background(Color.White.copy(alpha = 0.11f), RoundedCornerShape(999.dp))
                        .clickable { controller.runAction("spin") }
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    style = TextStyle(color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                )
            }
        }
    }
}

private const val PRISM_GLASS_MARK_JSON = """
{
  "agim": 0,
  "name": "prismGlassMark",
  "fps": 60,
  "targets": {
    "transition": {},
    "markGroup": {},
    "constellationField": {}
  },
  "scene3d": {
    "environment": "dramaticDark",
    "camera": { "fov": 28, "near": 0.1, "far": 40, "position": [0, 0, 5.8], "lookAt": [0, 0, 0] },
    "lights": [
      { "type": "ambient", "intensity": 260, "color": "#dce8ff" },
      { "type": "directional", "intensity": 1450, "color": "#ffffff", "rotation": ["-28deg", "24deg", 0] },
      { "type": "directional", "intensity": 780, "color": "#b8d4ff", "rotation": ["20deg", "-140deg", 0] }
    ],
    "materials": {
      "prismGlass": {
        "color": "#ffffff",
        "roughness": 0.02,
        "metalness": 0,
        "clearcoat": 1,
        "iridescence": 0.14,
        "transmission": 1,
        "ior": 2.0,
        "thickness": 1.45,
        "dispersion": 22,
        "attenuationColor": "#eef4ff",
        "attenuationDistance": 3.0,
        "opacity": 0.96
      },
      "orbitWire": {
        "color": "#4b5563",
        "emissive": "#334155",
        "emissiveIntensity": 0.25,
        "roughness": 0.6,
        "metalness": 0.1,
        "opacity": 0.22
      },
      "spokeWire": {
        "color": "#64748b",
        "emissive": "#475569",
        "emissiveIntensity": 0.3,
        "roughness": 0.5,
        "metalness": 0.1,
        "opacity": 0.24
      },
      "starCore": {
        "color": "#f8fafc",
        "emissive": "#e2e8f0",
        "emissiveIntensity": 1.2,
        "roughness": 0.15
      },
      "starDim": {
        "color": "#94a3b8",
        "emissive": "#64748b",
        "emissiveIntensity": 0.72,
        "roughness": 0.25
      },
      "hubBlue": {
        "color": "#60a5fa",
        "emissive": "#3b82f6",
        "emissiveIntensity": 1.15,
        "roughness": 0.15
      },
      "hubAmber": {
        "color": "#f59e0b",
        "emissive": "#d97706",
        "emissiveIntensity": 1.1,
        "roughness": 0.15
      },
      "hubCoral": {
        "color": "#fb7185",
        "emissive": "#e11d48",
        "emissiveIntensity": 1.05,
        "roughness": 0.15
      }
    },
    "nodes": [
      {
        "name": "constellationField",
        "type": "group",
        "position": [0, 0, -1.25],
        "children": [
          { "name": "ringInner", "type": "torus", "position": [0.12, -0.55, 0], "rotation": ["90deg", 0, 0], "radius": 1.05, "tubeRadius": 0.0026, "segments": 96, "tubeSegments": 8, "materials": ["orbitWire"] },
          { "name": "ringMid", "type": "torus", "position": [0.12, -0.55, 0], "rotation": ["90deg", 0, 0], "radius": 1.56, "tubeRadius": 0.0026, "segments": 108, "tubeSegments": 8, "materials": ["orbitWire"] },
          { "name": "ringOuter", "type": "torus", "position": [0.12, -0.55, 0], "rotation": ["90deg", 0, 0], "radius": 2.12, "tubeRadius": 0.0024, "segments": 120, "tubeSegments": 8, "materials": ["orbitWire"] },
          { "name": "spokeA1", "type": "cylinder", "position": [0.68, 0.38, 0.0], "rotation": [0, 0, "18deg"], "radius": 0.0014, "height": 0.86, "segments": 6, "materials": ["spokeWire"] },
          { "name": "spokeA2", "type": "cylinder", "position": [0.76, 0.30, 0.0], "rotation": [0, 0, "58deg"], "radius": 0.0014, "height": 0.94, "segments": 6, "materials": ["spokeWire"] },
          { "name": "spokeA3", "type": "cylinder", "position": [0.62, 0.24, 0.0], "rotation": [0, 0, "104deg"], "radius": 0.0014, "height": 0.82, "segments": 6, "materials": ["spokeWire"] },
          { "name": "spokeA4", "type": "cylinder", "position": [0.54, 0.42, 0.0], "rotation": [0, 0, "144deg"], "radius": 0.0014, "height": 0.76, "segments": 6, "materials": ["spokeWire"] },
          { "name": "spokeB1", "type": "cylinder", "position": [-0.36, 0.08, 0.0], "rotation": [0, 0, "68deg"], "radius": 0.0013, "height": 0.56, "segments": 6, "materials": ["spokeWire"] },
          { "name": "spokeB2", "type": "cylinder", "position": [0.44, -0.32, 0.0], "rotation": [0, 0, "118deg"], "radius": 0.0014, "height": 0.78, "segments": 6, "materials": ["spokeWire"] },
          { "name": "hubA", "type": "sphere", "position": [0.56, 0.34, 0.04], "radius": 0.024, "segments": 14, "materials": ["starCore"] },
          { "name": "nodeA1", "type": "sphere", "position": [0.34, 0.44, 0.02], "radius": 0.017, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeA2", "type": "sphere", "position": [0.74, 0.46, 0.02], "radius": 0.015, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeA3", "type": "sphere", "position": [0.84, 0.22, 0.02], "radius": 0.018, "segments": 12, "materials": ["starDim"] },
          { "name": "nodeA4", "type": "sphere", "position": [0.44, 0.16, 0.03], "radius": 0.020, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeA5", "type": "sphere", "position": [0.18, 0.36, 0.02], "radius": 0.016, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeA6", "type": "sphere", "position": [0.64, 0.04, 0.02], "radius": 0.016, "segments": 10, "materials": ["hubBlue"] },
          { "name": "nodeA7", "type": "sphere", "position": [0.48, 0.56, 0.01], "radius": 0.013, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeA8", "type": "sphere", "position": [0.66, 0.26, 0.02], "radius": 0.013, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeA9", "type": "sphere", "position": [0.28, 0.24, 0.02], "radius": 0.014, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeA10", "type": "sphere", "position": [0.96, 0.42, 0.0], "radius": 0.016, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeA11", "type": "sphere", "position": [1.08, 0.24, 0.0], "radius": 0.018, "segments": 10, "materials": ["starCore"] },
          { "name": "hubB", "type": "sphere", "position": [0.48, -0.34, 0.04], "radius": 0.024, "segments": 14, "materials": ["hubBlue"] },
          { "name": "nodeB1", "type": "sphere", "position": [0.24, -0.22, 0.03], "radius": 0.018, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeB2", "type": "sphere", "position": [0.72, -0.46, 0.03], "radius": 0.019, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeB3", "type": "sphere", "position": [0.92, -0.28, 0.02], "radius": 0.015, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeB4", "type": "sphere", "position": [0.38, -0.56, 0.02], "radius": 0.016, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeB5", "type": "sphere", "position": [0.12, -0.44, 0.02], "radius": 0.017, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeB6", "type": "sphere", "position": [0.58, -0.20, 0.02], "radius": 0.014, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeB7", "type": "sphere", "position": [0.30, -0.36, 0.02], "radius": 0.014, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeO1", "type": "sphere", "position": [-0.34, 0.12, 0.02], "radius": 0.016, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeO2", "type": "sphere", "position": [-0.22, -0.06, 0.02], "radius": 0.013, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeO3", "type": "sphere", "position": [-0.48, -0.14, 0.02], "radius": 0.014, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeO4", "type": "sphere", "position": [-0.14, 0.24, 0.02], "radius": 0.013, "segments": 10, "materials": ["starCore"] },
          { "name": "nodeO5", "type": "sphere", "position": [-0.66, 0.26, 0.03], "radius": 0.018, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeO6", "type": "sphere", "position": [-0.74, -0.22, 0.03], "radius": 0.018, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeO7", "type": "sphere", "position": [-0.46, -0.52, 0.03], "radius": 0.017, "segments": 12, "materials": ["starCore"] },
          { "name": "nodeO8", "type": "sphere", "position": [-0.38, 0.54, 0.03], "radius": 0.016, "segments": 10, "materials": ["starDim"] },
          { "name": "nodeO9", "type": "sphere", "position": [-0.84, 0.04, 0.02], "radius": 0.013, "segments": 10, "materials": ["starDim"] },
          { "name": "hubLeft", "type": "sphere", "position": [-1.22, 0.34, -0.05], "radius": 0.024, "segments": 14, "materials": ["hubAmber"] },
          { "name": "nodeL1", "type": "sphere", "position": [-1.05, 0.46, -0.05], "radius": 0.013, "segments": 10, "materials": ["starDim"] },
          { "name": "hubBotLeft", "type": "sphere", "position": [-1.10, -0.56, -0.05], "radius": 0.022, "segments": 14, "materials": ["starDim"] },
          { "name": "hubBotRight", "type": "sphere", "position": [1.14, -0.58, -0.05], "radius": 0.024, "segments": 14, "materials": ["hubCoral"] },
          { "name": "nodeTop", "type": "sphere", "position": [-0.04, 0.96, -0.05], "radius": 0.022, "segments": 14, "materials": ["hubBlue"] }
        ]
      },
      {
        "name": "markGroup",
        "type": "group",
        "rotation": ["6deg", "-12deg", "2deg"],
        "blendTrack": "x-pose",
        "children": [
          {
            "name": "glassMark",
            "type": "extrude",
            "d": "M466.344 0C536.588 0 593.528 56.9427 593.528 127.185C593.528 197.427 536.588 254.369 466.344 254.369L592.498 380.525C608.523 396.549 597.174 423.949 574.514 423.949H211.974C94.9043 423.949 0 329.044 0 211.974C0 94.9043 94.9043 0 211.974 0H466.344ZM211.974 84.7898C141.732 84.7898 84.7897 141.732 84.7897 211.974C84.7897 282.216 141.732 339.159 211.974 339.159C282.216 339.159 339.159 282.216 339.159 211.974C339.159 141.732 282.216 84.7898 211.974 84.7898Z",
            "depth": 128,
            "chamferRadius": 26,
            "bevelSegments": 12,
            "curveSegments": 40,
            "center": true,
            "flipY": true,
            "scale": [0.0024, 0.0024, 0.0024],
            "materials": ["prismGlass", "prismGlass", "prismGlass"]
          }
        ]
      }
    ],
    "initialState": "resting",
    "states": {
      "resting": {
        "nodes": {
          "markGroup": { "rotateX": "6deg", "rotateY": "-12deg", "rotateZ": "2deg", "scaleX": 1, "scaleY": 1, "scaleZ": 1 }
        }
      },
      "profile": {
        "nodes": {
          "markGroup": { "rotateX": "14deg", "rotateY": "-44deg", "rotateZ": "-4deg", "scaleX": 1.04, "scaleY": 1.04, "scaleZ": 1.04 }
        }
      },
      "showcase": {
        "nodes": {
          "markGroup": { "rotateX": "-10deg", "rotateY": "32deg", "rotateZ": "6deg", "scaleX": 1.08, "scaleY": 1.08, "scaleZ": 1.08 }
        }
      }
    },
    "transitions": [
      { "from": "*", "to": "*", "timeline": "poseSpring", "target": "transition" }
    ],
    "actions": {
      "spin": { "timeline": "tapSpin" }
    },
    "idle": {
      "timeline": "ambientFloat",
      "speed": 1
    },
    "interaction": {
      "orbit": {
        "target": "markGroup",
        "yawSensitivity": 0.55,
        "pitchSensitivity": 0.4,
        "minPitch": "-42deg",
        "maxPitch": "42deg",
        "maxOrbitPitch": "42deg"
      },
      "tap": [
        { "whenState": ["resting", "profile", "showcase"], "action": "spin", "emit": "prismGlass.spun" }
      ]
    }
  },
  "timelines": {
    "poseSpring": {
      "duration": 54,
      "tracks": [
        { "target": "transition", "prop": "x-pose", "keys": [[0, 0, "springResponse(0.55, 0.74)"], [54, 1]] }
      ]
    },
    "tapSpin": {
      "duration": 48,
      "tracks": [
        { "target": "markGroup", "prop": "rotateY", "keys": [[0, 0, "cubic(0.18, 0.9, 0.28, 1)"], [48, "360deg"]] },
        { "target": "markGroup", "prop": "translateY", "keys": [[0, 0, "easeOut"], [16, 0.16, "springResponse(0.45, 0.68)"], [48, 0]] }
      ]
    },
    "ambientFloat": {
      "duration": 240,
      "tracks": [
        { "target": "markGroup", "prop": "translateY", "keys": [[0, -0.025, "easeInOut"], [120, 0.035, "easeInOut"], [240, -0.025]] },
        { "target": "markGroup", "prop": "rotateY", "keys": [[0, "-6deg", "easeInOut"], [120, "8deg", "easeInOut"], [240, "-6deg"]] },
        { "target": "markGroup", "prop": "rotateX", "keys": [[0, "-3deg", "easeInOut"], [120, "4deg", "easeInOut"], [240, "-3deg"]] },
        { "target": "markGroup", "prop": "rotateZ", "keys": [[0, "3deg", "easeInOut"], [120, "-3deg", "easeInOut"], [240, "3deg"]] },
        { "target": "constellationField", "prop": "translateX", "keys": [[0, -0.08, "easeInOut"], [120, 0.08, "easeInOut"], [240, -0.08]] },
        { "target": "constellationField", "prop": "rotateZ", "keys": [[0, "-4deg", "easeInOut"], [120, "4deg", "easeInOut"], [240, "-4deg"]] }
      ]
    }
  }
}
"""
