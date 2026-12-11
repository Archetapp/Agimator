# BrainblastAnimator 3D Scenes (`scene3d`), version 0

A document with a `scene3d` block describes a self-contained, interactive 3D object or stage: camera, lights, PBR materials, a hierarchical 3D node graph (including rounded boards and spine-pinned deformable peeling sheets), named pose states, continuous spring transitions from any live pose or orbit angle, declarative constraints, pointer interactions, and shared-element flight configuration.

As with `spec/format.md`, `web/src/` (TypeScript) is the reference evaluator and `fixtures/scene3d/` decides any disagreement across TypeScript, Swift (macOS & iOS SceneKit/Metal), and Kotlin (Android Compose). The web is the gold standard for how a scene looks as well as how it behaves: the web renders are the reference goldens (§4.1), and iOS and Android are tuned to match them, never the other way around.

## 1. Document integration

When a document has a top-level `scene3d` object:

- `targets` may still be declared (for example `"transition"` and `"pageTurn"` to carry normalized blend curves and peel tracks in `timelines`), or omitted if `nodes` or `scene3d` is present.
- `timelines` may hold transition timelines, action timelines (such as page turns), and flight timelines (such as `bookFlight`).
- `params` are available to every expression inside `scene3d`, together with `scene3d.let` bindings.

## 2. `let` scope

`scene3d.let` is an optional ordered map of `name -> number | expression`. Entries are evaluated in file order; each entry enters scope immediately so later entries, camera values, lights, node geometry, node transforms, and states can reference it.

## 3. Camera and lights

### 3.1 `camera`

```json
{
  "fov": 32,
  "near": 0.1,
  "far": 50,
  "position": [-0.03, 0.01, 6.59],
  "lookAt": [0, 0, 0]
}
```

- `fov`: vertical field of view in degrees (default `32`).
- `near`: near clip distance (default `0.1`).
- `far`: far clip distance (default `50`).
- `position`: `[x, y, z]` in scene units (default `[0, 0, 5]`).
- `lookAt`: optional `[x, y, z]` target (default `[0, 0, 0]`).

All numbers may be expressions.

### 3.2 `lights`

An ordered list of lights:

- `type`: `"directional"` or `"ambient"`.
- `intensity`: scalar or expression (default `1000` for directional, `400` for ambient, SceneKit lumen scale where `1000` ≈ unit diffuse irradiance).
- `color`: color reference (`#RRGGBB`, `#RRGGBBAA`, `token:...`, or `slot:<name>`). Defaults to `#FFFFFF`.
- `rotation`: optional `[rx, ry, rz]` Euler angles in radians (expressions may use `deg`), used by `"directional"` lights.

### 3.3 View transform (`toneMapping`, `dither`, `edrHeadroomMax`)

RFC-11. Every scene lights in linear light (§4.1); the view transform maps the result to the display. `toneMapping` picks it:

- `"pbrNeutral"`, the default when `toneMapping` is left out: Khronos PBR Neutral without its toe. Colors up to the 0.8 knee pass unchanged, so a 3D surface lit at unit strength shows the same token as the 2D UI around it; brighter values compress smoothly and keep their hue.
- `"agx"`: AgX base look, as three.js ships it. Desaturates bright primaries toward white, like film.
- `"aces2"`: the ACES 2.0 tonescale applied to luminance with hue kept; colors brighter than the peak lose chroma toward their own gray until they fit. ACES 2.0's full JMh appearance model is not implemented.
- `"none"`: clip to `[0, 1]`.

The shading library implements them in `bbaToneMap(color, viewTransform)` (`spec/shaders/scene3d-shading.glsl`), which each entry point calls with the scene's code: 0 `none`, 1 `pbrNeutral`, 2 `agx`, 3 `aces2`. The `pbrNeutral` slot uses the curve the `BBA_TONE_MAP` tunable selects (§4.1).

Output is dithered by default: the display write adds `(fract(52.9829189 · fract(0.06711056·x + 0.00583715·y)) − 0.5) / 255` to each sRGB-encoded channel at pixel center `(x, y)` (`bbaDither8`), so dark gradients don't band. `dither: false` turns it off.

`edrHeadroomMax` (1–16, default 1) is the most headroom above SDR white the view transform may use when the display offers extended dynamic range; `pbrNeutral`, `aces2` and `none` then raise their white point to `min(edrHeadroomMax, display headroom)`, so midtones stay put and only highlights exceed 1.0. `agx` stays SDR. No renderer draws to an EDR surface yet, so all use 1.

`web/src/tone-mapping.ts` is the reference: `fixtures/color/color.expected.json` lists each operator's output for given radiance and headroom (match within 1e−4), and `web/test/scene3d-tonemap.test.ts` runs the library's operators on the GPU against it. The `toneLab*` scenes in `fixtures/scene3d/goldens` check every operator on every runtime (§4.2).

### 3.4 `wind`

An optional `wind` object blows on every furry surface in the scene (§4.1, Fur motion). Its fields are literal numbers:

| Field | Default | Meaning |
|---|---|---|
| `direction` | `[1, 0, 0]` | World direction the wind blows toward; normalized on use |
| `strength` | `0` | Mean bend, in pile lengths, that the wind gives the softest fur (`≥ 0`; `0` means no wind). Stiffer fur bends less |
| `gust` | `0.5` | In `[0, 1]`: how much the wind gusts above and below its mean, and how strong the ripples traveling across the coat are |

Wind is a scene property: states and variants don't change it. Gusting is a fixed function of time (`scene3dWindGust`), so every runtime moves the same way.

## 4. PBR materials (`materials`)

A map of `name -> material`:

