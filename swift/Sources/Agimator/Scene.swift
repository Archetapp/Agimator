import Foundation

/// A shape as written: a rectangle (optionally rounded) or an ellipse.
public struct BBARawShape: Sendable, Equatable {
  public let type: String
  public let width: BBANumberOrString
  public let height: BBANumberOrString
  public let cornerRadius: BBANumberOrString?
  /// One token, or for emitter particles tokens used in turn.
  public let fills: [String]
}

/// Something the runtime draws in the host's scene container, as written.
public enum BBARawNode: Sendable, Equatable {
  case shape(BBARawShape, x: BBANumberOrString?, y: BBANumberOrString?)
  case emitter(BBARawEmitter)
  /// A box the runtime draws variable-width strokes into; `widthScale` multiplies every stroke's width.
  case strokes(BBARawShape, x: BBANumberOrString?, y: BBANumberOrString?, widthScale: BBANumberOrString?)
}

/// Particles as written. See `web/src/types.ts` `RawEmitterNode`.
public struct BBARawEmitter: Sendable, Equatable {
  public let count: BBANumberOrString
  public let seed: BBANumberOrString
  public let start: BBANumberOrString?
  public let life: BBANumberOrString
  /// `let` values in file order, so later ones can read earlier ones.
  public let lets: [(String, BBANumberOrString)]
  public let shape: BBARawShape
  /// Particle props in file order.
  public let props: [(String, BBANumberOrString)]

  public static func == (lhs: BBARawEmitter, rhs: BBARawEmitter) -> Bool {
    lhs.count == rhs.count && lhs.seed == rhs.seed && lhs.start == rhs.start && lhs.life == rhs.life
      && lhs.lets.map(\.0) == rhs.lets.map(\.0) && lhs.lets.map(\.1) == rhs.lets.map(\.1)
      && lhs.shape == rhs.shape
      && lhs.props.map(\.0) == rhs.props.map(\.0) && lhs.props.map(\.1) == rhs.props.map(\.1)
  }
}

/// A shape with its size and color resolved.
public struct BBAShape: Sendable, Equatable {
  public let isEllipse: Bool
  /// A strokes node's box, drawn by its `strokes` property rather than filled.
  public let isStrokes: Bool
  /// Strokes nodes only: multiplies every stroke's width.
  public let widthScale: Double
  public let width: Double
  public let height: Double
  public let cornerRadius: Double
  /// Straight-alpha sRGB, 0 to 1.
  public let fill: [Double]
}

/// A scene shape node, resolved.
public struct BBASceneNode: Sendable, Equatable {
  public let name: String
  public let x: Double
  public let y: Double
  public let shape: BBAShape
}

/// One emitter particle, resolved except for its age-dependent props.
public struct BBAParticle: Sendable, Equatable {
  public let emitter: String
  public let index: Int
  /// Seconds after the timeline starts.
  public let start: Double
  public let life: Double
  public let shape: BBAShape
  let scope: [String: Double]
  let props: [BBAParticleProp]

  /// The particle's props at `seconds` after the timeline starts, or nil
  /// while it is not alive (before `start`, after `start + life`).
  public func values(atSeconds seconds: Double) throws -> [String: Double]? {
    let age = seconds - start
    guard age >= 0, age <= life else { return nil }
    var scope = self.scope
    scope["t"] = age
    var values: [String: Double] = [:]
    for prop in props {
      let value = try BBAExpression.evaluate(prop.expression, scope: scope)
      guard value.isFinite else {
        throw BBAExpressionError(
          message: "\(emitter)[\(index)].\(prop.name) is not finite at t=\(age)", offset: 0)
      }
      values[prop.name] = value
    }
    return values
  }
}

struct BBAParticleProp: Sendable, Equatable {
  let name: String
  let expression: BBAExpressionNode
}

/// Properties an emitter's `props` may set on each particle.
public let bbaParticleProps: Set<String> = [
  "translateX", "translateY", "rotate", "scale", "scaleX", "scaleY", "opacity", "zIndex",
]

/// Resolves a document's scene for one set of params. Matches `web/src/scene.ts`.
struct BBASceneWork {
  var issues: [BBAIssue] = []
  let resolveColor: BBAColorResolver

  mutating func parse(_ raw: BBANumberOrString, _ path: String) -> BBAExpressionNode? {
    switch raw {
    case .number(let value): return .number(value, unit: "")
    case .string(let text):
      do {
        return try BBAExpression.parse(text)
      } catch let error as BBAExpressionError {
        issues.append(BBAIssue(path: path, message: "\"\(text)\": \(error.message)"))
      } catch {
        issues.append(BBAIssue(path: path, message: "\"\(text)\": \(error)"))
      }
      return nil
    }
  }

