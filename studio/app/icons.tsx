import type { ReactElement } from "react";

const PATHS: Record<string, ReactElement> = {
  components: (
    <>
      <rect x="3" y="7" width="12" height="12" rx="2.5" />
      <path d="M8 4h9a3 3 0 0 1 3 3v9" />
    </>
  ),
  animations: <path d="M7.5 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
  theme: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none" />
    </>
  ),
  explore: (
    <>
      <circle cx="12" cy="12" r="9" />
      <polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9" fill="currentColor" stroke="none" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </>
  ),
  group: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" strokeDasharray="3 2.5" />
      <rect x="8" y="8" width="8" height="8" rx="1.5" />
    </>
  ),
  rect: <rect x="4" y="6" width="16" height="12" rx="3" />,
  ellipse: <ellipse cx="12" cy="12" rx="8" ry="6.5" />,
  path: <path d="M4 18c2-8 6-12 8-12s3 5 8 10" />,
  text: <path d="M5 6h14M12 6v13M9 19h6" />,
  node: <circle cx="12" cy="12" r="6.5" />,
  emitter: (
    <>
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      <circle cx="6.5" cy="7.5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="17.5" cy="7" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="18" cy="16.5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="6" cy="16.5" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="5" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  strokes: <path d="M13 3L5.5 13h5.5L10 21l8.5-10h-5.5z" />,
  cube: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
    </>
  ),
  target: <rect x="4" y="4" width="16" height="16" rx="3" strokeDasharray="3 2.5" />,
  timeline: <path d="M4 7h16M4 12h10M4 17h13" />,
  state: (
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  undo: <path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" />,
  redo: <path d="m15 7 5 5-5 5M20 12H9a5 5 0 0 0 0 10h2" />,
  play: <path d="M7.5 5v14l11-7z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="6.5" y="5" width="3.8" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="13.7" y="5" width="3.8" height="14" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  skipStart: (
    <>
      <path d="M6 5v14" />
      <path d="M17.5 5.5v13L9.5 12z" fill="currentColor" stroke="none" />
    </>
  ),
  stepBack: (
    <>
      <path d="M8 6v12" />
      <path d="M16.5 6.5l-5.5 5.5 5.5 5.5" />
    </>
  ),
  stepForward: (
    <>
      <path d="M16 6v12" />
      <path d="M7.5 6.5l5.5 5.5-5.5 5.5" />
    </>
  ),
  loop: (
    <>
      <path d="M17 2.5l3 3-3 3" />
      <path d="M4 11V9a3.5 3.5 0 0 1 3.5-3.5H20" />
      <path d="M7 21.5l-3-3 3-3" />
      <path d="M20 13v2a3.5 3.5 0 0 1-3.5 3.5H4" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 5v5h-5" />
      <path d="M20 10a8 8 0 1 0 1.4 7" />
    </>
  ),
  sparkles: (
    <path
      d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"
      fill="currentColor"
      stroke="none"
    />
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
  code: <path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 5l-3 14" />,
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  lifebuoy: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
      <path d="m5.6 5.6 3.5 3.5M14.9 14.9l3.5 3.5M18.4 5.6l-3.5 3.5M9.1 14.9l-3.5 3.5" />
    </>
  ),
  heart: (
    <path d="M12 20.5s-7.5-4.7-9.2-9.2C1.6 8 3.7 4.5 7.2 4.5c2 0 3.7 1.1 4.8 2.7 1.1-1.6 2.8-2.7 4.8-2.7 3.5 0 5.6 3.5 4.4 6.8-1.7 4.5-9.2 9.2-9.2 9.2Z" />
  ),
  save: (
    <>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
    </>
  ),
  moon: <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronUp: <path d="M6 15l6-6 6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  edit: <path d="M15.5 4.5l4 4L8 20H4v-4L15.5 4.5z" />,
  sliders: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
      <circle cx="9" cy="7" r="2" fill="currentColor" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <circle cx="10" cy="17" r="2" fill="currentColor" />
    </>
  ),
  grid: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7M7 7l.8 12.5a1 1 0 0 0 1 .9h6.4a1 1 0 0 0 1-.9L17 7" />
    </>
  ),
  curve: (
    <>
      <path d="M4 19C9 19 8 5 20 5" />
      <circle cx="4" cy="19" r="1.8" fill="currentColor" stroke="none" />
      <circle cx="20" cy="5" r="1.8" fill="currentColor" stroke="none" />
    </>
  ),
  guide: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3 2.5" />
      <path d="M12 8v8M8 12h8" />
    </>
  ),
  fx: (
    <>
      <path d="M5 18l2-12h4M5.5 11h4.5M14 10l5 8M19 10l-5 8" />
    </>
  ),
  dice: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <circle cx="9" cy="9" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="9" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="9" cy="15" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="15" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  send: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowUp: <path d="M12 18.5V5.5M6.5 11 12 5.5 17.5 11" strokeWidth="2.1" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none" />,
  wand: <path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5" />,
  zap: <path d="M13 2.5 4.5 13.5h6.5l-1 8 9.5-11.5h-6.5l0-7.5z" />,
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  phone: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M11 18h2" />
    </>
  ),
  compare: (
    <>
      <rect x="3.5" y="4.5" width="7" height="15" rx="2" />
      <rect x="13.5" y="4.5" width="7" height="15" rx="2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a2 2 0 0 1 0-4h4.5A4.5 4.5 0 0 0 12 3z" />
      <circle cx="7.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="7.5" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  external: <path d="M14 4h6v6M10 14 20 4M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5" />,
  expand: <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />,
  download: <path d="M12 4v11m0 0-4-4m4 4 4-4M4 18.5h16" />,
  bundle: (
    <>
      <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9M8 5.25l8 4.5" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="8.5" cy="9.5" r="1.4" fill="currentColor" stroke="none" />
      <path d="m4.5 16.5 4.8-4.8a1.2 1.2 0 0 1 1.7 0l2.2 2.2 2.3-2.3a1.2 1.2 0 0 1 1.7 0l2.8 2.8" />
    </>
  ),
  messages: (
    <>
      <path d="M4.5 6.5a2.5 2.5 0 0 1 2.5-2.5h10a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5V16H7a2.5 2.5 0 0 1-2.5-2.5z" />
      <path d="M8.5 8.5h7M8.5 11.8h4.5" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
      <path d="M6.5 9.5h.01M10 9.5h.01M14 9.5h.01M17.5 9.5h.01M7.5 13h.01M11 13h.01M14.5 13h.01M8 15.5h8" />
    </>
  ),
  roadmap: (
    <>
      <circle cx="5.5" cy="18.5" r="2" />
      <circle cx="17.5" cy="12" r="2" />
      <circle cx="9.5" cy="5.5" r="2.2" />
      <path d="M7.5 18.5h4.5a3.25 3.25 0 0 0 0-6.5h3.5M15.5 12h-4a3.25 3.25 0 0 1 0-6.5h.2" />
    </>
  ),
};