| Field | Type | Default | Meaning |
|---|---|---|---|
| `use` | string | none | `token:material.<path>`: start from a theme material token ([bundle.md](bundle.md) §1.1); this material's own fields override the token's. Top-level `materials` only, not state or variant overrides |
| `color` | color ref | `#FFFFFF` | Base/fallback albedo (`#RRGGBB`, `#RRGGBBAA`, `token:...`, or `slot:<name>`, with optional HSB/alpha modifiers `saturation(x)`, `brightness(x)`, `alpha(x)`) |
| `texture` | string | none | Optional texture binding: `slot:<name>` (host-supplied image/bitmap), `component:<name>` (a BrainblastAnimator `component` document rendered to a texture), or built-in procedural textures (`procedural:pageEdges`, `procedural:linenCloth`, `procedural:paperGrain`, `procedural:brushedMetal`, `procedural:radialMetal`, `procedural:knurledEdge`, `procedural:holoFoil`, `procedural:starfield`) |
| `componentSync` | object | none | Live sync options for `component:<name>` textures: `{ syncState?: boolean \| Record<string, string>, syncProps?: boolean \| Record<string, string>, syncPointer?: boolean, syncTimeline?: boolean \| Record<string, string>, resolution?: number }` |
| `roughness` | scalar/expr | `0.5` | PBR roughness in `[0, 1]` |
| `metalness` | scalar/expr | `0.0` | PBR metalness in `[0, 1]` |
| `emissive` | color ref | `#000000` | Optional self-illumination color |
| `emissiveIntensity` | scalar/expr | `0.0` (or `1.0` when `emissive` is set) | Emissive strength |
| `opacity` | scalar/expr | `1.0` | Surface opacity in `[0, 1]` (`< 1` renders in translucent pass) |
| `clearcoat` | scalar/expr | `0.0` | Glossy clearcoat lacquer strength in `[0, 1]` |
| `iridescence` | scalar/expr | `0.0` | View-angle thin-film iridescence sheen in `[0, 1]` |
| `sheen` | scalar/expr | `0.0` | Grazing-angle fuzz layer in `[0, 1]` for velvet, felt, peach skin and plush (glTF `KHR_materials_sheen`, OpenPBR fuzz). Adds a Charlie-distribution retro-reflective lobe on top of the base and dims the base by the sheen's directional albedo |
| `sheenColor` | color ref | `#FFFFFF` | Sheen highlight color; the lobe's strength is `sheen × sheenColor` |
| `sheenRoughness` | scalar/expr | `0.5` | Sheen spread in `[0, 1]`: low gives a tight silk/satin rim, high a broad velvet glow |
| `fur` | scalar/expr | `0.0` | Pile length in scene units (`≥ 0`): grows a coat of strands over the surface (plush, teddy fur, felt, velvet pile), with depth, shaded roots and a fuzzy silhouette that moves with the object (§4.1, Fur). Opaque materials only; ignored when `opacity < 1`, on glass, or on a translucent color |
| `furDensity` | scalar/expr | `160` | Fur strands per scene unit along the surface (`≥ 1`). Where strands would be thinner than a few pixels, the pile fades to its average instead of flickering as grain |
| `furClump` | scalar/expr | `0.4` | In `[0, 1]`: gathers strands into tufts. `0` is an even pile; `1` gives distinct clumps (wet, matted or teddy fur) |
| `furStiffness` | scalar/expr | `0.5` | In `[0, 1]`: how strands resist bending. `0` is long, limp fur that droops under gravity and swings far when the object moves; `1` stands straight and only quivers (§4.1, Fur motion) |
| `furDamping` | scalar/expr | `0.35` | In `[0, 1]`: how quickly the coat stops swinging after the object moves (the motion spring's damping ratio, at least `0.05`). Low is wobbly plush; high is dense felt |
| `furFlow` | scalar/expr | `0.0` | In `[0, 1]`: combs the coat in one direction across the surface (its nap); `0` leaves strands leaning at random |
| `furFlowRotation` | scalar/expr | `0.0` | Comb direction around the normal, in radians. `0` runs along the mesh's UV `u` axis, as `anisotropyRotation` does |
| `furComb` | scalar/expr | `0.0` | In `[0, 1]`: combs the coat downhill, so it lies flat the way plush does. The direction is world down in the scene's starting pose, laid onto each part's surface, so every part of a character lies the same way (§4.1, Fur groom) |
| `furSeam` | scalar/expr | `1.0` | How far (`≥ 0`, in pile lengths) a strand looks ahead for another piece: strands that would run into a piece lying over the skin (a patch, a muzzle) shorten so they don't poke through it, while strands at a crease (a head on a body) keep their length. `0` turns it off (§4.1, Fur groom) |
| `furCurl` | scalar/expr | `0.25` | In `[0, 1]`: winds each strand around its path. `0` is straight; `1` is curly, like lamb's wool |
| `furStrands` | scalar/expr | `0.5` | In `[0, 1]`: soft wisps of real strands around the coat's outline (§4.1, Fur strands). `0` draws none |
| `anisotropy` | scalar/expr | `0.0` | Stretches specular highlights along the surface tangent, in `[0, 1]` (brushed metal, satin, hair, vinyl). Tangent roughness is `mix(roughness², 1, anisotropy²)` and bitangent roughness stays `roughness²`, as in glTF `KHR_materials_anisotropy` |
| `anisotropyRotation` | scalar/expr | `0.0` | Rotation of the anisotropy direction around the normal, in radians. `0` runs along the mesh's UV `u` axis (§4.1 Tangents); meshes without usable UVs fall back to the world up axis crossed with the normal |
| `transmission` | scalar/expr | `0.0` | Physically-based optical transmission in `[0, 1]` (`> 0` refracts opaque scene nodes and any `scene3d.backdrop` through the mesh) |
| `ior` | scalar/expr | `1.5` | Index of refraction in `[1.0, 2.5]` (`1.5` glass, `2.0` crystal/flint glass, `2.4` diamond) |
| `thickness` | scalar/expr | `0.5` | Optical volume thickness (scene units) controlling refraction displacement and Beer–Lambert absorption. `0` is thin-walled, as in glTF `KHR_materials_volume`: a film with no interior (a soap bubble) that shows what is behind it unbent, at its own brightness, with no glass body and no absorption; below `BBA_THIN_WALL` the material blends between the two |
| `dispersion` | scalar/expr | `0.0` | Spectral chromatic dispersion strength (`>= 0`, splits R/G/B refracted rays at `ior ± (ior - 1) * 0.025 * dispersion` for prism rainbow caustics) |
| `attenuationColor` | color ref | `#FFFFFF` | Beer–Lambert volume absorption tint for transmissive glass/crystal |
| `attenuationDistance` | scalar/expr | `2.5` | Attenuation distance in scene units (`> 0`) |
| `wrap` | `"clamp" \| "repeat"` | `"clamp"` | UV wrap mode |
| `doubleSided` | boolean | `false` | Render both faces |

Defaults apply only when neither the material nor the theme token it `use`s sets the field. `fixtures/scene3d/themeMaterials.bba.json` (with `themeMaterials.theme.json`) checks `use` resolution on every runtime.

Optional top-level `scene3d.backdrop` (`slot:<name>`, `component:<name>`, or `procedural:starfield`) provides a background texture sampled **only during the optical transmission pass** (keeping the main canvas alpha-transparent so transmissive glass can refract a live host 2D canvas or constellation behind it).

Color slots (`slot:<name>`) and texture slots (`slot:<name>`) allow a host app to skin a single `.bba.json` scene dynamically (for example per-book cover artwork, spine title, page spreads, cloth color, and live refraction backdrops) while keeping all 3D geometry, materials, lighting, and motion inside the `.bba.json` file.

### 4.1 Canonical shading and color model

Every runtime shades lit materials with one model, so a scene looks the same on web, iOS and Android. The web renderer defines the look: when iOS or Android renders a scene differently, the native runtime is fixed to match the web.

The model's single source is `spec/shaders/`:

- `scene3d-shading.glsl` is the shading library.
- `scene3d-fur.glsl` is the fur motion library: where bent fur shells and outline strands sit (§4.1, Fur). The vertex entry point (and the iOS geometry modifier) inline it.
- `scene3d.vert.glsl` and `scene3d.frag.glsl` are the GLSL ES 3.00 entry points for WebGL2 and OpenGL ES 3.
- `scene3d.scn-fragment.metal` is the SceneKit fragment-modifier entry point.
- `scene3d.scn-geometry.metal` is the SceneKit geometry modifier that lifts and bends iOS fur shells and outline strands, and `scene3d.scn-fur-composite.metal` is the full-screen pass that lays iOS fur over the scene (§4.1, Fur).

`npm run shaders` generates `web/src/scene3d-shaders.ts`, `Scene3DShaders.kt` and `swift/Sources/Agimator/Generated/Scene3DShaderSource.swift` from them. It also translates the libraries to Metal for iOS; `npm run shaders -- --check` additionally compiles that Metal translation. The libraries are written in a portable GLSL subset that `tools/bba/gen-shaders.ts` enforces. Never edit a generated copy.

- **Color space: physically linear light.** Every color input reaches the shader decoded from sRGB to linear: material `color`, `emissive` (× `emissiveIntensity` before decoding), `attenuationColor`, and each light's color. Base-color textures are sRGB textures, which the GPU decodes. All terms add in linear HDR, and the sum is scaled by `BBA_EXPOSURE`.
  - **Tone mapping.** The scene's view transform (§3.3) then maps the sum to display-referred linear `[0, 1]`. By default that is the Khronos PBR Neutral tone mapper without its toe: colors below 0.8 pass through unchanged, so an authored color lit at unit strength lands on its own value. Brighter values compress smoothly and keep their hue.
  - **Display write.** The display write is sRGB-encoded, with a ±½ LSB dither against banding unless the scene sets `dither: false`, and premultiplied by alpha.
  - **Platform colors.** Colors handed to platform APIs must be tagged sRGB. On macOS that means `NSColor(srgbRed:…)`, not Generic RGB.
- **Look tunables.** The library's named `const float` values set the overall look. They are tuned so Orbi matches its original look (mean ΔE about 1.4 against `goldens/v1-srgb`) while authored colors render true. Change them only with `npm run scene3d:sweep` evidence (§4.2).

  | Tunable | Value | Effect |
  |---|---|---|
  | `BBA_EXPOSURE` | `1.5` | Overall exposure |
  | `BBA_TONE_MAP` | `2` | The `pbrNeutral` view transform's curve: PBR Neutral without its toe; `1` with the toe, `0` the original per-channel shoulder |
  | `BBA_ENV_STRENGTH` | `0.4` | Studio environment reflections (base and clearcoat) |
  | `BBA_SPECULAR_GAIN` | `1.5` | Directional-light highlights |
  | `BBA_DIELECTRIC_F0` | `0.04` | Non-metal reflectance at normal incidence |
  | `BBA_REFRACTION_GAIN` | `0.6667` | Brightness of the backdrop seen through glass: `1 / BBA_EXPOSURE`, so the backdrop shows at its own brightness |
  | `BBA_THIN_WALL` | `0.05` | Transmission thickness at and above which a material is a full volume; `0` is thin-walled |
  | `BBA_FUR_ROOT` | `0.45` | Light reaching the skin under a fur pile |
  | `BBA_FUR_SHINE` | `0.3` | Strand highlights on fur |
  | `BBA_FUR_SHADOW` | `0.6` | Light reaching the roots on the side of a coat turned from the key light |
  | `BBA_SPECULAR_AA_VARIANCE`, `BBA_SPECULAR_AA_MAX` | `0.15`, `0.2` | Specular antialiasing (below) |

- **Lights.** The last `ambient` light sets the ambient color. The first **4** `directional` lights in document order fill the light slots; later ones are ignored.
  - Each light's shader color is its sRGB color decoded to linear, × `intensity / 1000`.
  - A directional light travels along its rotated local −Z axis: the negated third column of `Rz·Ry·Rx` built from `rotation`.
  - With no ambient light the ambient color is linear `0.35` gray. With no directional light the defaults are a key light traveling `(0, 0, −1)` at `0.8` and a fill light traveling `(0, 0, 1)` at `(0.4, 0.4, 0.45)`, both linear.
  - Empty light slots contribute nothing.
  - `fixtures/scene3d/lightPacking.expected.json` holds the packed uniforms. Its values come from the web packer, and every runtime must reproduce them within 1e-4.
- **Lobes.** The model has these terms:
  - a hemispheric ambient diffuse term plus a camera bounce;
  - a procedural studio IBL reflection selected by `environment`, weighted by Schlick Fresnel with `F0 = mix(BBA_DIELECTRIC_F0, base, metalness)`; glass uses `((ior − 1) / (ior + 1))²` instead;
  - an optional clearcoat reflection;
  - an optional iridescent sheen;
  - per light, a wrapped Lambert diffuse term plus a GGX specular term (and a clearcoat GGX term when set). With `anisotropy` the GGX term is anisotropic (Filament's form) and the environment reflection uses the glTF bent reflection normal;
  - an optional `sheen` layer: the Charlie distribution (Estevez & Kulla) with Neubelt visibility per light, plus the ambient and environment light it scatters. The base under it is dimmed by `1 − max(sheenColor) · E`, where `E` is a fitted directional albedo. `sheenRoughness` is clamped to at least `0.2`;
  - emissive;
  - for `transmission`, the refracted backdrop with dispersion and Beer–Lambert absorption (below).
- **Specular antialiasing.** Roughness is widened by the screen-space variance of the normal (Kaplanyan/Tokuyoshi as used by Filament). Thin highlights on curved, distant or minified surfaces then stay stable instead of sparkling.
- **Transmission backdrop.** Glass refracts an offscreen, mipmapped, half-resolution render of the opaque and translucent draws plus `scene3d.backdrop`.
  - That pass writes linear premultiplied color into an RGBA16F target where float color buffers render (WebGL2 `EXT_color_buffer_float`; Android `GL_EXT_color_buffer_(half_)float`; always on iOS). Elsewhere it falls back to `SRGB8_ALPHA8`.
  - The entry points' output mode selects this write (`uOutputMode`/`bbaOutputMode` `1`) or the display write (`0`).
- **Tangents.** Anisotropy follows a per-vertex tangent, the direction in which texture `u` grows. Web and Android compute it from each mesh's positions, normals and UVs (area-weighted `dP/du`, welded across UV seams where position and normal agree, orthogonalized against the normal) and send it as `aTangent`. iOS reads SceneKit's tangents, which SceneKit derives from the same UVs. Deformed wave spheres use the analytic `dP/dφ`. The plain `sphere` primitive has the same UV layout on every runtime: poles on local Y, `u` growing around Y from +X toward +Z, `v` from the top pole down.
- **Fur.** A material with `fur > 0` (and opaque, as above) draws its surface, then **shells** and **outline strands** after the opaque pass. Each furry node's shells and strands draw together, nodes back to front. They blend `(ONE, ONE_MINUS_SRC_ALPHA)` and test depth without writing it.
  - **Shells.** A node draws `n` shells, from the skin out, culling back faces. `n` follows the pile's projected size: `scene3dFurShellCount` gives one shell per about 1.25 px of pile (pile length × the node's world scale, seen from the node's distance through the camera's field of view), at least **16** and at most **32** for reference renders. Live iOS and Android views lower the minimum to **8** for thin projected piles. Below 16 layers they increase shell opacity to compensate for the skipped layers. At eight layers a sample of alpha `a` has combined opacity `a + (1 − a)·a`. Shell `k` (1…`n`) sits at pile height `t = k / n`.
  - **Bending.** The vertex stage places each shell vertex on its strand with the fur motion library, `spec/shaders/scene3d-fur.glsl`. `bbaFurBendAt` gives the strand's bend `d` from the node's motion (below), the UV comb (`furFlow` along `furFlowRotation`), the groom's comb (`furComb` along the vertex's comb direction, below), and a gust ripple traveling across the coat. The bend saturates smoothly at `BBA_FUR_MAX_BEND` pile lengths. `bbaFurStrandPoint` puts height `t` at `root + normalize(N·(1 + t·max(d·N, −0.6)) + t·d⊥) · t · fur · length`, where `length` is the groom's length scale. Strands keep their length and lean more toward their tips, and a push into the skin only flattens them so far.
  - **Strands.** `bbaFurStrand` sets each fur fragment's coverage (its alpha) and brightness from the fragment's unextruded local position and normal, so strands move with the shells. Strand space is turned off the local axes by a fixed rotation, then cut into cubes `1 / furDensity` on a side. Each cube holds two guard strands; a short undercoat, one strand per cube twice as fine, fills the pile near the skin so the skin never shows through as a grid of gaps. Each strand is a column along the normal with a random position and lean. Its height runs from 0.3 to 1 of the pile, most strands short and a few long (`0.3 + 0.7·h²`), and it tapers to a soft tip. `furCurl` winds it around its path. `furClump` gathers guard strands into tufts 4 cubes wide: they lean toward the tuft's center and grow shorter away from it. Where the skin turns from the camera, the undercoat grows taller and fuller, so the coat thickens toward the outline instead of showing the skin's edge. Each fragment looks the pile up at its shell's height nudged by up to half a shell (interleaved gradient noise of the pixel), so strand tips end between shells and the shells never show as steps or rings. Strands resolve where strand cubes are 5 px or more; as cubes shrink toward about 2 px, coverage fades to the pile's average at that height (`smoothstep(0.2, 0.45, footprint)`), so strands never flicker as single-pixel grain. The footprint is the larger screen-space derivative of the local position × density, so the pile also averages where the skin turns edge-on and leaves the outline's wisps to the outline strands.
  - **Shading.** Shells and outline strands are shaded by the material's lobes, plus strand highlights (`bbaFurHighlight`): Scheuermann's two Kajiya-Kay lobes along the strand's direction (`bbaFurStrandDirection`), a white primary shifted toward the tips and a base-tinted secondary toward the roots, tight on smooth fur and broad and dim on rough fur. The skin and every shell are then darkened by `bbaFurOcclusion(t)`, from `BBA_FUR_ROOT` at the skin to 1 at the tips, and by `bbaFurSelfShadow`: on the side of the coat turned from the key light (the first directional light), the roots get as little as `BBA_FUR_SHADOW`, fading to none at the tips. Outline strands are lit as the pile's upper half (`t' = 0.5 + 0.5·t`).
  - **Groom.** Each furry mesh bakes a groom once, per vertex, from the scene's starting pose (`initialState`, `scene3dNodeWorldMatrices`), and the vertex stage reads it as `aGroom` (`buildScene3DFurGroom`, `web/src/scene3d-fur.ts`):
    - The **comb direction** is world down `(0, −1, 0)` minus its part along the vertex's world normal, taken into the node's local space at the length of that projection (the sine of the slope): full on a vertical side, none on a top or bottom. `furComb` scales it.
    - The **length scale** is how much of the strand stays outside every other piece (`scene3dFurFreeLength`). The strand is walked from the vertex along its groomed world direction (the world normal plus `furComb` × the comb direction above, normalized, as the vertex stage leans it) in 8 steps up to `seam = furSeam × fur × the node's mean world scale`; where it first enters another collider (`scene3dFurColliderDistance` ≤ 0, the crossing interpolated linearly between steps) gives the free share `f`, and the length scale is `smoothstep(0, 1, f)`. A root inside another piece gets 0; a strand that never enters one gets 1. Colliders are the scene's sphere, waveSphere, box, roundedBoard, cylinder and torus nodes (`scene3dFurColliders`): ellipsoids, boxes, y-axis cylinders and tori around y, measured in each node's local space with its axes stretched back to world lengths. Fur shortens where it would poke through a piece lying over the surface (a patch, a muzzle), and keeps its length at creases where pieces meet (a head on a body, an arm on a shoulder), so the coats there run into each other instead of leaving a bald line. Fur fragments' coverage also fades as `smoothstep(0, 0.25, length)`.
    - GPU-deformed meshes (wave spheres and meshes conformed onto them) get no groom: no comb and full length.
    - `fixtures/scene3d/furMotion.expected.json` holds a reference scene's colliders and groom.
  - **Outline strands.** Shells alone show a soft outline. Where `furStrands > 0`, each furry mesh also grows real strands, which fringe that outline with wisps (`buildScene3DFurStrands`). Roots are seeded `(furDensity / 3)²` per local unit², carried from triangle to triangle in index order, at points hashed from the triangle and the strand's index in it (`scene3dFurHash`, exact 32-bit integer arithmetic), up to 16000 per mesh. Each strand has a seed and a length scale from 0.55 to 1, and its root takes the interpolated groom. Each strand is a ribbon of 4 segments. The vertex stage bends it like the shells, winds it with `bbaFurCurl`, and turns it to face the camera, `0.12` of a strand cube wide, tapering toward the tip, and never narrower than a pixel. A strand thinner than that fades instead. Strands draw two-sided after the node's shells, fading in only where the skin turns from the camera (`bbaFurOutlineFade`) and out toward their tips, at `furStrands` opacity. GPU-deformed meshes get none.
  - Hit testing and `conformTo` use the surface, never the shells or strands.
  - SceneKit's drawable is sRGB, so it blends in linear light, where a thin coat over a dark background would come out too bright. A furry scene on iOS therefore draws through an `SCNTechnique` (`BBAScene3DGraph.furTechnique`). It draws every node except the fur into a half-float target, with its depth. Then it draws only the fur shells and outline strands (their own category bit) into a second half-float target, which SceneKit doesn't encode. That target starts cleared to 0, and the fur tests depth against the first pass without writing it. Each fur fragment writes its premultiplied display color `(e·α, α)`, blended `(ONE, ONE_MINUS_SRC_ALPHA)` as on the web, where `e` is its display color and `α` its coverage. A full-screen pass (`scene3d.scn-fur-composite.metal`) then writes `lin(F.rgb + enc(S.rgb)·(1 − F.a))`, alpha `F.a + S.a·(1 − F.a)`, to the drawable, where `F` is the fur target, `S` the scene target and `enc`/`lin` the sRGB encode and decode. Since "over" is associative, this matches the web's blend into its canvas. Furry nodes draw back to front, each node's shells then its strands. Scenes without fur don't use the technique, and the transmission backdrop leaves the fur out, as on the web. Unlike the web, iOS draws the fur after translucent surfaces, so fur behind a translucent (not glass) surface draws over it. The groom and the strand attributes ride in texture coordinate channels 1–4. A node's comb, curl, strand amount and seam width come from its first furry material (the web sets them per sub-mesh). SceneKit primitives keep a unit template in their sources, so for them the shells use the web's sphere, torus or evaluator mesh. GPU-deformed wave spheres get no shells on iOS yet.
