package com.brainblast.animator

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import javax.imageio.ImageIO
import kotlin.math.abs
import kotlin.math.max
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Cross-runtime visual parity (fixtures/visual, #20): renders every case of `fixtures/visual/cases.json` with the Compose
 * runtime on the JVM (Robolectric native graphics) at the suite's scale on a clear background, and compares it against the
 * web runtime's golden with `tools/bba/visual.ts` `compareImages` and its `PARITY` thresholds. Renders land in
 * `build/visual-android/`, and in `fixtures/visual/android/` with `UPDATE_VISUAL=1`.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w900dp-h500dp-xhdpi")
class VisualParityTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val root = File(System.getProperty("bba.root") ?: "../..")

    class Rgba(val width: Int, val height: Int, val data: IntArray)

    data class Diff(val sameSize: Boolean, val differing: Double, val mean: Double, val max: Double, val coverage: Double)

    @Test
    fun everyCaseMatchesTheWebGolden() {
        val suite = Json.parse(File(root, "fixtures/visual/cases.json").readText()).obj!!
        val scale = suite["scale"]!!.num!!.toFloat()
        val palette = suite["colors"]!!.obj!!.entries.associate { (name, value) -> name to value.arr!!.map { it.num!! } }
        val cases = suite["cases"]!!.arr!!.map { it.obj!! }
        assertTrue(cases.isNotEmpty())
        val out = File(root, "android/library/build/visual-android").apply { mkdirs() }
        val update = System.getenv("UPDATE_VISUAL") == "1"
        val report = StringBuilder()
        val failures = ArrayList<String>()
        val renders = ArrayList<Pair<String, Rgba>>()
        val controllers = cases.associate { it["name"]!!.str!! to ComponentTimelineController() }
        // One composition renders each case in turn: Compose test rules allow a single setContent.
        val current = androidx.compose.runtime.mutableStateOf(0)
        val documents = cases.map { Document.load(File(root, it["doc"]!!.str!!).readText()) }
        compose.mainClock.autoAdvance = false
        compose.setContent {
            val index = current.value
            val item = cases[index]
            val controller = controllers.getValue(item["name"]!!.str!!)
            androidx.compose.runtime.key(index) { CompositionLocalProvider(
                LocalDensity provides Density(scale, 1f),
                // An rtl case reads its direction from the host, as an app's would (spec §2.2).
                LocalLayoutDirection provides if (item["direction"]?.str == "rtl") LayoutDirection.Rtl else LayoutDirection.Ltr,
            ) {
                Box(Modifier.testTag("root").wrapContentSize(Alignment.TopStart)) {
                    AnimatorComponent(
                        document = documents[index],
                        props = emptyMap(),
                        resolveColor = { token -> palette[token] ?: listOf(1.0, 0.0, 1.0, 1.0) },
                        resolveTextStyle = { TextStyle.Default },
                        forcedState = item["state"]?.str,
                        reduceMotion = true,
                        timelines = controller,
                    )
                }
            } }
        }
        for ((index, item) in cases.withIndex()) {
            val name = item["name"]!!.str!!
            compose.runOnIdle {
                current.value = index
                val timeline = item["timeline"]?.str
                if (timeline != null) controllers.getValue(name).showFrame(timeline, item["frame"]?.num ?: 0.0)
            }
            repeat(30) {
                compose.mainClock.advanceTimeByFrame()
                org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            }
            val bitmap = capture()
            val pixels = IntArray(bitmap.width * bitmap.height)
            bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
            val image = Rgba(bitmap.width, bitmap.height, pixels)
            renders += name to image
            val png = encodePng(image)
            File(out, "$name.png").writeBytes(png)
            if (update) File(root, "fixtures/visual/android").apply { mkdirs() }.resolve("$name.png").writeBytes(png)
            val golden = readPng(File(root, "fixtures/visual/web/$name.png"))
            val diff = compare(image, golden)
            report.append(String.format("%-18s size=%s differing=%.4f mean=%.2f coverage=%.4f\n", name, "${image.width}x${image.height} vs ${golden.width}x${golden.height}", diff.differing, diff.mean, diff.coverage))
            if (!(diff.sameSize && diff.differing <= 0.03 && diff.coverage >= 0.97 && diff.mean <= 6.0)) failures += name
        }
        File(out, "report.txt").writeText(report.toString())
        println(report)
        assertTrue("visual parity failed for $failures:\n$report", failures.isEmpty())
    }

    /** Draws the activity's views into a clear bitmap (software canvas) and crops it to the tagged component's bounds. */
    private fun capture(): android.graphics.Bitmap {
        val bounds = compose.onNodeWithTag("root").fetchSemanticsNode().boundsInWindow
        lateinit var full: android.graphics.Bitmap
        compose.runOnUiThread {
            val window = compose.activity.window
            window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT))
            val view = window.decorView
            view.background = null
            full = android.graphics.Bitmap.createBitmap(view.width, view.height, android.graphics.Bitmap.Config.ARGB_8888)
            full.eraseColor(android.graphics.Color.TRANSPARENT)
            view.draw(android.graphics.Canvas(full))
        }
        val left = kotlin.math.round(bounds.left).toInt().coerceAtLeast(0)
        val top = kotlin.math.round(bounds.top).toInt().coerceAtLeast(0)
        val width = kotlin.math.round(bounds.width).toInt().coerceAtMost(full.width - left)
        val height = kotlin.math.round(bounds.height).toInt().coerceAtMost(full.height - top)
        return android.graphics.Bitmap.createBitmap(full, left, top, width, height)
    }

    /** `tools/bba/visual.ts` `compareImages`: premultiplied max-channel difference, threshold 24; coverage IoU at alpha ≥ 128. */
    private fun compare(a: Rgba, b: Rgba, threshold: Double = 24.0): Diff {
        val width = max(a.width, b.width)
        val height = max(a.height, b.height)
        var differing = 0
        var total = 0.0
        var maxDiff = 0.0
        var union = 0
        var intersection = 0
        fun pixel(image: Rgba, x: Int, y: Int): DoubleArray {
            if (x >= image.width || y >= image.height) return doubleArrayOf(0.0, 0.0, 0.0, 0.0)
            val argb = image.data[y * image.width + x]
            val alpha = ((argb ushr 24) and 0xff).toDouble()
            return doubleArrayOf(((argb shr 16) and 0xff) * alpha / 255, ((argb shr 8) and 0xff) * alpha / 255, (argb and 0xff) * alpha / 255, alpha)
        }
        for (y in 0 until height) for (x in 0 until width) {
            val p = pixel(a, x, y)
            val q = pixel(b, x, y)
            val diff = (0..3).maxOf { abs(p[it] - q[it]) }
            total += diff
            maxDiff = max(maxDiff, diff)
            val inA = p[3] >= 128
            val inB = q[3] >= 128
            if (inA || inB) union += 1
            if (inA && inB) intersection += 1
            if (diff > threshold) differing += 1
        }
        val count = max(1, width * height).toDouble()
        return Diff(a.width == b.width && a.height == b.height, differing / count, total / count, maxDiff, if (union == 0) 1.0 else intersection.toDouble() / union)
    }

    private fun readPng(file: File): Rgba {
        val image = ImageIO.read(file)
        val data = IntArray(image.width * image.height)
        image.getRGB(0, 0, image.width, image.height, data, 0, image.width)
        return Rgba(image.width, image.height, data)
    }

    private fun encodePng(image: Rgba): ByteArray {
        fun chunk(out: DataOutputStream, type: String, body: ByteArray) {
            out.writeInt(body.size)
            val head = type.toByteArray(Charsets.ISO_8859_1)
            out.write(head)
            out.write(body)
            val crc = CRC32().apply { update(head); update(body) }
            out.writeInt(crc.value.toInt())
        }
        val raw = ByteArrayOutputStream()
        DeflaterOutputStream(raw, Deflater(6)).use { z ->
            for (y in 0 until image.height) {
                z.write(0)
                for (x in 0 until image.width) {
                    val argb = image.data[y * image.width + x]
                    z.write((argb shr 16) and 0xff); z.write((argb shr 8) and 0xff); z.write(argb and 0xff); z.write((argb ushr 24) and 0xff)
                }
            }
        }
        val bytes = ByteArrayOutputStream()
        DataOutputStream(bytes).use { out ->
            out.write(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
            val header = ByteArrayOutputStream().also { h ->
                DataOutputStream(h).use { d -> d.writeInt(image.width); d.writeInt(image.height); d.write(byteArrayOf(8, 6, 0, 0, 0)) }
            }.toByteArray()
            chunk(out, "IHDR", header)
            chunk(out, "IDAT", raw.toByteArray())
            chunk(out, "IEND", ByteArray(0))
        }
        return bytes.toByteArray()
    }
}
