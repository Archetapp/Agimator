import Agimator
import AgimatorLibrary
import SwiftUI
import UIKit

/// Interactive 3D Showcase tab hosting native Metal-backed SceneKit `BBAScene3DView` documents,
/// featuring Orbi 3D and the Dispersive Prism Glass Mark.
@MainActor
final class Scene3DViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(red: 0.965, green: 0.969, blue: 0.984, alpha: 1)
    let host = UIHostingController(rootView: Scene3DShowcaseRootView())
    host.view.backgroundColor = .clear
    host.view.translatesAutoresizingMaskIntoConstraints = false
    addChild(host)
    view.addSubview(host.view)
    host.didMove(toParent: self)
    NSLayoutConstraint.activate([
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
  }
}

private enum Scene3DDemo: String {
  case orbi3d
  case prismGlass
}

private struct Scene3DShowcaseRootView: View {
  @State private var demo: Scene3DDemo = .orbi3d

  var body: some View {
    switch demo {
    case .orbi3d:
      Orbi3DShowcaseView(onSwitchDemo: { demo = .prismGlass })
    case .prismGlass:
      PrismGlassShowcaseView(onSwitchDemo: { demo = .orbi3d })
    }
  }
}

private struct Orbi3DShowcaseView: View {
  let onSwitchDemo: () -> Void
  @StateObject private var controller: BBAScene3DController
  @State private var selectedBody: String = "cloud"
  @State private var selectedPalette: String = "ink"
  @State private var lastEvent: String?

  private static let moods = ["idle", "curious", "happy", "surprised", "shy", "thinking", "sleepy", "wink", "dizzy"]
  private static let bodies = ["cloud", "blob", "dot", "star", "sparkle", "flower"]
  private static let palettes: [(id: String, color: Color)] = [
    ("ink", Color(red: 0.16, green: 0.21, blue: 0.34)),
    ("pebble", Color(red: 0.62, green: 0.66, blue: 0.72)),
    ("sky", Color(red: 0.44, green: 0.74, blue: 0.98)),
    ("sage", Color(red: 0.50, green: 0.80, blue: 0.62)),
    ("butter", Color(red: 0.99, green: 0.86, blue: 0.48)),
    ("lilac", Color(red: 0.78, green: 0.66, blue: 0.96)),
  ]
  private static let actions: [(id: String, label: String)] = [
    ("celebrate", "▶ celebrate"),
    ("pat", "▶ pat"),
    ("giggle", "▶ giggle"),
    ("hurt", "▶ hurt"),
  ]

  init(onSwitchDemo: @escaping () -> Void) {
    self.onSwitchDemo = onSwitchDemo
    let doc = try! Orbi3d.document.get()
    let resolver = doc.theme?.colorResolver(.light)
    _controller = StateObject(wrappedValue: try! BBAScene3DController(document: doc, resolveColor: resolver))
  }

  var body: some View {
    ZStack {
      Color(red: 0.965, green: 0.969, blue: 0.984).ignoresSafeArea()
      DotGridBackground(dotColor: Color(red: 0.12, green: 0.16, blue: 0.28).opacity(0.08))
        .ignoresSafeArea()

      VStack(spacing: 0) {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            Text("Orbi 3D")
              .font(.headline.weight(.bold))
              .foregroundStyle(Color(red: 0.12, green: 0.16, blue: 0.28))
            Text(lastEvent.map { "Event: \($0)" } ?? "Drag to orbit · Tap to poke, pat & tickle")
              .font(.caption)
              .foregroundStyle(Color(red: 0.12, green: 0.16, blue: 0.28).opacity(0.62))
          }
          Spacer()
          HStack(spacing: 8) {
            Button("Glass") { onSwitchDemo() }
              .font(.caption.weight(.semibold))
              .padding(.horizontal, 12)
              .padding(.vertical, 6)
              .background(Color.black.opacity(0.07), in: Capsule())
              .foregroundStyle(Color(red: 0.12, green: 0.16, blue: 0.28))
            Button("Reset") {
              lastEvent = nil
              controller.clearOrbit()
              controller.transition(to: "idle")
            }
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Color.black.opacity(0.07), in: Capsule())
            .foregroundStyle(Color(red: 0.12, green: 0.16, blue: 0.28))
          }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)

        BBAScene3DRepresentable(controller: controller, interactive: true)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .onAppear {
            controller.onEvent = { ev in lastEvent = ev }
            controller.setPaused(false)
          }
          .onDisappear {
            controller.setPaused(true)
          }

