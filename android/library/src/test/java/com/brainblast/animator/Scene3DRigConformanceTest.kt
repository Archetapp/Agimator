package com.brainblast.animator

import java.io.File
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sqrt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Character rigging (spec/scene3d.md §5.5, §6.3.1, §6.7) against `fixtures/scene3d/characterRig.expected.json`,
 * which the web reference writes. Mirrors web/test/scene3d-rig.test.ts.
 */
class Scene3DRigConformanceTest {
    private val root = File(System.getProperty("bba.root") ?: "../..")
    private val tolerance = 1e-4

    private fun approx(actual: Double, expected: Double, label: String, eps: Double = tolerance) {
        assertTrue("$label: expected $expected, got $actual (diff ${abs(actual - expected)})", abs(actual - expected) <= eps)
    }

    private fun approxVec(actual: List<Double>, expected: List<Double>, label: String, eps: Double = tolerance) {
        for (i in expected.indices) approx(actual[i], expected[i], "$label[$i]", eps)
    }

    private fun Vec3.list() = listOf(x, y, z)
    private fun Json.nums(): List<Double> = arr!!.map { it.num!! }

    private fun rigText() = File(root, "fixtures/scene3d/characterRig.bba.json").readText()
    private fun rigDoc() = Document.load(rigText())
    private fun rigScene(doc: Document = rigDoc()) = Scene3DEvaluator.prepare(doc)

    private fun restPose(): Scene3DEvaluatedPose =
        Scene3DEvaluatedPose(LinkedHashMap(), Vec3(0.0, 0.0, 0.0), Vec3(0.0, 0.0, 0.0), 30.0)

    private fun sceneDoc(scene3d: String, timelines: String = "{}"): String =
        """{"bba":0,"name":"rigTest","fps":60,"params":{},"targets":{"transition":{}},"timelines":$timelines,"scene3d":$scene3d}"""

    private fun issuesOf(scene3d: String, timelines: String = "{}"): List<String> =
        DocumentChecker.check(Json.parse(sceneDoc(scene3d, timelines))).second.map { "${it.path}: ${it.message}" }

    @Test
    fun characterRigFixtureIsValid() {
        val issues = DocumentChecker.check(Json.parse(rigText())).second
        assertTrue("unexpected issues: $issues", issues.isEmpty())
    }

    @Test
    fun rigValidationNamesTheBrokenField() {
        val issues = issuesOf(
            """{
              "nodes": [
                {"name":"thigh","type":"joint","children":[{"name":"shin","type":"joint","position":[0,-0.5,0],"children":[{"name":"ctrlInside","type":"group"}]}]},
                {"name":"ctrl","type":"group"},
                {"name":"slab","type":"box","skin":{"joints":["thigh"]}},
                {"name":"skinMesh","type":"mesh","vertices":[[0,0,0],[1,0,0],[0,1,0]],"faces":[[0,1,2]],"skin":{"joints":["thigh","nope"],"weights":[[1,0]],"influences":7}},
                {"name":"bone","type":"joint","length":[1],"materials":[]},
                {"name":"ball","type":"sphere","length":1}
              ],
              "constraints": [
                {"type":"ik","chain":["shin","thigh"],"target":"ctrl"},
                {"type":"ik","chain":["thigh","shin"],"target":"ctrlInside"},
                {"type":"ik","chain":["thigh"],"target":"ctrl"},
                {"type":"pin","node":"ctrl","axes":"xw"},
                {"type":"springFollow","node":"ghost","mode":"wobble"}
              ],
              "layers": [
                {"name":"upper","mask":["thigh","missing"],"timeline":"nope","mode":"blend"},
                {"name":"upper","mask":[]}
              ]
            }""",
        )
        fun has(fragment: String) = assertTrue("expected an issue containing \"$fragment\" in:\n${issues.joinToString("\n")}", issues.any { it.contains(fragment) })
        has("nodes[2].skin: skin needs a surface that bends")
        has("No node named \"nope\"")
        has("skin.weights: Must have 3 rows")
        has("skin.influences: Must be a whole number from 1 to 4")
        has("nodes[4].length: Must be a number or expression")
        has("nodes[5].length: length is only for joint nodes")
        has("\"thigh\" must be a descendant of \"shin\"")
        has("can't sit inside the chain it moves")
        has("constraints[2].chain: Needs exactly two node names")
        has("constraints[3].axes: Must name world axes")
        has("constraints[4].node: No node named \"ghost\"")
        has("constraints[4].mode: Must be \"rotate\" or \"translate\"")
        has("layers[0].mask: No node named \"missing\"")
        has("layers[0].timeline: No timeline named \"nope\"")
        has("layers[0].mode: Must be \"override\" or \"additive\"")
        has("layers[1].name: Duplicate layer name \"upper\"")
        has("layers[1].mask: Needs a non-empty list of node names")
    }