- **Fur motion.** Each furry node carries two damped springs (`Scene3DFurDynamics`, `web/src/scene3d-fur.ts`), stepped once per rendered frame with the exact closed-form oscillator, so the coat moves the same at any frame rate. `fixtures/scene3d/furMotion.expected.json` holds the reference trajectory, and every runtime must reproduce it within `1e−4`.
  - The **linear** spring is the bend every strand of the node shares. Its target is gravity, `(0, −0.9·(1 − furStiffness)², 0)` in world space; plus the mean wind, `direction · strength · (1 + gust · scene3dWindGust(time)) · (1 − 0.6·furStiffness)`; minus drag, `0.45·(1 − 0.8·furStiffness)` × the node's world velocity.
  - The **angular** spring is the swirl spinning gives the strands. Its target is minus the same drag × the node's world angular velocity × its world scale. A strand rooted at local `p` bends by `swirl × p`.
  - Velocities are measured from the node's world transform between frames. Pose springs, timelines, orbit drags and pointer bindings therefore all move the fur: it trails while the object moves, swings on when it stops, and settles.
  - The spring's response runs from `0.45 s` (`furStiffness` 0) to `0.15 s` (1). Its damping ratio is `furDamping`, at least `0.05`.
  - A node starts, and restarts after a gap of more than `0.25 s` between frames, at rest: gravity and the mean wind, no inertia. A single render, such as a golden, therefore shows fur hanging at rest.
  - Gust ripples add `direction · strength · gust · 0.5 · (1 − 0.6·furStiffness)` × `0.5 + 0.5·sin(p·direction·BBA_FUR_RIPPLE − phase)`, with the phase advancing `2π · 0.9` radians per second.
  - With reduced motion, fur only hangs under gravity.
  - Hosts keep drawing frames while fur still moves (`Scene3DWebRenderer.furAnimating`). `WebScene3DController` redraws the current pose until the fur settles, or for as long as the wind blows.
