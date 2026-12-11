// Canonical Scene3D fur vertex stage for iOS/macOS: a SceneKit `.geometry` shader modifier (Metal) set on every fur
// shell and fin geometry (BBAScene3DGraph.syncFurShells), the counterpart of the fur block of scene3d.vert.glsl.
// "npm run shaders" translates spec/shaders/scene3d-fur.glsl to Metal at the include line and writes two variants to
// swift/Sources/Agimator/Generated/Scene3DShaderSource.swift: furShellGeometryModifier (this file) and
// furFinGeometryModifier, which reads each fin vertex's (unit local edge direction, height in the pile 0 or 1), the
// GL entry point's aFin, from texture coordinate channels 1 (x, y) and 2 (z, height) instead of zero, and declares
// #pragma transparent, so SceneKit blends the fins by the fragment modifier's alpha in a single pass.
//
// The arguments live on each shell's and fin's own SCNGeometry, so every furry node bends with its own motion:
//   bbaFurShell = (shell t, pile length, fin pass 1 / else 0, 0) as the GL entry point's uFur (t, length, -, fin);
//   bbaFurBend, bbaFurSwirl, bbaFurWind = the GL uFurBend, uFurSwirl, uFurWind (BbaFurMotion, packed four to an
//   argument: SceneKit spends one Metal buffer per argument).
// The varyings carry what the GL vertex stage passes the fragment stage (scene3d.scn-fragment.metal declares the same
// ones): the unextruded local position and the pile height t (vFurPos, vFurT), the unit local skin normal
// (vFurNormal), the strand's world direction (vFurDir) and a fin's local plane normal (vFinAxis, zero on shells).
#pragma arguments
float4 bbaFurShell;
float4 bbaFurBend;
float4 bbaFurSwirl;
float4 bbaFurWind;
#pragma varyings
float4 bbaFurBase;
float3 bbaFurNormal;
float3 bbaFurDir;
float3 bbaFinAxis;
#pragma declaration
//@include scene3d-fur.glsl
#pragma body
float4 bbaFinData = float4(0.0);
float3 bbaLp = _geometry.position.xyz;
float3 bbaLn = normalize(_geometry.normal);
float3 bbaLt = _geometry.tangent.xyz;
bool bbaFin = bbaFurShell.z > 0.5;
float bbaFurT = bbaFin ? bbaFinData.w : bbaFurShell.x;
out.bbaFurBase = float4(bbaLp, bbaFurT);
out.bbaFurNormal = bbaLn;
out.bbaFurDir = float3(0.0);
out.bbaFinAxis = float3(0.0);
if (bbaFurShell.y > 0.0 && (bbaFurT > 0.0 || bbaFin)) {
  BbaFurMotion bbaMotion;
  bbaMotion.bend = bbaFurBend.xyz;
  bbaMotion.swirl = bbaFurSwirl.xyz;
  bbaMotion.gust = bbaFurWind.xyz;
  bbaMotion.phase = bbaFurWind.w;
  bbaMotion.flow = bbaFurSwirl.w;
  bbaMotion.flowRotation = bbaFurBend.w;
  float3 bbaBend = bbaFurBendAt(bbaMotion, bbaLp, bbaLn, bbaLt);
  out.bbaFurDir = (scn_node.modelTransform * float4(bbaFurStrandDirection(bbaLn, bbaBend, bbaFurT), 0.0)).xyz;
  if (bbaFin) {
    float3 bbaAxis = cross(bbaFinData.xyz, bbaLn);
    float bbaAxisLen = length(bbaAxis);
    out.bbaFinAxis = bbaAxisLen > 1e-6 ? bbaAxis / bbaAxisLen : float3(0.0);
  }
  _geometry.position = float4(bbaFurStrandPoint(bbaLp, bbaLn, bbaBend, bbaFurT, bbaFurShell.y), 1.0);
}
