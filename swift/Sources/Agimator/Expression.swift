import Foundation

/// An error in an expression, with the character offset it was found at.
public struct BBAExpressionError: Error, Sendable, Equatable {
  public let message: String
  public let offset: Int
}

/// A parsed expression, evaluated many times against different scopes.
public indirect enum BBAExpressionNode: Sendable, Equatable {
  case number(Double, unit: String)
  case name(String, at: Int)
  case negate(BBAExpressionNode)
  case binary(Character, BBAExpressionNode, BBAExpressionNode)
  case call(String, [BBAExpressionNode], at: Int)
}

/// The small arithmetic language used in values, key times, cue times and
/// emitter expressions: numbers (with optional `u` or `deg` suffix), names,
/// `pi`, `+ - * /`, parentheses and a fixed set of functions. Inside an
/// emitter, `i` is the particle index, `t` its age and `seed` the emitter's
/// seed, which `rand(k)` reads. Matches `web/src/expr.ts`.
public enum BBAExpression {
  static let arity: [String: Int] = [
    "min": 2, "max": 2, "clamp": 3, "abs": 1, "sqrt": 1, "pow": 2, "floor": 1, "sin": 1, "cos": 1,
    "acos": 1,
    "mix": 3, "step": 2, "random": 2, "rand": 1,
  ]

  /// Names an expression can use that are not params.
  public static let reservedNames: Set<String> = Set(arity.keys).union(["pi", "t", "i", "seed"])

  /// Parses `source`. A leading `=` is optional. The same text is only ever read once.
  public static func parse(_ source: String) throws -> BBAExpressionNode {
    try parsed.value(source) { source in
      let body = source.hasPrefix("=") ? String(source.dropFirst()) : source
      var parser = Parser(tokens: try tokenize(Array(body)))
      return try parser.run()
    }
  }

  private static let parsed = BBAParseCache<BBAExpressionNode>()

  /// Evaluates `source` with `scope` supplying names.
  public static func evaluate(_ source: String, scope: [String: Double]) throws -> Double {
    let value = try evaluate(parse(source), scope: scope)
    guard value.isFinite else {
      throw BBAExpressionError(message: "\"\(source)\" is not a finite number", offset: 0)
    }
    return value
  }

  /// Evaluates a parsed expression.
  public static func evaluate(_ node: BBAExpressionNode, scope: [String: Double]) throws -> Double {
    switch node {
    case .number(let value, let unit):
      if unit == "u" { return value * (scope["unit"] ?? 1) }
      if unit == "deg" { return value * .pi / 180 }
      return value
    case .name(let name, let at):
      if name == "pi" { return .pi }
      guard let value = scope[name] else {
        throw BBAExpressionError(message: "Unknown name \"\(name)\"", offset: at)
      }
      return value
    case .negate(let operand):
      return -(try evaluate(operand, scope: scope))
    case .binary(let op, let left, let right):
      let a = try evaluate(left, scope: scope)
      let b = try evaluate(right, scope: scope)
      switch op {
      case "+": return a + b
      case "-": return a - b
      case "*": return a * b
      default: return a / b
      }
    case .call(let name, let args, _):
      return try apply(name, args.map { try evaluate($0, scope: scope) }, scope: scope)
    }
  }

  static func apply(_ name: String, _ a: [Double], scope: [String: Double]) throws -> Double {
    switch name {
    case "min": return Swift.min(a[0], a[1])
    case "max": return Swift.max(a[0], a[1])
    case "clamp": return Swift.min(Swift.max(a[0], a[1]), a[2])
    case "abs": return Swift.abs(a[0])
    case "sqrt": return a[0].squareRoot()
    case "pow": return Foundation.pow(a[0], a[1])
    case "floor": return a[0].rounded(.down)
    case "sin": return Foundation.sin(a[0])
    case "cos": return Foundation.cos(a[0])
    case "acos": return Foundation.acos(a[0])
    case "mix": return a[0] + (a[1] - a[0]) * a[2]
    case "step": return a[1] >= a[0] ? 1 : 0
    case "rand":
      guard let seed = scope["seed"], let index = scope["i"] else {
        throw BBAExpressionError(message: "rand() only works inside an emitter", offset: 0)
      }
      return BBASplitMix64.value(seed: seed + index, index: a[0])
    default: return BBASplitMix64.value(seed: a[0], index: a[1])
    }
  }

  enum Token {
    case number(Double, unit: String, at: Int)
    case name(String, at: Int)
    case symbol(Character, at: Int)
    case end(at: Int)