- **Geometry.** Triangles wind counter-clockwise around the outward normal. The shader flips the normal on back faces, so a clockwise primitive renders inside-out.
- **Culling.** Back faces are culled for translucent and transmissive materials unless `doubleSided` is set.
- **Alpha.** Every pass writes premultiplied color and blends with `(ONE, ONE_MINUS_SRC_ALPHA)`, so canvas alpha accumulates as `a + dst·(1 − a)`. Blending happens on the sRGB-encoded values on every runtime, as a browser canvas does. SceneKit writes `decode(encoded · alpha)` into its linear target to reproduce this.

### 4.2 Render goldens and shading tools

`fixtures/scene3d/goldens/<scene>.<runtime>.png` are renders of the scenes in `goldens/scenes.json` (`orbi3d`, `shadingMatrix.bba.json`, a 6-color × matte/glossy/metal/effects grid under 1 ambient + 4 directional lights, and `prismGlass.bba.json`).

| Command | Writes |
|---|---|
| `npm run scene3d:goldens` | `*.web.png` (headless Chrome, WebGL2) |
| `npm run scene3d:goldens:android` | `*.android.png` (instrumentation test on a connected device or emulator) |
| `npm run scene3d:goldens:ios` | `*.ios.png` (SceneKit, `swift test`) |
| `npm run scene3d:goldens:compare -- --out <dir>` | ΔE table, side-by-side sheets and heatmaps |

`web/test/scene3d-goldens.test.ts` asserts the cross-runtime limits. ΔE is CIE76 on lightly blurred images composited over black and white, and about 2.3 is a just-noticeable difference.

| Comparison | Mean ΔE | Pixels over ΔE 10 |
|---|---|---|
| Each native runtime against the web | ≤ 1.0 | ≤ 1.5% |
| Native runtimes against each other | ≤ 1.5 | ≤ 3% |

`goldens/v1-srgb/` freezes the renders of the original sRGB-space model, and `spec/shaders/reference/scene3d-shading-v1.glsl` freezes that model's shader code. Never regenerate them: they are the reference for look changes.

- `npm run scene3d:probe -- <scene> <x,y>… [--set NAME=v] [--trace]` explains individual pixels.
  - It reads back the GPU's shader inputs at each pixel: normal, position, normal derivatives, base color and draw.
  - It re-evaluates the shading library on the CPU (`tools/bba/glsl-eval.ts`) and checks the result against the GPU pixel.
  - It prints the pixel's v1 color and its v1 golden value.
  - It lists every term's contribution, before and after tone mapping.
- `npm run scene3d:sweep -- --set NAME=a,b,c … [--scenes …] [--against v1-srgb|current]` renders every combination of the named tunables in one browser session and ranks them by ΔE.

## 5. Scene graph (`nodes`)

`scene3d.nodes` is an ordered list of root 3D nodes. Each node has:

- `name`: camelCase identifier, unique across the entire `scene3d` tree.
- `type`: `"group" | "joint" | "box" | "roundedBoard" | "plane" | "cylinder" | "sphere" | "waveSphere" | "torus" | "lathe" | "extrude" | "tube" | "sparkle" | "mesh" | "peelingSheet"`.
- `position`: optional `[x, y, z]` (default `[0, 0, 0]`).
- `rotation`: optional `[rx, ry, rz]` in radians (default `[0, 0, 0]`), composed as `R = Rz · Ry · Rx`.
- `scale`: optional `[sx, sy, sz]` (default `[1, 1, 1]`).
- `pivot`: optional local `[x, y, z]` that rotation and scale turn about (default `[0, 0, 0]`), separate from `position` (§5.5).
- `skin`: optional linear-blend skin binding `{ joints, weights?, influences?, falloff? }` (§5.5).
- `visible`: optional boolean (default `true`).
- `blendTrack`: optional `"x-..."` property name on the transition target that blends this node between live start pose and target state (default `"x-pose"`).
- `liftTrack`: optional `"x-..."` property name added to this node's `position.y` during transitions.
- `conformTo`: optional name of another node (e.g. a `waveSphere`, `sphere`, or `mesh`) whose front (`+Z`) curved surface this node conforms to (`extrude`, `plane`, `mesh`, `tube`), preserving depth along the surface normal.
- `conformOffset`: optional outward normal lift offset when `conformTo` is set (default `0.005`).
- `attachTo`: optional name of the node (or `group`/`joint` subtree) this part must keep touching, such as a mouth opening on its lip line. Runtimes ignore it; diagnostics report `detached_feature` when the part leaves that surface (§5.6).
- `tap`: optional shorthand action/event name invoked when this node is tapped directly via 3D raycasting.
- `pressedState`: optional anticipation state entered on pointer-down when this node is hit.
- `materials`: optional list of material names from `scene3d.materials`.
- `children`: optional nested list of child nodes.

### 5.1 Geometry fields by `type`

