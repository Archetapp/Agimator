import { randomAt } from "./random.js";

/** An error in an expression, with the character offset it was found at. */
export class ExpressionError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

type Token =
  | { kind: "number"; value: number; unit: "" | "u" | "deg"; at: number }
  | { kind: "name"; value: string; at: number }
  | { kind: "symbol"; value: string; at: number }
  | { kind: "end"; at: number };

/** A parsed expression. */
export type Node =
  | { kind: "number"; value: number; unit: "" | "u" | "deg" }
  | { kind: "name"; name: string; at: number }
  | { kind: "negate"; operand: Node }
  | { kind: "binary"; operator: "+" | "-" | "*" | "/"; left: Node; right: Node }
  | { kind: "call"; name: string; args: Node[]; at: number };

/**
 * The scope an expression reads: params and `let` values by name. Inside an
 * emitter, `i` is the particle's index, `t` its age in seconds, and `seed`
 * the emitter's seed, which `rand(k)` uses.
 */
export type Scope = Record<string, number>;

const FUNCTIONS: Record<string, { arity: number; apply: (args: number[], scope: Scope) => number }> = {
  min: { arity: 2, apply: ([a, b]) => Math.min(a!, b!) },
  max: { arity: 2, apply: ([a, b]) => Math.max(a!, b!) },
  clamp: { arity: 3, apply: ([x, lo, hi]) => Math.min(Math.max(x!, lo!), hi!) },
  abs: { arity: 1, apply: ([x]) => Math.abs(x!) },
  sqrt: { arity: 1, apply: ([x]) => Math.sqrt(x!) },
  pow: { arity: 2, apply: ([a, b]) => Math.pow(a!, b!) },
  floor: { arity: 1, apply: ([x]) => Math.floor(x!) },
  sin: { arity: 1, apply: ([x]) => Math.sin(x!) },
  cos: { arity: 1, apply: ([x]) => Math.cos(x!) },
  acos: { arity: 1, apply: ([x]) => Math.acos(x!) },
  mix: { arity: 3, apply: ([a, b, f]) => a! + (b! - a!) * f! },
  step: { arity: 2, apply: ([edge, x]) => (x! >= edge! ? 1 : 0) },
  random: { arity: 2, apply: ([seed, index]) => randomAt(seed!, index!) },
  rand: {
    arity: 1,
    apply: ([k], scope) => {
      if (scope.seed === undefined || scope.i === undefined) throw new ExpressionError("rand() only works inside an emitter", 0);
      return randomAt(scope.seed + scope.i, k!);
    },
  },
};

/** Names an expression can use that are not params. */
export const RESERVED_NAMES = new Set<string>(["pi", "t", "i", "seed", ...Object.keys(FUNCTIONS)]);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at]!;
    if (char === " ") {
      at += 1;
      continue;
    }
    const number = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(deg|u)?/.exec(source.slice(at));
    if (number) {
      const unit = (number[3] ?? "") as "" | "u" | "deg";
      const text = number[0].slice(0, number[0].length - unit.length);
      tokens.push({ kind: "number", value: Number(text), unit, at });
      at += number[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(at));
    if (name) {
      tokens.push({ kind: "name", value: name[0], at });
      at += name[0].length;
      continue;
    }
    if ("+-*/(),".includes(char)) {
      tokens.push({ kind: "symbol", value: char, at });
      at += 1;
      continue;
    }
    throw new ExpressionError(`Unexpected character "${char}"`, at);
  }
  tokens.push({ kind: "end", at });
  return tokens;
}

/**
 * Parses the small arithmetic language used in values, key times, cue times
 * and emitter expressions: numbers (with optional `u` design-unit or `deg`
 * suffix), names, `+ - * /`, parentheses and the functions in `FUNCTIONS`.
 */
