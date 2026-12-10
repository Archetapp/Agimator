import 'dart:math' as math;

import 'random.dart';

/// An error thrown while parsing or evaluating an Agimator expression.
class AgimExpressionError implements Exception {
  final String message;
  final int offset;

  const AgimExpressionError(this.message, this.offset);

  @override
  String toString() => 'AgimExpressionError($offset): $message';
}

enum _TokenKind { number, name, symbol, end }

class _Token {
  final _TokenKind kind;
  final double numValue;
  final String text;
  final String unit;
  final int at;

  const _Token({
    required this.kind,
    this.numValue = 0,
    this.text = '',
    this.unit = '',
    required this.at,
  });
}

/// A parsed expression AST node.
sealed class ExprNode {
  const ExprNode();
}

/// A numeric literal with an optional unit (`""`, `"u"`, or `"deg"`).
final class NumberExprNode extends ExprNode {
  final double value;
  final String unit;

  const NumberExprNode(this.value, [this.unit = '']);
}

/// An identifier reference such as a param, `let` variable, `pi`, `t`, `i`, or `seed`.
final class NameExprNode extends ExprNode {
  final String name;
  final int at;

  const NameExprNode(this.name, this.at);
}

/// Unary negation (`-operand`).
final class NegateExprNode extends ExprNode {
  final ExprNode operand;

  const NegateExprNode(this.operand);
}

/// Binary arithmetic operation (`+`, `-`, `*`, `/`).
final class BinaryExprNode extends ExprNode {
  final String op;
  final ExprNode left;
  final ExprNode right;

  const BinaryExprNode(this.op, this.left, this.right);
}

/// A built-in function call.
final class CallExprNode extends ExprNode {
  final String name;
  final List<ExprNode> args;
  final int at;

  const CallExprNode(this.name, this.args, this.at);
}

/// Scope mapping variable names to numeric values during expression evaluation.
typedef ExprScope = Map<String, double>;

class _BuiltinFn {
  final int arity;
  final double Function(List<double> args, ExprScope scope) apply;

  const _BuiltinFn(this.arity, this.apply);
}

final Map<String, _BuiltinFn> _functions = {
  'min': _BuiltinFn(2, (a, _) => math.min(a[0], a[1])),
  'max': _BuiltinFn(2, (a, _) => math.max(a[0], a[1])),
  'clamp': _BuiltinFn(3, (a, _) => math.min(math.max(a[0], a[1]), a[2])),
  'abs': _BuiltinFn(1, (a, _) => a[0].abs()),
  'sqrt': _BuiltinFn(1, (a, _) => math.sqrt(a[0])),
  'pow': _BuiltinFn(2, (a, _) => math.pow(a[0], a[1]).toDouble()),
  'floor': _BuiltinFn(1, (a, _) => a[0].floorToDouble()),
  'sin': _BuiltinFn(1, (a, _) => math.sin(a[0])),
  'cos': _BuiltinFn(1, (a, _) => math.cos(a[0])),
  'acos': _BuiltinFn(1, (a, _) => math.acos(a[0])),
  'mix': _BuiltinFn(3, (a, _) => a[0] + (a[1] - a[0]) * a[2]),
  'step': _BuiltinFn(2, (a, _) => a[1] >= a[0] ? 1.0 : 0.0),
  'random': _BuiltinFn(2, (a, _) => randomAt(a[0], a[1])),
  'rand': _BuiltinFn(1, (a, scope) {
    final seed = scope['seed'];
    final index = scope['i'];
    if (seed == null || index == null) {
      throw const AgimExpressionError('rand() only works inside an emitter', 0);
    }
    return randomAt(seed + index, a[0]);
  }),
};

/// Names reserved by the expression language that cannot be used as params.
final Set<String> reservedExpressionNames = <String>{
  'pi',
  't',
  'i',
  'seed',
  ..._functions.keys,
};

final RegExp _numberPattern = RegExp(r'(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(deg|u)?');
final RegExp _namePattern = RegExp(r'[A-Za-z_][A-Za-z0-9_]*');

List<_Token> _tokenize(String source) {
  final tokens = <_Token>[];
  var at = 0;
  while (at < source.length) {
    final char = source[at];
    if (char == ' ' || char == '\t' || char == '\n' || char == '\r') {
      at += 1;
      continue;
    }
    final numMatch = _numberPattern.matchAsPrefix(source, at);
    if (numMatch != null) {
      final full = numMatch.group(0)!;
      final unit = numMatch.group(3) ?? '';
      final text = full.substring(0, full.length - unit.length);
      tokens.add(_Token(
        kind: _TokenKind.number,
        numValue: double.parse(text),
        unit: unit,
        at: at,
      ));
      at += full.length;
      continue;
    }
    final nameMatch = _namePattern.matchAsPrefix(source, at);
    if (nameMatch != null) {
      final name = nameMatch.group(0)!;
      tokens.add(_Token(kind: _TokenKind.name, text: name, at: at));
      at += name.length;
      continue;
    }
    if ('+-*/(),'.contains(char)) {
      tokens.add(_Token(kind: _TokenKind.symbol, text: char, at: at));
      at += 1;
      continue;
    }
    throw AgimExpressionError('Unexpected character "$char"', at);
  }
  tokens.add(_Token(kind: _TokenKind.end, at: at));
  return tokens;
}