| Type | Geometry fields | Materials order |
|---|---|---|
| `group` | none | none |
| `joint` | `length`? (bone length along local `+Y` from the pivot, used when it has no child joint; default `0`) | none |
| `box` | `width`, `height`, `depth`, `chamferRadius`? | 1 or 6 (`[front, right, back, left, top, bottom]`) |
| `roundedBoard` | `width`, `height`, `depth`, `spineRadius`, `outerRadius`, `chamferRadius`? | `[front, back, side]` (up to 5 for SceneKit chamfer caps) |
| `plane` | `width`, `height`, `cols`?, `rows`? (subdivision grid for curved `conformTo` decals) | `[front]` |
| `cylinder` | `radius`, `height`, `chamferRadius`?, `segments`? (default `72`), `flatShading`? | `[side, top, bottom]` or `[all]` |
| `sphere` | `radius`, `segments`? (default `48`), `flatShading`? | `[all]` |
| `waveSphere` | `radius`?, `radiusXY`?, `radiusZ`?, `segments`? (default `128`), `latSegments`? (default `56`), `flatShading`?, `wave`: `{ lobes?, amplitude?, phase?, secondaryLobes?, secondaryAmplitude?, secondaryPhase? }` | `[all]` |
| `torus` | `radius`, `tubeRadius`, `segments`? (default `64`), `tubeSegments`? (default `28`), `flatShading`? | `[all]` |
| `lathe` | `profile` (`[[r, y], ...]`), `morphTargets`? (`Record<name, [[r, y], ...]>`), `morphWeights`?, `segments`? (default `64`), `flatShading`? | `[all]` |
| `extrude` | `points` (`[[x, y], ...]`) + optional `holes` (`[[[x, y], ...], ...]`), or compound SVG path `d` (animatable/morphable across states & timelines; multi-subpath `evenodd` holes supported, including `A`/`a` arcs), `depth`, `chamferRadius`? (per-vertex local clearance clamping prevents self-intersection on thin concave tips), `bevelSegments`? (default `8`), `curveSegments`? (default `24`), `center`?, `flipY`?, `conformTo`?, `conformOffset`?, `flatShading`? | `[front, back, side]` |
| `tube` | `path` (`[[x, y, z], ...]`), `morphTargets`? (`Record<name, [[x, y, z], ...]>`, one point per `path` point), `morphWeights`?, `tubeRadius`?, `segments`? (default `48`), `tubeSegments`? (default `20`), `closed`?, `conformTo`?, `conformOffset`?, `flatShading`? | `[all]` |
| `sparkle` | `size`?, `phase`?, `speed`? | `[colorMat]` |
| `mesh` | `vertices` (`[[x, y, z], ...]`), `faces` (`[[i0, i1, i2, ...], ...]`), `morphTargets`? (`Record<name, [[x, y, z], ...]>`), `morphWeights`?, `conformTo`?, `conformOffset`?, `flatShading`? (default `true`) | `[all]` |
| `peelingSheet` | `width`, `height`, `outerRadius`?, `cols`?, `rows`?, `maxAngle`?, `curlBoost`?, `peel`?, `arch`?, `curl`?, `cornerCurl`? | `[front, back]` |

### 5.3 Procedural `waveSphere` deformation and `conformTo` projection

A `waveSphere` is a Z-axis-aligned spheroid parameterized by latitude `θ = v · π` (`v ∈ [0, 1]`, `θ = 0` at `+Z`, `θ = π` at `-Z`) and XY silhouette azimuth `φ = u · 2π` (`u ∈ [0, 1]`):

```
waveOffset(φ) = amplitude * cos(lobes * φ + phase) + secondaryAmplitude * cos(secondaryLobes * φ + secondaryPhase)
rXY(θ, φ)     = max(0.001, radiusXY + waveOffset(φ) * sin(θ)) * sin(θ)
position(θ,φ) = (rXY * cos(φ), rXY * sin(φ), radiusZ * cos(θ))
```

All six `wave.*` channels (`wave.lobes`, `wave.amplitude`, `wave.phase`, `wave.secondaryLobes`, `wave.secondaryAmplitude`, `wave.secondaryPhase`) are animatable in `states`, `transitions`, `timelines`, `bindings`, and `constraints`. During pose crossfades (`blendIn`/`blendOut` and state transitions), periodic `wave.phase` and `wave.secondaryPhase` interpolate along the shortest arc modulo `2π`, and one-shot `actions` layer additively on top of any active continuous state/idle timeline (preserving its phase clock across brief press/action interruptions so organic wave undulation never freezes or snaps).

When a node (`extrude`, `plane`, `mesh`, `tube`) sets `conformTo: "<targetNode>"`, every local vertex `(vx, vy, vz)` is projected along `-Z` onto the target node's `+Z` curved surface (using analytic `waveSphere`/`sphere` surface sampling or mesh raycasting), then offset along the unit outward surface normal by `vz + conformOffset`. Subdivided `plane` nodes (`cols` × `rows`) with `conformTo` and a live synced `component:` texture act as curved 2D vector decals that follow surface deformation every frame.

### 5.4 Shape morphing (`extrude.d` and `morphTargets`)

- **`extrude.d`**: States, transitions, action crossfades, and `timelines` (`prop: "d"`) may supply alternate SVG path strings for `extrude` nodes. Runtimes interpolate `d` via the canonical cubic Bézier path morpher (`spec/components.md` §3.9) and re-tessellate the extruded mesh dynamically.
- **`morphTargets` / `morphWeights`**: `mesh`, `tube` and `lathe` nodes may declare named `morphTargets` (matching base vertex, `path` or profile length) and animate `morph.<targetName>` weights across `states`, `transitions`, `timelines`, and `bindings`: `p_i = base_i + Σ weight_k * (target_k[i] - base_i)`. A tube morphs its `path` control points, then builds its spline, frames and rings from the result (a lathe clamps `r ≥ 0`).

### 5.5 Joints, pivots, and skinning

**Local matrix.** Every node's local matrix is `T(position) · T(pivot) · Rz · Ry · Rx · S(scale) · T(-pivot)`: the pivot point stays at `position + pivot` in the parent's space while the node turns and scales about it. A renderer with a plain `T · R · S` uses the translation `position + pivot − R·S·pivot`. World matrices multiply parent before child. A node's **head** is its pivot in world space.

**Joints.** A `joint` is a group that draws nothing and marks a bone for skinning, IK and springs. Its **tail** is the head of its first child `joint` (document order), else `length` along its local `+Y` from the pivot, else its head (a zero-length bone). A joint animates through the ordinary transform channels in `states`, `timelines`, `bindings`, `layers` and `constraints`.

**Bind pose.** The bind (rest) pose is every node at its declared transform (`position`/`rotation`/`scale`/`pivot`, after active `variants`), not a state's pose. `B_j` is joint `j`'s world matrix at bind, `W_j` at the current pose; `M` and `M_bind` are the skinned node's.

