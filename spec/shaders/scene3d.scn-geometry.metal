// Canonical Scene3D fur vertex stage for iOS/macOS: a SceneKit `.geometry` shader modifier (Metal) set on every fur
// shell and outline strand geometry (BBAScene3DGraph.syncFurShells), the counterpart of the fur block of
// scene3d.vert.glsl. "npm run shaders" translates spec/shaders/scene3d-fur.glsl to Metal at the include line and writes
// two variants to swift/Sources/Agimator/Generated/Scene3DShaderSource.swift: furShellGeometryModifier (this file)
// and furStrandGeometryModifier, which reads each strand vertex's (side −1 or 1, height along the strand 0..1, seed,
// length scale), the GL entry point's aStrand, from texture coordinate channels 3 (side, height) and 4 (seed, length
// scale) instead of the constant below. Both declare #pragma transparent, so SceneKit blends shells and strands by the
// fragment modifier's alpha, (ONE, ONE_MINUS_SRC_ALPHA) as the GL fur pass does, into the fur technique's display-space
// target (scene3d.scn-fur-composite.metal).
//
// Every fur geometry carries the groom (§4.1, Fur groom), the GL aGroom (local comb direction, length scale), in
// texture coordinate channels 1 (comb x, y) and 2 (comb z, length): SceneKit has no free-form vertex attributes for
// shader modifiers, a color source would tint the diffuse color, and the tangent channel carries the skin's tangent.
//
// The arguments live on each shell's and strand geometry's own SCNGeometry, so every furry node bends with its own
// motion:
//   bbaFurShell = (shell t, pile length, strand pass 1 / else 0, density) as the GL entry point's uFur (t, length,
//   density, strand) reordered;
//   bbaFurBend, bbaFurSwirl, bbaFurWind = the GL uFurBend, uFurSwirl, uFurWind (BbaFurMotion, packed four to an
//   argument: SceneKit spends one Metal buffer per argument);
//   bbaFurStyle = (0, 0, curl, comb), the GL uFurLook's vertex-stage half;
//   bbaFurStrand = on strands the GL uFurStrand (amount, the screen's height in radians per pixel, the node's world
//   scale), and w = 1 / the shell count on shells, the GL uFurLook.y, which the fragment stage reads from bbaFurFade.
// The camera position (the GL uCamPos) is the inverse view transform's translation.
// The varyings carry what the GL vertex stage passes the fragment stage (scene3d.scn-fragment.metal declares the same
// ones): the unextruded local position and the pile height t (vFurPos, vFurT), the unit local skin normal
// (vFurNormal), the strand's world direction (vFurDir), and the fur's opacity with the shell step (vFurFade,
// uFurLook.y).
#pragma transparent
#pragma arguments
float4 bbaFurShell;
float4 bbaFurBend;
float4 bbaFurSwirl;
float4 bbaFurWind;
float4 bbaFurStyle;
float4 bbaFurStrand;
#pragma varyings
float4 bbaFurBase;
float3 bbaFurNormal;
float3 bbaFurDir;
float2 bbaFurFade;
#pragma declaration
//@include scene3d-fur.glsl
#pragma body
float4 bbaStrandData = float4(0.0, 0.0, 0.0, 1.0);
float4 bbaGroom = float4(_geometry.texcoords[1], _geometry.texcoords[2]);
float3 bbaLp = _geometry.position.xyz;
float3 bbaLn = normalize(_geometry.normal);
float3 bbaLt = _geometry.tangent.xyz;
bool bbaStrand = bbaFurShell.z > 0.5;
float bbaFurT = bbaStrand ? bbaStrandData.y : bbaFurShell.x;
float bbaGroomLength = clamp(bbaGroom.w, 0.0, 1.0);
out.bbaFurBase = float4(bbaLp, bbaFurT);
out.bbaFurNormal = bbaLn;
out.bbaFurDir = float3(0.0);
float bbaFade = smoothstep(0.0, 0.25, bbaGroomLength);
if (bbaFurShell.y > 0.0 && (bbaFurT > 0.0 || bbaStrand)) {
  BbaFurMotion bbaMotion;
  bbaMotion.bend = bbaFurBend.xyz;
  bbaMotion.swirl = bbaFurSwirl.xyz;
  bbaMotion.gust = bbaFurWind.xyz;
  bbaMotion.phase = bbaFurWind.w;
  bbaMotion.flow = bbaFurSwirl.w;
  bbaMotion.flowRotation = bbaFurBend.w;
  bbaMotion.comb = bbaFurStyle.w;
  float3 bbaBend = bbaFurBendAt(bbaMotion, bbaLp, bbaLn, bbaLt, bbaGroom.xyz);
  float bbaLen = bbaFurShell.y * bbaGroomLength * (bbaStrand ? bbaStrandData.w : 1.0);
  out.bbaFurDir = (scn_node.modelTransform * float4(bbaFurStrandDirection(bbaLn, bbaBend, bbaFurT), 0.0)).xyz;
  bbaLp = bbaFurStrandPoint(bbaLp, bbaLn, bbaBend, bbaFurT, bbaLen);
  if (bbaStrand) {
    bbaLp += bbaFurCurl(bbaLn, bbaLt, bbaStrandData.z, bbaFurT, bbaFurStyle.z) * bbaLen;
  }
}
if (bbaStrand && bbaFurShell.y > 0.0) {
  // A ribbon turned to face the camera, as wide as a fine strand (0.12 of a strand cube, tapering toward the tip) but
  // never under a pixel: a strand thinner than that fades out instead of breaking up. The offset is found in world
  // space, as GL does, and taken back into the node's local space.
  float3 bbaWorld = (scn_node.modelTransform * float4(bbaLp, 1.0)).xyz;
  float3 bbaToCam = scn_frame.inverseViewTransform[3].xyz - bbaWorld;
  float bbaDist = max(length(bbaToCam), 1.0e-6);
  float3 bbaSide = cross(out.bbaFurDir, bbaToCam / bbaDist);
  float bbaSideLen = length(bbaSide);
  bbaSide = bbaSideLen > 1.0e-6 ? bbaSide / bbaSideLen : float3(0.0);
  float bbaWidth = 0.12 * (1.0 - 0.7 * bbaFurT) * bbaFurStrand.z / max(bbaFurShell.w, 1.0);
  float bbaHalfPixel = 0.5 * bbaDist * bbaFurStrand.y;
  float bbaHalfWidth = max(bbaWidth, bbaHalfPixel);
  bbaLp += (scn_node.inverseModelTransform * float4(bbaSide * (bbaStrandData.x * bbaHalfWidth), 0.0)).xyz;
  bbaFade *= bbaFurStrand.x * (bbaWidth / bbaHalfWidth) * (1.0 - bbaFurT * bbaFurT);
}
_geometry.position = float4(bbaLp, 1.0);
out.bbaFurFade = float2(bbaFade, bbaFurStrand.w);
