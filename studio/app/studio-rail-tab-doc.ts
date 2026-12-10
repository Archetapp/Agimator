import { checkDocument, checkTheme, type Document, type Theme } from "../../web/src/index.js";

/**
 * Self-contained Light & Dark Studio chrome theme for the dogfooded left navigation rail tabs
 * (`studioRailTab.agim`). Matches `studio/app/style.css` tokens identically regardless of which
 * user workspace theme is loaded.
 */
export const STUDIO_RAIL_THEME_RAW = {
  name: "agimatorStudioChrome",
  bbaTheme: 0,
  appearances: ["light", "dark"],
  fonts: {
    text: {
      ios: "default",
      android: "sans-serif",
      web: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", system-ui, sans-serif',
    },
  },
  textStyles: {
    "type.railLabel": {
      font: "text",
      size: 9.5,
      weight: 600,
      lineHeight: 11,
      tracking: 0.1,
      doc: "Agimator Studio left navigation rail tab label",
    },
  },
  colors: {
    "studio.rail.control": { light: "#eef0f4", dark: "#202531" },
    "studio.rail.accent": { light: "#2563eb", dark: "#3b82f6" },
    "studio.rail.accentSoft": { light: "#2563eb1a", dark: "#3b82f629" },
    "studio.rail.muted": { light: "#6b7280", dark: "#94a3b8" },
    "studio.rail.ink": { light: "#111827", dark: "#f3f4f6" },
  },
} as const;

