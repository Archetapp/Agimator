import Foundation
import QuartzCore

/// Plays a timeline on `CALayer`s. Each target's values are baked at
/// `bakeRate` samples a second into keyframe animations, so the motion runs
/// on the render server with the spec's exact math, springs included.
/// Transforms are additive (`rest · T · Rz · Ry · Rx · S`), opacity
/// multiplies the layer's own, and the other properties replace.
@MainActor
public final class BBALayerDriver {
  /// Prefix of every animation key the driver adds.
  public static let keyPrefix = "bba."
  static let transformProps: Set<String> = [
    "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "rotateX", "rotateY",
    "anchorX", "anchorY",
  ]
  static let scalarKeyPaths: [String: String] = [
    "cornerRadius": "cornerRadius", "borderWidth": "borderWidth", "shadowOpacity": "shadowOpacity",
    "shadowRadius": "shadowRadius", "zIndex": "zPosition",
  ]
  static let colorKeyPaths: [String: String] = [
    "backgroundColor": "backgroundColor", "borderColor": "borderColor",
    "shadowColor": "shadowColor",
  ]

  public let layers: [String: CALayer]
  public var bakeRate: Double = 120

  /// Where scene nodes and particles are drawn.
  public let scene: CALayer?
  private var sceneNodes: [String: CALayer] = [:]
  private var particleLayers: [CALayer] = []

  public init(layers: [String: CALayer], scene: CALayer? = nil) {
    self.layers = layers
    self.scene = scene
  }

  private var allLayers: [String: CALayer] { layers.merging(sceneNodes) { host, _ in host } }

  /// Adds the timeline's animations, starting at `beginTime` in media time.
  public func install(_ timeline: BBATimeline, beginTime: CFTimeInterval) {
    buildScene(timeline)
    installParticles(timeline, beginTime: beginTime)
    installStrokes(timeline, beginTime: beginTime, final: false)
    guard timeline.duration > 0 else {
      installFinal(timeline)
      return
    }
    let seconds = timeline.duration / timeline.fps
    let count = max(Int((seconds * bakeRate).rounded(.up)), 1)
    let frames = (0...count).map { Double($0) / Double(count) * timeline.duration }
    let keyTimes = (0...count).map { NSNumber(value: Double($0) / Double(count)) }
    let samples = frames.map { timeline.sample(atFrame: $0) }
    for (name, layer) in allLayers {
      let props = Set(timeline.tracks.filter { $0.target == name }.map(\.prop))
      guard !props.isEmpty else { continue }
      let values = samples.map { $0[name] ?? [:] }
      for (keyPath, key, animationValues, additive, discrete) in channels(
        props: props, values: values, layer: layer)
      {
        let animation = CAKeyframeAnimation(keyPath: keyPath)
        animation.values = discrete ? Array(animationValues.dropLast()) : animationValues
        animation.keyTimes = keyTimes
        animation.calculationMode = discrete ? .discrete : .linear
        animation.isAdditive = additive
        animation.duration = seconds
        animation.beginTime = layer.convertTime(beginTime, from: nil)
        animation.fillMode = .both
        animation.isRemovedOnCompletion = false
        layer.add(animation, forKey: Self.keyPrefix + key)
      }
    }
  }

  /// Holds every target at the timeline's last frame, as Reduce Motion's `skipToEnd` does.
  public func installFinal(_ timeline: BBATimeline) {
    buildScene(timeline)
    installStrokes(timeline, beginTime: 0, final: true)
    let last = timeline.sample(atFrame: timeline.duration)
    for (name, layer) in allLayers {
      let props = Set(timeline.tracks.filter { $0.target == name }.map(\.prop))
      guard !props.isEmpty else { continue }
      for (keyPath, key, animationValues, additive, _) in channels(
        props: props, values: [last[name] ?? [:]], layer: layer)
      {
        let animation = CABasicAnimation(keyPath: keyPath)
        animation.fromValue = animationValues[0]
        animation.toValue = animationValues[0]
        animation.isAdditive = additive
        animation.duration = 1
        animation.fillMode = .both
        animation.isRemovedOnCompletion = false
        layer.add(animation, forKey: Self.keyPrefix + key)
      }
    }
  }

  /// Takes the particle layers out of the scene, once their lives are over.
  public func removeParticles() {
    particleLayers.forEach { $0.removeFromSuperlayer() }
    particleLayers = []
  }

  /// Takes every scene layer out of the scene.
  public func removeScene() {
    removeParticles()
    sceneNodes.values.forEach { $0.removeFromSuperlayer() }
    sceneNodes = [:]
  }