**Skinning.** A `skin` on a `sphere`, `waveSphere`, `lathe`, `tube`, `mesh`, `torus` or `extrude` deforms its triangles with its `joints` (any node names outside the skinned node's own subtree). Each frame, after the rig solve (§6.3.1), every vertex `v` of the node's mesh at that pose (waves, morphs and `d` included) becomes

```
S_j = M⁻¹ · W_j · B_j⁻¹ · M_bind
v'  = Σ_k w_k · S_{j_k} · v
n'  = normalize(Σ_k w_k · cof(S_{j_k}) · n)      // cof = cofactor of the linear 3×3 (det · inverse-transpose), negated when det < 0
```

so the surface follows its joints whatever the node's own transform (glTF semantics). Fur shells (§4.1) grow from the skinned positions and normals. `conformTo` projects onto a target's unskinned shape; parent decals to the joint that carries their region instead.

**Weights.** `weights` is `"auto"` (default) or, on a `mesh` only, one row per source vertex. A row is either dense, one non-negative number per joint, or sparse, `[jointIndex, weight]` pairs with distinct whole indices in `[0, joints.length)` and non-negative weights (unlisted joints weigh 0; `[]` is allowed). A row is never a mix of the two. Sparse rows are what glTF imports write (§5.7), and they skin exactly like the dense rows they expand to. Auto-weights are computed once from the bind-pose mesh (when the vertex count matches; otherwise from the mesh being skinned) in bind world space: for vertex `p = M_bind · v`, joint `j` weighs `1 / max(d_j, 1e-4)^falloff`, where `d_j` is the distance from `p` to the joint's bone segment (head → tail at bind). Then for both kinds of weight: keep the `influences` (1–4, default 4) largest, an earlier joint winning a tie; normalize them to sum to 1 (all zero → the first kept joint gets 1). Auto-weights then drop any share under `0.01` and normalize again. `falloff` (default `4`, `(0, 16]`) sharpens bends at joints as it rises. An output vertex takes the row of the first source vertex at exactly its position (flat shading splits one source vertex into several), else of the nearest source vertex.

```json
{ "name": "hips", "type": "joint", "position": [0, 1, 0], "children": [
  { "name": "spine", "type": "joint", "position": [0, 0.3, 0], "children": [
    { "name": "neck", "type": "joint", "position": [0, 0.4, 0], "length": 0.3 } ] },
  { "name": "thighL", "type": "joint", "position": [-0.18, -0.05, 0], "children": [
    { "name": "shinL", "type": "joint", "position": [0, -0.45, 0], "children": [
      { "name": "footL", "type": "joint", "position": [0, -0.45, 0] } ] } ] } ] },
{ "name": "body", "type": "waveSphere", "skin": { "joints": ["hips", "spine", "neck"] }, "materials": ["fur"] },
{ "name": "legL", "type": "tube", "path": [[-0.18, 0.95, 0], [-0.18, 0.5, 0], [-0.18, 0.05, 0]], "skin": { "joints": ["thighL", "shinL"], "influences": 2 } }
```

`box`, `roundedBoard`, `plane` and `cylinder` have no interior rings to bend and can't take a skin; use a `lathe` with several profile points or a `tube` for a limb.

### 5.6 Face rigs

A face feature that changes shape, such as a mouth that opens, must be **one** shape that morphs while it stays on the face. A second part that appears or grows beside the first reads as a second mouth.

- **Lip line.** A `tube` whose `path` traces the closed mouth and whose `morphTargets` move the same control points to the open shape. Weights drive it from `morph.<name>` in states, timelines, layers and `bindings`, such as a viseme or `audioLevel`. A `closed` tube makes a lip ring.
- **Opening.** An `extrude` whose `d` changes from a sliver to the open outline (§5.4), dark-colored, drawn just under the lip line, in the lip line's coordinates (same `position`, no `center`, which would re-center it on its own bounds as it opens). Its cap has vertices only on its outline, so once conformed its flat triangles bow under a curved surface by about `w² / 8r` (width `w`, surface radius `r`): give it a `conformOffset` at least that big, and let the lip line hide the raised edge.
- **Staying on the surface.** Both parts take `conformTo` on the muzzle or head, so every vertex is projected onto it each frame (§5.3). A tube path at `z = 0` sinks half its thickness into the surface; put it at `z = tubeRadius` to sit on top. Conform follows the host's waves and morphs but not its skin (§5.5).
- **`attachTo`.** Mark each part with the node it must keep touching (`"attachTo": "lipLine"` on the opening, `"attachTo": "muzzle"` on the lip line). `analyzeScene3DMotion` (`inspect_scene3d`) measures every sample and reports `detached_feature` when the closest approach of the part's vertices (its whole subtree) to the target's triangles (the target subtree, less the part's own nodes) is more than `max(0.005, 0.05 × the part's largest extent)`. Hidden or collapsed samples (extent under `1e-4`) are skipped.

```json
{ "name": "lipLine", "type": "tube", "closed": true, "tubeRadius": 0.012, "conformTo": "muzzle", "attachTo": "muzzle",
  "path": [[-0.1, 0, 0.012], [0, -0.02, 0.012], [0.1, 0, 0.012], [0, 0.01, 0.012]],
  "morphTargets": { "open": [[-0.08, 0, 0.012], [0, -0.1, 0.012], [0.08, 0, 0.012], [0, 0.02, 0.012]] },
  "materials": ["lip"] },
{ "name": "mouthHole", "type": "extrude", "depth": 0.004, "conformTo": "muzzle", "conformOffset": 0.012, "attachTo": "lipLine",
  "d": "M -0.1 0 Q 0 -0.02 0.1 0 Q 0 0.01 -0.1 0 Z", "materials": ["mouthDark"] }
```

with a timeline that opens both together: `{ "target": "lipLine", "prop": "morph.open", "keys": [[0, 0], [6, 1]] }` and `{ "target": "mouthHole", "prop": "d", "keys": [[0, "M -0.1 0 Q 0 -0.02 0.1 0 Q 0 0.01 -0.1 0 Z"], [6, "M -0.08 0 Q 0 -0.2 0.08 0 Q 0 0.04 -0.08 0 Z"]] }`.

### 5.7 glTF 2.0 interchange and retargeting

glTF is an authoring-time format: `agimator gltf import` and the `import_gltf` MCP tool turn a `.glb` / `.gltf` into an ordinary scene3d document, so no runtime reads glTF. `gltf export` and `export_gltf` write a document back out, and `gltf retarget` and `retarget_animation` move a humanoid clip onto a document's joints. Draco, meshopt and quantized meshes, textures, cameras and lights aren't imported; the tools say so in their warnings.

**Import.** Everything goes under a `model` group that sets feet on `y = 0`, centers X and Z and, with `fitHeight`, scales the model uniformly to that height. Names become camelCase identifiers (the part after the last `:` or `|`, so `mixamorig:LeftUpLeg` is `leftUpLeg`), made unique.

- **Joints.** Every node a skin lists becomes a `joint`, and so does a meshless leaf under one (a bone end such as `HeadTop_End`), which gives its parent a tail. A skin's inverse bind matrices are `IBM_j = B_j⁻¹ · C`, where `C` takes mesh space into the scene at bind time and often includes an armature transform. The importer finds `C` as the value of `W_j · IBM_j` (rest world `W_j`) that most joints share, then sets every joint's bind world to `B_j = C · IBM_j⁻¹`. A joint's declared transform is its bind; where the glTF rest pose differs, every state overrides it with the rest values. Joints shared by several skins keep their first bind.
- **Meshes.** Triangles, strips and fans import; points and lines don't. Vertices that share a position, morph targets and skin row weld together unless their normals differ by more than 40°, so seams split only at hard edges. The result is a `mesh` with `flatShading: false`. A skinned primitive becomes a root-level `mesh` under `model`, its vertices transformed by `C`, with `skin.joints` limited to the joints it uses, sparse `weights` built from `JOINTS_n` / `WEIGHTS_n`, and `influences: 4`. It takes its node's name when that node would otherwise be empty. An unskinned node with one primitive and no children becomes the `mesh` itself; otherwise each primitive is a child `<name>Mesh`, `<name>Mesh2`, and so on.
- **Morph targets.** Each target becomes an absolute vertex list named from `mesh.extras.targetNames` (else `target<k>`), and `node.weights` / `mesh.weights` become `morphWeights`.
- **Materials.** Linear factors are written as sRGB hex: base color, `metalness`, `roughness`, `emissive` (with `emissiveIntensity = strength^(1/2.4)`, since scene3d scales the encoded color), and `opacity` for `BLEND`. Clearcoat, sheen, transmission, ior, volume, iridescence, anisotropy, dispersion and `doubleSided` carry over.
- **Clips.** Each animation is sampled at `fps` (default 60) into a timeline of the same name, with keys reduced by Ramer–Douglas–Peucker and `linear` easing. Translation becomes a `translate*` delta over the state pose, rotation a `rotate*` delta in unwrapped Euler angles, scale a `scale*` ratio, and morph weights absolute `morph.*` values. Channels on a skinned mesh's own node are dropped (glTF ignores that transform). Each clip gets a looping state; `rest` holds the rest pose; the first clip is the initial state. A `toState` timeline (12-frame `x-pose`) eases every state change.

**Export.** Each node becomes one glTF node, with TRS from the chosen state (default the initial state) rig-solved, and the pivot folded into the translation. Evaluated meshes become primitives, one per material slot. A skinned node exports its bind-pose surface with `IBM_j = B_j⁻¹ · M_bind`, and its 4 largest weights from §5.5 as `JOINTS_0` / `WEIGHTS_0`. Skinned meshes sit at the scene root, since glTF ignores their parents. Morph targets export as position deltas at weight 1, which is exact for `mesh` and linear for `tube` and `lathe`. Each timeline a state, action, layer or idle plays exports as an animation sampled every frame. With `bake` (default), IK, pins and springs are solved into the joints; springs settle without carried state. The camera exports; lights, sparkles, fur, slots and procedural textures don't.

**Retargeting.** Source bones and target joints are matched by humanoid key: an optional side (`left`/`right` and `l`/`r` as prefix or separated suffix, or a camelCase `L`/`R` suffix) plus a part from this table, or the normalized name when nothing matches.

| Part | Names |
|---|---|
| hips | hips, hip, pelvis |
| spine | spine, spine0, abdomen, torso |
| chest | spine1, chest |
| upperChest | spine2, upperchest |
| neck | neck |
| head | head |
| shoulder | shoulder, clavicle, collar |
| upperArm | arm, upperarm |
| lowerArm | forearm, lowerarm, elbow |
| hand | hand, wrist |
| upperLeg | upleg, upperleg, thigh |
| lowerLeg | leg, lowerleg, shin, calf, knee |
| foot | foot, ankle |
| toes | toebase, toe, toes |

An explicit `map` (source bone → joint) wins. For each frame, in hierarchy order, a mapped joint's world rotation is `Q_s(f) · Q_s,rest⁻¹ · Q_a · Q_t,rest`. `Q_a` is the shortest rotation taking the joint's rest bone direction (head → tail) onto the source bone's (`restAlign`, default on), so a T-pose clip drives an A-pose rig with its bones pointing where the source's do. The local rotation is that world rotation under the parent's, written as `rotate*` deltas over the target state; unmapped joints keep their state pose. Root motion moves the hips by the source hips' world displacement, scaled by the ratio of hip heights above the lowest joint: `full` (default), `inPlace` (height only), or `none`. IK chains that include mapped joints override them, and the tools warn about each one.

### 5.2 Peeling and curved sheet deformation math

A `peelingSheet` is a spine-pinned (anchored along `x = 0`) grid of `(cols + 1) × (rows + 1)` vertices (defaults: `cols = 22`, `rows = 14`, `maxAngle = 140deg`, `curlBoost = 0.58`, `peel = 0`, `arch = 0`, `curl = 0`, `cornerCurl = 0`), clipped cleanly to `outerRadius` on the right corners (`x > width - r && |y| > height/2 - r`).

Any visible `peelingSheet` renders in **every** mode — static pose states, spring transitions, and one-shot actions — and multiple `peelingSheet` nodes may deform independently at the same time (for example curved left/right resting spreads plus sequential mid-turn pages). During state transitions, `isForward` is automatically `target.peel >= start.peel`, so opening (`0 → 1`) peels forward and closing (`1 → 0`) naturally trails in reverse.

For progress `t ∈ [0, 1]` (from the node's `peel` channel, or from an active action's `progressProp` track; `0` = resting on the right stack, `1` = resting on the left stack), `isForward ∈ {true, false}`, and optional stateful bend channels `arch` (scene units along `+Z`), `curl` (radians), and `cornerCurl` (radians):

For each row `j ∈ [0, rows]` with `v = j / rows` and each column `i ∈ [0, cols]`:

```
delay(u, v) = (1 - u) * 0.34 + v * 0.14
span = 0.52

if isForward:
  raw = clamp((t - delay) / span, 0, 1)
  s   = raw^2 * (3 - 2 * raw)
  curlTurn = curlBoost * sin(s * pi) * u
  thetaBase = maxAngle * s + curlTurn
else:
  rev = 1 - t
  raw = clamp((rev - delay) / span, 0, 1)
  sRev = raw^2 * (3 - 2 * raw)
  s = 1 - sRev
  curlTurn = curlBoost * sin(sRev * pi) * u
  thetaBase = max(0, maxAngle * s - curlTurn)

theta(u, v) = thetaBase + curl * u^2 + cornerCurl * u^2 * (1 - v)^2
```

Arc-length is preserved along each row from `i = 0` (`px = 0, pz = 0`), with smooth spine-to-edge dome `arch`:

```
ds = max(baseX[i] - baseX[i - 1], 0)
uMid = ((baseX[i - 1] + baseX[i]) * 0.5) / width
px += ds * cos(theta(uMid, v))
pz += ds * sin(theta(uMid, v))
uCur = clamp(baseX[i] / width, 0, 1)
archZ = arch * sin(pi * uCur^0.78)
midPos[j, i] = (px, baseY[j, i], pz + archZ)
```

Front and back surfaces are offset along the unit vertex normal `n` by `halfThick = (i == 0 ? 0.0004 : 0.0016)`. When `arch == 0`, `curl == 0`, and `cornerCurl == 0`, the result is identical to pure page-turn peel deformation.

## 6. States, transitions, constraints, and actions

### 6.1 `states`, `initialState`, `props`, and `variants`

`states` maps each state name (e.g. `"front"`, `"spine"`, `"opened"`, `"back"`, `"idle"`, `"happy"`) to:
- `nodes`: map of `nodeName -> { translateX?, translateY?, translateZ?, rotateX?, rotateY?, rotateZ?, scaleX?, scaleY?, scaleZ?, peel?, arch?, curl?, cornerCurl?, "wave.lobes"?, "wave.amplitude"?, "wave.phase"?, "wave.secondaryLobes"?, "wave.secondaryAmplitude"?, "wave.secondaryPhase"?, "morph.<name>"?, morphWeights?, d?, materials?, visible? }`.
- `materials`: optional map of `materialName -> Partial<Material>` overriding material colors (with HSB/alpha modifiers) or PBR scalars in this state.
- `timeline`: optional looping ambient timeline name bound to this state (overrides top-level `scene3d.idle` while in this state).
- `speed`: optional playback speed multiplier for the state's looping `timeline` (default `1`).
- `blendIn` / `blendOut`: optional crossfade duration in milliseconds or `"token:motion.*"` when entering/leaving the state's looping timeline.
- `camera`: optional `{ position?: [x, y, z], lookAt?: [x, y, z], fov?: number }`.

Orthogonal `props` (`enum`, `bool`, `number`, `string` with `default` and optional `values`) and `variants` (`propName -> propValue -> { nodes?, materials? }`) work identically to 2D components: active variant overrides apply cleanly underneath per-state overrides, controlling node visibility, transforms, `materials` assignments, and material colors/modifiers.

State node transforms, wave channels, morph weights, path `d`, and sheet deformation channels override the resting values for that state and interpolate smoothly during transitions via `blendTrack`. Missing channels default to the node's base (post-variant) value.

### 6.2 `transitions`

Ordered list of rules matched top-to-bottom when transitioning from `currentState` to `targetState`:

```json
{ "from": "opened", "to": "front", "timeline": "closeBook", "target": "transition" }
```

- `from`: state name or `"*"` (wildcard).
- `to`: state name or `"*"`.
- `timeline`: timeline name in top-level `timelines`.
- `target`: optional track target name inside that timeline (default `"transition"`).

At frame `f` of a transition from `startPose` (which captures the live pose including any active orbit offset) to `targetPose`:
- For each node, read `t = frame[target][node.blendTrack] ?? frame[target]["x-pose"] ?? 1` and interpolate every transform channel linearly: `start + (target - start) * t`.
- If `node.liftTrack` is set, add `frame[target][node.liftTrack] ?? 0` to `position.y`.
- Camera position interpolates using `frame[target]["x-pose"] ?? 1`.

### 6.3 `constraints`

Evaluated in order after pose interpolation and orbit offsets on every frame:

- `clamp`: clamps a node's channel (`translateX | translateY | translateZ | rotateX | rotateY | rotateZ | scaleX | scaleY | scaleZ | peel | arch | curl | cornerCurl`) to optional `min` / `max`.
- `followMin`: ensures `node[prop] = clamp(node[prop], sourceNode[sourceProp] + offset, max)`.
- `visibility`: sets `node.visible = (abs(sourceNode[sourceProp]) >= absGreaterThan)` (or `<= absLessThan`).
- `drive`: sets `node[prop] = mix(from, to, clamp(abs(sourceNode[sourceProp]) / inputAbsMax, 0, 1))`.
- `driveCamera`: interpolates camera `position` from `fromPosition` to `toPosition` using `clamp(abs(sourceNode[sourceProp]) / inputAbsMax, 0, 1)`.
- `ik`, `pin`, `springFollow`: rig constraints (§6.3.1).

### 6.3.1 Rig constraints (`ik`, `pin`, `springFollow`)

Rig constraints are not part of the channel pass above. They are solved **once per rendered frame**, in document order, on the final pose: after states, transitions, timelines, actions, layers (§6.7), bindings and channel constraints, and before skinning (§5.5). A solved pose is marked so it is never solved twice. Each constraint reads world matrices of the pose as the earlier ones left it. Rotations are written back as local Euler angles (`R = Rz · Ry · Rx`) wrapped to the values nearest the unsolved ones; a world rotation `q` on a node with parent rotation `Rp` (the parent world matrix's columns normalized) becomes `R_local' = Rp⁻¹ · q · Rp · R_local`, which assumes uniform scale on the chain's parents.

- **`ik`** `{ chain: [upper, lower], target, pole?, end?, weight? }`: two-bone analytic IK. `lower` descends from `upper`; `target` and `pole` sit outside the chain. Let `A` be `upper`'s head, `B` `lower`'s head, `C` the end (`end`'s head, else `lower`'s tail), `T` the target's head, `a = |B − A|`, `b = |C − B|`. Skip when `a`, `b` or `|T − A|` is under `1e-6`. With `dir = normalize(T − A)` and `dist = clamp(|T − A|, |a − b| + 1e-5, a + b − 1e-5)`, the bend direction is the pole's head minus `A` (else `B − A`) with its `dir` component removed; if that is under `1e-6`, it is `((B − A) × (C − B)) × dir` (else `B − A`) with its `dir` component removed, and the solve is skipped if that is still degenerate. With `perp` that direction normalized, `cos α = (a² + dist² − b²) / (2·a·dist)`, the elbow goal is `B* = A + dir·a·cos α + perp·a·sin α` and the end goal `C* = A + dir·dist`. Rotate `upper` by the shortest arc from `B − A` to `B* − A`, recompute, then rotate `lower` by the shortest arc from `C − B` to `C* − B`, each arc's angle scaled by `weight` (default 1).
- **`pin`** `{ node, position?, axes?, weight? }`: holds `node`'s head at `position` (world; default its bind-pose head) plus its own offset `translate − base translate`, on the world `axes` named (default `"xyz"`; the others keep their current value). The node's translation becomes `parentWorld⁻¹ · goal − pivot`, blended by `weight`. Pin a foot control that is parented under the body so the body can sway while the foot stays planted, and aim an `ik` at it.
- **`springFollow`** `{ node, stiffness?, damping?, mass?, mode?, tip?, maxAngle?, maxDistance?, weight? }`: damped-spring secondary motion for ears, tails, bellies and fur. The goal `g` is the node's local `tip` in world space (default: its first child joint's head, else `length` (or `0.25`) along `+Y` from the pivot). A world-space particle `p` (velocity `v`), created at `g`, steps with semi-implicit Euler at a fixed `h = 1/240 s`: `a = (stiffness·(g − p) − damping·v) / mass; v += a·h; p += v·h` (defaults `180`, `12`, `1`). A runtime adds each frame's `dt` (clamped to `[0, 0.05]` s) to an accumulator and runs `floor(acc / h)` steps, at most 48 (dropping the rest), so motion doesn't depend on frame rate. `rotate` (default) turns the node about its head by the shortest arc from `g − head` to `p − head`, clamped to `maxAngle` (default `1` rad); `translate` adds `p − g`, clamped to `maxDistance` (default `0.25`), to its translation in parent space. Both scale by `weight`. Without spring state (inspection, hit tests) and under Reduce Motion, `p = g`. A spring is settled when `|v| < 1e-3` and `|p − g| < 1e-4`; hosts keep drawing frames until every spring is settled.

