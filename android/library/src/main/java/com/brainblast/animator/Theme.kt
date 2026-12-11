package com.brainblast.animator

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextStyle as ComposeTextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** A light or dark rendering of the theme. */
enum class Appearance { Light, Dark }

/** The app's colors, text styles, radii, spacing, shadows, and motion presets, which `token:` values resolve against. See `spec/bundle.md`. */
class AnimatorTheme internal constructor(
    val name: String,
    val appearances: List<Appearance>,
    private val colors: Map<String, Map<Appearance, List<Double>>>,
    val textStyles: Map<String, TextStyle>,
    val radii: Map<String, Double> = emptyMap(),
    val spacing: Map<String, Double> = emptyMap(),
    val shadows: Map<String, ShadowToken> = emptyMap(),
    val motion: Map<String, MotionToken> = emptyMap(),
    /** 3D surface presets (`materials`), flattened through their `use` chains; scene materials start from them with `use`. */
    val materials: Map<String, RawScene3DMaterial> = emptyMap(),
) {
    /** A text style with its Android font family (`sans-serif`, `serif`, `monospace`, `default` or a font name). [tracking] is extra space after each character, in points. */
    data class TextStyle(val family: String, val size: Double, val weight: Int, val lineHeight: Double, val scalesWith: String?, val tracking: Double = 0.0)

    /** A global elevation / shadow preset token. */
    data class ShadowToken(val color: String, val opacity: Double, val radius: Double, val offsetX: Double, val offsetY: Double)

    /** A global motion / transition preset token. */
    data class MotionToken(val duration: Double, val easing: String)

    /** A scalar token's numeric value from [radii] or [spacing] (without `token:`), or null. */
    fun scalar(token: String): Double? = radii[token] ?: spacing[token]

    /** The color for [token] (without `token:`), or null when the theme has none. */
    fun color(token: String, appearance: Appearance): List<Double>? {
        val byAppearance = colors[token] ?: return null
        return byAppearance[appearance] ?: appearances.firstOrNull()?.let { byAppearance[it] }
    }

    /** The Compose text style for a text style token, or null. Sizes are sp, so they follow the system font scale. */
    fun composeTextStyle(token: String): ComposeTextStyle? {
        val style = textStyles[token] ?: return null
        val family = when (style.family) {
            "sans-serif", "default" -> FontFamily.SansSerif
            "serif" -> FontFamily.Serif
            "monospace" -> FontFamily.Monospace
            else -> FontFamily.Default
        }
        return ComposeTextStyle(fontFamily = family, fontSize = style.size.sp, fontWeight = FontWeight(style.weight), lineHeight = style.lineHeight.sp, letterSpacing = style.tracking.sp)
    }

    /** A color resolver for [appearance]. An unknown token resolves to clear. */
    fun colorResolver(appearance: Appearance): ColorResolver = { token -> color(token, appearance) ?: listOf(0.0, 0.0, 0.0, 0.0) }

    companion object {
        /** The appearance every component and animation uses; null follows the system (the default). Compose state, so UI follows it. */
        var appearanceOverride: Appearance? by mutableStateOf(null)

        /** The appearance in effect in composition. */
        @Composable
        fun appearance(): Appearance = appearanceOverride ?: if (isSystemInDarkTheme()) Appearance.Dark else Appearance.Light

        /** `#rrggbb` or `#rrggbbaa` as straight-alpha sRGB, 0 to 1, or null. */
        fun parseHex(hex: String): List<Double>? {
            if (!hex.startsWith("#") || (hex.length != 7 && hex.length != 9)) return null
            val value = hex.substring(1).toLongOrNull(16) ?: return null
            val hasAlpha = hex.length == 9
            val shift = if (hasAlpha) 8 else 0
            fun channel(offset: Int) = ((value shr (offset + shift)) and 0xFF) / 255.0
            return listOf(channel(16), channel(8), channel(0), if (hasAlpha) (value and 0xFF) / 255.0 else 1.0)
        }

        /** Parses and checks an `agimator.theme.json` file's text. Throws [LoadException]. */
        fun load(text: String): AnimatorTheme {
            val json = try {
                Json.parse(text)
            } catch (error: IllegalArgumentException) {
                throw LoadException(listOf(Issue("theme", "Not valid JSON: ${error.message}")))
            }
            return load(json)
        }

        internal fun load(json: Json): AnimatorTheme {
            fun fail(message: String): Nothing = throw LoadException(listOf(Issue("theme", message)))
            val root = json.obj ?: fail("A theme must be an object")
            if (root["bbaTheme"]?.num != 0.0) fail("This runtime reads theme version 0")
            val appearances = root["appearances"]?.arr?.mapNotNull { item ->
                when (item.str) {
                    "light" -> Appearance.Light
                    "dark" -> Appearance.Dark
                    else -> null
                }
            } ?: emptyList()
            if (appearances.isEmpty()) fail("Needs appearances")
            val colors = LinkedHashMap<String, Map<Appearance, List<Double>>>()
            for ((token, value) in root["colors"]?.obj?.map ?: emptyMap()) {
                colors[token] = appearances.associateWith { appearance ->
                    val hex = value.obj?.get(appearance.name.lowercase())?.str
                    hex?.let(::parseHex) ?: fail("$token needs a #rrggbb or #rrggbbaa ${appearance.name.lowercase()} color")
                }
            }
            val fonts = root["fonts"]?.obj
            val textStyles = LinkedHashMap<String, TextStyle>()
            for ((token, value) in root["textStyles"]?.obj?.map ?: emptyMap()) {
                val style = value.obj ?: fail("$token must be an object")
                val font = style["font"]?.str ?: fail("$token needs a font")
                textStyles[token] = TextStyle(
                    family = fonts?.get(font)?.obj?.get("android")?.str ?: "default",
                    size = style["size"]?.num ?: fail("$token needs a size"),
                    weight = style["weight"]?.num?.toInt() ?: fail("$token needs a weight"),
                    lineHeight = style["lineHeight"]?.num ?: fail("$token needs a lineHeight"),
                    scalesWith = style["scalesWith"]?.str,
                    tracking = style["tracking"]?.num ?: 0.0,
                )
            }
            val radii = LinkedHashMap<String, Double>()
            for ((token, value) in root["radii"]?.obj?.map ?: emptyMap()) {
                radii[token] = value.obj?.get("value")?.num ?: fail("radii.$token needs a numeric value")
            }
            val spacing = LinkedHashMap<String, Double>()
            for ((token, value) in root["spacing"]?.obj?.map ?: emptyMap()) {
                spacing[token] = value.obj?.get("value")?.num ?: fail("spacing.$token needs a numeric value")
            }
            val shadows = LinkedHashMap<String, ShadowToken>()
            for ((token, value) in root["shadows"]?.obj?.map ?: emptyMap()) {
                val obj = value.obj ?: fail("shadows.$token must be an object")
                shadows[token] = ShadowToken(
                    color = obj["color"]?.str ?: fail("shadows.$token needs a color"),
                    opacity = obj["opacity"]?.num ?: fail("shadows.$token needs an opacity"),
                    radius = obj["radius"]?.num ?: fail("shadows.$token needs a radius"),
                    offsetX = obj["offsetX"]?.num ?: fail("shadows.$token needs an offsetX"),
                    offsetY = obj["offsetY"]?.num ?: fail("shadows.$token needs an offsetY"),
                )
            }
            val motion = LinkedHashMap<String, MotionToken>()
            for ((token, value) in root["motion"]?.obj?.map ?: emptyMap()) {
                val obj = value.obj ?: fail("motion.$token must be an object")
                motion[token] = MotionToken(
                    duration = obj["duration"]?.num ?: fail("motion.$token needs a duration"),
                    easing = obj["easing"]?.str ?: fail("motion.$token needs an easing"),
                )
            }
            val materialObjects = LinkedHashMap<String, Json.Obj>()
            for ((token, value) in root["materials"]?.obj?.map ?: emptyMap()) value.obj?.let { materialObjects[token] = it }
            val materials = LinkedHashMap<String, RawScene3DMaterial>()
            for (token in materialObjects.keys) materials[token] = RawScene3DMaterial.parse(flattenMaterial(token, materialObjects))
            return AnimatorTheme(root["name"]?.str ?: "", appearances, colors, textStyles, radii, spacing, shadows, motion, materials)
        }

        /** A theme material's fields with its `use` chain applied (later entries win), without `use` or `doc`. */
        internal fun flattenMaterial(token: String, objects: Map<String, Json.Obj>): Json.Obj {
            val chain = ArrayDeque<Json.Obj>()
            val seen = mutableSetOf<String>()
            var name: String? = token
            while (name != null && name !in seen) {
                val obj = objects[name] ?: break
                seen += name
                chain.addFirst(obj)
                name = obj["use"]?.str?.takeIf { it.startsWith("token:") }?.removePrefix("token:")
            }
            val out = LinkedHashMap<String, Json>()
            for (obj in chain) for ((key, value) in obj.entries) if (key != "use" && key != "doc") out[key] = value
            return Json.Obj(out.entries.map { it.key to it.value })
        }
    }
}

