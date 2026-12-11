#if canImport(UIKit)
  import UIKit

  // MARK: - Keyframes

  extension BBAComponentView {
    /// Adds keyframes for every layer value that changes across `samples`, evenly spaced over
    /// `duration`, starting at host time `begin` (so the runtime's clock and the render server
    /// agree however long baking takes). `parts` limits it to the parts that can change.
    /// Returns the first animation added, as layer and key.
    @discardableResult
    func addKeyframes(
      _ samples: [[String: BBALook]], duration: Double, prefix: String, repeats: Bool = false,
      begin: CFTimeInterval?, parts: Set<String>? = nil, moving: Set<String> = []
    ) -> (layer: CALayer, key: String)? {
      addKeyframes(
        bakeKeyframes(samples, parts: parts, moving: moving), duration: duration, prefix: prefix,
        repeats: repeats,
        begin: begin)
    }

    /// Every layer value that changes across `samples`, as the values its keyframes step through.
    /// The costly part of baking, so a held run keeps it and only adds the animations again.
    /// `moving` names parts known to change only in the fields that move them, such as a timeline's parts
    /// whose tracks all move, so their samples needn't be compared.
    func bakeKeyframes(
      _ samples: [[String: BBALook]], parts: Set<String>? = nil, moving: Set<String> = []
    ) -> [BBABakedKeyframes] {
      // Keyframes hold the looks as drawn: mirrored under RTL (spec §4.1).
      let samples = samples.map(drawn)
      var baked: [BBABakedKeyframes] = []
      for part in component.parts where parts?.contains(part.name) ?? true {
        let looks = samples.map { $0[part.name] ?? [:] }
        if moving.contains(part.name) || Self.onlyMoves(looks) {
          baked += movedKeyframes(part, looks)
          continue
        }
        let series = repeatingValues(part, looks)
        guard let first = series.first else { continue }
        for (index, entry) in first.enumerated() {
          for keyPath in entry.values.keys {
            let values = series.map { ($0[index].values[keyPath] ?? NSNull()) as AnyObject }
            let start = values[0]
            guard values.contains(where: { $0 !== start && !CFEqual($0, start) }) else { continue }
            baked.append(BBABakedKeyframes(layer: entry.layer, keyPath: keyPath, values: values))
          }
        }
      }
      return baked + gooKeyframes(samples, parts: parts)
    }

    /// Adds linear keyframe animations for baked values over `duration` from host time `begin`.
    @discardableResult
    func addKeyframes(
      _ baked: [BBABakedKeyframes], duration: Double, prefix: String, repeats: Bool,
      begin: CFTimeInterval?
    ) -> (layer: CALayer, key: String)? {
      for entry in baked {
        let animation = CAKeyframeAnimation(keyPath: entry.keyPath)
        animation.values = entry.values
        animation.duration = duration
        animation.calculationMode = .linear
        if repeats { animation.repeatCount = .infinity }
        if let begin { animation.beginTime = entry.layer.convertTime(begin, from: nil) }
        animation.fillMode = .both
        if prefix == Self.timelineKeyPrefix { animation.isRemovedOnCompletion = false }
        entry.layer.add(animation, forKey: "\(prefix)\(entry.keyPath)")
      }
      return baked.first.map { ($0.layer, "\(prefix)\($0.keyPath)") }
    }

    /// Fields that only move a part: changing them changes its layers' transforms and opacity, nothing else.
    static let moveFields: Set<String> = [
      "translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "opacity",
    ]

    /// True when the looks differ only in fields that move the part.
    static func onlyMoves(_ looks: [BBALook]) -> Bool {
      guard let first = looks.first else { return true }
      let shape = first.filter { !moveFields.contains($0.key) }
      for look in looks.dropFirst() {
        for (key, value) in look where !moveFields.contains(key) && shape[key] != value {
          return false
        }
        for key in shape.keys where look[key] == nil { return false }
      }
      return true
    }

    /// A part's layer values along `looks`, worked out once for each run of equal looks
    /// (a held key or a part waiting for its cue repeats its look for many samples).
    func repeatingValues(_ part: BBAComponent.Part, _ looks: [BBALook]) -> [[(
      layer: CALayer, values: [String: Any]
    )]] {
      var previous: (look: BBALook, values: [(layer: CALayer, values: [String: Any])])?
      return looks.map { look in
        if let previous, previous.look == look { return previous.values }
        let values = layerValues(part, look)
        previous = (look, values)
        return values
      }
    }

    /// Keyframes for a part along `looks` that only move it: its layers keep the first look's values,
    /// and only its transform and opacity (and its solid side's) are worked out per sample.
    func movedKeyframes(_ part: BBAComponent.Part, _ looks: [BBALook]) -> [BBABakedKeyframes] {
      guard let first = looks.first else { return [] }
      let base = layerValues(part, first)
      guard let face = base.first else { return [] }
      let solid = solids[part.name] != nil
      let tilt =
        solid
        ? Self.tiltMatrix(Self.solid(first, bounds: face.layer.bounds, oval: part.kind == .ellipse))
        : CATransform3DIdentity
      let facing =
        (face.values["opacity"] as? NSNumber)?.doubleValue != 0
        || (first["opacity"]?.number ?? 1) == 0
      let transforms = looks.map { Self.transform($0) }
      let opacities = looks.map { min(max($0["opacity"]?.number ?? 1, 0), 1) }
      let moves = transforms.contains { !CATransform3DEqualToTransform($0, transforms[0]) }
      let fades = opacities.contains { $0 != opacities[0] }
      var baked: [BBABakedKeyframes] = []
      if moves {
        let values = transforms.map {
          NSValue(caTransform3D: solid ? CATransform3DConcat(tilt, $0) : $0)
        }
        baked.append(BBABakedKeyframes(layer: face.layer, keyPath: "transform", values: values))
      }
      if fades && facing {
        baked.append(
          BBABakedKeyframes(
            layer: face.layer, keyPath: "opacity", values: opacities.map { NSNumber(value: $0) }))
      }
      if solid, base.count > 1 {
        if moves {
          baked.append(
            BBABakedKeyframes(
              layer: base[1].layer, keyPath: "transform",
              values: transforms.map { NSValue(caTransform3D: $0) }))
        }
        if fades {
          baked.append(
            BBABakedKeyframes(
              layer: base[1].layer, keyPath: "opacity",
              values: opacities.map { NSNumber(value: $0) }))
        }
      }
      return baked
    }

    /// Removes the keyframes added under `prefix` from every layer.
    func removeAnimations(prefix: String) {
      if animatedLayers == nil, !shown.isEmpty {
        animatedLayers =
          component.parts.flatMap { part in
            shown[part.name].map { layerValues(part, $0).map(\.layer) } ?? []
          } + gooLayers.values.map { $0 as CALayer }
      }
      for layer in animatedLayers ?? [] { layer.removeAnimations(forKeyPrefix: prefix) }
    }
  }

  /// One layer value's keyframes, baked from a run's samples.
  struct BBABakedKeyframes {
    let layer: CALayer
    let keyPath: String
    let values: [Any]
  }

  extension CALayer {
    func removeAnimations(forKeyPrefix prefix: String) {
      for key in animationKeys() ?? [] where key.hasPrefix(prefix) { removeAnimation(forKey: key) }
    }
  }
#endif