        VStack(spacing: 10) {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(Self.moods, id: \.self) { mood in
                let active = controller.currentState == mood
                Button(mood) {
                  controller.transition(to: mood)
                }
                .font(.subheadline.weight(.medium))
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(
                  active ? Color(red: 0.20, green: 0.36, blue: 0.88) : Color.black.opacity(0.07),
                  in: Capsule()
                )
                .foregroundStyle(active ? .white : Color(red: 0.12, green: 0.16, blue: 0.28))
              }
            }
            .padding(.horizontal, 16)
          }

          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(Self.bodies, id: \.self) { shape in
                let active = selectedBody == shape
                Button(shape) {
                  selectedBody = shape
                  controller.setProps(["body": .text(shape)])
                }
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(
                  active ? Color(red: 0.14, green: 0.18, blue: 0.30) : Color.black.opacity(0.06),
                  in: Capsule()
                )
                .foregroundStyle(active ? .white : Color(red: 0.12, green: 0.16, blue: 0.28))
              }

              Divider().frame(height: 18)

              ForEach(Self.actions, id: \.id) { act in
                Button(act.label) {
                  controller.runAction(act.id)
                }
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(Color.white, in: Capsule())
                .overlay(Capsule().stroke(Color.black.opacity(0.08), lineWidth: 1))
                .foregroundStyle(Color(red: 0.12, green: 0.16, blue: 0.28))
              }
            }
            .padding(.horizontal, 16)
          }

          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(Self.palettes, id: \.id) { pal in
                let active = selectedPalette == pal.id
                Button {
                  selectedPalette = pal.id
                  controller.setProps(["palette": .text(pal.id)])
                } label: {
                  HStack(spacing: 6) {
                    Circle()
                      .fill(pal.color)
                      .frame(width: 12, height: 12)
                      .overlay(Circle().stroke(Color.black.opacity(0.15), lineWidth: 0.8))
                    Text(pal.id)
                      .font(.caption.weight(.semibold))
                      .fixedSize()
                  }
                  .padding(.horizontal, 12)
                  .padding(.vertical, 6)
                  .background(
                    active ? Color.white : Color.black.opacity(0.05),
                    in: Capsule()
                  )
                  .overlay(
                    Capsule().stroke(active ? Color(red: 0.20, green: 0.36, blue: 0.88) : Color.clear, lineWidth: 1.5)
                  )
                  .foregroundStyle(Color(red: 0.12, green: 0.16, blue: 0.28))
                }
              }
            }
            .padding(.horizontal, 16)
          }
        }
        .padding(.bottom, 16)
      }
    }
  }
}

private struct PrismGlassShowcaseView: View {
  let onSwitchDemo: () -> Void
  @StateObject private var controller: BBAScene3DController

  init(onSwitchDemo: @escaping () -> Void) {
    self.onSwitchDemo = onSwitchDemo
    let doc = try! BBADocument(json: Self.prismGlassMarkJSON)
    _controller = StateObject(wrappedValue: try! BBAScene3DController(document: doc))
  }

  var body: some View {
    ZStack {
      Color(red: 0.051, green: 0.063, blue: 0.086).ignoresSafeArea()
      DotGridBackground(dotColor: Color.white.opacity(0.09))
        .ignoresSafeArea()

      VStack(spacing: 0) {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            Text("Dispersive Prism Glass")
              .font(.headline.weight(.semibold))
              .foregroundStyle(.white)
            Text("Drag to orbit · Tap to spin")
              .font(.caption)
              .foregroundStyle(.white.opacity(0.62))
          }
          Spacer()
          HStack(spacing: 8) {
            Button("Orbi 3D") { onSwitchDemo() }
              .font(.caption.weight(.semibold))
              .padding(.horizontal, 12)
              .padding(.vertical, 6)
              .background(.white.opacity(0.12), in: Capsule())
              .foregroundStyle(.white)
            Button("Reset") {
              controller.clearOrbit()
              controller.transition(to: "resting")
            }
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(.white.opacity(0.1), in: Capsule())
            .foregroundStyle(.white)
          }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)

        BBAScene3DRepresentable(controller: controller, interactive: true)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .onAppear { controller.setPaused(false) }
          .onDisappear { controller.setPaused(true) }

        HStack(spacing: 10) {
          ForEach(["resting", "profile", "showcase"], id: \.self) { st in
            let active = controller.currentState == st
            Button(st) {
              controller.transition(to: st)
            }
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(
              active ? Color(red: 0.32, green: 0.48, blue: 0.96) : Color.white.opacity(0.10),
              in: Capsule()
            )
            .foregroundStyle(.white)
          }
          Button("▶ spin") {
            controller.runAction("spin")
          }
          .font(.subheadline.weight(.medium))
          .padding(.horizontal, 14)
          .padding(.vertical, 8)
          .background(Color.white.opacity(0.10), in: Capsule())
          .foregroundStyle(.white)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 18)
      }
    }
  }

  private static let prismGlassMarkJSON = """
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
}

private struct DotGridBackground: View {
  var dotColor: Color = Color.white.opacity(0.09)

  var body: some View {
    Canvas { ctx, size in
      let step: CGFloat = 20
      var y: CGFloat = 10
      while y < size.height {
        var x: CGFloat = 10
        while x < size.width {
          ctx.fill(Path(ellipseIn: CGRect(x: x - 0.8, y: y - 0.8, width: 1.6, height: 1.6)), with: .color(dotColor))
          x += step
        }
        y += step
      }
    }
  }
}
