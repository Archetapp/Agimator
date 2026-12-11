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
      tracking: 0,
      doc: "Agimator Studio left navigation rail tab label",
    },
  },
  colors: {
    "studio.rail.control": { light: "#eef0f4", dark: "#202531" },
    "studio.rail.accent": { light: "#2563eb", dark: "#3b82f6" },
    "studio.rail.accentSoft": { light: "#2563eb1a", dark: "#3b82f629" },
    "studio.rail.muted": { light: "#6b7280", dark: "#94a3b8" },
    "studio.rail.ink": { light: "#111827", dark: "#f3f4f6" },
    "studio.rail.cardSurface": { light: "#f8f9fb", dark: "#181c25" },
    "studio.rail.cardActiveSurface": { light: "#e7effd", dark: "#1c2a44" },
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
 * (`Components`, `Animations`, `Theme`, `Explore`). Mirrors `components/studioRailTab.agim` 1:1.
 */
export const STUDIO_RAIL_TAB_RAW = {
  $schema: "../spec/bba.schema.json",
  bba: 0,
  name: "studioRailTab",
  doc: "Dogfooded Agimator Studio left navigation rail tab button (Components, Animations, Theme, Explore) with Light/Dark tokens, Crisp Stacked Cards / rounded Playhead / Contrast / Compass icons, and silky settled spring state transitions.",
  fps: 60,
  component: {
    props: {
      icon: {
        type: "enum",
        values: ["components", "animations", "theme", "explore"],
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
        padding: [8, 1, 8, 1],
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
                doc: "Two balanced overlapping rounded cards with clean occlusion and separation on hover",
                children: {
                  compBack: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M11.1 3.5 H17.4 A2.6 2.6 0 0 1 20.0 6.1 V12.4 A2.6 2.6 0 0 1 17.4 15.0 H11.1 A2.6 2.6 0 0 1 8.5 12.4 V6.1 A2.6 2.6 0 0 1 11.1 3.5 Z",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.35,
                    opacity: 0.48,
                  },
                  compFront: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M6.6 8.5 H12.9 A2.6 2.6 0 0 1 15.5 11.1 V17.4 A2.6 2.6 0 0 1 12.9 20.0 H6.6 A2.6 2.6 0 0 1 4.0 17.4 V11.1 A2.6 2.6 0 0 1 6.6 8.5 Z",
                    fill: "token:studio.rail.cardSurface",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.35,
                  },
                },
              },
              animGroup: {
                type: "group",
                width: "fill",
                height: "fill",
                stack: "overlay",
                present: 0,
                doc: "Rounded playhead triangle with subtle Motion Echo onion-skin trail",
                children: {
                  animEcho: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M8.5 5.4 C7.8 5.0 7.0 5.5 7.0 6.3 V17.7 C7.0 18.5 7.8 19.0 8.5 18.6 L18.1 12.9 C18.8 12.5 18.8 11.5 18.1 11.1 L8.5 5.4 Z",
                    fill: "token:studio.rail.muted",
                    translateX: 0,
                    opacity: 0,
                  },
                  animPlay: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M8.5 5.4 C7.8 5.0 7.0 5.5 7.0 6.3 V17.7 C7.0 18.5 7.8 19.0 8.5 18.6 L18.1 12.9 C18.8 12.5 18.8 11.5 18.1 11.1 L8.5 5.4 Z",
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
                doc: "Light/Dark contrast circle that smoothly glides 180 degrees when active",
                children: {
                  themeRing: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M12 3.8 A8.2 8.2 0 1 0 12 20.2 A8.2 8.2 0 1 0 12 3.8 Z",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.35,
                  },
                  themeHalf: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M12 3.8 A8.2 8.2 0 0 0 12 20.2 Z",
                    fill: "token:studio.rail.muted",
                  },
                },
              },
              exploreGroup: {
                type: "group",
                width: "fill",
                height: "fill",
                stack: "overlay",
                present: 0,
                doc: "Compass dial whose needle subtly settles into alignment on hover and selection",
                children: {
                  exploreRing: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M12 3.8 A8.2 8.2 0 1 0 12 20.2 A8.2 8.2 0 1 0 12 3.8 Z",
                    stroke: "token:studio.rail.muted",
                    strokeWidth: 1.35,
                  },
                  exploreNeedle: {
                    type: "path",
                    width: "fill",
                    height: "fill",
                    viewBox: [0, 0, 24, 24],
                    d: "M15.7 8.3 L13.8 13.8 L8.3 15.7 L10.2 10.2 Z",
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
            minScale: 0.85,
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
          "exploreGroup.present": 0,
        },
        theme: {
          "compGroup.present": 0,
          "animGroup.present": 0,
          "themeGroup.present": 1,
          "exploreGroup.present": 0,
        },
        explore: {
          "compGroup.present": 0,
          "animGroup.present": 0,
          "themeGroup.present": 0,
          "exploreGroup.present": 1,
        },
      },
    },
    states: {
      idle: {},
      hovered: {
        "surface.fill": "token:studio.rail.control",
        "compBack.stroke": "token:studio.rail.ink",
        "compBack.opacity": 0.56,
        "compBack.translateX": 0.95,
        "compBack.translateY": -0.95,
        "compFront.stroke": "token:studio.rail.ink",
        "compFront.fill": "token:studio.rail.control",
        "compFront.translateX": -0.95,
        "compFront.translateY": 0.95,
        "animPlay.fill": "token:studio.rail.ink",
        "animEcho.fill": "token:studio.rail.ink",
        "animPlay.translateX": 1.1,
        "animEcho.translateX": -2.5,
        "animEcho.opacity": 0.3,
        "themeRing.stroke": "token:studio.rail.ink",
        "themeHalf.fill": "token:studio.rail.ink",
        "themeGroup.rotate": 0.31,
        "exploreRing.stroke": "token:studio.rail.ink",
        "exploreNeedle.fill": "token:studio.rail.ink",
        "exploreNeedle.rotate": 0.28,
        "title.color": "token:studio.rail.ink",
      },
      pressed: {
        "surface.fill": "token:studio.rail.control",
        "surface.scale": 0.955,
        "compBack.stroke": "token:studio.rail.ink",
        "compBack.opacity": 0.42,
        "compBack.translateX": -0.35,
        "compBack.translateY": 0.35,
        "compFront.stroke": "token:studio.rail.ink",
        "compFront.fill": "token:studio.rail.control",
        "compFront.translateX": 0.35,
        "compFront.translateY": -0.35,
        "animPlay.fill": "token:studio.rail.ink",
        "animEcho.fill": "token:studio.rail.ink",
        "animPlay.translateX": 0,
        "animEcho.translateX": 0,
        "animEcho.opacity": 0,
        "themeRing.stroke": "token:studio.rail.ink",
        "themeHalf.fill": "token:studio.rail.ink",
        "themeGroup.rotate": 0.42,
        "exploreRing.stroke": "token:studio.rail.ink",
        "exploreNeedle.fill": "token:studio.rail.ink",
        "exploreNeedle.rotate": -0.14,
        "title.color": "token:studio.rail.ink",
      },
      selected: {
        "surface.fill": "token:studio.rail.accentSoft",
        "compBack.stroke": "token:studio.rail.accent",
        "compBack.opacity": 0.5,
        "compBack.translateX": 0.45,
        "compBack.translateY": -0.45,
        "compFront.stroke": "token:studio.rail.accent",
        "compFront.fill": "token:studio.rail.cardActiveSurface",
        "compFront.translateX": -0.45,
        "compFront.translateY": 0.45,
        "animPlay.fill": "token:studio.rail.accent",
        "animEcho.fill": "token:studio.rail.accent",
        "animPlay.translateX": 0.45,
        "animEcho.translateX": -2.1,
        "animEcho.opacity": 0.24,
        "themeRing.stroke": "token:studio.rail.accent",
        "themeHalf.fill": "token:studio.rail.accent",
        "themeGroup.rotate": 3.14159,
        "exploreRing.stroke": "token:studio.rail.accent",
        "exploreNeedle.fill": "token:studio.rail.accent",
        "exploreNeedle.rotate": 0.52,
        "title.color": "token:studio.rail.accent",
      },
      selectedHovered: {
        "surface.fill": "token:studio.rail.accentSoft",
        "compBack.stroke": "token:studio.rail.accent",
        "compBack.opacity": 0.6,
        "compBack.translateX": 0.95,
        "compBack.translateY": -0.95,
        "compFront.stroke": "token:studio.rail.accent",
        "compFront.fill": "token:studio.rail.cardActiveSurface",
        "compFront.translateX": -0.95,
        "compFront.translateY": 0.95,
        "animPlay.fill": "token:studio.rail.accent",
        "animEcho.fill": "token:studio.rail.accent",
        "animPlay.translateX": 1.1,
        "animEcho.translateX": -2.6,
        "animEcho.opacity": 0.34,
        "themeRing.stroke": "token:studio.rail.accent",
        "themeHalf.fill": "token:studio.rail.accent",
        "themeGroup.rotate": 3.45,
        "exploreRing.stroke": "token:studio.rail.accent",
        "exploreNeedle.fill": "token:studio.rail.accent",
        "exploreNeedle.rotate": 0.82,
        "title.color": "token:studio.rail.accent",
      },
      selectedPressed: {
        "surface.fill": "token:studio.rail.accentSoft",
        "surface.scale": 0.955,
        "compBack.stroke": "token:studio.rail.accent",
        "compBack.opacity": 0.42,
        "compBack.translateX": -0.35,
        "compBack.translateY": 0.35,
        "compFront.stroke": "token:studio.rail.accent",
        "compFront.fill": "token:studio.rail.cardActiveSurface",
        "compFront.translateX": 0.35,
        "compFront.translateY": -0.35,
        "animPlay.fill": "token:studio.rail.accent",
        "animEcho.fill": "token:studio.rail.accent",
        "animPlay.translateX": 0,
        "animEcho.translateX": 0,
        "animEcho.opacity": 0,
        "themeRing.stroke": "token:studio.rail.accent",
        "themeHalf.fill": "token:studio.rail.accent",
        "themeGroup.rotate": 3.56,
        "exploreRing.stroke": "token:studio.rail.accent",
        "exploreNeedle.fill": "token:studio.rail.accent",
        "exploreNeedle.rotate": 0.36,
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
      { to: "pressed", duration: "0.1 * fps", easing: "cubic(0.2, 0, 0, 1)" },
      { to: "selectedPressed", duration: "0.1 * fps", easing: "cubic(0.2, 0, 0, 1)" },
      { from: "pressed", duration: "0.52 * fps", easing: "springResponse(0.28, 0.84)" },
      { from: "selectedPressed", duration: "0.52 * fps", easing: "springResponse(0.28, 0.84)" },
      { duration: "0.54 * fps", easing: "springResponse(0.32, 0.86)" },
    ],
    events: {
      tap: {},
    },
    accessibility: {
      role: "button",
      label: "=label",
    },
    timelines: {
      playing: {
        doc: "Smooth looping Motion Echo pulse on the Animations tab while the Studio timeline is playing.",
        duration: 72,
        loop: true,
        tracks: [
          {
            part: "animPlay",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [30, 0.9, "easeInOut"],
              [72, 0],
            ],
          },
          {
            part: "animEcho",
            field: "translateX",
            keys: [
              [0, 0, "easeInOut"],
              [34, -0.9, "easeInOut"],
              [72, 0],
            ],
          },
          {
            part: "animEcho",
            field: "opacity",
            keys: [
              [0, 0.24, "easeInOut"],
              [32, 0.48, "easeInOut"],
              [72, 0.24],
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