const ALIASES: Record<string, string> = {
  bolt: "zap",
  lightning: "zap",
  flash: "zap",
  haptic: "zap",
  bell: "zap",
  sound: "zap",
  audio: "zap",
  event: "zap",
  sparkle: "sparkles",
  star: "sparkles",
  magic: "sparkles",
  shine: "sparkles",
  glow: "sparkles",
  flame: "sparkles",
  layers: "components",
  stack: "components",
  pages: "components",
  card: "components",
  book: "cube",
  page: "cube",
  curl: "cube",
  "3d": "cube",
  box: "cube",
  speed: "curve",
  fast: "curve",
  spring: "curve",
  ease: "curve",
  easing: "curve",
  motion: "curve",
  clock: "curve",
  timer: "curve",
  color: "palette",
  colors: "palette",
  brush: "palette",
  paint: "palette",
  tune: "sliders",
  tweak: "sliders",
  adjust: "sliders",
  more: "plus",
  add: "plus",
  preview: "eye",
  inspect: "eye",
  dark: "moon",
  light: "sun",
  swift: "code",
  typescript: "code",
  kotlin: "code",
};

/** A 24-unit line icon drawn in the current text color. */
export function Icon({ name, size = 16 }: { name: string; size?: number }): ReactElement {
  const key = PATHS[name] ? name : (ALIASES[name.toLowerCase()] ?? "sparkles");
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[key] ?? PATHS.node}
    </svg>
  );
}
