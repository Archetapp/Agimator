package com.brainblast.animator

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** An error in an expression, with the character offset it was found at. */
class ExpressionException(message: String, val offset: Int) : Exception(message)

/** A parsed expression, evaluated many times against different scopes. */
sealed class ExprNode {
    data class Number(val value: Double, val unit: String) : ExprNode()
    data class Name(val name: String, val at: Int) : ExprNode()
    data class Negate(val operand: ExprNode) : ExprNode()
    data class Binary(val op: Char, val left: ExprNode, val right: ExprNode) : ExprNode()
    data class Call(val name: String, val args: List<ExprNode>, val at: Int) : ExprNode()
}

/**
 * The small arithmetic language used in values, key times, cue times and
 * emitter expressions. Matches `web/src/expr.ts`.
 */
object Expression {
    private val arity = mapOf(
        "min" to 2, "max" to 2, "clamp" to 3, "abs" to 1, "sqrt" to 1, "pow" to 2, "floor" to 1,
        "sin" to 1, "cos" to 1, "acos" to 1, "mix" to 3, "step" to 2, "random" to 2, "rand" to 1,
    )

    /** Names an expression can use that are not params. */
    val reservedNames: Set<String> = arity.keys + setOf("pi", "t", "i", "seed")

    /** Parses [source] once. A leading `=` is optional. */
    fun parse(source: String): ExprNode = Parser(tokenize(source.removePrefix("="))).run()

    /** Parses and evaluates [source]; throws when the result is not finite. */
    fun evaluate(source: String, scope: Map<String, Double>): Double {
        val value = evaluate(parse(source), scope)
        if (!value.isFinite()) throw ExpressionException("\"$source\" is not a finite number", 0)
        return value
    }

    /** Evaluates a parsed expression. */
    fun evaluate(node: ExprNode, scope: Map<String, Double>): Double = when (node) {
        is ExprNode.Number -> when (node.unit) {
            "u" -> node.value * (scope["unit"] ?: 1.0)
            "deg" -> node.value * PI / 180
            else -> node.value
        }
        is ExprNode.Name -> if (node.name == "pi") PI else scope[node.name] ?: throw ExpressionException("Unknown name \"${node.name}\"", node.at)
        is ExprNode.Negate -> -evaluate(node.operand, scope)
        is ExprNode.Binary -> {
            val a = evaluate(node.left, scope)
            val b = evaluate(node.right, scope)
            when (node.op) {
                '+' -> a + b
                '-' -> a - b
                '*' -> a * b
                else -> a / b
            }
        }
        is ExprNode.Call -> apply(node.name, node.args.map { evaluate(it, scope) }, scope)
    }

    private fun apply(name: String, a: List<Double>, scope: Map<String, Double>): Double = when (name) {
        "min" -> min(a[0], a[1])
        "max" -> max(a[0], a[1])
        "clamp" -> min(max(a[0], a[1]), a[2])
        "abs" -> abs(a[0])
        "sqrt" -> sqrt(a[0])
        "pow" -> a[0].pow(a[1])
        "floor" -> floor(a[0])
        "sin" -> sin(a[0])
        "cos" -> cos(a[0])
        "acos" -> acos(a[0])
        "mix" -> a[0] + (a[1] - a[0]) * a[2]
        "step" -> if (a[1] >= a[0]) 1.0 else 0.0
        "rand" -> {
            val seed = scope["seed"]
            val index = scope["i"]
            if (seed == null || index == null) throw ExpressionException("rand() only works inside an emitter", 0)
            SplitMix64.valueAt(seed + index, a[0])
        }
        else -> SplitMix64.valueAt(a[0], a[1])
    }

    private sealed class Token(val at: Int) {
        class Num(val value: Double, val unit: String, at: Int) : Token(at)
        class Name(val value: String, at: Int) : Token(at)
        class Symbol(val value: Char, at: Int) : Token(at)
        class End(at: Int) : Token(at)
    }

