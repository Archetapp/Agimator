// Canonical Scene3D fragment entry point for iOS/macOS: a SceneKit `.fragment` shader modifier (Metal) set on every
// Scene3D material (lightingModel .constant). "npm run shaders" translates spec/shaders/scene3d-shading.glsl to
// Metal at the include line and writes the result to swift/Sources/Agimator/Generated/Scene3DShaderSource.swift.
//
// SceneKit hands the modifier linear values (`_surface.diffuse` is the decoded material color or texture, times
// bbaTint) and sRGB-encodes `_output.color` when it stores to the drawable. bbaOutputMode matches the GL entry point:
//   0, the display pass: the dithered sRGB value premultiplied in the encoded domain, decoded so SceneKit's store
//      re-encodes it to exactly what the web canvas holds (so translucent edges blend as on the web);
//   1, the optical transmission backdrop (BBAScene3DGraph.captureTransmissionTexture, a half-float texture SceneKit
//      doesn't encode): tone-mapped linear color, premultiplied.
//
// SceneKit gives every argument its own Metal buffer and Metal allows 31, so the material scalars travel packed:
//   bbaPbr = (roughness, metalness, opacity, clearcoat); bbaLobes = (iridescence, sheen, sheenRoughness, anisotropy);
//   bbaSheenColor = (linear sheen color, anisotropyRotation); bbaGlass = (transmission, ior, thickness, dispersion);
//   bbaAtten = (linear attenuation color, attenuation distance); bbaFur = (fur pass: 0 the surface, 1 a shell, 2 the
//   fins; pile length; density; multiply) and bbaFurLook = (clump, 0, 0, 0), the GL entry point's uFur and uFurLook.
//   SceneKit blends a material by its shader's alpha only when a modifier declares #pragma transparent (otherwise it
//   scales the destination by 1 − transparency), so each fur shell draws twice: a .multiply pass (bbaFur.w = 1) that
//   keeps what's beneath, then an .add pass of the premultiplied color, which together give the GL passes'
//   (ONE, ONE_MINUS_SRC_ALPHA) blend. The fins draw once, from a #pragma transparent geometry modifier.
//   Shells and fins are lifted and bent by the fur geometry modifier (scene3d.scn-geometry.metal), which hands the
//   pile height and the strand's frame over in the varyings below (zero, and unread, on every other geometry).
//   bbaView = (view transform: 0 none, 1 pbrNeutral, 2 agx, 3 aces2; dither on 1 / off 0; unused; unused).
#pragma arguments
float4 bbaTint;
float3 bbaEmissive;
float4 bbaPbr;
float4 bbaLobes;
float4 bbaSheenColor;
float4 bbaGlass;
float4 bbaAtten;
float4 bbaFur;
float4 bbaFurLook;
float bbaHasBackdrop;
float bbaOutputMode;
float4 bbaView;
texture2d<float> bbaBackdrop;
float bbaEnvMode;
float3 bbaAmbient;
float3 bbaLightDir0;
float3 bbaLightCol0;
float3 bbaLightDir1;
float3 bbaLightCol1;
float3 bbaLightDir2;
float3 bbaLightCol2;
float3 bbaLightDir3;
float3 bbaLightCol3;
#pragma varyings
float4 bbaFurBase;
float3 bbaFurNormal;
float3 bbaFurDir;
float3 bbaFinAxis;
#pragma declaration
static float4 bbaTexLod(texture2d<float> tex, float2 uv, float lod) {
  constexpr sampler bbaLinearMipSampler(filter::linear, mip_filter::linear, address::clamp_to_edge);
  return tex.sample(bbaLinearMipSampler, uv, level(lod));
}
//@include scene3d-shading.glsl
#pragma body
float4x4 bbaInvView = scn_frame.inverseViewTransform;
float3 bbaWorld = (bbaInvView * float4(_surface.position, 1.0)).xyz;
// Fur fins are two-sided slices through the pile: their normal is the skin's whichever side faces the camera, so it
// comes from the varying (SceneKit flips _surface.normal on the back faces of double-sided materials).
bool bbaFurPass = bbaFur.x > 0.5;
bool bbaFin = bbaFur.x > 1.5;
float3 bbaN = normalize((bbaInvView * (bbaFin ? scn_node.normalTransform * float4(in.bbaFurNormal, 0.0) : float4(_surface.normal, 0.0))).xyz);

BbaMaterial bbaMat;
bbaMat.base = float4(_surface.diffuse.rgb * bbaTint.rgb, _surface.diffuse.a * bbaTint.a);
bbaMat.emissive = bbaEmissive;
bbaMat.roughness = bbaPbr.x;
bbaMat.metalness = bbaPbr.y;
bbaMat.opacity = bbaPbr.z;
bbaMat.clearcoat = bbaPbr.w;
bbaMat.iridescence = bbaLobes.x;
bbaMat.sheen = bbaLobes.y;
bbaMat.sheenColor = bbaSheenColor.xyz;
bbaMat.sheenRoughness = bbaLobes.z;
bbaMat.anisotropy = bbaLobes.w;
bbaMat.anisotropyRotation = bbaSheenColor.w;
bbaMat.transmission = bbaGlass.x;
bbaMat.ior = bbaGlass.y;
bbaMat.thickness = bbaGlass.z;
bbaMat.dispersion = bbaGlass.w;
bbaMat.attenuationColor = bbaAtten.xyz;
bbaMat.attenuationDistance = bbaAtten.w;