    @Test
    fun aJointCantSkinTheSurfaceThatContainsIt() {
        val issues = issuesOf("""{"nodes":[{"name":"torso","type":"sphere","skin":{"joints":["spine"]},"children":[{"name":"spine","type":"joint"}]}]}""")
        assertTrue(issues.joinToString("\n"), issues.any { it.contains("\"spine\" can't drive the skin of \"torso\"") })
    }

    @Test
    fun pivotTurnsRotationAndScaleAboutItself() {
        val doc = Document.load(sceneDoc("""{"nodes":[{"name":"head","type":"sphere","position":[1,2,3],"pivot":[0,-0.5,0],"rotation":[0,0,${PI / 2}],"scale":[2,2,2]}]}"""))
        val scene = Scene3DEvaluator.prepare(doc)
        val node = scene.nodeMap["head"]!!
        val m = Scene3DRig.localMatrix(node, node.base)
        approx(m[4] * -0.5 + m[12], 1.0, "pivot.x")
        approx(m[5] * -0.5 + m[13], 1.5, "pivot.y")
        approxVec(Scene3DRig.pivotTranslation(node, node.base).list(), listOf(0.0, 1.5, 3.0), "pivotTranslation")
        val plain = Scene3DEvaluator.prepare(Document.load(sceneDoc("""{"nodes":[{"name":"b","type":"sphere","position":[1,2,3],"rotation":[0.3,0,0]}]}""")))
        approxVec(Scene3DRig.pivotTranslation(plain.nodeMap["b"], plain.nodeMap["b"]!!.base).list(), listOf(1.0, 2.0, 3.0), "noPivot")
    }