  private func buildScene(_ timeline: BBATimeline) {
    guard let scene, sceneNodes.isEmpty, particleLayers.isEmpty else { return }
    for node in timeline.nodes {
      let layer = Self.shapeLayer(node.shape)
      layer.position = CGPoint(x: node.x, y: node.y)
      layer.name = node.name
      scene.addSublayer(layer)
      sceneNodes[node.name] = layer
    }
    for particle in timeline.particles {
      let layer = Self.shapeLayer(particle.shape)
      layer.position = .zero
      layer.opacity = 0
      layer.name = "\(particle.emitter):\(particle.index)"
      scene.addSublayer(layer)
      particleLayers.append(layer)
    }
  }

  private static func shapeLayer(_ shape: BBAShape) -> CALayer {
    let bounds = CGRect(x: 0, y: 0, width: shape.width, height: shape.height)
    let color = CGColor(srgbRed: shape.fill[0], green: shape.fill[1], blue: shape.fill[2], alpha: shape.fill[3])
    let layer: CALayer
    if shape.isStrokes {
      let strokes = CAShapeLayer()
      strokes.fillColor = color
      strokes.fillRule = .nonZero
      strokes.strokeColor = nil
      layer = strokes
    } else if shape.isEllipse {
      let ellipse = CAShapeLayer()
      ellipse.path = CGPath(ellipseIn: bounds, transform: nil)
      ellipse.fillColor = color
      layer = ellipse
    } else {
      layer = CALayer()
      layer.backgroundColor = color
      layer.cornerRadius = shape.cornerRadius
    }
    layer.bounds = bounds
    layer.allowsEdgeAntialiasing = true
    return layer
  }

  /// Each particle's whole life across the timeline, baked at 60 samples a
  /// second; invisible outside its life.
  private func installParticles(_ timeline: BBATimeline, beginTime: CFTimeInterval) {
    guard !particleLayers.isEmpty, timeline.duration > 0 else { return }
    let seconds = timeline.duration / timeline.fps
    let count = max(Int((seconds * 60).rounded(.up)), 1)
    let keyTimes = (0...count).map { NSNumber(value: Double($0) / Double(count)) }
    for (particle, layer) in zip(timeline.particles, particleLayers) {
      let first = (try? particle.values(atSeconds: particle.start)) ?? nil ?? [:]
      var last = first
      var transforms: [NSValue] = []
      var opacities: [NSNumber] = []
      var depths: [NSNumber] = []
      for step in 0...count {
        let at = Double(step) / Double(count) * seconds
        let values = (try? particle.values(atSeconds: at)) ?? nil
        if let values { last = values }
        let shown = values ?? (at < particle.start ? first : last)
        transforms.append(NSValue(caTransform3D: Self.particleTransform(shown)))
        opacities.append(NSNumber(value: values.map { $0["opacity"] ?? 1 } ?? 0))
        depths.append(NSNumber(value: (shown["zIndex"] ?? 0).rounded()))
      }
      for (keyPath, values, discrete) in [("transform", transforms as [Any], false), ("opacity", opacities, false), ("zPosition", depths, true)] {
        let animation = CAKeyframeAnimation(keyPath: keyPath)
        animation.values = discrete ? Array(values.dropLast()) : values
        animation.keyTimes = keyTimes
        animation.calculationMode = discrete ? .discrete : .linear
        animation.duration = seconds
        animation.beginTime = layer.convertTime(beginTime, from: nil)
        animation.fillMode = .both
        animation.isRemovedOnCompletion = false
        layer.add(animation, forKey: Self.keyPrefix + keyPath)
      }
    }
  }

  private static func particleTransform(_ values: [String: Double]) -> CATransform3D {
    let scale = values["scale"] ?? 1
    var matrix = CATransform3DMakeScale(scale * (values["scaleX"] ?? 1), scale * (values["scaleY"] ?? 1), 1)
    matrix = CATransform3DConcat(matrix, CATransform3DMakeRotation(values["rotate"] ?? 0, 0, 0, 1))
    return CATransform3DConcat(matrix, CATransform3DMakeTranslation(values["translateX"] ?? 0, values["translateY"] ?? 0, 0))
  }

  /// Removes every animation this driver added, putting the layers back at rest.
  public func remove() {
    for layer in allLayers.values {
      for key in layer.animationKeys() ?? [] where key.hasPrefix(Self.keyPrefix) {
        layer.removeAnimation(forKey: key)
      }
    }
  }

  private typealias Channel = (
    keyPath: String, key: String, values: [Any], additive: Bool, discrete: Bool
  )