    private fun tokenize(source: String): List<Token> {
        val tokens = mutableListOf<Token>()
        var index = 0
        fun isDigit(at: Int) = at < source.length && source[at] in '0'..'9'
        while (index < source.length) {
            val char = source[index]
            if (char == ' ') {
                index += 1
                continue
            }
            if (isDigit(index) || (char == '.' && isDigit(index + 1))) {
                val start = index
                while (isDigit(index)) index += 1
                if (index < source.length && source[index] == '.') {
                    index += 1
                    while (isDigit(index)) index += 1
                }
                if (index < source.length && source[index] == 'e') {
                    var probe = index + 1
                    if (probe < source.length && source[probe] in "+-") probe += 1
                    if (isDigit(probe)) {
                        index = probe
                        while (isDigit(index)) index += 1
                    }
                }
                val text = source.substring(start, index)
                var unit = ""
                if (source.startsWith("deg", index)) {
                    unit = "deg"
                    index += 3
                } else if (index < source.length && source[index] == 'u') {
                    unit = "u"
                    index += 1
                }
                val normalized = (if (text.startsWith(".")) "0" else "") + text + (if (text.endsWith(".")) "0" else "")
                tokens += Token.Num(normalized.toDoubleOrNull() ?: Double.NaN, unit, start)
                continue
            }
            if (char.isLetter() && char.code < 128 || char == '_') {
                val start = index
                while (index < source.length && (source[index].isLetterOrDigit() && source[index].code < 128 || source[index] == '_')) index += 1
                tokens += Token.Name(source.substring(start, index), start)
                continue
            }
            if (char in "+-*/(),") {
                tokens += Token.Symbol(char, index)
                index += 1
                continue
            }
            throw ExpressionException("Unexpected character \"$char\"", index)
        }
        tokens += Token.End(index)
        return tokens
    }

    private class Parser(val tokens: List<Token>) {
        var index = 0

        fun run(): ExprNode {
            val node = sum()
            val next = tokens[index]
            if (next !is Token.End) throw ExpressionException("Unexpected text after the expression", next.at)
            return node
        }

        private fun isSymbol(symbol: Char) = (tokens[index] as? Token.Symbol)?.value == symbol

        private fun take(): Token = tokens[index].also { index += 1 }

        private fun expect(symbol: Char) {
            val token = take()
            if ((token as? Token.Symbol)?.value != symbol) throw ExpressionException("Expected \"$symbol\"", token.at)
        }

        private fun sum(): ExprNode {
            var node = product()
            while (isSymbol('+') || isSymbol('-')) {
                val op = (take() as Token.Symbol).value
                node = ExprNode.Binary(op, node, product())
            }
            return node
        }

        private fun product(): ExprNode {
            var node = unary()
            while (isSymbol('*') || isSymbol('/')) {
                val op = (take() as Token.Symbol).value
                node = ExprNode.Binary(op, node, unary())
            }
            return node
        }

        private fun unary(): ExprNode {
            if (isSymbol('-')) {
                take()
                return ExprNode.Negate(unary())
            }
            if (isSymbol('+')) {
                take()
                return unary()
            }
            return primary()
        }

        private fun primary(): ExprNode {
            return when (val token = take()) {
                is Token.Num -> ExprNode.Number(token.value, token.unit)
                is Token.Symbol -> {
                    if (token.value != '(') throw ExpressionException("Expected a number, name or (", token.at)
                    sum().also { expect(')') }
                }
                is Token.Name -> {
                    val count = arity[token.value] ?: return ExprNode.Name(token.value, token.at)
                    expect('(')
                    val args = mutableListOf(sum())
                    while (isSymbol(',')) {
                        take()
                        args += sum()
                    }
                    expect(')')
                    if (args.size != count) throw ExpressionException("${token.value}() takes $count argument(s), got ${args.size}", token.at)
                    ExprNode.Call(token.value, args, token.at)
                }
                is Token.End -> throw ExpressionException("Expected a number, name or (", token.at)
            }
        }
    }
}

/** SplitMix64, the seeded generator every runtime shares. */
class SplitMix64(seed: Double) {
    private var state: ULong = run {
        val whole = floor(seed)
        when {
            whole >= 18446744073709551616.0 -> ULong.MAX_VALUE
            whole >= 0 -> whole.toULong()
            whole <= -9223372036854775808.0 -> Long.MIN_VALUE.toULong()
            else -> whole.toLong().toULong()
        }
    }

    /** The next raw 64-bit output. */
    fun nextBits(): ULong {
        state += 0x9E3779B97F4A7C15uL
        var mixed = state
        mixed = (mixed xor (mixed shr 30)) * 0xBF58476D1CE4E5B9uL
        mixed = (mixed xor (mixed shr 27)) * 0x94D049BB133111EBuL
        return mixed xor (mixed shr 31)
    }

    /** The next number in `[0, 1)`, from the top 53 bits. */
    fun next(): Double = (nextBits() shr 11).toDouble() / 9007199254740992.0

    companion object {
        /** The `index`-th number (0-based) of the stream seeded with [seed]. */
        fun valueAt(seed: Double, index: Double): Double {
            val generator = SplitMix64(seed)
            var value = generator.next()
            var step = 0.0
            while (step < floor(index)) {
                value = generator.next()
                step += 1
            }
            return value
        }
    }
}