class _Parser {
  final List<_Token> _tokens;
  int _index = 0;

  _Parser(this._tokens);

  ExprNode run() {
    final node = _sum();
    final next = _peek();
    if (next.kind != _TokenKind.end) {
      throw AgimExpressionError('Unexpected text after the expression', next.at);
    }
    return node;
  }

  _Token _peek() => _tokens[_index];

  _Token _take() {
    final token = _tokens[_index];
    _index += 1;
    return token;
  }

  bool _isSymbol(String value) {
    final token = _peek();
    return token.kind == _TokenKind.symbol && token.text == value;
  }

  void _expect(String value) {
    final token = _take();
    if (token.kind != _TokenKind.symbol || token.text != value) {
      throw AgimExpressionError('Expected "$value"', token.at);
    }
  }

  ExprNode _sum() {
    var node = _product();
    while (_isSymbol('+') || _isSymbol('-')) {
      final op = _take().text;
      node = BinaryExprNode(op, node, _product());
    }
    return node;
  }

  ExprNode _product() {
    var node = _unary();
    while (_isSymbol('*') || _isSymbol('/')) {
      final op = _take().text;
      node = BinaryExprNode(op, node, _unary());
    }
    return node;
  }

  ExprNode _unary() {
    if (_isSymbol('-')) {
      _take();
      return NegateExprNode(_unary());
    }
    if (_isSymbol('+')) {
      _take();
      return _unary();
    }
    return _primary();
  }

  ExprNode _primary() {
    final token = _take();
    if (token.kind == _TokenKind.number) {
      return NumberExprNode(token.numValue, token.unit);
    }
    if (token.kind == _TokenKind.symbol && token.text == '(') {
      final node = _sum();
      _expect(')');
      return node;
    }
    if (token.kind == _TokenKind.name) {
      final fn = _functions[token.text];
      if (fn == null) {
        return NameExprNode(token.text, token.at);
      }
      _expect('(');
      final args = <ExprNode>[_sum()];
      while (_isSymbol(',')) {
        _take();
        args.add(_sum());
      }
      _expect(')');
      if (args.length != fn.arity) {
        throw AgimExpressionError(
          '${token.text}() takes ${fn.arity} argument(s), got ${args.length}',
          token.at,
        );
      }
      return CallExprNode(token.text, args, token.at);
    }
    throw AgimExpressionError('Expected a number, name or (', token.at);
  }
}

final Map<String, ExprNode> _parseCache = <String, ExprNode>{};

/// Parses an Agimator expression, caching the resulting AST. A leading `=` is optional.
ExprNode parseExpression(String source) {
  final cached = _parseCache[source];
  if (cached != null) return cached;
  final body = source.startsWith('=') ? source.substring(1) : source;
  final node = _Parser(_tokenize(body)).run();
  if (_parseCache.length >= 4096) _parseCache.clear();
  _parseCache[source] = node;
  return node;
}

/// Evaluates a parsed [ExprNode] in [scope].
double evaluateNode(ExprNode node, ExprScope scope) {
  return switch (node) {
    NumberExprNode(:final value, :final unit) => unit == 'u'
        ? value * (scope['unit'] ?? 1.0)
        : unit == 'deg'
            ? (value * math.pi) / 180.0
            : value,
    NameExprNode(:final name, :final at) => _evaluateName(name, at, scope),
    NegateExprNode(:final operand) => -evaluateNode(operand, scope),
    BinaryExprNode(:final op, :final left, :final right) =>
      _evaluateBinary(op, left, right, scope),
    CallExprNode(:final name, :final args) => _functions[name]!.apply(
        args.map((arg) => evaluateNode(arg, scope)).toList(growable: false),
        scope,
      ),
  };
}

double _evaluateName(String name, int at, ExprScope scope) {
  if (name == 'pi') return math.pi;
  final value = scope[name];
  if (value == null) {
    throw AgimExpressionError('Unknown name "$name"', at);
  }
  return value;
}

double _evaluateBinary(
  String op,
  ExprNode left,
  ExprNode right,
  ExprScope scope,
) {
  final l = evaluateNode(left, scope);
  final r = evaluateNode(right, scope);
  return switch (op) {
    '+' => l + r,
    '-' => l - r,
    '*' => l * r,
    _ => l / r,
  };
}

/// Parses and evaluates an Agimator expression string in [scope].
/// Throws [AgimExpressionError] if parsing fails, an identifier is unknown,
/// or the result is not finite.
double evaluateExpression(String source, ExprScope scope) {
  final value = evaluateNode(parseExpression(source), scope);
  if (!value.isFinite) {
    throw AgimExpressionError('"$source" is not a finite number', 0);
  }
  return value;
}
