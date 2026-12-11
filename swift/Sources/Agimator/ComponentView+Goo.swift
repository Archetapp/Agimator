#if canImport(UIKit)
  import UIKit

  // MARK: - Liquid goo (spec §3.10)

  extension BBAComponentView {
    /// A container's childless rect and ellipse children, which it blends when its `blendRadius` is above 0.
    func gooChildren(_ container: String) -> [BBAComponent.Part] {
      component.parts.filter { $0.parent == container && $0.kind.isSolid && $0.children.isEmpty }
    }

    /// One shape layer per group or rect that has children it could blend, just above its own face and under its children.
    func buildGooLayers() {
      for part in component.parts where part.kind == .group || part.kind == .rect {
        guard !gooChildren(part.name).isEmpty, let view = partViews[part.name] else { continue }
        let layer = CAShapeLayer()
        layer.fillRule = .evenOdd
        layer.strokeColor = nil
        layer.fillColor = nil
        if let solid = solids[part.name] {
          view.layer.insertSublayer(layer, above: solid.strokeWrap)
        } else {
          view.layer.insertSublayer(layer, at: 0)
        }
        gooLayers[part.name] = layer
      }
    }

    /// Layer values for every goo container in `looks`: its silhouette, traced from its blended children's frames and looks
    /// (filled with the first one's fill), and `hidden` on those children's own layers while it blends them.
    func gooValues(_ looks: [String: BBALook]) -> [(layer: CALayer, values: [String: Any])] {
      var out: [(layer: CALayer, values: [String: Any])] = []
      let clear = CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0)
      for part in component.parts {
        guard let layer = gooLayers[part.name], let container = partViews[part.name] else { continue }
        let look = looks[part.name] ?? shown[part.name] ?? [:]
        let radius = look["blendRadius"]?.number ?? 0
        let active = radius > 0
        var shapes: [BBAGoo.Shape] = []
        var fill: CGColor?
        for child in gooChildren(part.name) {
          let hidden = NSNumber(value: active)
          if let view = partViews[child.name] { out.append((view.layer, ["hidden": hidden])) }
          if let side = solids[child.name]?.side { out.append((side, ["hidden": hidden])) }
          guard active, let childLook = looks[child.name] ?? shown[child.name],
            let frame = appliedFrames[child.name], frame.width > 0, frame.height > 0,
            (childLook["opacity"]?.number ?? 1) > 0
          else { continue }
          shapes.append(
            BBAGoo.shape(
              oval: child.kind == .ellipse, frame: [frame.x, frame.y, frame.width, frame.height], look: childLook))
          if fill == nil { fill = Self.cgColor(childLook["fill"]) }
        }
        let bounds = container.layer.bounds
        out.append(
          (
            layer,
            [
              "bounds": NSValue(cgRect: CGRect(origin: .zero, size: bounds.size)),
              "position": NSValue(cgPoint: CGPoint(x: bounds.midX, y: bounds.midY)),
              "path": active ? gooPath(part.name, shapes, radius) : CGMutablePath(),
              "fillColor": (active ? fill : nil) ?? clear,
            ]
          ))
      }
      return out
    }

    /// The traced silhouette, reused while its inputs stay the same.
    private func gooPath(_ name: String, _ shapes: [BBAGoo.Shape], _ radius: Double) -> CGPath {
      var key = [radius]
      for shape in shapes {
        key += [shape.oval ? 1 : 0] + shape.frame
        key += [shape.cornerRadius, shape.translateX, shape.translateY, shape.rotate, shape.scaleX, shape.scaleY, shape.anchorX, shape.anchorY]
      }
      if let cached = gooTraces[name], cached.key == key { return cached.path }
      let path = BBAGoo.cgPath(BBAGoo.contours(shapes, blendRadius: radius))
      gooTraces[name] = (key, path)
      return path
    }

    /// Parts whose looks a goo silhouette reads: every goo container and the children it blends.
    var gooInputs: Set<String> {
      Set(gooLayers.keys).union(gooLayers.keys.flatMap { gooChildren($0).map(\.name) })
    }

    /// Keyframes for goo silhouettes and their children's visibility along `samples` (each merged over the shown looks,
    /// since a transition samples only the parts that change).
    func gooKeyframes(_ samples: [[String: BBALook]], parts: Set<String>?) -> [BBABakedKeyframes] {
      guard !gooLayers.isEmpty, !samples.isEmpty else { return [] }
      if let parts, parts.isDisjoint(with: gooInputs) { return [] }
      let series = samples.map { sample in gooValues(shown.merging(sample) { _, new in new }) }
      guard let first = series.first else { return [] }
      var baked: [BBABakedKeyframes] = []
      for (index, entry) in first.enumerated() {
        for keyPath in entry.values.keys {
          let values = series.map { ($0[index].values[keyPath] ?? NSNull()) as AnyObject }
          let start = values[0]
          guard values.contains(where: { $0 !== start && !CFEqual($0, start) }) else { continue }
          baked.append(BBABakedKeyframes(layer: entry.layer, keyPath: keyPath, values: values))
        }
      }
      return baked
    }
  }
#endif