export const STUDIO_RAIL_THEME: Theme = (() => {
  const checked = checkTheme(STUDIO_RAIL_THEME_RAW);
  if (!checked.theme) {
    throw new Error(`Invalid Studio rail theme: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return checked.theme;
})();

/**
 * Canonical `.agim` component definition for Agimator Studio's left navigation rail tabs
 * (`Components`, `Animations`, `Theme`). Mirrors `components/studioRailTab.agim` 1:1.
 */
export const STUDIO_RAIL_TAB_RAW = {
  $schema: "../spec/bba.schema.json",
  bba: 0,
  name: "studioRailTab",
  doc: "Dogfooded Agimator Studio left navigation rail tab button (Components, Animations, Theme) with Light/Dark tokens, tactile press spring, icon-specific hover motion, and named selection/playback timelines.",
  fps: 60,
  component: {
    props: {
      icon: {
        type: "enum",
        values: ["components", "animations", "theme"],
        default: "components",
        doc: "Which Studio workspace icon to display",
      },
      label: {
        type: "text",
        default: "Components",
        doc: "Compact label shown below the icon",
      },
      selected: {
        type: "bool",
        default: false,
        doc: "Whether this workspace tab is currently active",
      },
    },
    width: "hug",
    height: "hug",
    parts: {
      surface: {
        type: "rect",
        width: 64,
        height: "hug",
        padding: [8, 4, 8, 4],
        stack: "column",
        gap: 4,
        cornerRadius: 8,
        cornerStyle: "continuous",
        fill: "token:studio.rail.control alpha(0)",
        doc: "Interactive 64pt pill matching Studio's left navigation rail",
        children: {
          iconBox: {
            type: "group",
            width: 18,
            height: 18,
            stack: "overlay",
            doc: "18pt icon stage hosting the active workspace glyph",
            children: {
              compGroup: {
                type: "group",
                width: "fill",
                height: "fill",
                stack: "overlay",
                present: 1,
                doc: "Stacked UI component layers icon",
                children: {
                  compBack: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M8 4 H17 A3 3 0 0 1 20 7 V16",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.65,
                  },
                  compFront: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M5.5 7 H12.5 A2.5 2.5 0 0 1 15 9.5 V16.5 A2.5 2.5 0 0 1 12.5 19 H5.5 A2.5 2.5 0 0 1 3 16.5 V9.5 A2.5 2.5 0 0 1 5.5 7 Z",
                    fill: "token:studio.rail.accent alpha(0)",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.65,
                  },
                },
              },
              animGroup: {
                type: "group",
                width: "fill",
                height: "fill",
                stack: "overlay",
                present: 0,
                doc: "Playhead triangle with Motion Echo onion-skin ghost",
                children: {
                  animEcho: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M7.5 4.8 L19.2 12 L7.5 19.2 Z",
                    fill: "token:studio.rail.muted",
                    translateX: -2.4,
                    opacity: 0,
                  },
                  animPlay: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M7.5 4.8 L19.2 12 L7.5 19.2 Z",
                    fill: "token:studio.rail.muted",
                  },
                },
              },
              themeGroup: {
                type: "group",
                width: "fill",
                height: "fill",
                stack: "overlay",
                present: 0,
                doc: "Light/Dark contrast circle",
                children: {
                  themeRing: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M12 3 A9 9 0 1 0 12 21 A9 9 0 1 0 12 3 Z",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.65,
                  },
                  themeHalf: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M12 3 A9 9 0 0 0 12 21 Z",
                    fill: "token:studio.rail.muted",
                  },
                },
              },
            },
          },
          title: {
            type: "text",
            width: "fill",
            text: "=label",
            style: "token:type.railLabel",
            color: "token:studio.rail.muted",
            textAlign: "center",
            maxLines: 1,
          },
        },
      },
    },
    variants: {
      icon: {
        animations: {
          "compGroup.present": 0,
          "animGroup.present": 1,
          "themeGroup.present": 0,
        },
        theme: {
          "compGroup.present": 0,
          "animGroup.present": 0,
          "themeGroup.present": 1,
        },
      },
    },
    states: {
      idle: {},
      hovered: {
        "surface.fill": "token:studio.rail.control",
        "compBack.stroke": "token:studio.rail.ink",
        "compFront.stroke": "token:studio.rail.ink",
        "compBack.translateX": 0.9,
        "compBack.translateY": -0.9,
        "compFront.translateX": -0.9,
        "compFront.translateY": 0.9,
        "animPlay.fill": "token:studio.rail.ink",
        "animEcho.fill": "token:studio.rail.ink",
        "animPlay.translateX": 1.1,
        "animEcho.translateX": -2.6,
        "animEcho.opacity": 0.28,
        "themeRing.stroke": "token:studio.rail.ink",
        "themeHalf.fill": "token:studio.rail.ink",
        "themeGroup.rotate": 0.42,
        "title.color": "token:studio.rail.ink",
      },
      pressed: {
        "surface.fill": "token:studio.rail.control",
        "surface.scale": 0.94,
        "iconBox.scale": 0.92,
        "compBack.stroke": "token:studio.rail.ink",
        "compFront.stroke": "token:studio.rail.ink",
        "animPlay.fill": "token:studio.rail.ink",
        "themeRing.stroke": "token:studio.rail.ink",
        "themeHalf.fill": "token:studio.rail.ink",
        "title.color": "token:studio.rail.ink",
      },
      selected: {
        "surface.fill": "token:studio.rail.accentSoft",
        "compBack.stroke": "token:studio.rail.accent",
        "compFront.stroke": "token:studio.rail.accent",
        "compFront.fill": "token:studio.rail.accent alpha(0.14)",
        "animPlay.fill": "token:studio.rail.accent",
        "animEcho.fill": "token:studio.rail.accent",
        "animEcho.translateX": -2.2,
        "animEcho.opacity": 0.22,
        "themeRing.stroke": "token:studio.rail.accent",
        "themeHalf.fill": "token:studio.rail.accent",
        "title.color": "token:studio.rail.accent",
      },
      selectedHovered: {
        "surface.fill": "token:studio.rail.accentSoft",
        "iconBox.scale": 1.05,
        "compBack.stroke": "token:studio.rail.accent",
        "compFront.stroke": "token:studio.rail.accent",
        "compFront.fill": "token:studio.rail.accent alpha(0.18)",
        "compBack.translateX": 0.9,
        "compBack.translateY": -0.9,
        "compFront.translateX": -0.9,
        "compFront.translateY": 0.9,
        "animPlay.fill": "token:studio.rail.accent",
        "animEcho.fill": "token:studio.rail.accent",
        "animPlay.translateX": 1.1,
        "animEcho.translateX": -2.8,
        "animEcho.opacity": 0.36,
        "themeRing.stroke": "token:studio.rail.accent",
        "themeHalf.fill": "token:studio.rail.accent",
        "themeGroup.rotate": 0.42,
        "title.color": "token:studio.rail.accent",
      },
      selectedPressed: {
        "surface.fill": "token:studio.rail.accentSoft",
        "surface.scale": 0.94,
        "iconBox.scale": 0.92,
        "compBack.stroke": "token:studio.rail.accent",
        "compFront.stroke": "token:studio.rail.accent",
        "compFront.fill": "token:studio.rail.accent alpha(0.18)",
        "animPlay.fill": "token:studio.rail.accent",
        "animEcho.fill": "token:studio.rail.accent",
        "animEcho.opacity": 0.12,
        "themeRing.stroke": "token:studio.rail.accent",
        "themeHalf.fill": "token:studio.rail.accent",
        "title.color": "token:studio.rail.accent",
      },
    },
    machine: [
      { when: { selected: true, pressed: true }, state: "selectedPressed" },
      { when: { selected: true, hovered: true }, state: "selectedHovered" },
      { when: { selected: true }, state: "selected" },
      { when: { pressed: true }, state: "pressed" },
      { when: { hovered: true }, state: "hovered" },
      { state: "idle" },
    ],
    transitions: [
      { to: "pressed", duration: 0.09, easing: "easeOut" },
      { to: "selectedPressed", duration: 0.09, easing: "easeOut" },
      { from: "pressed", duration: 0.34, easing: "springResponse(0.28, 0.62)" },
      { from: "selectedPressed", duration: 0.34, easing: "springResponse(0.28, 0.62)" },
      { duration: 0.22, easing: "springResponse(0.26, 0.72)" },
    ],
    events: {
      tap: {},
    },
    accessibility: {
      role: "button",
      label: "=label",
    },
    timelines: {
      selectComponents: {
        doc: "Stacked layers spring apart and settle back together when activating Components.",
        duration: 36,
        tracks: [
          {
            part: "compBack",
            field: "translateX",
            keys: [
              [0, 0, "easeOut"],
              [9, 2.1, "springResponse(0.32, 0.58)"],
              [36, 0],
            ],
          },
          {
            part: "compBack",
            field: "translateY",
            keys: [
              [0, 0, "easeOut"],
              [9, -2.1, "springResponse(0.32, 0.58)"],
              [36, 0],
            ],
          },
          {
            part: "compFront",
            field: "translateX",
            keys: [
              [0, 0, "easeOut"],
              [9, -1.8, "springResponse(0.32, 0.58)"],
              [36, 0],
            ],
          },
          {
            part: "compFront",
            field: "translateY",
            keys: [
              [0, 0, "easeOut"],
              [9, 1.8, "springResponse(0.32, 0.58)"],
              [36, 0],
            ],
          },
          {
            part: "iconBox",
            field: "scale",
            keys: [
              [0, 0.92, "springResponse(0.3, 0.58)"],
              [32, 1],
            ],
          },
        ],
      },
      selectAnimations: {
        doc: "Playhead triangle surges forward while an onion-skin echo trails behind it when activating Animations.",
        duration: 38,
        tracks: [
          {
            part: "animPlay",
            field: "translateX",
            keys: [
              [0, -2.6, "springResponse(0.32, 0.55)"],
              [34, 0],
            ],
          },
          {
            part: "animPlay",
            field: "scale",
            keys: [
              [0, 0.86, "springResponse(0.3, 0.58)"],
              [32, 1],
            ],
          },
          {
            part: "animEcho",
            field: "translateX",
            keys: [
              [0, -4.4, "linear"],
              [4, -4.4, "springResponse(0.38, 0.56)"],
              [38, 0],
            ],
          },
          {
            part: "animEcho",
            field: "opacity",
            keys: [
              [0, 0, "easeOut"],
              [10, 0.55, "easeOut"],
              [38, 0.22],
            ],
          },
        ],
      },
      selectTheme: {
        doc: "Contrast circle performs a crisp 180-degree spring flip when activating Theme or toggling appearance.",
        duration: 42,
        tracks: [
          {
            part: "themeGroup",
            field: "rotate",
            keys: [
              [0, 0, "springResponse(0.36, 0.6)"],
              [42, 3.14159],
            ],
          },
          {
            part: "iconBox",
            field: "scale",
            keys: [
              [0, 0.9, "springResponse(0.32, 0.6)"],
              [34, 1],
            ],
          },
        ],
      },
      playing: {
        doc: "Subtle looping Motion Echo pulse on the Animations tab while the Studio timeline is playing.",
        duration: 66,
        loop: true,
        tracks: [
          {
            part: "animPlay",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [22, 1.3, "easeInOut"],
              [66, 0],
            ],
          },
          {
            part: "animEcho",
            field: "translateX",
            keys: [
              [0, -1.6, "easeInOut"],
              [26, 0.2, "easeInOut"],
              [66, -1.6],
            ],
          },
          {
            part: "animEcho",
            field: "opacity",
            keys: [
              [0, 0.14, "easeInOut"],
              [24, 0.52, "easeInOut"],
              [66, 0.14],
            ],
          },
        ],
      },
    },
  },
} as const;

export const STUDIO_RAIL_TAB_DOC: Document = (() => {
  const checked = checkDocument(STUDIO_RAIL_TAB_RAW);
  if (!checked.doc) {
    throw new Error(`Invalid Studio rail tab document: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return checked.doc;
})();