/** The app's one animator file: its theme and every component and animation. See `spec/bundle.md`. */
class AnimatorBundle private constructor(val version: String, val theme: AnimatorTheme, val documents: Map<String, Document>) {
    /** The named document, or null. */
    fun document(name: String): Document? = documents[name]

    companion object {
        /** Parses and checks an `agimator.bundle.json` file's text; every document gets the bundle's theme. Throws [LoadException]. */
        fun load(text: String): AnimatorBundle {
            val json = try {
                Json.parse(text)
            } catch (error: IllegalArgumentException) {
                throw LoadException(listOf(Issue("", "Not valid JSON: ${error.message}")))
            }
            val root = json.obj ?: throw LoadException(listOf(Issue("", "A bundle must be an object")))
            if (root["bbaBundle"]?.num != 0.0) throw LoadException(listOf(Issue("bbaBundle", "This runtime reads bundle version 0")))
            val theme = AnimatorTheme.load(root["theme"] ?: Json.Null)
            val documents = LinkedHashMap<String, Document>()
            for ((name, value) in root["documents"]?.obj?.map ?: emptyMap()) {
                val (document, issues) = DocumentChecker.check(value)
                if (document == null) throw LoadException(issues.map { Issue("documents.$name.${it.path}", it.message) })
                documents[name] = document.copy(theme = theme)
            }
            return AnimatorBundle(root["version"]?.str ?: "", theme, documents)
        }
    }
}
