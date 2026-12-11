// Canonical Scene3D fur compositing pass for iOS/macOS: the full-screen pass of the SCNTechnique a furry scene draws
// through (BBAScene3DGraph.furTechnique; spec/scene3d.md §4.1, Fur). "npm run shaders" inlines the shading library's
// sRGB encode and decode (spec/shaders/scene3d-shading.glsl, translated to Metal) at the include line and writes the
// result to swift/Sources/Agimator/Generated/Scene3DShaderSource.swift (furCompositeLibrary), which the graph
// compiles into the technique's Metal library at run time.
//
// The web draws fur shells and outline strands with a (ONE, ONE_MINUS_SRC_ALPHA) blend of premultiplied display
// values into its non-sRGB canvas, so fur composites in display space. SceneKit's drawable is sRGB, so its blending
// happens in linear light, where a mostly transparent fur layer comes out brighter. The technique therefore draws:
//   1. bbaSceneColor: every node but the fur, as the scene would draw without the technique (linear values, half
//      float, so nothing is lost), with its depth;
//   2. bbaFurColor: only the fur (BBAScene3DGraph.furCategoryMask), cleared to 0, tested against that depth without
//      writing it. Each fur fragment writes its premultiplied display color (e·α, α) blended (ONE,
//      ONE_MINUS_SRC_ALPHA) into this half-float target, which SceneKit doesn't encode, so it accumulates exactly what
//      the web's fur pass adds to its canvas (the "over" operator is associative);
//   3. this pass, which lays that fur over the scene in display space, lin(F.rgb + enc(S.rgb)·(1 − F.a)), with alpha
//      F.a + S.a·(1 − F.a), into the drawable, whose sRGB store re-encodes it to exactly what the web canvas holds.
// S holds lin(e·a) (the display pass premultiplies in the encoded domain), so enc(S.rgb) is the web canvas value.
#include <metal_stdlib>
using namespace metal;

//@include scene3d-shading.glsl: bbaSrgbToLinear, bbaLinearToSrgb

struct BbaFurQuadIn {
  float4 position [[attribute(0)]];
};

struct BbaFurQuadOut {
  float4 position [[position]];
};

vertex BbaFurQuadOut bbaFurCompositeVertex(BbaFurQuadIn in [[stage_in]]) {
  BbaFurQuadOut out;
  out.position = in.position;
  return out;
}

fragment float4 bbaFurCompositeFragment(
  BbaFurQuadOut in [[stage_in]],
  texture2d<float, access::read> bbaSceneColor [[texture(0)]],
  texture2d<float, access::read> bbaFurColor [[texture(1)]]
) {
  uint2 bbaPixel = uint2(in.position.xy);
  float4 bbaScene = bbaSceneColor.read(bbaPixel);
  float4 bbaFur = bbaFurColor.read(bbaPixel);
  float bbaKeep = 1.0 - clamp(bbaFur.a, 0.0, 1.0);
  float3 bbaDisplay = bbaFur.rgb + bbaLinearToSrgb(bbaScene.rgb) * bbaKeep;
  return float4(bbaSrgbToLinear(bbaDisplay), bbaFur.a + bbaScene.a * bbaKeep);
}
