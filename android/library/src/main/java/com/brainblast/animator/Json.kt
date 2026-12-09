package com.brainblast.animator

/** A parsed JSON value that keeps object keys in file order, which emitter `let` values depend on. */
sealed class Json {
    data object Null : Json()
    data class Bool(val value: Boolean) : Json()
    data class Num(val value: Double) : Json()
    data class Str(val value: String) : Json()
    data class Arr(val items: List<Json>) : Json()
    data class Obj(val entries: List<Pair<String, Json>>) : Json() {
        operator fun get(key: String): Json? = entries.lastOrNull { it.first == key }?.second
        val keys: List<String> get() = map.keys.toList()

        /** Entries with repeated keys collapsed the way JavaScript does: first position, last value. */
        val map: Map<String, Json> by lazy { LinkedHashMap<String, Json>().also { out -> entries.forEach { (key, value) -> out[key] = value } } }
    }

    val obj: Obj? get() = this as? Obj
    val arr: List<Json>? get() = (this as? Arr)?.items
    val str: String? get() = (this as? Str)?.value
    val num: Double? get() = (this as? Num)?.value

    /** A number or an expression string, the two forms a time or scalar takes. */
    val isScalar: Boolean get() = this is Num || this is Str

    companion object {
        /** Parses JSON text. Throws [IllegalArgumentException] with the byte offset on bad input. */
        fun parse(text: String): Json {
            val reader = JsonReader(text)
            reader.skipSpace()
            val value = reader.value()
            reader.skipSpace()
            require(reader.index == text.length) { "Unexpected text after the JSON value at ${reader.index}" }
            return value
        }
    }
}

private class JsonReader(val text: String) {
    var index = 0

    fun skipSpace() {
        while (index < text.length && text[index] in " \t\n\r") index += 1
    }

    fun value(): Json {
        require(index < text.length) { "Unexpected end of JSON" }
        return when (text[index]) {
            '{' -> obj()
            '[' -> arr()
            '"' -> Json.Str(string())
            't' -> literal("true", Json.Bool(true))
            'f' -> literal("false", Json.Bool(false))
            'n' -> literal("null", Json.Null)
            else -> Json.Num(number())
        }
    }

    private fun literal(word: String, value: Json): Json {
        require(text.startsWith(word, index)) { "Unexpected character at $index" }
        index += word.length
        return value
    }

    private fun expect(char: Char) {
        require(index < text.length && text[index] == char) { "Expected \"$char\" at $index" }
        index += 1
    }

    private fun obj(): Json {
        expect('{')
        val entries = mutableListOf<Pair<String, Json>>()
        skipSpace()
        if (index < text.length && text[index] == '}') {
            index += 1
            return Json.Obj(entries)
        }
        while (true) {
            skipSpace()
            val key = string()
            skipSpace()
            expect(':')
            skipSpace()
            entries += key to value()
            skipSpace()
            if (index < text.length && text[index] == ',') {
                index += 1
                continue
            }
            expect('}')
            return Json.Obj(entries)
        }
    }

    private fun arr(): Json {
        expect('[')
        val items = mutableListOf<Json>()
        skipSpace()
        if (index < text.length && text[index] == ']') {
            index += 1
            return Json.Arr(items)
        }
        while (true) {
            skipSpace()
            items += value()
            skipSpace()
            if (index < text.length && text[index] == ',') {
                index += 1
                continue
            }
            expect(']')
            return Json.Arr(items)
        }
    }

    private fun number(): Double {
        val start = index
        while (index < text.length && text[index] in "+-0123456789.eE") index += 1
        val value = text.substring(start, index).toDoubleOrNull()
        require(value != null && value.isFinite()) { "Expected a value at $start" }
        return value
    }

    private fun string(): String {
        expect('"')
        val out = StringBuilder()
        while (index < text.length) {
            val char = text[index]
            index += 1
            when (char) {
                '"' -> return out.toString()
                '\\' -> {
                    require(index < text.length) { "Unterminated string" }
                    val escape = text[index]
                    index += 1
                    when (escape) {
                        'n' -> out.append('\n')
                        't' -> out.append('\t')
                        'r' -> out.append('\r')
                        'b' -> out.append('\b')
                        'f' -> out.append('\u000C')
                        'u' -> {
                            require(index + 4 <= text.length) { "Bad \\u escape" }
                            out.append(text.substring(index, index + 4).toInt(16).toChar())
                            index += 4
                        }
                        else -> out.append(escape)
                    }
                }
                else -> out.append(char)
            }
        }
        throw IllegalArgumentException("Unterminated string")
    }
}