```json
"constraints": [
  { "type": "pin", "node": "footRCtrl", "axes": "xz" },
  { "type": "ik", "chain": ["thighR", "shinR"], "target": "footRCtrl", "pole": "kneeRPole" },
  { "type": "springFollow", "node": "earL", "stiffness": 180, "damping": 12 }
]
```

### 6.4 `actions`

Named one-shot timelines (e.g. `turnPage`, `celebrate`, `hurt`) that animate any 3D node channels (transforms, `wave.*`, `morph.*`, `d`, or `peelingSheet` peel/rock):

```json
{
  "timeline": "celebrateSpin",
  "params": { "dir": 1 },
  "blendIn": 100,
  "blendOut": 240,
  "then": "resumeStateTimeline",
  "requireState": "idle"
}
```

- Track values combine with the node's resting value: `translate*`, `rotate*`, `peel`, `arch`, `curl` and `cornerCurl` **add** to it, `scale*` **multiplies** it (a key of `0.5` halves the node; `1` leaves it alone), and `wave.*`, `morph.*` and `d` replace it. The same rule holds for state timelines and layers (§6.7).
- `params`: optional map of runtime parameter values passed into the timeline (merged over document/timeline defaults and overridden by tap-rule or caller `params`).
- `blendIn` / `blendOut`: optional pose crossfade duration (ms or `"token:motion.*"`) blending smoothly from the live pose at action start and back to the resting/state-timeline pose at action end.
- `then`: `"resumeStateTimeline"` (smoothly resumes the current state's looping timeline), `"hold"`, or a target state name to transition to on completion.

### 6.5 Reactive `bindings`

Continuous hover/pointer reactive expressions with optional closed-form spring smoothing (same semantics as 2D `component.bindings`). Right-handed 3D sign conventions for cursor tracking (`pointerX` / `pointerY ∈ [0, 1]`, origin top-left): `+rotateY` turns `+Z` right (`(pointerX - 0.5) * k`), `+rotateX` pitches `+Z` down (`(pointerY - 0.5) * k`), `+translateY` moves up (`(0.5 - pointerY) * k`), and clockwise face tilt is `-rotateZ`. Host Web controllers should pass `theme` to `WebScene3DController` so `"token:motion.*"` spring tokens resolve:

```json
[
  { "when": { "hovered": true }, "target": "eyeGaze", "prop": "rotateY", "expr": "(pointerX - 0.5) * 0.45", "motion": "token:motion.fieldFocus" },
  { "when": { "hovered": true }, "target": "blobBody", "prop": "wave.phase", "expr": "(pointerX - 0.5) * 0.8", "additive": true, "motion": "token:motion.fieldFocus" }
]
```

- `target` (or `node`): target 3D node name.
- `prop` (or `field`): any numeric node channel (`translateX/Y/Z`, `rotateX/Y/Z`, `scaleX/Y/Z`, `peel`, `arch`, `curl`, `cornerCurl`, `wave.*`, `morph.*`).
- `expr`: scalar expression with `pointerX`, `pointerY` (normalized `[0, 1]`), `hovered`, `pressed`, `scene3d.let`, and active props/params in scope.
- `when`: optional match map over `hovered`, `pressed`, `state`, and `props`.
- `motion` (or `spring`): optional spring smoothing (`"token:motion.*"`, `"springResponse(r, d)"`, `"spring(d[, v])"`, or `{ response?, damping? }`).
- `additive`: optional boolean overriding channel combine mode (defaults: additive for translates/rotates, multiplicative for scales, replace for wave/morph/peel).

### 6.7 Animation layers (`layers`)

An ordered list of layers, each a looping timeline that drives only the nodes in its `mask`, so a character can talk with its upper body while its legs keep dancing:

```json
"layers": [
  { "name": "upper", "mask": ["spine", "neck", "armL", "armR"], "timeline": "talk", "weight": 1 },
  { "name": "breath", "mask": ["spine"], "timeline": "breathe", "mode": "additive", "weight": 0.5 }
]
```

- `name`: camelCase, unique among layers.
- `mask`: node names the layer drives; their descendants are not included (list each one).
- `timeline`: optional timeline that plays from load (looping at `speed`, default 1); without it the layer waits for the host to play one.
- `weight`: `0`–`1` (default `1`).
- `mode`: `override` (default) or `additive`.
- `whenState`: optional state names the layer plays in (default all).

Layers apply in order on top of the pose the states, state/idle timelines, transitions and actions produce, before bindings' frame is drawn and before the rig solve (§6.3.1). For each masked node, with `rest` the current resting state pose and `f` the layer timeline's frame:

- `override`: `node = mix(node, rest ⊕ f, weight)`, where `rest ⊕ f` applies `f`'s tracks to the rest node as a timeline would (§6.2 idle semantics) and `mix` interpolates channels as a transition does, keeping the node's visibility. It replaces what lower layers did to the node.
- `additive`: applies `f`'s tracks on top of the node scaled by `weight`: deltas (`translate*`, `rotate*`, `peel`, …) times `weight`, multipliers (`scale*`) as `1 + (m − 1)·weight`, and absolute channels (`wave.*`, `morph.*`) blended from the node's value toward the track value by `weight`.

Channel constraints are re-applied after the layers. Runtime controllers expose `playLayer(name, timeline?, { blendMs, weight })`, `stopLayer(name, { blendMs })` and `setLayerWeight(name, weight, { blendMs })`; weight fades are linear over `blendMs`.

## 7. Interaction and shared-element flight

### 7.1 `interaction`

- `orbit`: `{ "target": nodeName, "yawSensitivity": number, "pitchSensitivity": number, "minPitch": scalar, "maxPitch": scalar, "maxOrbitPitch"?: scalar }`. Dragging horizontally/vertically adds orbit yaw/pitch offsets (in degrees per point, converted to radians) to `target`.
- `tap`: ordered list of rules `{ "whenState"?: [state, ...], "node"?: nodeName, "minX"?: 0..1, "maxX"?: 0..1, "minY"?: 0..1, "maxY"?: 0..1, "pressedState"?: state, "transitionTo"?: state, "action"?: actionName, "params"?: Record<string, scalar>, "emit"?: eventName }`. Closest-hit 3D raycasting resolves `node` exclusively; first matching rule runs.
- `press`: optional ordered list of pointer-down anticipation rules `{ "whenState"?: [state, ...], "node"?: nodeName, "minX"?: 0..1, "maxX"?: 0..1, "minY"?: 0..1, "maxY"?: 0..1, "state": state }` (or declare `pressedState` directly on `tap` rules or nodes).
- `hover`: optional `{ "state"?: state }` transitioning to a hover state on pointer enter and returning on pointer leave (continuous hover `bindings` work independently without requiring a hover state).

### 7.2 `flight`

Optional metadata for shared-element window flight (`BBAFlightStageController` / `FlightStageController` / `AnimatorFlightStage`):

```json
{
  "timeline": "bookFlight",
  "target": "transition",
  "progressProp": "x-flight",
  "baseStageSize": 224,
  "stageWidthScale": 2.15,
  "stageHeightScale": 1.68,
  "openDelayMs": 45
}
```

### 7.3 `shadow`

Optional soft ground contact shadow that responds to object lift:

```json
{
  "enabled": true,
  "opacity": 0.28,
  "radius": 1.35,
  "offsetY": -1.22,
  "liftScale": 0.4
}
```

## 8. Conformance

`fixtures/scene3d/<name>.bba.json` and `<name>.expected.json` check:
1. Resolved camera, lights, and node base geometry/transforms for given `params`.
2. Evaluated node transforms, visibility, and camera position for each named state.
3. Mid-transition pose samples (including from a custom starting pose with orbit offsets).
4. Peeling sheet vertex positions and normals at sampled `(progress, forward)` pairs.
5. Packed light uniforms (`lightPacking.expected.json`) and counter-clockwise winding of every mesh builder (§4.1).
6. Rendered pixels against the web goldens, on runtimes that can render headlessly (§4.1).
7. Rigging (`characterRig.expected.json`): bind-pose joint heads, auto-weights (joint order and weight), rig-solved node transforms, heads and world origins, skinned vertex positions and normals, override and additive layer blends, and a fixed-step `springFollow` sequence (§5.5, §6.3.1, §6.7).
8. Face rigs (`faceRig.expected.json`): morphed tube control points and tube vertex positions and normals at sampled `morph.*` weights, before and after `conformTo` (§5.4, §5.6).
9. glTF skins (`gltfSkin.bba.json`, the importer's output for a synthetic Mixamo-style character): skinned vertex positions through sparse weights and the world position of a rigid part on a joint, at sampled frames of imported clips, rig-solved (§5.5, §5.7).

Every runtime must match all numeric values within **1e-4** and visibility booleans exactly.