    @Test
    fun characterRigMatchesItsExpectedBindHeadsWeightsSolvesSkinsLayersAndSprings() {
        val doc = rigDoc()
        val scene = rigScene(doc)
        val expected = Json.parse(File(root, "fixtures/scene3d/characterRig.expected.json").readText()).obj!!

        val bind = Scene3DRig.bindMatrices(scene)
        for ((name, head) in expected["bindHeads"]!!.obj!!.map) {
            approxVec(Scene3DRig.nodeHead(scene.nodeMap[name]!!, bind[name]!!).list(), head.nums(), "bindHeads.$name")
        }

        for ((name, exp) in expected["autoWeights"]!!.obj!!.map) {
            val node = scene.nodeMap[name]!!
            val rest = Scene3DEvaluator.evaluateSkinSourceMeshes(scene, node, restPose())[0]
            assertEquals("$name vertex count", exp.obj!!["vertices"]!!.num!!.toInt(), rest.positions.size / 3)
            val w = Scene3DRig.skinWeights(scene, node, 0, rest.positions)
            for (sample in exp.obj!!["samples"]!!.arr!!) {
                val s = sample.obj!!
                val v = s["vertex"]!!.num!!.toInt()
                val joints = (0 until w.k).map { node.skin!!.joints[w.joints[v * w.k + it]] }
                assertEquals("$name[$v] joints", s["joints"]!!.arr!!.map { it.str!! }, joints)
                approxVec((0 until w.k).map { w.weights[v * w.k + it] }, s["weights"]!!.nums(), "$name[$v] weights")
            }
        }

        val dance = Preparer.prepare(doc, "dance")
        val talk = Preparer.prepare(doc, "talk")
        val toCrouch = Preparer.prepare(doc, "toCrouch")
        val upper = scene.layers[0]
        val standRest = Scene3DEvaluator.evaluateState(scene, "stand")
        val crouchRest = Scene3DEvaluator.evaluateState(scene, "crouch")
        fun poseFor(p: Json.Obj): Scene3DEvaluatedPose {
            val label = p["label"]!!.str
            if (label == "standRest") return standRest
            if (label == "crouchRest") return crouchRest
            p["transitionFrame"]?.num?.let { f ->
                return Scene3DEvaluator.evaluateTransitionToPose(scene, standRest, crouchRest, Sampler.timeline(toCrouch, f))
            }
            val base = Scene3DEvaluator.evaluateIdleFrame(scene, standRest, Sampler.timeline(dance, p["danceFrame"]!!.num!!))
            if (p["layer"] == null) return base
            val layer = p["mode"]?.str?.let { upper.copy(mode = it) } ?: upper
            return Scene3DEvaluator.applyLayer(scene, standRest, base, layer, Sampler.timeline(talk, p["talkFrame"]!!.num!!), p["weight"]?.num ?: upper.weight)
        }
        for (poseJson in expected["poses"]!!.arr!!) {
            val p = poseJson.obj!!
            val label = p["label"]!!.str!!
            val solved = Scene3DRig.solve(scene, poseFor(p))
            val worlds = Scene3DRig.worldMatrices(scene, solved.nodes)
            for ((name, expNode) in p["nodes"]!!.obj!!.map) {
                val e = expNode.obj!!
                val t = solved.nodes[name]!!
                approxVec(listOf(t.translateX, t.translateY, t.translateZ), e["translate"]!!.nums(), "$label.$name.translate")
                approxVec(listOf(t.rotateX, t.rotateY, t.rotateZ), e["rotate"]!!.nums(), "$label.$name.rotate")
                approxVec(Scene3DRig.nodeHead(scene.nodeMap[name]!!, worlds[name]!!).list(), e["head"]!!.nums(), "$label.$name.head")
                val w = worlds[name]!!
                approxVec(listOf(w[12], w[13], w[14]), e["origin"]!!.nums(), "$label.$name.origin")
            }
            for ((name, samples) in p["skinned"]!!.obj!!.map) {
                val mesh = Scene3DEvaluator.evaluateNodeMeshes(scene, solved, name)[0]
                for (sample in samples.arr!!) {
                    val s = sample.obj!!
                    val v = s["vertex"]!!.num!!.toInt()
                    approxVec(mesh.positions.slice(v * 3 until v * 3 + 3), s["position"]!!.nums(), "$label.$name[$v].position")
                    approxVec(mesh.normals.slice(v * 3 until v * 3 + 3), s["normal"]!!.nums(), "$label.$name[$v].normal")
                }
            }
        }

        val spring = expected["spring"]!!.obj!!
        val dt = spring["dt"]!!.num!!
        val state = Scene3DRigState()
        for (frameJson in spring["frames"]!!.arr!!) {
            val f = frameJson.obj!!
            val frame = f["frame"]!!.num!!.toInt()
            val pose = Scene3DEvaluator.evaluateState(scene, "stand")
            pose.nodes["bodyCtrl"]!!.translateX += f["bodyCtrlX"]!!.num!!
            val solved = Scene3DRig.solve(scene, pose, state, if (frame == 0) 0.0 else dt)
            val ear = solved.nodes["earL"]!!
            approxVec(listOf(ear.rotateX, ear.rotateY, ear.rotateZ), f["earLRotate"]!!.nums(), "spring@$frame")
            assertEquals("spring@$frame.settled", (f["settled"] as Json.Bool).value, state.settled)
        }
    }