class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  run(): Node {
    const node = this.sum();
    const next = this.peek();
    if (next.kind !== "end") throw new ExpressionError("Unexpected text after the expression", next.at);
    return node;
  }

  private peek(): Token {
    return this.tokens[this.index]!;
  }

  private take(): Token {
    const token = this.tokens[this.index]!;
    this.index += 1;
    return token;
  }

  private isSymbol(value: string): boolean {
    const token = this.peek();
    return token.kind === "symbol" && token.value === value;
  }

  private expect(value: string): void {
    const token = this.take();
    if (token.kind !== "symbol" || token.value !== value) throw new ExpressionError(`Expected "${value}"`, token.at);
  }

  private sum(): Node {
    let node = this.product();
    while (this.isSymbol("+") || this.isSymbol("-")) {
      const operator = (this.take() as { value: "+" | "-" }).value;
      node = { kind: "binary", operator, left: node, right: this.product() };
    }
    return node;
  }

  private product(): Node {
    let node = this.unary();
    while (this.isSymbol("*") || this.isSymbol("/")) {
      const operator = (this.take() as { value: "*" | "/" }).value;
      node = { kind: "binary", operator, left: node, right: this.unary() };
    }
    return node;
  }

  private unary(): Node {
    if (this.isSymbol("-")) {
      this.take();
      return { kind: "negate", operand: this.unary() };
    }
    if (this.isSymbol("+")) {
      this.take();
      return this.unary();
    }
    return this.primary();
  }

  private primary(): Node {
    const token = this.take();
    if (token.kind === "number") return { kind: "number", value: token.value, unit: token.unit };
    if (token.kind === "symbol" && token.value === "(") {
      const node = this.sum();
      this.expect(")");
      return node;
    }
    if (token.kind === "name") {
      const fn = FUNCTIONS[token.value];
      if (!fn) return { kind: "name", name: token.value, at: token.at };
      this.expect("(");
      const args = [this.sum()];
      while (this.isSymbol(",")) {
        this.take();
        args.push(this.sum());
      }
      this.expect(")");
      if (args.length !== fn.arity) {
        throw new ExpressionError(`${token.value}() takes ${fn.arity} argument(s), got ${args.length}`, token.at);
      }
      return { kind: "call", name: token.value, args, at: token.at };
    }
    throw new ExpressionError("Expected a number, name or (", token.at);
  }
}

/** Parsed expressions by source: a file's expressions never change, but looks read them on every press. */
const parsed = new Map<string, Node>();

/** Parses an expression, reading the same text only once. A leading `=` is optional. */
export function parseExpression(source: string): Node {
  const cached = parsed.get(source);
  if (cached) return cached;
  const node = new Parser(tokenize(source.startsWith("=") ? source.slice(1) : source)).run();
  if (parsed.size >= 4096) parsed.clear();
  parsed.set(source, node);
  return node;
}

/** Evaluates a parsed expression. Throws on unknown names and non-finite results. */
export function evaluateNode(node: Node, scope: Scope): number {
  switch (node.kind) {
    case "number":
      if (node.unit === "u") return node.value * (scope.unit ?? 1);
      if (node.unit === "deg") return (node.value * Math.PI) / 180;
      return node.value;
    case "name": {
      if (node.name === "pi") return Math.PI;
      const value = scope[node.name];
      if (value === undefined) throw new ExpressionError(`Unknown name "${node.name}"`, node.at);
      return value;
    }
    case "negate":
      return -evaluateNode(node.operand, scope);
    case "binary": {
      const left = evaluateNode(node.left, scope);
      const right = evaluateNode(node.right, scope);
      if (node.operator === "+") return left + right;
      if (node.operator === "-") return left - right;
      if (node.operator === "*") return left * right;
      return left / right;
    }
    case "call":
      return FUNCTIONS[node.name]!.apply(
        node.args.map((arg) => evaluateNode(arg, scope)),
        scope,
      );
  }
}

/** Parses and evaluates a value or expression string. */
export function evaluateExpression(source: string, scope: Scope): number {
  const value = evaluateNode(parseExpression(source), scope);
  if (!Number.isFinite(value)) throw new ExpressionError(`"${source}" is not a finite number`, 0);
  return value;
}
