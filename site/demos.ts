import {
  checkDocument,
  checkTheme,
  type Document,
  type RGBA,
  type Theme,
} from "../web/src/index.js";

/**
 * Self-contained Agimator theme (Light & Dark) used by the landing page's
 * live DomComponent and Scene3D demos so toggling Light/Dark on the site
 * immediately re-skins the actual Agimator runtime components.
 */
export const DEMO_THEME_RAW = {
  name: "agimatorSite",
  bbaTheme: 0,
  appearances: ["light", "dark"],
  fonts: {
    rounded: {
      ios: "rounded",
      android: "sans-serif",
      web: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Rounded", system-ui, sans-serif',
    },
    text: {
      ios: "default",
      android: "sans-serif",
      web: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", system-ui, sans-serif',
    },
  },
  textStyles: {
    "type.hero": {
      font: "rounded",
      size: 16,
      weight: 700,
      lineHeight: 21,
      doc: "Hero tactile button label",
    },
    "type.compact": {
      font: "rounded",
      size: 14,
      weight: 700,
      lineHeight: 18,
      doc: "Compact tactile button label",
    },
    "type.subtitle": {
      font: "text",
      size: 12,
      weight: 500,
      lineHeight: 16,
      doc: "Secondary helper line inside button",
    },
    "type.railLabel": {
      font: "text",
      size: 9.5,
      weight: 600,
      lineHeight: 11,
      tracking: 0,
      doc: "Agimator Studio left navigation rail tab label",
    },
  },
  motion: {
    "motion.press": { duration: 0.09, easing: "easeOut" },
    "motion.release": { duration: 0.24, easing: "springResponse(0.28, 0.72)" },
    "motion.hover": { duration: 0.14, easing: "easeOut" },
  },
  colors: {
    "surface.page": { light: "#f6f8fc", dark: "#0b0e14" },
    "surface.card": { light: "#ffffff", dark: "#151a26" },
    "surface.elevated": { light: "#eef2f8", dark: "#1e2536" },
    "border.default": { light: "#cbd5e1", dark: "#334155" },
    "border.strong": { light: "#94a3b8", dark: "#475569" },
    "text.primary": { light: "#0f172a", dark: "#f4f6fb" },
    "text.secondary": { light: "#475569", dark: "#9aa5be" },
    "text.onAccent": { light: "#ffffff", dark: "#ffffff" },
    "accent.primary": { light: "#2563eb", dark: "#3b82f6" },
    "accent.primaryEdge": { light: "#1d4ed8", dark: "#1e40af" },
    "accent.agent": { light: "#7c3aed", dark: "#8b5cf6" },
    "accent.agentEdge": { light: "#5b21b6", dark: "#5b21b6" },
    "accent.success": { light: "#16a34a", dark: "#22c55e" },
    "accent.successEdge": { light: "#15803d", dark: "#15803d" },
    "disabled.fill": { light: "#e2e8f0", dark: "#232938" },
    "disabled.text": { light: "#94a3b8", dark: "#64748b" },
    "focus.ring": { light: "#3b82f6", dark: "#60a5fa" },
    "shadow.drop": { light: "#0f172a", dark: "#000000" },
    "confetti.blue": { light: "#3b82f6", dark: "#60a5fa" },
    "confetti.violet": { light: "#8b5cf6", dark: "#a78bfa" },
    "confetti.green": { light: "#22c55e", dark: "#4ade80" },
    "confetti.amber": { light: "#f59e0b", dark: "#fbbf24" },
    "confetti.pink": { light: "#ec4899", dark: "#f472b6" },
    "confetti.cyan": { light: "#06b6d4", dark: "#22d3ee" },
    "brand.agimator.start": { light: "#2563eb", dark: "#2563eb" },
    "brand.agimator.mid": { light: "#4f46e5", dark: "#4f46e5" },
    "brand.agimator.end": { light: "#7c3aed", dark: "#7c3aed" },
    "brand.agimator.inkStart": { light: "#232732", dark: "#232732" },
    "brand.agimator.inkEnd": { light: "#0e1015", dark: "#0e1015" },
    "brand.agimator.foreground": { light: "#ffffff", dark: "#ffffff" },
    "brand.agimator.beam": { light: "#93c5fd", dark: "#93c5fd" },
    "studio.rail.control": { light: "#eef0f4", dark: "#202531" },
    "studio.rail.accent": { light: "#2563eb", dark: "#3b82f6" },
    "studio.rail.accentSoft": { light: "#2563eb1a", dark: "#3b82f629" },
    "studio.rail.muted": { light: "#6b7280", dark: "#94a3b8" },
    "studio.rail.ink": { light: "#111827", dark: "#f3f4f6" },
    "studio.rail.cardSurface": { light: "#f8f9fb", dark: "#181c25" },
    "studio.rail.cardActiveSurface": { light: "#e7effd", dark: "#1c2a44" },
  },
};

