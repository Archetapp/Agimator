// Builds fixtures/scene3d/faceRig.expected.json from the web reference (spec/scene3d.md §5.4, §5.6). The Swift and
// Kotlin conformance tests read the same file: tube morph targets driven by state `morph.*` channels, and tube meshes
// before and after `conformTo` onto a sphere and a waving waveSphere.

import {
  evaluateScene3DNodeMeshes,
  evaluateScene3DState,
  morphScene3DTubePath,
  prepareScene3D,
  type Document,
  type Scene3DNode,
} from "../../web/src/index.js";

const r6 = (n: number) => Number(n.toFixed(6)) || 0;
const vec = (v: ArrayLike<number>) => Array.from(v, r6);

const TUBES = ["lipLine", "lowerLip", "stitch"] as const;
const STATES = ["closed", "half", "open"] as const;
const STRIDE = 7;

function sampled(positions: ArrayLike<number>, normals: ArrayLike<number>): Array<Record<string, unknown>> {
  const count = positions.length / 3;
  const out: Array<Record<string, unknown>> = [];
  for (let i = 0; i < count; i += STRIDE) {
    out.push({ vertex: i, position: vec(Array.from(positions).slice(i * 3, i * 3 + 3)), normal: vec(Array.from(normals).slice(i * 3, i * 3 + 3)) });
  }
  return out;
}

export function buildFaceRigExpected(doc: Document, header: { doc?: string } = {}): Record<string, unknown> {
  const scene = prepareScene3D(doc.scene3d!, {}, { defaultParams: doc.params });
  const states: Record<string, unknown> = {};
  for (const stateName of STATES) {
    const pose = evaluateScene3DState(scene, stateName);
    const tubes: Record<string, unknown> = {};
    for (const name of TUBES) {
      const node = scene.nodeMap[name] as Scene3DNode & { type: "tube" };
      const t = pose.nodes[name] ?? node.base;
      const local = evaluateScene3DNodeMeshes(scene, node, pose, false)[0]!;
      const record: Record<string, unknown> = {
        morphWeights: Object.fromEntries(Object.entries(t.morphWeights ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, r6(v)])),
        path: morphScene3DTubePath(node.path, node.morphTargets, t.morphWeights).map(vec),
        vertexCount: local.positions.length / 3,
        indexCount: local.indices.length,
        local: sampled(local.positions, local.normals),
      };
      if (node.conformTo) {
        const conformed = evaluateScene3DNodeMeshes(scene, node, pose)[0]!;
        record.conformed = sampled(conformed.positions, conformed.normals);
      }
      tubes[name] = record;
    }
    states[stateName] = { tubes };
  }
  return {
    doc:
      header.doc ??
      `Expected face-rig values for faceRig.bba.json, written by \`npm run bba -- fixtures\` from the web reference (spec/scene3d.md §5.4, §5.6). For each state: every tube's morph weights, morphed path control points, and every ${STRIDE}th vertex (position and normal) of its local mesh and, with conformTo, of its conformed mesh.`,
    stride: STRIDE,
    states,
  };
}