    @Test
    fun twoBoneIkReachesATargetInRangeAndPointsAtOneOutOfRange() {
        val scene = rigScene()
        val pose = Scene3DEvaluator.evaluateState(scene, "crouch")
        pose.nodes["footLCtrl"]!!.translateX = -0.4
        pose.nodes["footLCtrl"]!!.translateZ = 0.2
        val solved = Scene3DRig.solve(scene, pose)
        val worlds = Scene3DRig.worldMatrices(scene, solved.nodes)
        fun head(name: String, w: Map<String, DoubleArray> = worlds) = Scene3DRig.nodeHead(scene.nodeMap[name]!!, w[name]!!)
        fun dist(a: Vec3, b: Vec3) = sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) + (a.z - b.z) * (a.z - b.z))
        val foot = head("footL")
        approxVec(foot.list(), head("footLCtrl").list(), "foot reaches target")
        val hip = head("thighL")
        val knee = head("shinL")
        approx(dist(knee, hip), 0.45, "thigh length")
        approx(dist(foot, knee), 0.45, "shin length")
        assertTrue("knee should bend toward +Z, got $knee", knee.z > hip.z && knee.z > foot.z - 0.2)

        val far = Scene3DEvaluator.evaluateState(scene, "stand")
        far.nodes["footLCtrl"]!!.translateY = -3.0
        val fw = Scene3DRig.worldMatrices(scene, Scene3DRig.solve(scene, far).nodes)
        val fFoot = head("footL", fw)
        val fHip = head("thighL", fw)
        approx(dist(fFoot, fHip), 0.9, "full reach", 1e-3)
        assertTrue("leg points straight down at the far target", fFoot.y < fHip.y - 0.89)
    }

    @Test
    fun pinKeepsANodesWorldPositionPlusItsOwnOffset() {
        val scene = rigScene()
        val pose = Scene3DEvaluator.evaluateState(scene, "stand")
        pose.nodes["bodyCtrl"]!!.translateX = 0.4
        pose.nodes["bodyCtrl"]!!.translateY = -0.2
        val w = Scene3DRig.worldMatrices(scene, Scene3DRig.solve(scene, pose).nodes)
        approxVec(Scene3DRig.nodeHead(scene.nodeMap["footRCtrl"]!!, w["footRCtrl"]!!).list(), listOf(0.18, 0.05, 0.0), "pinned")

        val step = Scene3DEvaluator.evaluateState(scene, "stand")
        step.nodes["bodyCtrl"]!!.translateX = 0.4
        step.nodes["footRCtrl"]!!.translateY += 0.1
        val stepped = Scene3DRig.solve(scene, step)
        val sw = Scene3DRig.worldMatrices(scene, stepped.nodes)
        approxVec(Scene3DRig.nodeHead(scene.nodeMap["footRCtrl"]!!, sw["footRCtrl"]!!).list(), listOf(0.18, 0.15, 0.0), "pinned + own lift")
        assertSame("a solved pose isn't solved twice", stepped, Scene3DRig.solve(scene, stepped))
    }

    @Test
    fun skinningLeavesTheBindPoseInPlaceAndBendsWithItsJoints() {
        val scene = rigScene()
        val leg = scene.nodeMap["legL"]!!
        val unskinned = Scene3DEvaluator.evaluateSkinSourceMeshes(scene, leg, restPose())[0]
        val atBind = Scene3DEvaluator.evaluateNodeMeshes(scene, restPose(), "legL")[0]
        approxVec(atBind.positions.toList(), unskinned.positions.toList(), "bind positions", 1e-9)

        val pose = Scene3DEvaluator.evaluateState(scene, "stand")
        pose.nodes["shinL"]!!.rotateX = -PI / 2
        val bent = Scene3DEvaluator.evaluateNodeMeshes(scene, pose, "legL")[0]
        val n = bent.positions.size / 3
        val lowest = (0 until n).minBy { unskinned.positions[it * 3 + 1] }
        approx(bent.positions[lowest * 3 + 1], 0.5, "foot end rises to knee height", 0.09)
        assertTrue("foot end swings forward, got z=${bent.positions[lowest * 3 + 2]}", bent.positions[lowest * 3 + 2] > 0.35)
        val highest = (0 until n).maxBy { unskinned.positions[it * 3 + 1] }
        approxVec(bent.positions.slice(highest * 3 until highest * 3 + 3), unskinned.positions.slice(highest * 3 until highest * 3 + 3), "hip ring stays", 1e-6)
        for (i in 0 until n step 7) {
            val l = sqrt(bent.normals[i * 3] * bent.normals[i * 3] + bent.normals[i * 3 + 1] * bent.normals[i * 3 + 1] + bent.normals[i * 3 + 2] * bent.normals[i * 3 + 2])
            approx(l, 1.0, "normal $i", 1e-9)
        }
    }

    @Test
    fun explicitMeshWeightsBindEachVertexToTheJointsItLists() {
        val doc = Document.load(
            sceneDoc(
                """{"nodes":[
                  {"name":"a","type":"joint","children":[{"name":"b","type":"joint","position":[1,0,0]}]},
                  {"name":"strip","type":"mesh","vertices":[[0,0,0],[1,0,0],[2,0,0],[2,1,0],[1,1,0],[0,1,0]],"faces":[[0,1,4,5],[1,2,3,4]],
                   "skin":{"joints":["a","b"],"weights":[[1,0],[0.5,0.5],[0,1],[0,1],[0.5,0.5],[1,0]]}}
                ]}""",
            ),
        )
        val scene = Scene3DEvaluator.prepare(doc)
        val pose = Scene3DEvaluator.evaluateState(scene, scene.initialState)
        pose.nodes["b"]!!.translateY = 1.0
        val mesh = Scene3DEvaluator.evaluateNodeMeshes(scene, pose, "strip")[0]
        for (i in 0 until mesh.positions.size / 3) {
            val x = mesh.positions[i * 3]
            val restY = mesh.positions[i * 3 + 1] - (if (x >= 1.999) 1.0 else if (x >= 0.999) 0.5 else 0.0)
            assertTrue("vertex $i at x=$x lifted by its weights (rest y $restY)", abs(restY) < 1e-9 || abs(restY - 1) < 1e-9)
        }
    }

    @Test
    fun springFollowLagsThenSettlesAndIgnoresFrameRate() {
        val scene = rigScene()
        val state = Scene3DRigState()
        Scene3DRig.solve(scene, Scene3DEvaluator.evaluateState(scene, "stand"), state, 0.0)
        var last = 0.0
        for (i in 0 until 600) {
            val pose = Scene3DEvaluator.evaluateState(scene, "stand")
            pose.nodes["bodyCtrl"]!!.translateX = 0.3
            last = Scene3DRig.solve(scene, pose, state, 1.0 / 60).nodes["earL"]!!.rotateZ
            if (i == 2) assertTrue("ear lags opposite the motion early on, got $last", last > 0.45)
        }
        approx(last, scene.nodeMap["earL"]!!.base.rotateZ, "settled back to rest rotation", 1e-3)
        assertTrue(state.settled)
        val still = Scene3DEvaluator.evaluateState(scene, "stand")
        still.nodes["bodyCtrl"]!!.translateX = 0.3
        approx(Scene3DRig.solve(scene, still).nodes["earL"]!!.rotateZ, scene.nodeMap["earL"]!!.base.rotateZ, "stateless")

        fun run(fps: Int): Double {
            val st = Scene3DRigState()
            Scene3DRig.solve(scene, Scene3DEvaluator.evaluateState(scene, "stand"), st, 0.0)
            var r = 0.0
            for (i in 0 until fps / 2) {
                val pose = Scene3DEvaluator.evaluateState(scene, "stand")
                pose.nodes["bodyCtrl"]!!.translateX = 0.3
                r = Scene3DRig.solve(scene, pose, st, 1.0 / fps).nodes["earL"]!!.rotateZ
            }
            return r
        }
        approx(run(60), run(120), "60 vs 120 fps after 0.5 s", 1e-9)
        approx(run(60), run(240), "60 vs 240 fps after 0.5 s", 1e-9)
    }

    @Test
    fun layersDriveOnlyTheirMask() {
        val doc = rigDoc()
        val scene = rigScene(doc)
        val rest = Scene3DEvaluator.evaluateState(scene, "stand")
        val base = Scene3DEvaluator.evaluateIdleFrame(scene, rest, Sampler.timeline(Preparer.prepare(doc, "dance"), 15.0))
        val talkFrame = Sampler.timeline(Preparer.prepare(doc, "talk"), 10.0)
        val layer = scene.layers[0]

        val full = Scene3DEvaluator.applyLayer(scene, rest, base, layer, talkFrame, 1.0)
        approx(full.nodes["neck"]!!.rotateY, 0.3, "override neck yaw = talk")
        approx(full.nodes["neck"]!!.rotateX, 0.0, "override drops the dance's neck nod")
        approx(full.nodes["bodyCtrl"]!!.translateX, base.nodes["bodyCtrl"]!!.translateX, "unmasked body keeps dancing")

        val half = Scene3DEvaluator.applyLayer(scene, rest, base, layer.copy(mode = "additive"), talkFrame, 0.5)
        approx(half.nodes["neck"]!!.rotateY, 0.15, "additive half talk yaw")
        approx(half.nodes["neck"]!!.rotateX, base.nodes["neck"]!!.rotateX, "additive keeps the dance nod")

        assertSame("weight 0 is a no-op", base, Scene3DEvaluator.applyLayer(scene, rest, base, layer, talkFrame, 0.0))
    }

    @Test
    fun raycastsSeeTheRigSolvedSkinnedCharacter() {
        val scene = rigScene()
        val hit = Scene3DEvaluator.raycast(scene, Scene3DEvaluator.evaluateState(scene, "crouch"), 0.5, 0.45, 1.0)
        assertNotNull("a ray through the middle hits the character", hit)
    }
}