  mutating func number(
    _ raw: BBANumberOrString?, _ fallback: Double, _ scope: [String: Double], _ path: String
  ) -> Double {
    guard let raw, let node = parse(raw, path) else { return fallback }
    do {
      let value = try BBAExpression.evaluate(node, scope: scope)
      if value.isFinite { return value }
      issues.append(BBAIssue(path: path, message: "\"\(raw)\" is not a finite number"))
    } catch let error as BBAExpressionError {
      issues.append(BBAIssue(path: path, message: error.message))
    } catch {
      issues.append(BBAIssue(path: path, message: "\(error)"))
    }
    return fallback
  }

  mutating func shape(
    _ raw: BBARawShape, _ scope: [String: Double], _ path: String, index: Int = 0, widthScale: Double = 1
  ) -> BBAShape {
    var fill = [0.0, 0, 0, 0]
    if raw.fills.isEmpty {
      issues.append(BBAIssue(path: "\(path).fill", message: "Needs at least one fill"))
    } else {
      let token = raw.fills[index % raw.fills.count]
      if let ref = BBAColorRef.parsed(token) {
        fill = ref.resolve(resolveColor)
      } else {
        issues.append(
          BBAIssue(
            path: "\(path).fill",
            message: "Fills must be theme tokens like \"token:shared.text.primary\""))
      }
    }
    return BBAShape(
      isEllipse: raw.type == "ellipse",
      isStrokes: raw.type == "strokes",
      widthScale: widthScale,
      width: number(raw.width, 0, scope, "\(path).width"),
      height: number(raw.height, 0, scope, "\(path).height"),
      cornerRadius: raw.type == "strokes" ? 0 : number(raw.cornerRadius, 0, scope, "\(path).cornerRadius"),
      fill: fill)
  }

  mutating func prepare(_ doc: BBADocument, scope: [String: Double]) -> (
    nodes: [BBASceneNode], particles: [BBAParticle]
  ) {
    var nodes: [BBASceneNode] = []
    var particles: [BBAParticle] = []
    for name in doc.nodeOrder {
      guard let raw = doc.nodes[name] else { continue }
      let path = "nodes.\(name)"
      switch raw {
      case .shape(let shape, let x, let y):
        nodes.append(
          BBASceneNode(
            name: name, x: number(x, 0, scope, "\(path).x"), y: number(y, 0, scope, "\(path).y"),
            shape: self.shape(shape, scope, path)))
      case .emitter(let emitter):
        particles += prepare(emitter: emitter, name: name, scope: scope)
      case .strokes(let box, let x, let y, let widthScale):
        let scale = number(widthScale, 1, scope, "\(path).widthScale")
        nodes.append(
          BBASceneNode(
            name: name, x: number(x, 0, scope, "\(path).x"), y: number(y, 0, scope, "\(path).y"),
            shape: shape(box, scope, path, widthScale: scale)))
      }
    }
    return (nodes, particles)
  }

  private mutating func prepare(emitter: BBARawEmitter, name: String, scope: [String: Double])
    -> [BBAParticle]
  {
    let path = "nodes.\(name)"
    let count = max(0, Int(number(emitter.count, 0, scope, "\(path).count").rounded(.down)))
    let seed = number(emitter.seed, 0, scope, "\(path).seed")
    var props: [BBAParticleProp] = []
    for (prop, source) in emitter.props {
      guard bbaParticleProps.contains(prop) else {
        issues.append(
          BBAIssue(path: "\(path).props.\(prop)", message: "Particles can't animate \"\(prop)\""))
        continue
      }
      if let expression = parse(source, "\(path).props.\(prop)") {
        props.append(BBAParticleProp(name: prop, expression: expression))
      }
    }
    let issuesBefore = issues.count
    var particles: [BBAParticle] = []
    for index in 0..<count {
      var particleScope = scope
      particleScope["seed"] = seed
      particleScope["i"] = Double(index)
      for (letName, source) in emitter.lets {
        particleScope[letName] = number(source, 0, particleScope, "\(path).let.\(letName)")
      }
      let particle = BBAParticle(
        emitter: name, index: index,
        start: number(emitter.start, 0, particleScope, "\(path).start"),
        life: number(emitter.life, 0, particleScope, "\(path).life"),
        shape: shape(emitter.shape, particleScope, "\(path).shape", index: index),
        scope: particleScope, props: props)
      particles.append(particle)
      if index == 0 {
        do {
          _ = try particle.values(atSeconds: particle.start)
        } catch let error as BBAExpressionError {
          issues.append(BBAIssue(path: "\(path).props", message: error.message))
        } catch {
          issues.append(BBAIssue(path: "\(path).props", message: "\(error)"))
        }
      }
      if issues.count > issuesBefore { break }
    }
    return particles
  }
}