BbaSurface bbaSurf;
bbaSurf.N = bbaN;
bbaSurf.V = normalize(bbaInvView[3].xyz - bbaWorld);
bbaSurf.worldPos = bbaWorld;
bbaSurf.dNdx = dfdx(bbaN);
bbaSurf.dNdy = dfdy(bbaN);
// SceneKit's per-vertex tangent (from the geometry's tangent source, or generated from its UVs), in world space.
float3 bbaTan = (bbaInvView * float4(_surface.tangent, 0.0)).xyz;
float bbaTanLen2 = dot(bbaTan, bbaTan);
bbaSurf.T = bbaTanLen2 > 1.0e-20 ? bbaTan * rsqrt(bbaTanLen2) : float3(0.0);

BbaLights bbaLights;
bbaLights.ambient = bbaAmbient;
bbaLights.dir0 = bbaLightDir0;
bbaLights.col0 = bbaLightCol0;
bbaLights.dir1 = bbaLightDir1;
bbaLights.col1 = bbaLightCol1;
bbaLights.dir2 = bbaLightDir2;
bbaLights.col2 = bbaLightCol2;
bbaLights.dir3 = bbaLightDir3;
bbaLights.col3 = bbaLightCol3;
bbaLights.envMode = bbaEnvMode;

float4 bbaClip = scn_frame.projectionTransform * float4(_surface.position, 1.0);
float2 bbaNdc = bbaClip.xy / max(abs(bbaClip.w), 0.001);
BbaBackdrop bbaBd;
bbaBd.viewProj = scn_frame.viewProjectionTransform;
bbaBd.screenUv = float2(bbaNdc.x * 0.5 + 0.5, 0.5 - bbaNdc.y * 0.5);
bbaBd.invResolution = scn_frame.inverseResolution;
bbaBd.clipFlipY = -1.0;
bbaBd.available = bbaHasBackdrop;

BbaShaded bbaOut = bbaShade(bbaMat, bbaSurf, bbaLights, bbaBd, bbaBackdrop);
// Strand cubes per pixel, for bbaFurStrand's fade to the pile's average (taken outside any branch). The smaller
// screen axis: where the skin turns away, one axis foreshortens, but strands seen side-on there still read.
float bbaFootprint = min(length(dfdx(in.bbaFurBase.xyz)), length(dfdy(in.bbaFurBase.xyz))) * bbaFur.z;
if (bbaFur.y > 0.0) {
  float bbaFurT = bbaFurPass ? clamp(in.bbaFurBase.w, 0.0, 1.0) : 0.0;
  if (bbaFurT > 0.0 || bbaFin) {
    BbaFurSample bbaStrand = bbaFurStrand(in.bbaFurBase.xyz, normalize(in.bbaFurNormal), in.bbaFinAxis, bbaFurT, bbaFur.z, bbaFurLook.x, bbaFootprint);
    float bbaCoverage = bbaStrand.coverage * (bbaFin ? bbaFurFinFade(dot(bbaN, bbaSurf.V)) : 1.0);
    if (bbaCoverage < 0.004) discard_fragment();
    bbaOut.color *= bbaStrand.brightness;
    float bbaDirLen2 = dot(in.bbaFurDir, in.bbaFurDir);
    if (bbaDirLen2 > 1.0e-12) {
      bbaOut.color += bbaFurHighlight(bbaMat, in.bbaFurDir * rsqrt(bbaDirLen2), bbaN, bbaSurf.V, bbaLights, bbaStrand.brightness);
    }
    bbaOut.alpha *= bbaCoverage;
  }
  bbaOut.color *= bbaFurOcclusion(bbaFurT);
}
float3 bbaDisplay = bbaToneMap(bbaOut.color, bbaView.x);
float2 bbaFrag = bbaBd.screenUv / max(scn_frame.inverseResolution, float2(1e-6));
float3 bbaEncodedFur = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag)), float3(0.0), float3(1.0));
if (bbaOutputMode > 0.5) {
  _output.color = float4(bbaDisplay * bbaOut.alpha, bbaOut.alpha);
} else {
  float3 bbaEncoded = clamp(bbaLinearToSrgb(bbaDisplay) + float3(bbaDither8(bbaFrag) * bbaView.y), float3(0.0), float3(1.0));
  _output.color = float4(bbaSrgbToLinear(bbaEncoded * bbaOut.alpha), bbaOut.alpha);
}
if (bbaFurPass && bbaOutputMode < 0.5) {
  // Fur passes. GL blends encoded values, e·a + (1 − a)·dst; SceneKit blends in linear light, so neither form below is
  // exact everywhere. Shells mostly cover fur of their own color: the .multiply half keeps 1 − alpha of what's
  // beneath and the .add half adds the color premultiplied in linear light, exact over a pile of color e. Fins mostly
  // stand on silhouettes over the clear drawable (which the host composites, as the browser does the web canvas):
  // they premultiply in the encoded domain like translucent surfaces, exact there. They draw in one pass blended by
  // this alpha (the fin geometry modifier is #pragma transparent): fins overlap edge-on by the hundred, and separate
  // .multiply and .add halves would add up the colors of all of them.
  _output.color = bbaFin
    ? float4(bbaSrgbToLinear(bbaEncodedFur * bbaOut.alpha), bbaOut.alpha)
    : (bbaFur.w > 0.5 ? float4(1.0 - bbaOut.alpha) : float4(bbaSrgbToLinear(bbaEncodedFur) * bbaOut.alpha, bbaOut.alpha));
}