export const DEMO_THEME: Theme = (() => {
  const checked = checkTheme(DEMO_THEME_RAW);
  if (!checked.theme) {
    throw new Error(`Invalid demo theme: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return checked.theme;
})();

/**
 * Live 2.5D Tactile Depth Button (.agim component)
 * Demonstrates extruded 3D ledge geometry, real native text layout,
 * semantic Light/Dark tokens, spring transitions, variants, states, and focus ring.
 */
export const TACTILE_BUTTON_RAW = {
  agim: 0,
  name: "tactileButton",
  doc: "Interactive 2.5D extruded action button with semantic Light/Dark theme tokens, variant presets, spring press physics, and keyboard focus ring.",
  fps: 60,
  component: {
    props: {
      title: { type: "text", default: "SHIP TO 3 PLATFORMS", doc: "Primary button label" },
      subtitle: { type: "text", default: "Swift · Web · Android", doc: "Optional helper line" },
      role: {
        type: "enum",
        values: ["primary", "agent", "success", "secondary"],
        default: "primary",
        doc: "Semantic palette preset",
      },
      size: {
        type: "enum",
        values: ["hero", "compact"],
        default: "hero",
        doc: "Height, padding and corner radius preset",
      },
      showSubtitle: { type: "bool", default: false, doc: "Shows a second line under the title" },
      enabled: { type: "bool", default: true, doc: "Flattens the 3D ledge when disabled" },
    },
    width: "hug",
    height: "hug",
    variants: {
      role: {
        agent: {
          "face.fill": "token:accent.agent",
          "face.extrudeFill": "token:accent.agentEdge",
        },
        success: {
          "face.fill": "token:accent.success",
          "face.extrudeFill": "token:accent.successEdge",
        },
        secondary: {
          "face.fill": "token:surface.card",
          "face.stroke": "token:border.strong",
          "face.strokeWidth": 1.5,
          "face.extrudeFill": "token:border.default",
          "gloss.opacity": 0,
          "label.color": "token:text.primary",
          "sub.color": "token:text.secondary",
        },
      },
      size: {
        compact: {
          "face.cornerRadius": 11,
          "face.extrude": 4,
          "face.minHeight": 40,
          "gloss.cornerRadius": 11,
          "content.padding": [8, 18, 8, 18],
          "label.style": "token:type.compact",
          states: { hovered: { "face.extrude": 6 } },
        },
      },
      showSubtitle: {
        true: {
          "sub.height": "hug",
          "sub.opacity": 0.85,
        },
      },
    },
    states: {
      idle: {},
      hovered: {
        "face.extrude": 8,
        "face.shadowRadius": 14,
        "face.shadowOffsetY": 8,
      },
      pressed: {
        "face.extrude": 0,
        "face.shadowOpacity": 0,
        "face.shadowRadius": 0,
        "face.shadowOffsetY": 0,
      },
      disabled: {
        "face.extrude": 0,
        "face.shadowOpacity": 0,
        "face.fill": "token:disabled.fill",
        "gloss.opacity": 0,
        "label.color": "token:disabled.text",
        "sub.color": "token:disabled.text",
      },
    },
    machine: [
      { when: { enabled: false }, state: "disabled" },
      { when: { pressed: true }, state: "pressed" },
      { when: { hovered: true }, state: "hovered" },
      { state: "idle" },
    ],
    transitions: [
      { to: "pressed", motion: "token:motion.press" },
      { from: "pressed", motion: "token:motion.release" },
      { to: "hovered", motion: "token:motion.hover" },
      { from: "hovered", motion: "token:motion.hover" },
    ],
    events: {
      tap: { doc: "Fired on press release inside the button while enabled" },
    },
    accessibility: {
      role: "button",
      label: "=title",
      disabledWhen: { enabled: false },
      focusRing: { part: "face", color: "token:focus.ring", width: 3, offset: 3 },
    },
    parts: {
      body: {
        type: "group",
        width: "hug",
        height: "hug",
        children: {
          face: {
            type: "rect",
            width: "hug",
            height: "hug",
            minWidth: 236,
            minHeight: 54,
            cornerRadius: 15,
            cornerStyle: "continuous",
            extrude: 6,
            extrudeFill: "token:accent.primaryEdge",
            fill: "token:accent.primary",
            shadowColor: "token:shadow.drop",
            shadowOpacity: 0.28,
            shadowRadius: 10,
            shadowOffsetY: 6,
            children: {
              gloss: {
                type: "rect",
                cornerRadius: 15,
                cornerStyle: "continuous",
                gradient: {
                  colors: ["token:text.onAccent alpha(0.22)", "token:text.onAccent alpha(0)"],
                  start: [0.5, 0],
                  end: [0.5, 0.52],
                },
              },
              content: {
                type: "group",
                stack: "column",
                width: "hug",
                height: "hug",
                padding: [13, 28, 13, 28],
                gap: 2,
                alignX: "center",
                alignY: "center",
                children: {
                  label: {
                    type: "text",
                    text: "=title",
                    style: "token:type.hero",
                    color: "token:text.onAccent",
                    textAlign: "center",
                  },
                  sub: {
                    type: "text",
                    text: "=subtitle",
                    style: "token:type.subtitle",
                    color: "token:text.onAccent",
                    textAlign: "center",
                    height: 0,
                    opacity: 0,
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

/**
 * Hero & Playground 3D PBR Scene #1: Agimator Medallion & Faceted Prism
 * Pure declarative scene3d geometry (lathe, torus, cylinder, sparkle),
 * procedural PBR textures (radialMetal, knurledEdge, holoFoil, brushedMetal),
 * clearcoat, iridescence, spring transitions, idle float, drag orbit, tap spin.
 */
export const HERO_MEDALLION_RAW = {
  agim: 0,
  name: "agimatorMedallion",
  doc: "Interactive 3D PBR medallion with lathe-sculpted beveled rim, holographic prism core, twinkling sparkles, spring transitions, and tap spin action.",
  fps: 60,
  targets: {
    transition: { doc: "Spring blend curve between resting, showcase, and exploded states" },
    coinGroup: { doc: "One-shot flip spin and lift on tap" },
  },
  scene3d: {
    environment: "warmJewelry",
    camera: { fov: 34, near: 0.1, far: 40, position: [0, 0.12, 5.4], lookAt: [0, 0, 0] },
    lights: [
      { type: "directional", intensity: 950, color: "#fff7ea", rotation: [-0.45, 0.55, 0] },
      { type: "directional", intensity: 640, color: "#a5c8ff", rotation: [0.3, -2.15, 0] },
      { type: "directional", intensity: 420, color: "#d8b4fe", rotation: [-0.75, 2.7, 0] },
      { type: "ambient", intensity: 360, color: "#eef2ff" },
    ],
    materials: {
      goldRim: {
        color: "#f6c96b",
        texture: "procedural:radialMetal",
        roughness: 0.24,
        metalness: 0.88,
        clearcoat: 0.5,
      },
      knurledGold: {
        color: "#e6b450",
        texture: "procedural:knurledEdge",
        roughness: 0.32,
        metalness: 0.9,
        wrap: "repeat",
      },
      cobaltFace: {
        color: "#1e3a8a",
        texture: "procedural:holoFoil",
        roughness: 0.22,
        metalness: 0.65,
        clearcoat: 0.9,
        iridescence: 0.82,
      },
      prismCore: {
        color: "#60a5fa",
        roughness: 0.08,
        metalness: 0.2,
        emissive: "#6366f1",
        emissiveIntensity: 0.55,
        clearcoat: 1,
        iridescence: 0.95,
        opacity: 0.92,
      },
      sparkleTint: {
        color: "#ffffff",
        emissive: "#e0e7ff",
        emissiveIntensity: 1.0,
      },
    },
    nodes: [
      {
        name: "coinGroup",
        type: "group",
        rotation: ["10deg", "-18deg", 0],
        blendTrack: "x-pose",
        children: [
          {
            name: "coinDish",
            type: "lathe",
            rotation: ["90deg", 0, 0],
            segments: 72,
            profile: [
              [0.0, 0.14],
              [0.72, 0.14],
              [0.86, 0.22],
              [1.06, 0.22],
              [1.14, 0.14],
              [1.14, -0.14],
              [1.06, -0.22],
              [0.86, -0.22],
              [0.72, -0.14],
              [0.0, -0.14],
            ],
            materials: ["goldRim"],
          },
          {
            name: "knurledBand",
            type: "cylinder",
            rotation: ["90deg", 0, 0],
            radius: 1.155,
            height: 0.24,
            segments: 72,
            materials: ["knurledGold", "goldRim", "goldRim"],
          },
          {
            name: "holoInlayFront",
            type: "cylinder",
            position: [0, 0, 0.135],
            rotation: ["90deg", 0, 0],
            radius: 0.84,
            height: 0.03,
            segments: 64,
            materials: ["cobaltFace", "cobaltFace", "cobaltFace"],
          },
          {
            name: "holoInlayBack",
            type: "cylinder",
            position: [0, 0, -0.135],
            rotation: ["90deg", 0, 0],
            radius: 0.84,
            height: 0.03,
            segments: 64,
            materials: ["cobaltFace", "cobaltFace", "cobaltFace"],
          },
          {
            name: "bezelRingFront",
            type: "torus",
            position: [0, 0, 0.19],
            rotation: ["90deg", 0, 0],
            radius: 0.96,
            tubeRadius: 0.065,
            segments: 64,
            tubeSegments: 24,
            materials: ["goldRim"],
          },
          {
            name: "bezelRingBack",
            type: "torus",
            position: [0, 0, -0.19],
            rotation: ["90deg", 0, 0],
            radius: 0.96,
            tubeRadius: 0.065,
            segments: 64,
            tubeSegments: 24,
            materials: ["goldRim"],
          },
          {
            name: "gemEmblem",
            type: "lathe",
            position: [0, 0, 0.15],
            rotation: ["90deg", 0, 0],
            segments: 8,
            flatShading: true,
            profile: [
              [0.0, 0.24],
              [0.24, 0.22],
              [0.46, 0.07],
              [0.42, 0.0],
              [0.0, -0.02],
            ],
            materials: ["prismCore"],
          },
          {
            name: "gemEmblemBack",
            type: "lathe",
            position: [0, 0, -0.15],
            rotation: ["-90deg", 0, 0],
            segments: 8,
            flatShading: true,
            profile: [
              [0.0, 0.24],
              [0.24, 0.22],
              [0.46, 0.07],
              [0.42, 0.0],
              [0.0, -0.02],
            ],
            materials: ["prismCore"],
          },
          {
            name: "glintTop",
            type: "sparkle",
            position: [0.84, 0.78, 0.34],
            size: 0.34,
            phase: 0.2,
            speed: 1.6,
            materials: ["sparkleTint"],
          },
          {
            name: "glintBottom",
            type: "sparkle",
            position: [-0.92, -0.68, 0.28],
            size: 0.26,
            phase: 2.1,
            speed: 1.3,
            materials: ["sparkleTint"],
          },
        ],
      },
    ],
    initialState: "resting",
    states: {
      resting: {
        nodes: {
          coinGroup: { rotateX: "10deg", rotateY: "-18deg", rotateZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1 },
        },
      },
      showcase: {
        nodes: {
          coinGroup: { rotateX: "-8deg", rotateY: "202deg", rotateZ: "6deg", scaleX: 1.08, scaleY: 1.08, scaleZ: 1.08 },
        },
      },
      exploded: {
        nodes: {
          coinGroup: { rotateX: "14deg", rotateY: "-34deg", rotateZ: 0, scaleX: 0.96, scaleY: 0.96, scaleZ: 0.96 },
          gemEmblem: { translateZ: 0.62 },
          bezelRingFront: { translateZ: 0.42 },
          bezelRingBack: { translateZ: -0.42 },
        },
      },
    },
    transitions: [
      { from: "*", to: "*", timeline: "poseSpring", target: "transition" },
    ],
    actions: {
      spin: { timeline: "tapSpin" },
    },
    idle: {
      timeline: "ambientFloat",
      speed: 1,
    },
    interaction: {
      orbit: {
        target: "coinGroup",
        yawSensitivity: 0.55,
        pitchSensitivity: 0.4,
        minPitch: "-42deg",
        maxPitch: "42deg",
        maxOrbitPitch: "42deg",
      },
      tap: [
        { whenState: ["resting", "showcase", "exploded"], action: "spin", emit: "medallion.spun" },
      ],
    },
  },
  timelines: {
    poseSpring: {
      duration: 54,
      tracks: [
        {
          target: "transition",
          prop: "x-pose",
          keys: [
            [0, 0, "springResponse(0.55, 0.72)"],
            [54, 1],
          ],
        },
      ],
    },
    tapSpin: {
      duration: 46,
      tracks: [
        {
          target: "coinGroup",
          prop: "rotateY",
          keys: [
            [0, 0, "cubic(0.18, 0.9, 0.28, 1)"],
            [46, "360deg"],
          ],
        },
        {
          target: "coinGroup",
          prop: "translateY",
          keys: [
            [0, 0, "easeOut"],
            [14, 0.24, "springResponse(0.45, 0.65)"],
            [46, 0],
          ],
        },
      ],
      cues: [
        { at: 1, emit: "haptic.impact", value: 0.8 },
        { at: 42, emit: "spin.settled", value: 1 },
      ],
    },
    ambientFloat: {
      duration: 240,
      tracks: [
        {
          target: "coinGroup",
          prop: "translateY",
          keys: [
            [0, 0, "easeInOut"],
            [120, 0.11, "easeInOut"],
            [240, 0],
          ],
        },
        {
          target: "coinGroup",
          prop: "rotateY",
          keys: [
            [0, "-4deg", "easeInOut"],
            [120, "6deg", "easeInOut"],
            [240, "-4deg"],
          ],
        },
      ],
    },
  },
};

/**
 * Playground 3D PBR Scene #2: Interactive Hardcover Book with curved peelingSheet page turns
 */
export const HARDCOVER_BOOK_RAW = {
  agim: 0,
  name: "agimatorFieldGuide",
  doc: "Declarative 3D hardcover book with curved peelingSheet page turns, procedural paper edges, linen cloth texture, spring open/close transition, and parameterized thickness.",
  fps: 60,
  params: {
    pages: { default: 18, min: 6, max: 32, doc: "Controls page block thickness" },
  },
  targets: {
    transition: { doc: "Normalized spring curves for book open/close" },
    pageTurn: { doc: "Curved peeling 3D paper sheet progress and settle rock" },
  },
  scene3d: {
    environment: "studio",
    let: {
      bookWidth: 1.98,
      bookHeight: 2.24,
      boardThickness: 0.052,
      spineThickness: 0.058,
      boardOverhang: 0.055,
      pageW: "bookWidth - boardOverhang",
      pageH: "bookHeight - boardOverhang * 2",
      pageDepth: "0.20 + ((clamp(pages, 6, 32) - 6) / 26) * 0.24",
      totalSpineDepth: "pageDepth + boardThickness * 2",
    },
    camera: { fov: 32, near: 0.1, far: 50, position: [-0.04, 0.05, 6.6], lookAt: [0, 0, 0] },
    lights: [
      { type: "directional", intensity: 900, color: "#ffffff", rotation: [-0.42, 0.48, 0] },
      { type: "directional", intensity: 580, color: "#dbeafe", rotation: [0.24, -2.2, 0] },
      { type: "ambient", intensity: 430, color: "#f8fafc" },
    ],
    materials: {
      clothEdge: { color: "slot:clothColor", texture: "procedural:linenCloth", roughness: 0.7, metalness: 0.06 },
      frontCover: { texture: "slot:frontCover", color: "#ffffff", roughness: 0.34, metalness: 0.08, clearcoat: 0.35 },
      backCover: { color: "slot:clothColor", texture: "procedural:linenCloth", roughness: 0.55, metalness: 0.05 },
      spine: { texture: "slot:spine", color: "#ffffff", roughness: 0.42, metalness: 0.1 },
      lining: { color: "#1e293b", texture: "procedural:paperGrain", roughness: 0.85, metalness: 0 },
      plainCream: { color: "#f6efe2", texture: "procedural:paperGrain", roughness: 0.92, metalness: 0 },
      pageEdges: { texture: "procedural:pageEdges", color: "#f6efe2", roughness: 0.9, metalness: 0, wrap: "repeat" },
      leftPage: { texture: "slot:leftPage", color: "#ffffff", roughness: 0.9, metalness: 0 },
      rightPage: { texture: "slot:rightPage", color: "#ffffff", roughness: 0.9, metalness: 0 },
      peelFront: { texture: "slot:rightPage", color: "#ffffff", roughness: 0.86, metalness: 0 },
      peelBack: { texture: "slot:leftPage", color: "#ffffff", roughness: 0.86, metalness: 0 },
    },
    nodes: [
      {
        name: "bookRoot",
        type: "group",
        rotation: ["6deg", "18deg", 0],
        blendTrack: "x-pose",
        children: [
          {
            name: "backBoard",
            type: "roundedBoard",
            position: [0, 0, "-(pageDepth / 2 + boardThickness / 2)"],
            width: "bookWidth",
            height: "bookHeight",
            depth: "boardThickness",
            spineRadius: 0.058,
            outerRadius: 0.17,
            chamferRadius: 0.012,
            materials: ["lining", "backCover", "clothEdge", "clothEdge", "clothEdge"],
          },
          {
            name: "spine",
            type: "box",
            position: ["-bookWidth / 2 - spineThickness / 2 + 0.022", 0, 0],
            scale: [1, 1, "totalSpineDepth"],
            width: "spineThickness",
            height: "bookHeight - 0.014",
            depth: 1,
            chamferRadius: 0.024,
            materials: ["clothEdge", "clothEdge", "clothEdge", "spine", "clothEdge", "clothEdge"],
          },
          {
            name: "pageBlock",
            type: "roundedBoard",
            position: ["-boardOverhang / 2", 0, 0],
            scale: [1, 1, "pageDepth"],
            width: "pageW",
            height: "pageH",
            depth: 1,
            spineRadius: 0.024,
            outerRadius: 0.135,
            chamferRadius: 0.004,
            materials: ["rightPage", "plainCream", "pageEdges", "plainCream", "plainCream"],
          },
          {
            name: "frontCoverPivot",
            type: "group",
            position: ["-bookWidth / 2 - 0.014", 0, "pageDepth / 2 + 0.006"],
            blendTrack: "x-cover",
            children: [
              {
                name: "frontBoard",
                type: "roundedBoard",
                position: ["bookWidth / 2 + 0.014", 0, "boardThickness / 2"],
                width: "bookWidth",
                height: "bookHeight",
                depth: "boardThickness",
                spineRadius: 0.058,
                outerRadius: 0.17,
                chamferRadius: 0.012,
                materials: ["frontCover", "lining", "clothEdge", "clothEdge", "clothEdge"],
              },
            ],
          },
          {
            name: "page1Pivot",
            type: "group",
            position: ["-bookWidth / 2", 0, "pageDepth / 2 + 0.002"],
            blendTrack: "x-page",
            children: [
              {
                name: "page1",
                type: "roundedBoard",
                position: ["pageW / 2 - 0.006", 0, 0],
                visible: false,
                width: "pageW",
                height: "pageH",
                depth: 0.004,
                spineRadius: 0.006,
                outerRadius: 0.135,
                chamferRadius: 0,
                materials: ["plainCream", "leftPage", "plainCream"],
              },
            ],
          },
          {
            name: "peelSheet",
            type: "peelingSheet",
            position: ["-bookWidth / 2 + 0.01", 0, "pageDepth / 2 + 0.006"],
            width: "pageW - 0.02",
            height: "pageH - 0.02",
            outerRadius: 0.13,
            cols: 24,
            rows: 14,
            maxAngle: "140deg",
            curlBoost: 0.6,
            visible: false,
            materials: ["peelFront", "peelBack"],
          },
        ],
      },
    ],
    initialState: "closed",
    states: {
      closed: {
        nodes: {
          bookRoot: { translateX: 0, translateY: 0, rotateX: "6deg", rotateY: "18deg", rotateZ: 0 },
          frontCoverPivot: { rotateY: 0 },
          page1Pivot: { rotateY: 0 },
          peelSheet: { visible: false, peel: 0 },
        },
      },
      opened: {
        nodes: {
          bookRoot: { translateX: 0.78, translateY: -0.02, rotateX: "9deg", rotateY: "-6deg", rotateZ: 0 },
          frontCoverPivot: { rotateY: "-148deg" },
          page1Pivot: { rotateY: "-140deg" },
          peelSheet: { visible: false, peel: 0 },
        },
      },
    },
    transitions: [
      { from: "opened", to: "closed", timeline: "closeBook", target: "transition" },
      { from: "*", to: "opened", timeline: "openBook", target: "transition" },
    ],
    constraints: [
      { type: "clamp", node: "frontCoverPivot", prop: "rotateY", max: 0 },
      {
        type: "followMin",
        node: "page1Pivot",
        prop: "rotateY",
        sourceNode: "frontCoverPivot",
        sourceProp: "rotateY",
        offset: "8deg",
        max: 0,
      },
      {
        type: "visibility",
        node: "page1",
        sourceNode: "frontCoverPivot",
        sourceProp: "rotateY",
        absGreaterThan: "14deg",
      },
      {
        type: "drive",
        node: "spine",
        prop: "translateZ",
        sourceNode: "frontCoverPivot",
        sourceProp: "rotateY",
        inputAbsMax: "145deg",
        from: 0,
        to: -0.032,
      },
    ],
    actions: {
      turnPage: {
        timeline: "pageFlip",
        sheetNode: "peelSheet",
        target: "pageTurn",
        progressProp: "x-progress",
        forward: true,
        rockNode: "bookRoot",
        rockYProp: "x-rockY",
        requireState: "opened",
      },
    },
    interaction: {
      orbit: {
        target: "bookRoot",
        yawSensitivity: 0.5,
        pitchSensitivity: 0.35,
        minPitch: "-34deg",
        maxPitch: "34deg",
        maxOrbitPitch: "34deg",
      },
      tap: [
        { whenState: ["closed"], transitionTo: "opened", emit: "book.opened" },
        { whenState: ["opened"], action: "turnPage", emit: "page.turned" },
      ],
    },
  },
  timelines: {
    openBook: {
      duration: 48,
      tracks: [
        {
          target: "transition",
          prop: "x-pose",
          keys: [
            [0, 0, "springResponse(0.46, 0.78)"],
            [48, 1],
          ],
        },
        {
          target: "transition",
          prop: "x-cover",
          keys: [
            [0, 0, "hold"],
            [4, 0, "springResponse(0.50, 0.74)"],
            [48, 1],
          ],
        },
        {
          target: "transition",
          prop: "x-page",
          keys: [
            [0, 0, "hold"],
            [10, 0, "springResponse(0.46, 0.78)"],
            [48, 1],
          ],
        },
      ],
    },
    closeBook: {
      duration: 36,
      tracks: [
        {
          target: "transition",
          prop: "x-pose",
          keys: [
            [0, 0, "springResponse(0.40, 0.90)"],
            [36, 1],
          ],
        },
        {
          target: "transition",
          prop: "x-cover",
          keys: [
            [0, 0, "springResponse(0.36, 0.98)"],
            [34, 1],
          ],
        },
        {
          target: "transition",
          prop: "x-page",
          keys: [
            [0, 0, "springResponse(0.28, 1.0)"],
            [26, 1],
          ],
        },
      ],
    },
    pageFlip: {
      duration: 38,
      tracks: [
        {
          target: "pageTurn",
          prop: "x-progress",
          keys: [
            [0, 0, "cubic(0.28, 0.08, 0.22, 1)"],
            [38, 1],
          ],
        },
        {
          target: "pageTurn",
          prop: "x-rockY",
          keys: [
            [0, 0, "easeOut"],
            [16, "-4deg", "easeInOut"],
            [38, 0],
          ],
        },
      ],
      cues: [
        { at: 4, emit: "audio.paperRustle", value: 0.7 },
        { at: 34, emit: "page.settled", value: 1 },
      ],
    },
  },
};

/**
 * Playground Demo #3: 120Hz Seeded Particle Celebration Timeline (.agim animation)
 * Deterministic SplitMix64 seeded particles with ballistic arcs + sensory cues + Reduce Motion.
 */
export const CONFETTI_BURST_RAW = {
  agim: 0,
  name: "releaseConfetti",
  doc: "64 seeded ballistic confetti leaflets baked into 120Hz keyframes with haptic & sound cues, plus a built-in Reduce Motion mode.",
  fps: 60,
  params: {
    burstSeed: { default: 7, min: 1, max: 99, doc: "Deterministic SplitMix64 seed" },
    spread: { default: 185, min: 100, max: 260, doc: "Horizontal launch speed (px/s)" },
  },
  targets: {
    badge: { doc: "Center release badge scale & spring pop" },
  },
  nodes: {
    leaflets: {
      type: "emitter",
      count: 64,
      seed: "burstSeed",
      start: "rand(0) * 0.12",
      life: 1.55,
      let: {
        size: "0.85 + rand(1) * 0.55",
        angle: "-pi / 2 + mix(-pi / 3, pi / 3, rand(2))",
        speed: "spread + mix(-40, 110, rand(3))",
        vx: "speed * cos(angle)",
        vy: "speed * sin(angle) - 110",
        spin: "mix(-9, 9, rand(4))",
      },
      shape: {
        type: "rect",
        width: "7 * size",
        height: "12 * size",
        cornerRadius: 2,
        fill: [
          "token:confetti.blue",
          "token:confetti.violet",
          "token:confetti.green",
          "token:confetti.amber",
          "token:confetti.pink",
          "token:confetti.cyan",
        ],
      },
      props: {
        translateX: "vx * t",
        translateY: "vy * t + 340 * t * t",
        rotate: "spin * t",
        opacity: "1 - max(0, (t - 0.95) / 0.6)",
      },
    },
  },
  timelines: {
    burst: {
      duration: 100,
      tracks: [
        {
          target: "badge",
          prop: "scaleX",
          keys: [
            [0, 0.86, "easeOut"],
            [8, 1.12, "springResponse(0.36, 0.62)"],
            [44, 1],
          ],
        },
        {
          target: "badge",
          prop: "scaleY",
          keys: [
            [0, 0.86, "easeOut"],
            [8, 1.12, "springResponse(0.36, 0.62)"],
            [44, 1],
          ],
        },
        {
          target: "badge",
          prop: "rotate",
          keys: [
            [0, 0, "easeOut"],
            [7, "-4deg", "springResponse(0.38, 0.64)"],
            [38, 0],
          ],
        },
      ],
      cues: [
        { at: 0, emit: "haptic.success", value: 1 },
        { at: 6, emit: "audio.pop", value: 0.9 },
        { at: 26, emit: "confetti.apex", value: 1 },
        { at: 96, emit: "burst.complete", value: 1 },
      ],
    },
  },
  reduceMotion: "skip",
};

function mustLoad(raw: unknown): Document {
  const { doc, issues } = checkDocument(raw);
  if (!doc) {
    throw new Error(`Invalid demo document: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return doc;
}

export const TACTILE_BUTTON_DOC: Document = mustLoad(TACTILE_BUTTON_RAW);
export const HERO_MEDALLION_DOC: Document = mustLoad(HERO_MEDALLION_RAW);
export const HARDCOVER_BOOK_DOC: Document = mustLoad(HARDCOVER_BOOK_RAW);
export const CONFETTI_BURST_DOC: Document = mustLoad(CONFETTI_BURST_RAW);

/** Generates crisp procedural Canvas textures for the 3D Hardcover Book slots (zero external images needed). */
export function createBookTextures(): {
  clothColor: RGBA;
  frontCover: HTMLCanvasElement;
  spine: HTMLCanvasElement;
  leftPage: HTMLCanvasElement;
  rightPage: HTMLCanvasElement;
} {
  const mk = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };

  const frontCover = mk(512, 580);
  const fctx = frontCover.getContext("2d")!;
  const grad = fctx.createLinearGradient(0, 0, 512, 580);
  grad.addColorStop(0, "#172554");
  grad.addColorStop(0.55, "#1e3a8a");
  grad.addColorStop(1, "#0f172a");
  fctx.fillStyle = grad;
  fctx.fillRect(0, 0, 512, 580);

  fctx.fillStyle = "rgba(148, 163, 184, 0.16)";
  for (let y = 32; y < 560; y += 24) {
    for (let x = 32; x < 490; x += 24) {
      fctx.beginPath();
      fctx.arc(x, y, 1.3, 0, Math.PI * 2);
      fctx.fill();
    }
  }

  fctx.strokeStyle = "#f6c96b";
  fctx.lineWidth = 4;
  fctx.strokeRect(28, 28, 456, 524);

  fctx.save();
  fctx.translate(256, 232);
  fctx.strokeStyle = "#60a5fa";
  fctx.lineWidth = 3;
  fctx.beginPath();
  fctx.arc(0, 0, 74, 0, Math.PI * 2);
  fctx.stroke();

  fctx.strokeStyle = "#f6c96b";
  fctx.lineWidth = 4;
  fctx.beginPath();
  fctx.moveTo(0, -48);
  fctx.lineTo(44, 0);
  fctx.lineTo(0, 48);
  fctx.lineTo(-44, 0);
  fctx.closePath();
  fctx.stroke();
  fctx.fillStyle = "rgba(96, 165, 250, 0.25)";
  fctx.fill();
  fctx.restore();

  fctx.fillStyle = "#f8fafc";
  fctx.font = '700 44px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  fctx.textAlign = "center";
  fctx.fillText("AGIMATOR", 256, 378);

  fctx.fillStyle = "#93c5fd";
  fctx.font = '600 18px ui-monospace, "SF Mono", monospace';
  fctx.fillText("FIELD GUIDE · FORMAT V0", 256, 414);

  fctx.fillStyle = "#f6c96b";
  fctx.font = '600 15px ui-monospace, "SF Mono", monospace';
  fctx.fillText("SWIFT · WEB · ANDROID", 256, 514);

  const spine = mk(128, 580);
  const sctx = spine.getContext("2d")!;
  sctx.fillStyle = "#14214d";
  sctx.fillRect(0, 0, 128, 580);
  sctx.fillStyle = "#f6c96b";
  sctx.fillRect(0, 56, 128, 6);
  sctx.fillRect(0, 518, 128, 6);
  sctx.save();
  sctx.translate(64, 290);
  sctx.rotate(-Math.PI / 2);
  sctx.fillStyle = "#f8fafc";
  sctx.font = '700 26px ui-monospace, "SF Mono", monospace';
  sctx.textAlign = "center";
  sctx.fillText("AGIMATOR .AGIM", 0, 9);
  sctx.restore();

  const drawPage = (title: string, lines: string[], pageNum: string) => {
    const c = mk(512, 580);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#faf5ea";
    ctx.fillRect(0, 0, 512, 580);
    ctx.fillStyle = "#e2d7c3";
    ctx.fillRect(0, 0, 14, 580);

    ctx.fillStyle = "#1d4ed8";
    ctx.font = '700 16px ui-monospace, "SF Mono", monospace';
    ctx.fillText(title, 48, 72);

    ctx.fillStyle = "#0f172a";
    ctx.font = '700 28px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText(lines[0] ?? "", 48, 118);

    ctx.fillStyle = "#334155";
    ctx.font = '500 18px ui-monospace, "SF Mono", monospace';
    let y = 174;
    for (const line of lines.slice(1)) {
      ctx.fillText(line, 48, y);
      y += 32;
    }

    ctx.fillStyle = "#94a3b8";
    ctx.font = '600 14px ui-monospace, "SF Mono", monospace';
    ctx.fillText(pageNum, 48, 536);
    return c;
  };

  const leftPage = drawPage(
    "CHAPTER 01 · DECLARATIVE 3D",
    [
      "One JSON, Three GPUs",
      '"type": "peelingSheet",',
      '"cols": 24, "rows": 14,',
      '"maxAngle": "148deg",',
      '"curlBoost": 0.62,',
      "",
      "// Identical curve math",
      "// SceneKit · WebGL · Compose",
    ],
    "PAGE 04",
  );

  const rightPage = drawPage(
    "CHAPTER 02 · AGENT MCP",
    [
      "Built for AI Co-pilots",
      "1. list_theme()",
      "2. run_batch([...cmds])",
      "3. render_frame(light+dark)",
      "4. run_fixtures()",
      "",
      "Tap the page to turn →",
    ],
    "PAGE 05",
  );

  return {
    clothColor: [0.09, 0.14, 0.33, 1],
    frontCover,
    spine,
    leftPage,
    rightPage,
  };
}

/**
 * Explore Showcase 3D Scene: Dispersive Prism Glass Mark
 * Compound SVG extrude with cutout hole, smooth curved bevels, physically-based
 * optical transmission + chromatic dispersion (ior 2.0, dispersion 24),
 * procedural starfield transmission backdrop, parallaxing constellation orbs,
 * drag orbit, spring states, and tap spin.
 */
export const PRISM_GLASS_MARK_RAW = {
  agim: 0,
  name: "prismGlassMark",
  doc: "Beveled optical glass mark extruded from a compound SVG with circular cutout, physically-based transmission, chromatic prism dispersion, and a real 3D starfield & orbital constellation refracted live behind the glass.",
  fps: 60,
  targets: {
    transition: { doc: "Spring pose blend between resting, profile, and showcase angles" },
    markGroup: { doc: "One-shot spin and ambient float target" },
    constellationField: { doc: "Subtle cosmic parallax drift behind the optical glass" },
  },
  scene3d: {
    environment: "dramaticDark",
    camera: { fov: 28, near: 0.1, far: 40, position: [0, 0, 5.4], lookAt: [0, 0, 0] },
    lights: [
      { type: "ambient", intensity: 260, color: "#dce8ff" },
      { type: "directional", intensity: 1450, color: "#ffffff", rotation: ["-28deg", "24deg", 0] },
      { type: "directional", intensity: 780, color: "#b8d4ff", rotation: ["20deg", "-140deg", 0] },
    ],
    materials: {
      prismGlass: {
        color: "#ffffff",
        roughness: 0.02,
        metalness: 0,
        clearcoat: 1,
        iridescence: 0.14,
        transmission: 1,
        ior: 2.0,
        thickness: 1.45,
        dispersion: 22,
        attenuationColor: "#eef4ff",
        attenuationDistance: 3.0,
        opacity: 0.96,
      },
      orbitWire: {
        color: "#4b5563",
        emissive: "#334155",
        emissiveIntensity: 0.25,
        roughness: 0.6,
        metalness: 0.1,
        opacity: 0.22,
      },
      spokeWire: {
        color: "#64748b",
        emissive: "#475569",
        emissiveIntensity: 0.3,
        roughness: 0.5,
        metalness: 0.1,
        opacity: 0.24,
      },
      starCore: {
        color: "#f8fafc",
        emissive: "#e2e8f0",
        emissiveIntensity: 1.2,
        roughness: 0.15,
      },
      starDim: {
        color: "#94a3b8",
        emissive: "#64748b",
        emissiveIntensity: 0.72,
        roughness: 0.25,
      },
      hubBlue: {
        color: "#60a5fa",
        emissive: "#3b82f6",
        emissiveIntensity: 1.15,
        roughness: 0.15,
      },
      hubAmber: {
        color: "#f59e0b",
        emissive: "#d97706",
        emissiveIntensity: 1.1,
        roughness: 0.15,
      },
      hubCoral: {
        color: "#fb7185",
        emissive: "#e11d48",
        emissiveIntensity: 1.05,
        roughness: 0.15,
      },
      sparkleTint: {
        color: "#ffffff",
        emissive: "#dce8ff",
        emissiveIntensity: 1.0,
      },
    },
    nodes: [
      {
        name: "constellationField",
        type: "group",
        position: [0, 0, -1.25],
        children: [
          {
            name: "ringInner",
            type: "torus",
            position: [0.12, -0.55, 0],
            rotation: ["90deg", 0, 0],
            radius: 1.05,
            tubeRadius: 0.0026,
            segments: 96,
            tubeSegments: 8,
            materials: ["orbitWire"],
          },
          {
            name: "ringMid",
            type: "torus",
            position: [0.12, -0.55, 0],
            rotation: ["90deg", 0, 0],
            radius: 1.56,
            tubeRadius: 0.0026,
            segments: 108,
            tubeSegments: 8,
            materials: ["orbitWire"],
          },
          {
            name: "ringOuter",
            type: "torus",
            position: [0.12, -0.55, 0],
            rotation: ["90deg", 0, 0],
            radius: 2.12,
            tubeRadius: 0.0024,
            segments: 120,
            tubeSegments: 8,
            materials: ["orbitWire"],
          },
          // Whisper-thin organic constellation spokes fanning behind upper-right glass lobe & lower-right leg
          { name: "spokeA1", type: "cylinder", position: [0.68, 0.38, 0.0], rotation: [0, 0, "18deg"], radius: 0.0014, height: 0.86, segments: 6, materials: ["spokeWire"] },
          { name: "spokeA2", type: "cylinder", position: [0.76, 0.30, 0.0], rotation: [0, 0, "58deg"], radius: 0.0014, height: 0.94, segments: 6, materials: ["spokeWire"] },
          { name: "spokeA3", type: "cylinder", position: [0.62, 0.24, 0.0], rotation: [0, 0, "104deg"], radius: 0.0014, height: 0.82, segments: 6, materials: ["spokeWire"] },
          { name: "spokeA4", type: "cylinder", position: [0.54, 0.42, 0.0], rotation: [0, 0, "144deg"], radius: 0.0014, height: 0.76, segments: 6, materials: ["spokeWire"] },
          { name: "spokeB1", type: "cylinder", position: [-0.36, 0.08, 0.0], rotation: [0, 0, "68deg"], radius: 0.0013, height: 0.56, segments: 6, materials: ["spokeWire"] },
          { name: "spokeB2", type: "cylinder", position: [0.44, -0.32, 0.0], rotation: [0, 0, "118deg"], radius: 0.0014, height: 0.78, segments: 6, materials: ["spokeWire"] },

          // Fine starburst cluster behind upper-right glass lobe & peeking past bevel (OpenRouter constellation scale)
          { name: "hubA", type: "sphere", position: [0.56, 0.34, 0.04], radius: 0.024, segments: 14, materials: ["starCore"] },
          { name: "nodeA1", type: "sphere", position: [0.34, 0.44, 0.02], radius: 0.017, segments: 12, materials: ["starCore"] },
          { name: "nodeA2", type: "sphere", position: [0.74, 0.46, 0.02], radius: 0.015, segments: 10, materials: ["starCore"] },
          { name: "nodeA3", type: "sphere", position: [0.84, 0.22, 0.02], radius: 0.018, segments: 12, materials: ["starDim"] },
          { name: "nodeA4", type: "sphere", position: [0.44, 0.16, 0.03], radius: 0.020, segments: 12, materials: ["starCore"] },
          { name: "nodeA5", type: "sphere", position: [0.18, 0.36, 0.02], radius: 0.016, segments: 10, materials: ["starCore"] },
          { name: "nodeA6", type: "sphere", position: [0.64, 0.04, 0.02], radius: 0.016, segments: 10, materials: ["hubBlue"] },
          { name: "nodeA7", type: "sphere", position: [0.48, 0.56, 0.01], radius: 0.013, segments: 10, materials: ["starDim"] },
          { name: "nodeA8", type: "sphere", position: [0.66, 0.26, 0.02], radius: 0.013, segments: 10, materials: ["starCore"] },
          { name: "nodeA9", type: "sphere", position: [0.28, 0.24, 0.02], radius: 0.014, segments: 10, materials: ["starDim"] },
          { name: "nodeA10", type: "sphere", position: [0.96, 0.42, 0.0], radius: 0.016, segments: 10, materials: ["starDim"] },
          { name: "nodeA11", type: "sphere", position: [1.08, 0.24, 0.0], radius: 0.018, segments: 10, materials: ["starCore"] },
          { name: "nodeA12", type: "sphere", position: [0.88, 0.58, 0.0], radius: 0.013, segments: 10, materials: ["starCore"] },

          // Fine cluster behind lower-right leg & bevels
          { name: "hubB", type: "sphere", position: [0.48, -0.34, 0.04], radius: 0.024, segments: 14, materials: ["hubBlue"] },
          { name: "nodeB1", type: "sphere", position: [0.24, -0.22, 0.03], radius: 0.018, segments: 12, materials: ["starCore"] },
          { name: "nodeB2", type: "sphere", position: [0.72, -0.46, 0.03], radius: 0.019, segments: 12, materials: ["starCore"] },
          { name: "nodeB3", type: "sphere", position: [0.92, -0.28, 0.02], radius: 0.015, segments: 10, materials: ["starDim"] },
          { name: "nodeB4", type: "sphere", position: [0.38, -0.56, 0.02], radius: 0.016, segments: 10, materials: ["starCore"] },
          { name: "nodeB5", type: "sphere", position: [0.12, -0.44, 0.02], radius: 0.017, segments: 12, materials: ["starCore"] },
          { name: "nodeB6", type: "sphere", position: [0.58, -0.20, 0.02], radius: 0.014, segments: 10, materials: ["starCore"] },
          { name: "nodeB7", type: "sphere", position: [0.30, -0.36, 0.02], radius: 0.014, segments: 10, materials: ["starDim"] },

          // Delicate stars visible inside & around the circular "O" cutout hole
          { name: "nodeO1", type: "sphere", position: [-0.34, 0.12, 0.02], radius: 0.016, segments: 10, materials: ["starCore"] },
          { name: "nodeO2", type: "sphere", position: [-0.22, -0.06, 0.02], radius: 0.013, segments: 10, materials: ["starDim"] },
          { name: "nodeO3", type: "sphere", position: [-0.48, -0.14, 0.02], radius: 0.014, segments: 10, materials: ["starCore"] },
          { name: "nodeO4", type: "sphere", position: [-0.14, 0.24, 0.02], radius: 0.013, segments: 10, materials: ["starCore"] },
          { name: "nodeO5", type: "sphere", position: [-0.66, 0.26, 0.03], radius: 0.018, segments: 12, materials: ["starCore"] },
          { name: "nodeO6", type: "sphere", position: [-0.74, -0.22, 0.03], radius: 0.018, segments: 12, materials: ["starCore"] },
          { name: "nodeO7", type: "sphere", position: [-0.46, -0.52, 0.03], radius: 0.017, segments: 12, materials: ["starCore"] },
          { name: "nodeO8", type: "sphere", position: [-0.38, 0.54, 0.03], radius: 0.016, segments: 10, materials: ["starDim"] },
          { name: "nodeO9", type: "sphere", position: [-0.84, 0.04, 0.02], radius: 0.013, segments: 10, materials: ["starDim"] },

          // Subtle outer framing constellation hubs (delicate pinprick scale, no oversized marbles)
          { name: "hubLeft", type: "sphere", position: [-1.36, 0.34, -0.05], radius: 0.026, segments: 14, materials: ["hubAmber"] },
          { name: "nodeL1", type: "sphere", position: [-1.18, 0.44, -0.05], radius: 0.013, segments: 10, materials: ["starDim"] },
          { name: "nodeL2", type: "sphere", position: [-1.52, 0.20, -0.05], radius: 0.012, segments: 10, materials: ["starCore"] },
          { name: "hubBotLeft", type: "sphere", position: [-1.20, -0.58, -0.05], radius: 0.022, segments: 14, materials: ["starDim"] },
          { name: "nodeBL1", type: "sphere", position: [-1.02, -0.68, -0.05], radius: 0.012, segments: 10, materials: ["starDim"] },
          { name: "hubBotRight", type: "sphere", position: [1.26, -0.58, -0.05], radius: 0.026, segments: 14, materials: ["hubCoral"] },
          { name: "nodeBR1", type: "sphere", position: [1.10, -0.70, -0.05], radius: 0.013, segments: 10, materials: ["starCore"] },
          { name: "nodeTop", type: "sphere", position: [-0.04, 0.96, -0.05], radius: 0.024, segments: 14, materials: ["hubBlue"] },
        ],
      },
      {
        name: "markGroup",
        type: "group",
        rotation: ["6deg", "-12deg", "2deg"],
        blendTrack: "x-pose",
        children: [
          {
            name: "glassMark",
            type: "extrude",
            d: "M466.344 0C536.588 0 593.528 56.9427 593.528 127.185C593.528 197.427 536.588 254.369 466.344 254.369L592.498 380.525C608.523 396.549 597.174 423.949 574.514 423.949H211.974C94.9043 423.949 0 329.044 0 211.974C0 94.9043 94.9043 0 211.974 0H466.344ZM211.974 84.7898C141.732 84.7898 84.7897 141.732 84.7897 211.974C84.7897 282.216 141.732 339.159 211.974 339.159C282.216 339.159 339.159 282.216 339.159 211.974C339.159 141.732 282.216 84.7898 211.974 84.7898Z",
            depth: 128,
            chamferRadius: 26,
            bevelSegments: 12,
            curveSegments: 40,
            center: true,
            flipY: true,
            scale: [0.00255, 0.00255, 0.00255],
            materials: ["prismGlass", "prismGlass", "prismGlass"],
          },
        ],
      },
    ],
    initialState: "resting",
    states: {
      resting: {
        nodes: {
          markGroup: { rotateX: "6deg", rotateY: "-12deg", rotateZ: "2deg", scaleX: 1, scaleY: 1, scaleZ: 1 },
        },
      },
      profile: {
        nodes: {
          markGroup: { rotateX: "14deg", rotateY: "-44deg", rotateZ: "-4deg", scaleX: 1.04, scaleY: 1.04, scaleZ: 1.04 },
        },
      },
      showcase: {
        nodes: {
          markGroup: { rotateX: "-10deg", rotateY: "32deg", rotateZ: "6deg", scaleX: 1.08, scaleY: 1.08, scaleZ: 1.08 },
        },
      },
    },
    transitions: [
      { from: "*", to: "*", timeline: "poseSpring", target: "transition" },
    ],
    actions: {
      spin: { timeline: "tapSpin" },
    },
    idle: {
      timeline: "ambientFloat",
      speed: 1,
    },
    interaction: {
      orbit: {
        target: "markGroup",
        yawSensitivity: 0.55,
        pitchSensitivity: 0.4,
        minPitch: "-42deg",
        maxPitch: "42deg",
        maxOrbitPitch: "42deg",
      },
      tap: [
        { whenState: ["resting", "profile", "showcase"], action: "spin", emit: "prismGlass.spun" },
      ],
    },
  },
  timelines: {
    poseSpring: {
      duration: 54,
      tracks: [
        {
          target: "transition",
          prop: "x-pose",
          keys: [
            [0, 0, "springResponse(0.55, 0.74)"],
            [54, 1],
          ],
        },
      ],
    },
    tapSpin: {
      duration: 48,
      tracks: [
        {
          target: "markGroup",
          prop: "rotateY",
          keys: [
            [0, 0, "cubic(0.18, 0.9, 0.28, 1)"],
            [48, "360deg"],
          ],
        },
        {
          target: "markGroup",
          prop: "translateY",
          keys: [
            [0, 0, "easeOut"],
            [16, 0.16, "springResponse(0.45, 0.68)"],
            [48, 0],
          ],
        },
      ],
    },
    ambientFloat: {
      duration: 240,
      tracks: [
        {
          target: "markGroup",
          prop: "translateY",
          keys: [
            [0, -0.025, "easeInOut"],
            [120, 0.035, "easeInOut"],
            [240, -0.025],
          ],
        },
        {
          target: "markGroup",
          prop: "rotateY",
          keys: [
            [0, "-6deg", "easeInOut"],
            [120, "8deg", "easeInOut"],
            [240, "-6deg"],
          ],
        },
        {
          target: "markGroup",
          prop: "rotateX",
          keys: [
            [0, "-3deg", "easeInOut"],
            [120, "4deg", "easeInOut"],
            [240, "-3deg"],
          ],
        },
        {
          target: "markGroup",
          prop: "rotateZ",
          keys: [
            [0, "3deg", "easeInOut"],
            [120, "-3deg", "easeInOut"],
            [240, "3deg"],
          ],
        },
        {
          target: "constellationField",
          prop: "translateX",
          keys: [
            [0, -0.08, "easeInOut"],
            [120, 0.08, "easeInOut"],
            [240, -0.08],
          ],
        },
        {
          target: "constellationField",
          prop: "rotateZ",
          keys: [
            [0, "-4deg", "easeInOut"],
            [120, "4deg", "easeInOut"],
            [240, "-4deg"],
          ],
        },
      ],
    },
  },
} as const;
