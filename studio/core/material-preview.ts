// The one-node scene3d document Studio and the agent tools use to show a theme material token. Pure data, no DOM:
// Studio draws it with the WebGL runtime, `preview_material` with headless Chrome.
import type { Appearance } from "../../web/src/index.js";

export type MaterialPreviewShape = "sphere" | "blob" | "torus";

export const MATERIAL_PREVIEW_SHAPES: ReadonlyArray<{ id: MaterialPreviewShape; label: string }> = [
  { id: "sphere", label: "Sphere" },
  { id: "blob", label: "Blob" },
  { id: "torus", label: "Torus" },
];

/** Texture slot Studio fills with a striped stage for transmissive materials to refract. */
export const MATERIAL_PREVIEW_BACKDROP_SLOT = "materialPreviewBackdrop";

function probeNode(shape: MaterialPreviewShape): Record<string, unknown> {
  switch (shape) {
    case "torus":
      return { name: "probe", type: "torus", radius: 0.62, tubeRadius: 0.27, rotation: ["62deg", "-18deg", 0], materials: ["probe"] };
    case "blob":
      return {
        name: "probe",
        type: "waveSphere",
        radiusXY: 0.82,
        radiusZ: 0.66,
        rotation: [0, "-14deg", 0],
        wave: { lobes: 7, amplitude: 0.1, phase: 0.4 },
        materials: ["probe"],
      };
    default:
      return { name: "probe", type: "sphere", radius: 0.86, segments: 64, materials: ["probe"] };
  }
}

/**
 * A `scene3d` document showing theme material `token` on `shape`. `backdrop: "slot"` refracts the host-supplied
 * striped texture (Studio); `"bars"` puts two opaque colored bars behind the probe so refraction, absorption and
 * dispersion read in a headless render without host textures. `orbit` lets a pointer drag turn the probe under the
 * fixed lights, nearly all the way over and any number of turns around, so its highlights and reflections move.
 */
export function materialPreviewDocument(
  token: string,
  shape: MaterialPreviewShape,
  appearance: Appearance,
  backdrop: "slot" | "bars" = "slot",
  options: { orbit?: boolean } = {},
): Record<string, unknown> {
  const nodes: Array<Record<string, unknown>> = [probeNode(shape)];
  const materials: Record<string, unknown> = { probe: { use: `token:${token}` } };
  if (backdrop === "bars") {
    materials.barWarm = { color: "#FF6A3D", roughness: 0.7 };
    materials.barCool = { color: "#2F6BFF", roughness: 0.7 };
    nodes.unshift(
      { name: "barWarm", type: "box", width: 3.4, height: 0.22, depth: 0.05, position: [0, 0.28, -1.4], rotation: [0, 0, "-12deg"], materials: ["barWarm"] },
      { name: "barCool", type: "box", width: 0.22, height: 3.4, depth: 0.05, position: [-0.32, 0, -1.45], rotation: [0, 0, "8deg"], materials: ["barCool"] },
    );
  }
  return {
    bba: 0,
    name: "materialPreview",
    fps: 60,
    timelines: {},
    scene3d: {
      environment: appearance === "dark" ? "dramaticDark" : "studio",
      ...(backdrop === "slot" ? { backdrop: `slot:${MATERIAL_PREVIEW_BACKDROP_SLOT}` } : {}),
      camera: { fov: 30, position: [0, 0.25, 4.1], lookAt: [0, 0, 0] },
      lights: [
        { type: "directional", intensity: 1100, rotation: ["-38deg", "-32deg", 0] },
        { type: "directional", intensity: 320, rotation: ["-10deg", "140deg", 0] },
        { type: "ambient", intensity: 380 },
      ],
      materials,
      nodes,
      ...(options.orbit
        ? { interaction: { orbit: { target: "probe", yawSensitivity: 0.6, pitchSensitivity: 0.6, minPitch: -Math.PI, maxPitch: Math.PI, maxOrbitPitch: (80 * Math.PI) / 180 } } }
        : {}),
    },
  };
}
