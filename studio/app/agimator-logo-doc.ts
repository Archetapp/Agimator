import { checkDocument, checkTheme, type Document, type Theme } from "../../web/src/index.js";

/**
 * Self-contained Agimator brand theme for the dogfooded Motion Echo logo (`agimatorLogo.agim`).
 * Keeps the Studio blue-to-violet gradient and Ink finish consistent regardless of the active
 * user workspace theme.
 */
export const AGIMATOR_LOGO_THEME_RAW = {
  name: "agimatorBrand",
  bbaTheme: 0,
  appearances: ["light", "dark"],
  colors: {
    "brand.agimator.start": { light: "#2563eb", dark: "#2563eb" },
    "brand.agimator.mid": { light: "#4f46e5", dark: "#4f46e5" },
    "brand.agimator.end": { light: "#7c3aed", dark: "#7c3aed" },
    "brand.agimator.inkStart": { light: "#232732", dark: "#232732" },
    "brand.agimator.inkEnd": { light: "#0e1015", dark: "#0e1015" },
    "brand.agimator.foreground": { light: "#ffffff", dark: "#ffffff" },
    "brand.agimator.beam": { light: "#93c5fd", dark: "#93c5fd" },
  },
} as const;

export const AGIMATOR_LOGO_THEME: Theme = (() => {
  const checked = checkTheme(AGIMATOR_LOGO_THEME_RAW);
  if (!checked.theme) {
    throw new Error(`Invalid Agimator logo theme: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return checked.theme;
})();

/**
 * Canonical `.agim` component definition for the Agimator Motion Echo brand mark.
 * Mirrors `components/agimatorLogo.agim` 1:1 so Studio and the website dogfood
 * Agimator's own `DomComponent` runtime directly.
 */
export const AGIMATOR_LOGO_RAW = {
  $schema: "../spec/bba.schema.json",
  bba: 0,
  name: "agimatorLogo",
  doc: "Agimator's dogfooded Motion Echo brand mark (.agim component): three parallel-slope onion-skin slices on a continuous squircle badge with Tactile Stack press state and five named timelines (intro, snap, thinking, playhead, flow).",
  fps: 60,
  component: {
    props: {
      size: {
        type: "number",
        default: 64,
        doc: "Badge width and height in points (22 navbar, 28 Studio rail, 64+ showcase)",
      },
      variant: {
        type: "enum",
        values: ["gradient", "ink"],
        default: "gradient",
        doc: "Studio blue-to-violet gradient badge or dark monochrome ink badge",
      },
      accessibilityLabel: {
        type: "text",
        default: "Agimator",
        doc: "What screen readers say for the logo",
      },
    },
    width: "hug",
    height: "hug",
    parts: {
      tile: {
        type: "rect",
        width: "size",
        height: "size",
        cornerRadius: "size * 0.265625",
        cornerStyle: "continuous",
        clip: true,
        fill: "token:brand.agimator.mid",
        gradient: {
          colors: [
            "token:brand.agimator.start",
            "token:brand.agimator.mid",
            "token:brand.agimator.end",
          ],
          locations: [0, 0.52, 1],
          start: [0.06, 0.03],
          end: [0.94, 0.97],
        },
        stroke: "token:brand.agimator.foreground alpha(0.2)",
        strokeWidth: 1,
        strokeAlign: "inside",
        doc: "Continuous squircle badge container clipping the onion-skin slices and sheen overlays",
        children: {
          sheen: {
            type: "rect",
            width: "fill",
            height: "fill",
            gradient: {
              radial: true,
              colors: [
                "token:brand.agimator.foreground alpha(0.24)",
                "token:brand.agimator.foreground alpha(0)",
              ],
              start: [0.24, 0.1],
              end: [0.96, 0.82],
            },
            doc: "Subtle top-left specular highlight",
          },
          sweep: {
            type: "rect",
            width: "size * 0.42",
            height: "size * 1.6",
            rotate: 0.35,
            translateX: "size * -0.95",
            opacity: 0,
            gradient: {
              colors: [
                "token:brand.agimator.foreground alpha(0)",
                "token:brand.agimator.foreground alpha(0.45)",
                "token:brand.agimator.foreground alpha(0)",
              ],
              locations: [0, 0.5, 1],
              start: [0, 0.5],
              end: [1, 0.5],
            },
            doc: "Diagonal specular light sweep played across intro and hover snap",
          },
          echo1: {
            type: "path",
            width: "fill",
            height: "fill",
            viewBox: [0, 0, 32, 32],
            d: "M5.0 24.1 L11.0 8.1 H13.45 L7.45 24.1 H5.0 Z",
            fill: "token:brand.agimator.foreground",
            opacity: 0.34,
            doc: "Oldest trailing onion-skin frame (-6.8/32 pitch from heroA)",
          },
          echo2: {
            type: "path",
            width: "fill",
            height: "fill",
            viewBox: [0, 0, 32, 32],
            d: "M8.4 24.1 L14.4 8.1 H16.85 L10.85 24.1 H8.4 Z",
            fill: "token:brand.agimator.foreground",
            opacity: 0.64,
            doc: "Mid trailing onion-skin frame (-3.4/32 pitch from heroA)",
          },
          heroA: {
            type: "path",
            width: "fill",
            height: "fill",
            viewBox: [0, 0, 32, 32],
            d: "M11.8 24.1 L17.8 8.1 H20.75 L25.75 24.1 H22.2 L21.08 20.35 H15.95 L14.6 24.1 H11.8 Z M16.95 17.45 H20.2 L18.78 12.15 L16.95 17.45 Z",
            fill: "token:brand.agimator.foreground",
            opacity: 1,
            doc: "Leading geometric italic A glyph",
          },
          extraEcho: {
            type: "path",
            width: "fill",
            height: "fill",
            viewBox: [0, 0, 32, 32],
            d: "M5.0 24.1 L11.0 8.1 H13.45 L7.45 24.1 H5.0 Z",
            fill: "token:brand.agimator.foreground",
            opacity: 0,
            doc: "Incoming echo frame used during the seamless Kinetic Flow conveyor loop",
          },
          playhead: {
            type: "rect",
            width: "size * 0.11",
            height: "size * 0.88",
            cornerRadius: "size * 0.055",
            translateX: "size * -0.58",
            opacity: 0,
            gradient: {
              colors: [
                "token:brand.agimator.beam alpha(0)",
                "token:brand.agimator.foreground alpha(0.95)",
                "token:brand.agimator.beam alpha(0)",
              ],
              locations: [0, 0.5, 1],
              start: [0, 0.5],
              end: [1, 0.5],
            },
            doc: "Timeline playhead scan beam for the Playhead Sweep animation",
          },
        },
      },
    },
    variants: {
      variant: {
        ink: {
          "tile.fill": "token:brand.agimator.inkEnd",
          "tile.gradient": {
            colors: [
              "token:brand.agimator.inkStart",
              "token:brand.agimator.inkEnd",
            ],
            start: [0.06, 0.03],
            end: [0.94, 0.97],
          },
          "tile.stroke": "token:brand.agimator.foreground alpha(0.16)",
          "sheen.opacity": 0.45,
        },
      },
    },
    states: {
      idle: {},
      hovered: {
        "tile.scale": 1.03,
      },
      pressed: {
        "tile.scale": 0.9,
        "echo1.translateX": "size * 0.2125",
        "echo2.translateX": "size * 0.10625",
        "echo1.opacity": 0,
        "echo2.opacity": 0,
      },
    },
    machine: [
      { when: { pressed: true }, state: "pressed" },
      { when: { hovered: true }, state: "hovered" },
      { state: "idle" },
    ],
    transitions: [
      { to: "pressed", duration: "0.11 * fps", easing: "easeOut" },
      { from: "pressed", duration: "0.52 * fps", easing: "springResponse(0.32, 0.56)" },
      { duration: "0.28 * fps", easing: "springResponse(0.28, 0.78)" },
    ],
    events: {
      tap: {},
    },
    accessibility: {
      role: "button",
      label: "=accessibilityLabel",
    },
    timelines: {
      intro: {
        doc: "Echo Cascade: leading A springs in from the left while the two onion-skin echoes peel out behind it, finished by a diagonal sheen.",
        duration: 72,
        tracks: [
          {
            part: "tile",
            field: "scale",
            keys: [
              [0, 0.84, "springResponse(0.34, 0.68)"],
              [42, 1],
            ],
          },
          {
            part: "heroA",
            field: "translateX",
            keys: [
              [0, "size * -0.375", "linear"],
              [2, "size * -0.375", "springResponse(0.38, 0.58)"],
              [46, 0],
            ],
          },
          {
            part: "heroA",
            field: "opacity",
            keys: [
              [0, 0, "linear"],
              [2, 0, "easeOut"],
              [11, 1],
            ],
          },
          {
            part: "echo2",
            field: "translateX",
            keys: [
              [0, "size * -0.26875", "linear"],
              [7, "size * -0.26875", "springResponse(0.42, 0.56)"],
              [54, 0],
            ],
          },
          {
            part: "echo2",
            field: "opacity",
            keys: [
              [0, 0, "linear"],
              [6, 0, "easeOut"],
              [16, 0.64],
            ],
          },
          {
            part: "echo1",
            field: "translateX",
            keys: [
              [0, "size * -0.1625", "linear"],
              [12, "size * -0.1625", "springResponse(0.45, 0.55)"],
              [60, 0],
            ],
          },
          {
            part: "echo1",
            field: "opacity",
            keys: [
              [0, 0, "linear"],
              [11, 0, "easeOut"],
              [22, 0.34],
            ],
          },
          {
            part: "sweep",
            field: "translateX",
            keys: [
              [0, 0, "linear"],
              [19, 0, "easeInOut"],
              [54, "size * 1.9"],
            ],
          },
          {
            part: "sweep",
            field: "opacity",
            keys: [
              [0, 0, "linear"],
              [19, 0, "easeOut"],
              [36, 0.85, "easeIn"],
              [54, 0],
            ],
          },
        ],
      },
      snap: {
        doc: "Spring Snap: slices compress tightly together for an anticipation beat, then snap apart with a diagonal specular sheen.",
        duration: 58,
        tracks: [
          {
            part: "tile",
            field: "scale",
            keys: [
              [0, 1, "easeInOut"],
              [10, 0.95, "springResponse(0.32, 0.54)"],
              [48, 1],
            ],
          },
          {
            part: "heroA",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [10, "size * -0.045", "springResponse(0.32, 0.52)"],
              [48, 0],
            ],
          },
          {
            part: "echo2",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [10, "size * 0.068", "springResponse(0.34, 0.52)"],
              [50, 0],
            ],
          },
          {
            part: "echo2",
            field: "opacity",
            keys: [
              [0, 0.64, "easeOut"],
              [10, 0.88, "easeOut"],
              [36, 0.64],
            ],
          },
          {
            part: "echo1",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [10, "size * 0.165", "springResponse(0.36, 0.5)"],
              [52, 0],
            ],
          },
          {
            part: "echo1",
            field: "opacity",
            keys: [
              [0, 0.34, "easeOut"],
              [10, 0.72, "easeOut"],
              [38, 0.34],
            ],
          },
          {
            part: "sweep",
            field: "translateX",
            keys: [
              [0, 0, "linear"],
              [8, 0, "easeOut"],
              [40, "size * 1.9"],
            ],
          },
          {
            part: "sweep",
            field: "opacity",
            keys: [
              [0, 0, "linear"],
              [8, 0, "easeOut"],
              [22, 0.9, "easeIn"],
              [40, 0],
            ],
          },
        ],
      },
      thinking: {
        doc: "Thinking Pulse: continuous luminous wave and micro-drift across echo1 -> echo2 -> heroA while the agent or bridge is active.",
        duration: 75,
        loop: true,
        tracks: [
          {
            part: "echo1",
            field: "opacity",
            keys: [
              [0, 0.24, "easeInOut"],
              [12, 0.95, "easeInOut"],
              [30, 0.2, "easeInOut"],
              [75, 0.24],
            ],
          },
          {
            part: "echo1",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [12, "size * 0.028", "easeInOut"],
              [30, 0, "linear"],
              [75, 0],
            ],
          },
          {
            part: "echo1",
            field: "translateY",
            keys: [
              [0, 0, "easeInOut"],
              [12, "size * -0.012", "easeInOut"],
              [30, 0, "linear"],
              [75, 0],
            ],
          },
          {
            part: "echo2",
            field: "opacity",
            keys: [
              [0, 0.38, "linear"],
              [14, 0.38, "easeInOut"],
              [27, 0.98, "easeInOut"],
              [45, 0.38, "linear"],
              [75, 0.38],
            ],
          },
          {
            part: "echo2",
            field: "translateX",
            keys: [
              [0, 0, "linear"],
              [14, 0, "easeInOut"],
              [27, "size * 0.028", "easeInOut"],
              [45, 0, "linear"],
              [75, 0],
            ],
          },
          {
            part: "echo2",
            field: "translateY",
            keys: [
              [0, 0, "linear"],
              [14, 0, "easeInOut"],
              [27, "size * -0.012", "easeInOut"],
              [45, 0, "linear"],
              [75, 0],
            ],
          },
          {
            part: "heroA",
            field: "opacity",
            keys: [
              [0, 0.72, "linear"],
              [28, 0.72, "easeInOut"],
              [42, 1, "easeInOut"],
              [60, 0.72, "linear"],
              [75, 0.72],
            ],
          },
          {
            part: "heroA",
            field: "translateX",
            keys: [
              [0, 0, "linear"],
              [28, 0, "easeInOut"],
              [42, "size * 0.028", "easeInOut"],
              [60, 0, "linear"],
              [75, 0],
            ],
          },
          {
            part: "heroA",
            field: "translateY",
            keys: [
              [0, 0, "linear"],
              [28, 0, "easeInOut"],
              [42, "size * -0.012", "easeInOut"],
              [60, 0, "linear"],
              [75, 0],
            ],
          },
        ],
      },
      playhead: {
        doc: "Playhead Sweep: a vertical timeline playhead scans left-to-right across the badge, illuminating and nudging each slice as it crosses.",
        duration: 108,
        loop: true,
        tracks: [
          {
            part: "playhead",
            field: "translateX",
            keys: [
              [0, 0, "linear"],
              [6, 0, "easeInOut"],
              [78, "size * 1.16", "linear"],
              [108, "size * 1.16"],
            ],
          },
          {
            part: "playhead",
            field: "opacity",
            keys: [
              [0, 0, "linear"],
              [6, 0, "easeOut"],
              [24, 0.95, "linear"],
              [60, 0.95, "easeIn"],
              [78, 0, "linear"],
              [108, 0],
            ],
          },
          {
            part: "echo1",
            field: "opacity",
            keys: [
              [0, 0.28, "linear"],
              [16, 0.28, "easeOut"],
              [28, 1, "easeInOut"],
              [42, 0.28, "linear"],
              [108, 0.28],
            ],
          },
          {
            part: "echo1",
            field: "translateY",
            keys: [
              [0, 0, "linear"],
              [16, 0, "easeOut"],
              [28, "size * -0.022", "easeInOut"],
              [42, 0, "linear"],
              [108, 0],
            ],
          },
          {
            part: "echo2",
            field: "opacity",
            keys: [
              [0, 0.56, "linear"],
              [24, 0.56, "easeOut"],
              [36, 1, "easeInOut"],
              [50, 0.56, "linear"],
              [108, 0.56],
            ],
          },
          {
            part: "echo2",
            field: "translateY",
            keys: [
              [0, 0, "linear"],
              [24, 0, "easeOut"],
              [36, "size * -0.022", "easeInOut"],
              [50, 0, "linear"],
              [108, 0],
            ],
          },
          {
            part: "heroA",
            field: "opacity",
            keys: [
              [0, 0.88, "linear"],
              [38, 0.88, "easeOut"],
              [52, 1, "easeInOut"],
              [68, 0.88, "linear"],
              [108, 0.88],
            ],
          },
          {
            part: "heroA",
            field: "translateY",
            keys: [
              [0, 0, "linear"],
              [38, 0, "easeOut"],
              [52, "size * -0.022", "easeInOut"],
              [68, 0, "linear"],
              [108, 0],
            ],
          },
        ],
      },
      flow: {
        doc: "Kinetic Flow: seamless onion-skin conveyor where incoming frames advance into echo2 and heroA with a subtle Newton's-cradle recoil beat.",
        duration: 81,
        loop: true,
        tracks: [
          {
            part: "extraEcho",
            field: "translateX",
            keys: [
              [0, "size * -0.10625", "easeInOut"],
              [58, 0, "linear"],
              [81, 0],
            ],
          },
          {
            part: "extraEcho",
            field: "opacity",
            keys: [
              [0, 0, "easeInOut"],
              [58, 0.34, "linear"],
              [81, 0.34],
            ],
          },
          {
            part: "echo1",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [58, "size * 0.10625", "linear"],
              [81, "size * 0.10625"],
            ],
          },
          {
            part: "echo1",
            field: "opacity",
            keys: [
              [0, 0.34, "easeInOut"],
              [58, 0.64, "linear"],
              [81, 0.64],
            ],
          },
          {
            part: "echo2",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [58, "size * 0.10625", "linear"],
              [81, "size * 0.10625"],
            ],
          },
          {
            part: "echo2",
            field: "opacity",
            keys: [
              [0, 0.64, "easeInOut"],
              [58, 1, "linear"],
              [81, 1],
            ],
          },
          {
            part: "heroA",
            field: "translateX",
            keys: [
              [0, 0, "linear"],
              [48, 0, "easeOut"],
              [62, "size * 0.034", "easeInOut"],
              [78, 0, "linear"],
              [81, 0],
            ],
          },
          {
            part: "tile",
            field: "scale",
            keys: [
              [0, 1, "linear"],
              [48, 1, "easeOut"],
              [62, 1.025, "easeInOut"],
              [78, 1, "linear"],
              [81, 1],
            ],
          },
        ],
      },
    },
  },
} as const;

export const AGIMATOR_LOGO_DOC: Document = (() => {
  const checked = checkDocument(AGIMATOR_LOGO_RAW);
  if (!checked.doc) {
    throw new Error(`Invalid Agimator logo document: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return checked.doc;
})();
