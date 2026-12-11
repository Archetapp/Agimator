// Runs the portable GLSL subset of spec/shaders/*.glsl on the CPU, with an optional trace of every value it computes.
// The shading library is written in that subset so gen-shaders.ts can translate it to Metal; the same restriction
// makes it small enough to compile to JavaScript here, which gives tools (tools/bba/scene3d-probe.ts) and tests a
// reference evaluation of the exact source the GPUs run, rather than a hand-kept copy.
//
// Values: float → number, bool → boolean, vecN → number[], mat4 → { mat: number[16] } (column-major), struct →
// plain object, sampler2D → whatever the host passes (only the host's bbaTexLod reads it). Vectors are never
// mutated in place, so GLSL value semantics hold without copying; structs are copied on entry and assignment.

// MARK: - Tokens

type Tok = { k: "num" | "id" | "op"; v: string; line: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const ops = ["+=", "-=", "*=", "/=", "==", "!=", "<=", ">=", "&&", "||", "++", "--"];
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (src.startsWith("//", i)) {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (src.startsWith("/*", i)) {
      const end = src.indexOf("*/", i + 2);
      const chunk = src.slice(i, end < 0 ? src.length : end + 2);
      line += chunk.split("\n").length - 1;
      i += chunk.length;
      continue;
    }
    if (c === "#") throw new Error(`glsl-eval: preprocessor directives are not supported (line ${line})`);
    const num = /^(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?/.exec(src.slice(i, i + 40));
    if (num) {
      out.push({ k: "num", v: num[0], line });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_]\w*/.exec(src.slice(i, i + 80));
    if (id) {
      out.push({ k: "id", v: id[0], line });
      i += id[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (ops.includes(two)) {
      out.push({ k: "op", v: two, line });
      i += 2;
      continue;
    }
    out.push({ k: "op", v: c, line });
    i++;
  }
  return out;
}

// MARK: - Parser → JavaScript

const BUILTIN_TYPES = new Set(["void", "float", "int", "bool", "vec2", "vec3", "vec4", "mat3", "mat4", "sampler2D"]);
const VEC_SIZE: Record<string, number> = { vec2: 2, vec3: 3, vec4: 4 };
const BUILTIN_FNS = new Set([
  "abs", "max", "min", "clamp", "mix", "step", "smoothstep", "pow", "sqrt", "inversesqrt", "exp", "log", "fract",
  "floor", "ceil", "sign", "sin", "cos", "dot", "cross", "normalize", "length", "distance", "reflect", "refract",
]);

interface Ctx {
  structs: Map<string, Array<{ type: string; name: string }>>;
  functions: Set<string>;
  constants: Set<string>;
}

class Parser {
  private p = 0;
  constructor(
    private readonly t: Tok[],
    private readonly src: string,
    private readonly ctx: Ctx,
  ) {}

  private peek(o = 0): Tok | undefined {
    return this.t[this.p + o];
  }
  private next(): Tok {
    const tok = this.t[this.p++];
    if (!tok) throw new Error("glsl-eval: unexpected end of source");
    return tok;
  }
  private is(v: string, o = 0): boolean {
    return this.peek(o)?.v === v;
  }
  private eat(v: string): Tok {
    const tok = this.next();
    if (tok.v !== v) throw new Error(`glsl-eval: expected '${v}' but found '${tok.v}' (line ${tok.line})`);
    return tok;
  }
  private isType(o = 0): boolean {
    const tok = this.peek(o);
    return tok?.k === "id" && (BUILTIN_TYPES.has(tok.v) || this.ctx.structs.has(tok.v));
  }
  private sourceLine(line: number): string {
    return (this.src.split("\n")[line - 1] ?? "").trim();
  }

  /** Top level: struct, const and function declarations. Returns JavaScript that defines them on `$f` / `$c`. */
  program(): string {
    const out: string[] = [];
    while (this.peek()) {
      if (this.is("struct")) {
        this.next();
        const name = this.next().v;
        this.eat("{");
        const fields: Array<{ type: string; name: string }> = [];
        while (!this.is("}")) {
          const type = this.next().v;
          do {
            fields.push({ type, name: this.next().v });
          } while (this.is(",") && this.next());
          this.eat(";");
        }
        this.eat("}");
        this.eat(";");
        this.ctx.structs.set(name, fields);
        continue;
      }
      if (this.is("const")) {
        this.next();
        this.next(); // type
        const name = this.next().v;
        this.eat("=");
        const value = this.expr();
        this.eat(";");
        this.ctx.constants.add(name);
        out.push(`let ${name} = Object.hasOwn($o, ${JSON.stringify(name)}) ? $o.${name} : ${value}; $c.${name} = ${name};`);
        continue;
      }
      if (this.is("precision") || this.is("uniform") || this.is("in") || this.is("out")) {
        const tok = this.next();
        throw new Error(`glsl-eval: '${tok.v}' declarations belong in entry points, not the library (line ${tok.line})`);
      }
      // function
      this.next(); // return type
      const nameTok = this.next();
      const name = nameTok.v;
      this.eat("(");
      const params: Array<{ type: string; name: string }> = [];
      while (!this.is(")")) {
        if (this.is("const")) this.next();
        const type = this.next().v;
        params.push({ type, name: this.next().v });
        if (this.is(",")) this.next();
      }
      this.eat(")");
      if (this.is(";")) {
        this.next(); // prototype
        continue;
      }
      this.ctx.functions.add(name);
      const copies = params
        .filter((p) => this.ctx.structs.has(p.type))
        .map((p) => `${p.name} = $copy(${p.name});`)
        .join(" ");
      const traceParams = params.map((p) => `$t(${JSON.stringify(p.name)}, ${p.name}, "param");`).join(" ");
      const body = this.block();
      out.push(
        `$f.${name} = function (${params.map((p) => p.name).join(", ")}) { $enter(${JSON.stringify(name)}); ${copies} ${traceParams}\n` +
          `try { ${body} } finally { $leave(); } };`,
      );
    }
    return out.join("\n");
  }

  private block(): string {
    this.eat("{");
    const out: string[] = [];
    while (!this.is("}")) out.push(this.statement());
    this.eat("}");
    return out.join("\n");
  }

  private statement(): string {
    if (this.is("{")) return `{ ${this.block()} }`;
    if (this.is("if")) {
      this.next();
      this.eat("(");
      const cond = this.expr();
      this.eat(")");
      const then = this.statement();
      if (this.is("else")) {
        this.next();
        return `if (${cond}) { ${then} } else { ${this.statement()} }`;
      }
      return `if (${cond}) { ${then} }`;
    }
    if (this.is("for")) {
      this.next();
      this.eat("(");
      const init = this.statement();
      const cond = this.expr();
      this.eat(";");
      const step = this.expr();
      this.eat(")");
      return `{ ${init} for (; ${cond}; ${step}) { ${this.statement()} } }`;
    }
    if (this.is("return")) {
      const tok = this.next();
      if (this.is(";")) {
        this.next();
        return "return;";
      }
      const value = this.expr();
      this.eat(";");
      return `{ const $r = ${value}; $t("return", $r, "return", ${tok.line}); return $r; }`;
    }
    if (this.is("const") && this.isType(1)) this.next();
    if (this.isType() && this.peek(1)?.k === "id") {
      const type = this.next().v;
      const decls: string[] = [];
      do {
        const nameTok = this.next();
        const name = nameTok.v;
        let init: string;
        if (this.is("=")) {
          this.next();
          init = this.expr();
          if (this.ctx.structs.has(type)) init = `$copy(${init})`;
        } else {
          init = this.zero(type);
        }
        decls.push(`let ${name} = ${init}; $t(${JSON.stringify(name)}, ${name}, "let", ${nameTok.line});`);
      } while (this.is(",") && this.next());
      this.eat(";");
      return decls.join(" ");
    }
    const line = this.peek()!.line;
    const e = this.assignment(line);
    this.eat(";");
    return e;
  }

  private zero(type: string): string {
    if (VEC_SIZE[type]) return `[${new Array(VEC_SIZE[type]).fill(0).join(", ")}]`;
    if (type === "float" || type === "int") return "0";
    if (type === "bool") return "false";
    if (this.ctx.structs.has(type)) return "{}";
    return "undefined";
  }

  /** An expression statement: plain or compound assignment (traced), or a call. */
  private assignment(line: number): string {
    const start = this.p;
    const target = this.postfix();
    const op = this.peek()?.v;
    if (op === "=" || op === "+=" || op === "-=" || op === "*=" || op === "/=") {
      this.next();
      const value = this.expr();
      const label = JSON.stringify(this.sourceLine(line));
      const path = this.lvalue(start);
      const binop = { "+=": "$add", "-=": "$sub", "*=": "$mul", "/=": "$div" }[op as "+="];
      const rhs = binop ? `${binop}(${target}, ${value})` : value;
      const name = JSON.stringify(path.display);
      if (op === "+=") {
        return `{ const $d = ${value}; ${path.assign(`$add(${target}, $d)`)}; $t(${name}, ${target}, "acc", ${line}, $d, ${label}); }`;
      }
      return `{ ${path.assign(rhs)}; $t(${name}, ${target}, "set", ${line}, undefined, ${label}); }`;
    }
    if (op === "++" || op === "--") {
      this.next();
      const path = this.lvalue(start);
      return `${path.assign(`${target} ${op === "++" ? "+" : "-"} 1`)};`;
    }
    return `${target};`;
  }

  /** Re-reads tokens from `start` as an assignment target: name, name.field or name.swizzle (one level). */
  private lvalue(start: number): { display: string; assign: (value: string) => string } {
    const toks: string[] = [];
    for (let i = start; i < this.t.length && !["=", "+=", "-=", "*=", "/=", "++", "--"].includes(this.t[i]!.v); i++) {
      toks.push(this.t[i]!.v);
    }
    const display = toks.join("");
    if (toks.length === 1) return { display, assign: (v) => `${toks[0]} = ${v}` };
    if (toks.length === 3 && toks[1] === ".") {
      const [obj, , member] = toks as [string, string, string];
      return { display, assign: (v) => `${obj} = $setMember(${obj}, ${JSON.stringify(member)}, ${v})` };
    }
    if (toks.length === 5 && toks[1] === "." && toks[3] === ".") {
      const [obj, , f, , member] = toks as [string, string, string, string, string];
      return {
        display,
        assign: (v) => `${obj} = $setMember(${obj}, ${JSON.stringify(f)}, $setMember(${obj}.${f}, ${JSON.stringify(member)}, ${v}))`,
      };
    }
    throw new Error(`glsl-eval: unsupported assignment target '${display}'`);
  }

  expr(): string {
    const cond = this.binary(0);
    if (this.is("?")) {
      this.next();
      const a = this.expr();
      this.eat(":");
      const b = this.expr();
      return `(${cond} ? ${a} : ${b})`;
    }
    return cond;
  }

  private static readonly LEVELS: string[][] = [["||"], ["&&"], ["==", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/"]];

  private binary(level: number): string {
    if (level >= Parser.LEVELS.length) return this.unary();
    let left = this.binary(level + 1);
    while (Parser.LEVELS[level]!.includes(this.peek()?.v ?? "") && this.peek()?.k === "op") {
      const op = this.next().v;
      const right = this.binary(level + 1);
      const fn = { "+": "$add", "-": "$sub", "*": "$mul", "/": "$div" }[op];
      left = fn ? `${fn}(${left}, ${right})` : `(${left} ${op === "==" ? "===" : op === "!=" ? "!==" : op} ${right})`;
    }
    return left;
  }

  private unary(): string {
    if (this.is("-")) {
      this.next();
      return `$neg(${this.unary()})`;
    }
    if (this.is("+")) {
      this.next();
      return this.unary();
    }
    if (this.is("!")) {
      this.next();
      return `(!${this.unary()})`;
    }
    return this.postfix();
  }

  private postfix(): string {
    let e = this.primary();
    for (;;) {
      if (this.is(".")) {
        this.next();
        e = `$get(${e}, ${JSON.stringify(this.next().v)})`;
      } else if (this.is("[")) {
        this.next();
        const index = this.expr();
        this.eat("]");
        e = `$index(${e}, ${index})`;
      } else {
        return e;
      }
    }
  }

  private primary(): string {
    const tok = this.next();
    if (tok.k === "num") return String(Number(tok.v));
    if (tok.v === "(") {
      const e = this.expr();
      this.eat(")");
      return `(${e})`;
    }
    if (tok.v === "true" || tok.v === "false") return tok.v;
    if (tok.k !== "id") throw new Error(`glsl-eval: unexpected '${tok.v}' (line ${tok.line})`);
    if (this.is("(")) {
      this.next();
      const args: string[] = [];
      while (!this.is(")")) {
        args.push(this.expr());
        if (this.is(",")) this.next();
      }
      this.eat(")");
      const name = tok.v;
      if (VEC_SIZE[name]) return `$vec(${VEC_SIZE[name]}, [${args.join(", ")}])`;
      if (name === "float" || name === "int") return `$float(${args[0]})`;
      if (name === "bool") return `Boolean(${args[0]})`;
      if (BUILTIN_FNS.has(name)) return `$b.${name}(${args.join(", ")})`;
      // A user function (maybe defined later in the source) or one the host provides.
      return `$call(${JSON.stringify(name)}, [${args.join(", ")}])`;
    }
    // A name: a local, a parameter or a library constant (all plain JavaScript bindings).
    return tok.v;
  }
}

// MARK: - Runtime

type Value = number | boolean | number[] | { mat: number[] } | Record<string, unknown>;

const isVec = (v: unknown): v is number[] => Array.isArray(v);
const isMat = (v: unknown): v is { mat: number[] } => typeof v === "object" && v !== null && "mat" in v && Array.isArray((v as { mat: unknown }).mat);

function cw(f: (...xs: number[]) => number, ...args: Array<number | number[]>): number | number[] {
  const n = args.reduce<number>((m, a) => (isVec(a) ? Math.max(m, a.length) : m), 0);
  if (n === 0) return f(...(args as number[]));
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = f(...args.map((a) => (isVec(a) ? a[i]! : a)));
  return out;
}

const SWIZZLE: Record<string, number> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3, s: 0, t: 1, p: 2, q: 3 };

function getMember(v: unknown, name: string): unknown {
  if (isVec(v) && /^[xyzwrgbastpq]{1,4}$/.test(name)) {
    if (name.length === 1) return v[SWIZZLE[name]!];
    return Array.from(name, (ch) => v[SWIZZLE[ch]!]!);
  }
  if (typeof v === "object" && v !== null && name in v) return (v as Record<string, unknown>)[name];
  throw new Error(`glsl-eval: no member '${name}' on ${JSON.stringify(v)?.slice(0, 80)}`);
}

function setMember(v: unknown, name: string, value: unknown): unknown {
  if (isVec(v)) {
    const out = v.slice();
    const vals = isVec(value) ? value : [value as number];
    Array.from(name).forEach((ch, i) => (out[SWIZZLE[ch]!] = vals[i]!));
    return out;
  }
  return { ...(v as object), [name]: value };
}

function arith(op: (a: number, b: number) => number, a: unknown, b: unknown, name: string): Value {
  if (isMat(a) && isVec(b)) {
    if (name !== "mul") throw new Error(`glsl-eval: unsupported matrix ${name}`);
    const n = b.length;
    const out = new Array<number>(n).fill(0);
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) out[row]! += a.mat[col * n + row]! * b[col]!;
    return out;
  }
  if (isMat(a) || isMat(b)) throw new Error(`glsl-eval: unsupported matrix ${name}`);
  return cw(op, a as number | number[], b as number | number[]);
}

const builtins = {
  abs: (a: number | number[]) => cw(Math.abs, a),
  max: (a: number | number[], b: number | number[]) => cw(Math.max, a, b),
  min: (a: number | number[], b: number | number[]) => cw(Math.min, a, b),
  clamp: (x: number | number[], lo: number | number[], hi: number | number[]) => cw((v, l, h) => Math.min(Math.max(v, l), h), x, lo, hi),
  mix: (a: number | number[], b: number | number[], t: number | number[]) => cw((x, y, k) => x * (1 - k) + y * k, a, b, t),
  step: (edge: number | number[], x: number | number[]) => cw((e, v) => (v < e ? 0 : 1), edge, x),
  smoothstep: (e0: number | number[], e1: number | number[], x: number | number[]) =>
    cw((a, b, v) => {
      const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
      return t * t * (3 - 2 * t);
    }, e0, e1, x),
  pow: (a: number | number[], b: number | number[]) => cw(Math.pow, a, b),
  sqrt: (a: number | number[]) => cw(Math.sqrt, a),
  inversesqrt: (a: number | number[]) => cw((v) => 1 / Math.sqrt(v), a),
  exp: (a: number | number[]) => cw(Math.exp, a),
  log: (a: number | number[]) => cw(Math.log, a),
  fract: (a: number | number[]) => cw((v) => v - Math.floor(v), a),
  floor: (a: number | number[]) => cw(Math.floor, a),
  ceil: (a: number | number[]) => cw(Math.ceil, a),
  sign: (a: number | number[]) => cw(Math.sign, a),
  sin: (a: number | number[]) => cw(Math.sin, a),
  cos: (a: number | number[]) => cw(Math.cos, a),
  dot: (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0),
  cross: (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!],
  length: (a: number[]) => Math.hypot(...a),
  distance: (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!)),
  normalize: (a: number[]) => {
    const l = Math.hypot(...a);
    return a.map((v) => v / l);
  },
  reflect: (I: number[], N: number[]) => {
    const d = builtins.dot(N, I);
    return I.map((v, i) => v - 2 * d * N[i]!);
  },
  refract: (I: number[], N: number[], eta: number) => {
    const d = builtins.dot(N, I);
    const k = 1 - eta * eta * (1 - d * d);
    if (k < 0) return I.map(() => 0);
    return I.map((v, i) => eta * v - (eta * d + Math.sqrt(k)) * N[i]!);
  },
};

// MARK: - Trace

/** One recorded value: a parameter, a declaration, an assignment or a return, in execution order. */
export interface GlslTraceEntry {
  name: string;
  kind: "param" | "let" | "set" | "acc" | "return";
  value: unknown;
  line?: number;
  /** For `x += e`: the value added. */
  delta?: unknown;
  /** The source line of an assignment. */
  source?: string;
}

/** One function call: its entries and the calls it made, in order. */
export interface GlslTraceFrame {
  fn: string;
  entries: GlslTraceEntry[];
  calls: GlslTraceFrame[];
  /** Interleaved order of entries and calls (index into entries, or -1 - index into calls). */
  order: number[];
}

export interface GlslLibrary {
  /** Calls a library function; with `trace`, returns the call tree too. */
  call(fn: string, args: unknown[], options?: { trace?: boolean }): { value: unknown; trace: GlslTraceFrame | null };
  /** The library's `const` values (after any overrides). */
  constants: Record<string, unknown>;
  structs: Map<string, Array<{ type: string; name: string }>>;
}

/**
 * Compiles one or more portable-GLSL sources (later sources may use earlier structs and functions). `externs`
 * supplies the functions each entry point defines, such as bbaTexLod. `constants` overrides `const` values by name.
 */
export function compileGlsl(
  sources: string[],
  externs: Record<string, (...args: never[]) => unknown> = {},
  constants: Record<string, number> = {},
): GlslLibrary {
  const ctx: Ctx = { structs: new Map(), functions: new Set(), constants: new Set() };
  const js = sources.map((src) => new Parser(tokenize(src), src, ctx).program()).join("\n");
  for (const name of Object.keys(constants)) {
    if (!ctx.constants.has(name)) throw new Error(`glsl-eval: no const named ${name}`);
  }

  let stack: GlslTraceFrame[] = [];
  let tracing = false;
  const $enter = (fn: string) => {
    if (!tracing) return;
    const frame: GlslTraceFrame = { fn, entries: [], calls: [], order: [] };
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.calls.push(frame);
      parent.order.push(-parent.calls.length);
    }
    stack.push(frame);
  };
  const $leave = () => {
    if (tracing && stack.length > 1) stack.pop();
  };
  const $t = (name: string, value: unknown, kind: GlslTraceEntry["kind"], line?: number, delta?: unknown, source?: string) => {
    if (!tracing) return;
    const frame = stack[stack.length - 1];
    if (!frame) return;
    frame.entries.push({ name, kind, value, line, delta, source });
    frame.order.push(frame.entries.length - 1);
  };

  const $f: Record<string, (...args: unknown[]) => unknown> = {};
  const $c: Record<string, unknown> = {};
  const runtime = {
    $f,
    $c,
    $o: constants,
    $b: builtins,
    $enter,
    $leave,
    $t,
    $copy: (v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? { ...v } : v),
    $vec: (n: number, args: unknown[]) => {
      const flat = args.flatMap((a) => (isVec(a) ? a : [a as number]));
      return flat.length === 1 ? new Array<number>(n).fill(flat[0]!) : flat.slice(0, n);
    },
    $float: (v: unknown) => Number(v),
    $add: (a: unknown, b: unknown) => arith((x, y) => x + y, a, b, "add"),
    $sub: (a: unknown, b: unknown) => arith((x, y) => x - y, a, b, "sub"),
    $mul: (a: unknown, b: unknown) => arith((x, y) => x * y, a, b, "mul"),
    $div: (a: unknown, b: unknown) => arith((x, y) => x / y, a, b, "div"),
    $neg: (a: unknown) => cw((x) => -x, a as number | number[]),
    $get: getMember,
    $setMember: setMember,
    $index: (v: unknown, i: number) => (v as unknown[])[i],
    $call: (name: string, args: unknown[]) => {
      const fn = $f[name] ?? (externs as Record<string, (...a: unknown[]) => unknown>)[name];
      if (!fn) throw new Error(`glsl-eval: no function named ${name}`);
      return fn(...args);
    },
  };
  const build = new Function(
    ...Object.keys(runtime),
    `"use strict";\n${js}`,
  );
  build(...Object.values(runtime));

  return {
    constants: $c,
    structs: ctx.structs,
    call(fn, args, options = {}) {
      const f = $f[fn];
      if (!f) throw new Error(`glsl-eval: no function named ${fn}`);
      tracing = Boolean(options.trace);
      const root: GlslTraceFrame = { fn: "<root>", entries: [], calls: [], order: [] };
      stack = [root];
      try {
        const value = f(...args);
        return { value, trace: tracing ? (root.calls[0] ?? null) : null };
      } finally {
        tracing = false;
        stack = [];
      }
    },
  };
}