    var offset: Int {
      switch self {
      case .number(_, _, let at), .name(_, let at), .symbol(_, let at), .end(let at): return at
      }
    }
  }

  static func tokenize(_ chars: [Character]) throws -> [Token] {
    var tokens: [Token] = []
    var index = 0
    func isDigit(_ offset: Int) -> Bool {
      offset < chars.count && chars[offset].isASCII && chars[offset].isNumber
    }
    while index < chars.count {
      let char = chars[index]
      if char == " " {
        index += 1
        continue
      }
      if isDigit(index) || (char == "." && isDigit(index + 1)) {
        let start = index
        while isDigit(index) { index += 1 }
        if index < chars.count, chars[index] == "." {
          index += 1
          while isDigit(index) { index += 1 }
        }
        if index < chars.count, chars[index] == "e" {
          var probe = index + 1
          if probe < chars.count, chars[probe] == "+" || chars[probe] == "-" { probe += 1 }
          if isDigit(probe) {
            index = probe
            while isDigit(index) { index += 1 }
          }
        }
        let text = String(chars[start..<index])
        var unit = ""
        if index + 3 <= chars.count, String(chars[index..<(index + 3)]) == "deg" {
          unit = "deg"
          index += 3
        } else if index < chars.count, chars[index] == "u" {
          unit = "u"
          index += 1
        }
        let normalized = (text.hasPrefix(".") ? "0" : "") + text + (text.hasSuffix(".") ? "0" : "")
        tokens.append(.number(Double(normalized) ?? .nan, unit: unit, at: start))
        continue
      }
      if char.isASCII, char.isLetter || char == "_" {
        let start = index
        while index < chars.count, chars[index].isASCII,
          chars[index].isLetter || chars[index].isNumber || chars[index] == "_"
        {
          index += 1
        }
        tokens.append(.name(String(chars[start..<index]), at: start))
        continue
      }
      if "+-*/(),".contains(char) {
        tokens.append(.symbol(char, at: index))
        index += 1
        continue
      }
      throw BBAExpressionError(message: "Unexpected character \"\(char)\"", offset: index)
    }
    tokens.append(.end(at: index))
    return tokens
  }

  struct Parser {
    let tokens: [Token]
    var index = 0

    init(tokens: [Token]) {
      self.tokens = tokens
    }

    mutating func run() throws -> BBAExpressionNode {
      let node = try sum()
      if case .end = tokens[index] { return node }
      throw BBAExpressionError(
        message: "Unexpected text after the expression", offset: tokens[index].offset)
    }

    private func isSymbol(_ symbol: Character) -> Bool {
      if case .symbol(let value, _) = tokens[index] { return value == symbol }
      return false
    }

    private mutating func take() -> Token {
      let token = tokens[index]
      index += 1
      return token
    }

    private mutating func expect(_ symbol: Character) throws {
      let token = take()
      if case .symbol(let value, _) = token, value == symbol { return }
      throw BBAExpressionError(message: "Expected \"\(symbol)\"", offset: token.offset)
    }

    private mutating func sum() throws -> BBAExpressionNode {
      var node = try product()
      while isSymbol("+") || isSymbol("-") {
        let op: Character = isSymbol("+") ? "+" : "-"
        _ = take()
        node = .binary(op, node, try product())
      }
      return node
    }

    private mutating func product() throws -> BBAExpressionNode {
      var node = try unary()
      while isSymbol("*") || isSymbol("/") {
        let op: Character = isSymbol("*") ? "*" : "/"
        _ = take()
        node = .binary(op, node, try unary())
      }
      return node
    }

    private mutating func unary() throws -> BBAExpressionNode {
      if isSymbol("-") {
        _ = take()
        return .negate(try unary())
      }
      if isSymbol("+") {
        _ = take()
        return try unary()
      }
      return try primary()
    }

    private mutating func primary() throws -> BBAExpressionNode {
      let token = take()
      switch token {
      case .number(let value, let unit, _):
        return .number(value, unit: unit)
      case .symbol("(", _):
        let node = try sum()
        try expect(")")
        return node
      case .name(let name, let at):
        guard let arity = BBAExpression.arity[name] else { return .name(name, at: at) }
        try expect("(")
        var args = [try sum()]
        while isSymbol(",") {
          _ = take()
          args.append(try sum())
        }
        try expect(")")
        guard args.count == arity else {
          throw BBAExpressionError(
            message: "\(name)() takes \(arity) argument(s), got \(args.count)", offset: at)
        }
        return .call(name, args, at: at)
      default:
        throw BBAExpressionError(message: "Expected a number, name or (", offset: token.offset)
      }
    }
  }
}
