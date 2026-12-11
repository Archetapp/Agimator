# Fur With Physics & Motion: Research and Plan

> **Status:** Research only, nothing built yet (2026-12-11). Follows up the shell fur that shipped in `0d09860` (`fur` / `furDensity`, 16 shells on web, iOS and Android; spec/scene3d.md §4.1 *Fur*).
> **Related:** [rigging-materials-fluids-vfx.md §4.1](rigging-materials-fluids-vfx.md#41-cloth-hair-fur--soft-bodies) (shell texturing), [industry-animation-techniques.md](industry-animation-techniques.md) (follow-through, XPBD), roadmap #33 (WebGPU compute tier), #22 (Metal backend).

---

## 1. Why the current fur reads poorly

Shell fur that never moves looks like a fuzzy texture, not a coat. But stillness is only part of the problem. In the Studio preview of `material.toy.plush` (Blob, 0.9 roughness), the coat reads as **grain or TV static** for reasons motion alone will not fix:

| Symptom | Cause in today's implementation | Fix (see §4) |
|---|---|---|
| Sandpaper / static noise | `furDensity` 160 gives strands about 1–2 px wide at preview size, and each cell is an independent hash, so neighboring pixels flicker between strand and gap | Density LOD by screen size, clumping, alpha-to-coverage / dithered coverage |
| No direction or "nap" | Strands stand along the normal with only a random per-strand lean, so there is no combed flow | Flow direction (comb) per material + gravity droop |
| Strands catch no light | Strands are shaded with the surface normal's lobes. Nothing follows the strand tangent | Kajiya-Kay / Scheuermann shifted-tangent highlight on the shells |
| Silhouette looks thin, gappy at grazing angles | Shells only, no fins. This is the classic shell weakness | Fins along silhouette edges (Lengyel et al. 2001) |
| Feels dead | No motion: no inertia, gravity, wind or touch | §2–§3 |

**Recommendation:** ship the look fixes (§4) **together with** the first motion phase. Motion on a coat that reads as static noise will just look like moving noise.

---

## 2. How fur motion is done (survey)

### 2.1 Shell displacement (what games use for shell fur)

The shells stay shells; each one is **pushed sideways** by a displacement that grows with height in the pile. With `t ∈ [0,1]` the shell height and `D` a displacement vector across the surface:

```
p(t) = p0 + L · ( t·N + t^k · D )      // k ≈ 2: roots stay put, tips swing most
```

Then renormalize so the strand keeps its length and never dips below the skin. Because `bbaFurStrand` already looks strands up by the *unextruded* base position, bending the shell geometry bends every strand with it for free.

Where `D` comes from, from cheapest to richest:

1. **Global forces per object:** gravity + wind + the object's own motion (inertia), as one vector per node per frame. Banisch & Wüthrich's "Making Grass and Fur Move" lists exactly these inputs (wind, gravity, motion, momentum) for shell displacement.
2. **Per-vertex mass-spring field:** a small spring per mesh vertex, driven by local acceleration, wind and touch. Banisch found mass-spring systems "well-suited for the real time simulation of fur and grass dynamics", and the per-vertex version lets shells **part** (e.g. a finger brushing through the coat).
3. **Small-scale curl/clump offsets:** static per-shell offsets in the vertex shader for curls, plus clumping in the fragment shader (Chan & Wu 2010, *Curling and clumping fur represented by texture layers*). This is look, not physics, but it pairs with the above.

### 2.2 Strand simulation (film and AAA hair)

- **Guide strands + interpolation:** simulate a few guide hairs and interpolate the rendered ones from them (HairWorks, AMD TressFX "only master strands are simulated, e.g. 1:4", Unreal Groom's simulation guides). Linear interpolation smears under big deformations. Yuksel & Wu 2024 interpolate forces instead of positions for about 20% overhead.
- **Dynamic Follow-The-Leader (DFTL):** Müller, Kim & Chentanez 2012. Each particle is pinned to a sphere of radius `l0` around its predecessor, so strands are inextensible in **one** iteration. 47k hairs at 25 fps in the paper. It injects energy, so it needs artificial damping. Sánchez-Banderas 2015 adds shape preservation (curls).
- **XPBD:** the general-purpose constraint solver; its compliance makes stiffness independent of iteration count and frame rate.
- **Production fur:** Insomniac's Ratchet & Clank: Rift Apart reportedly **mixes strands with shell textures** (Digital Foundry's read, not confirmed by Insomniac). Strands carry the silhouette and motion; shells fill in the undercoat.

### 2.3 Fins and shading (needed for motion to read)

- **Fins:** Lengyel, Praun, Finkelstein & Hoppe 2001 add textured quads normal to the surface along silhouette edges. They fix the gaps between shells at grazing angles, and fins are where motion shows most. A fin bends with the same `D` as the shells.
- **Strand highlights:** Kajiya-Kay replaces the normal with the strand tangent. Scheuermann 2004 (AMD) shifts two highlights along the strand, `T' = normalize(T + s·N)`: a white primary toward the tip and a colored secondary toward the root, with noise for sparkle. A bending strand's tangent is the derivative of `p(t)`, so **highlights slide as the fur moves**, which sells the motion more than the bend itself.

---

## 3. Recommended plan for Agimator

Constraints that shape the choice:

- **Same look on web, iOS and Android, with web as the reference.** Anything stateful needs one shared integrator and fixture-tested parity.
- **Deterministic and seekable.** Goldens render at rest; a transition seeks to frame `f`. Prefer closed-form or exact integrators (we already have `stepSpring` in `web/src/component-bindings.ts`, an exact damped-oscillator step that is stable at any refresh rate).
- **iOS lifts shells on the CPU** (SceneKit can't blend by shader alpha), so any displacement must also be computable on the CPU until the Metal backend (#22) lands.
- **The agent edits parameters, never shaders.** Motion is a few material fields plus a scene `wind` block.

### Phase A: per-node "fur force" (biggest win, cheapest)

One vector per furry node per frame, in the node's local space:

```
D = gravity·(1 − stiffness) + wind(t) + inertia
```

- **Gravity:** constant droop scaled by `1 − furStiffness`, so long soft fur lies down and short stiff pile stands up.
- **Wind:** `scene3d.wind { direction, strength, gust }`, with gusts as a deterministic function of document time (fBm of `t`, seeded), so it can be seeked and is shared later with grass, cloth and water.
- **Inertia (the "physics"):** a 3-DOF damped spring per node, the fur's lag behind its own motion. The node's world acceleration drives it (finite difference of the evaluated pose; pose springs, orbit drag and pointer bindings all feed it). It is stepped with the existing **`stepSpring`** exact integrator, so the coat swings when the object starts, overshoots and settles when it stops. That's follow-through for free.
- **Shader cost:** one extra `vec4` uniform (`uFurBend`: xyz = D, w = bend exponent). Each shell's vertex is moved per §2.1 with length renormalization; iOS applies the same formula on its CPU-lifted shells.
- **Determinism:** goldens are at rest (D = gravity only). A new fixture `furMotion.expected.json` runs a scripted transition at 60, 120 and 144 Hz and asserts the same `D` (within ε) on every runtime.

New material fields (`web/src/material.ts` `MATERIAL_FIELDS`, all three runtime structs, spec §4, themeMaterials fixtures):

| Field | Default | Meaning |
|---|---|---|
| `furStiffness` | `0.6` | 0 = limp and long, 1 = stands straight. Scales gravity and the inertia spring's response |
| `furDamping` | `0.5` | Damping ratio of the inertia spring (low = wobbly plush, high = dense felt) |
| `furFlow` | `0` | Comb strength along the surface tangent (the "nap") |
| `furFlowRotation` | `0` | Comb direction around the normal, like `anisotropyRotation` |

### Phase B: look fixes (ship with A)

1. **Strand shading:** Scheuermann two-lobe highlight on shells and fins, tangent from `p(t)`. It reuses the anisotropy plumbing (`aTangent` already exists on every runtime).
2. **Clumping:** strands lean toward a clump center from a second, coarser cell hash (Chan & Wu). This kills the TV-static look.
3. **Density LOD:** fade `furDensity` toward pixel scale (via screen-space derivatives, the way specular AA already works) so strands never go sub-pixel.
4. **Fins:** silhouette-edge quads. Web and Android build them per frame from an edge list; iOS adds them to its lifted geometry.
5. **Adaptive shell count:** 16 by default, up to 32 for close-ups, picked from projected pile length in pixels. All runtimes use the same formula.

> **Update (look pass, after A+B shipped):** fins were removed. On solid shapes they drew a hard ring at the skin's edge and spiky quads, so a fur sphere looked abrupt next to the soft blob. The outline now comes from a fuller undercoat at grazing angles plus real, camera-facing **outline strands** (`furStrands`). The same pass added a **groom** baked from the starting pose (`furComb` combs downhill; `furSeam` fades fur where another piece cuts in), `furCurl`, strand heights weighted short with soft tips, dithered shell heights, and key-light self-shadowing. See `spec/scene3d.md` §4.1 Fur.

### Phase C: per-vertex field (touch, parting, deforming meshes)

- A per-vertex 2-D tangent-space displacement + velocity, CPU-simulated (a sphere or blob has 2–4k vertices, cheap), uploaded as a vertex attribute each frame.
- **Brushing:** a new `brush` pointer interaction pushes the field. The coat **remembers** the stroke and relaxes back with `furStiffness` (the plush "petting" effect).
- **Deforming meshes:** wave spheres and peeling sheets drive the field by per-vertex acceleration, so fur on a jiggling surface jiggles locally.
- Neighbor springs between adjacent vertices spread a touch smoothly (Banisch's mass-spring mesh).
- Determinism: the field is stateful, so seeking resets it to the analytic Phase A state. Document that brushing marks are interactive-only.

### Phase D (optional, with #33): guide strands

For hero close-ups only: DFTL or XPBD guide strands (one per N vertices) on the WebGPU / Metal compute tier, driving the Phase C field and/or rendering real strands over the shell undercoat (the "strands + shells" mix). Outside the core runtime size budget, so it stays opt-in.

### What we will *not* do

- Full per-strand simulation in the core runtimes: too big for the core size budget, and parity across three runtimes would be hard.
- Shader authoring by the agent: motion is parameters only (fur fields + `wind`).

---

## 4. Open questions for the user

1. Should Phase C's `brush` interaction be on by default for furry nodes, or opt-in per scene?
2. Is wind a scene property only, or can a state/variant override it (e.g. a "gust" state)?
3. Fins on iOS before #22 (Metal) lands: worth the SceneKit work, or wait?

---

## Sources

- Banisch & Wüthrich, [*Making Grass and Fur Move*](https://uni-weimar.de/de/medien/professuren/medieninformatik/grafische-datenverarbeitung/publikationen/making-grass-and-fur-move) / [thesis](https://www.uni-weimar.de/en/media/chairs/computer-science-department/computer-graphics/theses/banisch/) / [paper PDF](https://dspace5old.zcu.cz/bitstream/11025/1349/1/Banisch.pdf)
- Chan & Wu, [*Curling and Clumping Fur Represented by Texture Layers*](https://link.springer.com/article/10.1007/s00371-010-0484-4) (The Visual Computer, 2010); [project page](https://web.media.mit.edu/~bandy/fur)
- Lengyel, Praun, Finkelstein & Hoppe, [*Real-Time Fur over Arbitrary Surfaces*](https://hhoppe.com/proj/fur/) (I3D 2001); [NVIDIA shells & fins whitepaper](https://developer.download.nvidia.com/SDK/10.5/direct3d/Source/Fur/doc/FurShellsAndFins.pdf)
- Müller, Kim & Chentanez, [*Fast Simulation of Inextensible Hair and Fur*](https://matthias-research.github.io/pages/publications/FTLHairFur.pdf) (VRIPHYS 2012)
- Yuksel & Wu, [*Real-Time Physically Guided Hair Interpolation*](https://graphics.cs.utah.edu/research/projects/physically-guided-hair-interpolation/) (2024)
- NVIDIA [HairWorks authoring considerations](https://developer.nvidia.com/content/hairworks-authoring-considerations); Epic, [Hair physics in Unreal Engine](https://dev.epicgames.com/documentation/en-us/unreal-engine/hair-physics-in-unreal-engine---overview)
- Scheuermann, [*Practical Real-Time Hair Rendering and Shading*](https://history.siggraph.org/wp-content/uploads/2022/12/2004-Talks-Scheuermann_Practical-Real-Time-Hair-Rendering-and-Shading.pdf) (SIGGRAPH 2004)
- Ratchet & Clank: Rift Apart fur (strands + shells, per Digital Foundry): [PSU summary](https://www.psu.com/news/ratchet-clank-rift-apart-tech-analysis-reveals-fast-load-times-amazing-looking-fur-and-stunning-ray-tracing-effects/)