  /// A strokes node's drawings as a discrete `path` animation straight from
  /// its keys: each drawing held from its key until the next.
  private func installStrokes(_ timeline: BBATimeline, beginTime: CFTimeInterval, final: Bool) {
    for node in timeline.nodes where node.shape.isStrokes {
      guard let layer = sceneNodes[node.name] as? CAShapeLayer,
        let track = timeline.tracks.first(where: { $0.target == node.name && $0.prop == "strokes" })
      else { continue }
      func cgPath(_ value: BBAValue) -> CGPath {
        guard case .strokes(let strokes) = value else { return CGMutablePath() }
        return BBAStrokes.path(strokes, width: node.shape.width, height: node.shape.height, widthScale: node.shape.widthScale)
      }
      let animation = CAKeyframeAnimation(keyPath: "path")
      if final || timeline.duration <= 0 {
        animation.values = [cgPath(track.value(atFrame: timeline.duration, fps: timeline.fps))]
        animation.duration = 1
      } else {
        let (paths, times) = Self.discreteKeys(track.keys.map { ($0.frame / timeline.duration, cgPath($0.value)) })
        animation.values = paths
        animation.keyTimes = times
        animation.calculationMode = .discrete
        animation.duration = timeline.duration / timeline.fps
        animation.beginTime = layer.convertTime(beginTime, from: nil)
      }
      animation.fillMode = .both
      animation.isRemovedOnCompletion = false
      layer.add(animation, forKey: Self.keyPrefix + "strokes")
    }
  }

  /// Values and key times for a discrete keyframe animation, which Core
  /// Animation needs as one more key time than values, from 0 to 1: each
  /// value holds from its time to the next, the last one to the end. A key
  /// after 0 is preceded by the first value, as values before the first key
  /// hold it.
  public nonisolated static func discreteKeys(_ keys: [(time: Double, value: Any)]) -> (values: [Any], keyTimes: [NSNumber]) {
    guard let first = keys.first else { return ([], []) }
    var values: [Any] = []
    var times: [Double] = []
    if first.time > 0 {
      values.append(first.value)
      times.append(0)
    }
    for key in keys {
      let time = min(max(key.time, 0), 1)
      if let last = times.last, time <= last, !values.isEmpty {
        values[values.count - 1] = key.value
        continue
      }
      values.append(key.value)
      times.append(time)
    }
    if times.last == 1, values.count > 1 {
      values.removeLast()
      times.removeLast()
    }
    times.append(1)
    return (values, times.map { NSNumber(value: $0) })
  }

  private func channels(props: Set<String>, values: [[String: BBAValue]], layer: CALayer)
    -> [Channel]
  {
    var channels: [Channel] = []
    if !props.isDisjoint(with: Self.transformProps) {
      let transforms = values.map { NSValue(caTransform3D: Self.transform($0, layer: layer)) }
      channels.append(("transform", "transform", transforms, true, false))
    }
    if props.contains("opacity") {
      let rest = Double(layer.opacity)
      channels.append(
        (
          "opacity", "opacity", values.map { NSNumber(value: rest * ($0["opacity"]?.scalar ?? 1)) },
          false, false
        ))
    }
    for (prop, keyPath) in Self.scalarKeyPaths.sorted(by: { $0.key < $1.key })
    where props.contains(prop) {
      let numbers = values.map { NSNumber(value: $0[prop]?.scalar ?? 0) }
      channels.append((keyPath, prop, numbers, false, prop == "zIndex"))
    }
    for (prop, keyPath) in Self.colorKeyPaths.sorted(by: { $0.key < $1.key })
    where props.contains(prop) {
      let colors: [Any] = values.map { value in
        let parts = value[prop]?.components ?? [0, 0, 0, 0]
        return CGColor(srgbRed: parts[0], green: parts[1], blue: parts[2], alpha: parts[3])
      }
      channels.append((keyPath, prop, colors, false, false))
    }
    return channels
  }

  /// The animated part of a target's transform: `T · Rz · Ry · Rx · S`,
  /// about the anchor given by `anchorX`/`anchorY` when present.
  public nonisolated static func transform(_ values: [String: BBAValue], layer: CALayer?) -> CATransform3D {
    func number(_ prop: String, _ fallback: Double) -> CGFloat {
      CGFloat(values[prop]?.scalar ?? fallback)
    }
    let scale = number("scale", 1)
    var matrix = CATransform3DMakeScale(scale * number("scaleX", 1), scale * number("scaleY", 1), 1)
    matrix = CATransform3DConcat(matrix, CATransform3DMakeRotation(number("rotateX", 0), 1, 0, 0))
    matrix = CATransform3DConcat(matrix, CATransform3DMakeRotation(number("rotateY", 0), 0, 1, 0))
    matrix = CATransform3DConcat(matrix, CATransform3DMakeRotation(number("rotate", 0), 0, 0, 1))
    matrix = CATransform3DConcat(
      matrix, CATransform3DMakeTranslation(number("translateX", 0), number("translateY", 0), 0))
    guard let layer, values["anchorX"] != nil || values["anchorY"] != nil else { return matrix }
    let dx = (number("anchorX", 0.5) - layer.anchorPoint.x) * layer.bounds.width
    let dy = (number("anchorY", 0.5) - layer.anchorPoint.y) * layer.bounds.height
    let toAnchor = CATransform3DMakeTranslation(-dx, -dy, 0)
    let back = CATransform3DMakeTranslation(dx, dy, 0)
    return CATransform3DConcat(CATransform3DConcat(toAnchor, matrix), back)
  }
}
