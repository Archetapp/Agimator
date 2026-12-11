#if canImport(UIKit)
  import UIKit

  /// A view drawn by its shape layer: ellipses and path parts.
  final class ShapeView: UIView {
    override class var layerClass: AnyClass { CAShapeLayer.self }
  }

  /// A solid's layers besides its face (spec §3.3 to §3.5). `side` sits just
  /// below the face in the parent, shares its box and 2D transform, and casts
  /// the whole solid's shadow; inside it the walls are lit along one gradient
  /// and the back covers them when the face turns away. `shade` sits on top of
  /// the face and its children and darkens or lightens them with the light.
  final class SolidLayers {
    let side = CAShapeLayer()
    let walls = CAGradientLayer()
    let wallMask = CAShapeLayer()
    let back = CAShapeLayer()
    let shade = CAShapeLayer()
    /// A `continuousPath` face's fill, drawn as its outline under its gradient, stroke and children (spec §3.7).
    let fill = CAShapeLayer()
    /// The stroke when it is an ellipse's or trimmed (spec §3.1), and its run on past 12 o'clock.
    let stroke = CAShapeLayer()
    let strokeWrap = CAShapeLayer()
    /// The face's gradient (spec §3.1), over its fill and under its stroke, masked to the face.
    let gradient = CAGradientLayer()
    let gradientMask = CAShapeLayer()
    /// The ellipse clip on the face, made on first use.
    var clip: CAShapeLayer?

    init() {
      walls.mask = wallMask
      gradient.mask = gradientMask
      side.addSublayer(walls)
      side.addSublayer(back)
      shade.zPosition = 10_000
      for layer in [stroke, strokeWrap] {
        layer.fillColor = nil
        layer.lineCap = .round
        layer.lineJoin = .round
      }
    }
  }

  extension BBAComponentView {
    /// How many colors the lit walls' gradient samples (spec §3.5).
    static let wallStops = 16

    /// The solid (spec §3.4) for a rect's or ellipse's look and its laid-out box.
    /// Cached by its inputs: every coin on a screen shares one size and look, and a solid's
    /// outline hull is the costliest step of laying a component out.
    static func solid(_ look: BBALook, bounds: CGRect, oval: Bool) -> BBASolidGeometry {
      let corners = look["cornerRadius"]?.vector ?? [0, 0, 0, 0]
      let numbers: [Double] = [
        bounds.width, bounds.height,
        look["anchorX"]?.number ?? 0.5, look["anchorY"]?.number ?? 0.5,
        look["extrude"]?.number ?? 0, look["extrudeRest"]?.number ?? 0,
        look["tiltX"]?.number ?? 0, look["tiltY"]?.number ?? 0,
        look["viewAngle"]?.number ?? BBASolidGeometry.viewElevation,
        look["perspective"]?.number ?? 0, look["lit"]?.number != 0 ? 1 : 0, oval ? 1 : 0,
      ]
      let style = oval ? "circular" : cornerStyle(look)
      let key = SolidKey(numbers: numbers + corners, style: style)
      if let cached = solidCache[key] { return cached }
      let geometry = BBASolidGeometry(
        width: numbers[0], height: numbers[1], corners: corners,
        anchorX: numbers[2], anchorY: numbers[3], extrude: numbers[4], extrudeRest: numbers[5],
        tiltX: numbers[6], tiltY: numbers[7], viewAngle: numbers[8], oval: oval,
        perspective: numbers[9], lighting: numbers[10] != 0, cornerStyle: style)
      if solidCache.count > 256 { solidCache.removeAll() }
      solidCache[key] = geometry
      return geometry
    }

    /// What a solid's geometry depends on.
    private struct SolidKey: Hashable {
      let numbers: [Double]
      let style: String
    }

    private static var solidCache: [SolidKey: BBASolidGeometry] = [:]

    /// A rect's `cornerStyle` (spec §3.7).
    static func cornerStyle(_ look: BBALook) -> String { look["cornerStyle"]?.text ?? "circular" }

    /// A continuous-cornered rect's outline in `box`, its radii shrunk by `inset` (spec §3.7).
    static func continuousOutline(_ look: BBALook, box: CGRect, inset: Double, closed: Bool = true)
      -> CGPath
    {
      let corners = (look["cornerRadius"]?.vector ?? [0, 0, 0, 0]).map { max(0, $0 - inset) }
      return BBACorners.path(
        BBACorners.outline(
          x: box.minX, y: box.minY, width: box.width, height: box.height, corners: corners,
          style: cornerStyle(look)),
        closed: closed)
    }

    /// The face's tilt and sink as a layer transform about its anchor, applied before its 2D transform.
    static func tiltMatrix(_ solid: BBASolidGeometry) -> CATransform3D {
      var matrix = CATransform3DIdentity
      matrix.m11 = solid.a
      matrix.m12 = solid.b
      matrix.m21 = solid.c
      matrix.m22 = solid.d
      matrix.m41 = solid.tx
      matrix.m42 = solid.ty
      matrix.m14 = solid.px
      matrix.m24 = solid.py
      return matrix
    }

    /// A color lit by `shade` (spec §3.5): darker multiplies RGB; lighter mixes toward white by `(shade − 1) · 0.6`.
    static func shaded(_ color: [Double]?, _ shade: Double) -> CGColor {
      let parts = color ?? [0, 0, 0, 0]
      func light(_ value: Double) -> Double {
        shade <= 1 ? value * shade : value + (1 - value) * min(1, (shade - 1) * 0.6)
      }
      return CGColor(
        srgbRed: light(parts[0]), green: light(parts[1]), blue: light(parts[2]), alpha: parts[3])
    }

    static func polygon(_ points: [(x: Double, y: Double)], dx: Double, dy: Double) -> CGPath {
      let path = CGMutablePath()
      for (index, point) in points.enumerated() {
        let at = CGPoint(x: point.x + dx, y: point.y + dy)
        if index == 0 { path.move(to: at) } else { path.addLine(to: at) }
      }
      if !points.isEmpty { path.closeSubpath() }
      return path
    }

    /// A rect's or ellipse's outline in its own box, for its fill, stroke and shade. An ellipse starts at 12 o'clock and runs clockwise, so `trim` can draw part of its stroke.
    static func facePath(_ look: BBALook, bounds: CGRect, oval: Bool, inset: Double = 0) -> CGPath {
      let box = insetBox(bounds, by: inset)
      if oval {
        let circle = UIBezierPath(
          arcCenter: .zero, radius: 1, startAngle: -.pi / 2, endAngle: 1.5 * .pi, clockwise: true)
        circle.close()
        circle.apply(
          CGAffineTransform(translationX: box.midX, y: box.midY).scaledBy(
            x: max(0, box.width / 2), y: max(0, box.height / 2)))
        return circle.cgPath
      }
      if BBACorners.isContinuous(cornerStyle(look)) {
        return continuousOutline(look, box: box, inset: inset)
      }
      let radius = max(0, (look["cornerRadius"]?.vector?.max() ?? 0) - inset)
      let limit = min(box.width, box.height) / 2
      return CGPath(
        roundedRect: box, cornerWidth: min(radius, limit), cornerHeight: min(radius, limit),
        transform: nil)
    }

    /// A path part's drawing fitted into its box (spec §3.1, §3.8).
    static func pathDrawing(_ look: BBALook, bounds: CGRect) -> CGPath {
      if let wavePath = BBAWaveContour.cgPath(for: look, bounds: bounds) {
        return wavePath
      }
      let viewBox = look["viewBox"]?.vector ?? [0, 0, 0, 0]
      let data = look["d"]?.text ?? ""
      let key = "\(data)|\(viewBox)|\(bounds.width)x\(bounds.height)"
      if let cached = pathDrawings[key] { return cached }
      let path = Self.parsePathDrawing(data, viewBox: viewBox, bounds: bounds)
      if pathDrawings.count > 256 { pathDrawings.removeAll(keepingCapacity: true) }
      pathDrawings[key] = path
      return path
    }

    /// Parsed path drawings by data, view box and size: a timeline samples a path many times, and the same object keeps keyframe comparison cheap.
    private static var pathDrawings: [String: CGPath] = [:]

    private static func parsePathDrawing(_ data: String, viewBox: [Double], bounds: CGRect)
      -> CGPath
    {
      let fit = BBAPathData.fit(
        viewBox: viewBox, width: bounds.width, height: bounds.height
      )
      let path = CGMutablePath()
      func point(_ x: Double, _ y: Double) -> CGPoint {
        CGPoint(x: fit.tx + x * fit.scale, y: fit.ty + y * fit.scale)
      }
      for command in BBAPathData(data).commands {
        switch command {
        case .move(let x, let y): path.move(to: point(x, y))
        case .line(let x, let y): path.addLine(to: point(x, y))
        case .cubic(let x1, let y1, let x2, let y2, let x, let y):
          path.addCurve(to: point(x, y), control1: point(x1, y1), control2: point(x2, y2))
        case .close: path.closeSubpath()
        }
      }
      return path
    }

    /// Every layer a part draws with and its values for one look, in a fixed order, so a transition or timeline can key any of them.
    func layerValues(_ part: BBAComponent.Part, _ look: BBALook) -> [(
      layer: CALayer, values: [String: Any]
    )] {
      guard let layer = partViews[part.name]?.layer else { return [] }
      let bounds = layer.bounds
      var values: [String: Any] = [
        "transform": NSValue(caTransform3D: Self.transform(look)),
        "opacity": NSNumber(value: min(max(look["opacity"]?.number ?? 1, 0), 1)),
      ]
      switch part.kind {
      case .group, .text, .image:
        return [(layer, values)]
      case .path:
        let drawing = Self.pathDrawing(look, bounds: bounds)
        values["path"] = drawing
        values["fillColor"] = Self.cgColor(look["fill"])
        let strokeWidth = look["strokeWidth"]?.number ?? 0
        let strokeColor = Self.cgColor(look["stroke"]) ?? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0)
        // One piece on the layer's own stroke; a window wrapped past the path's end draws its second piece
        // on `pathTrimWraps` (spec §3.1 `trimOffset`). An empty window keeps start == end, as before.
        let pieces = BBATrim.pathTrimSegments(look)
        let clampedStart = min(max(look["trimStart"]?.number ?? 0, 0), 1)
        let main = pieces.first ?? (clampedStart, clampedStart)
        values["strokeColor"] = strokeColor
        values["lineWidth"] = NSNumber(value: strokeWidth)
        values["strokeStart"] = NSNumber(value: main.start)
        values["strokeEnd"] = NSNumber(value: max(main.end, main.start))
        values["lineCap"] = CAShapeLayerLineCap.round.rawValue
        values["lineJoin"] = CAShapeLayerLineJoin.round.rawValue
        var extra: [(layer: CALayer, values: [String: Any])] = []
        if let wrap = pathTrimWraps[part.name] {
          let second = pieces.count > 1 ? pieces[1] : nil
          extra.append((wrap, [
            "bounds": NSValue(cgRect: CGRect(origin: .zero, size: bounds.size)),
            "position": NSValue(cgPoint: CGPoint(x: bounds.midX, y: bounds.midY)),
            "path": drawing, "strokeColor": strokeColor, "lineWidth": NSNumber(value: strokeWidth),
            "strokeStart": NSNumber(value: second?.start ?? 0), "strokeEnd": NSNumber(value: second?.end ?? 0),
          ]))
        }
        guard let gradient = pathGradients[part.name] else { return [(layer, values)] + extra }
        let gradVector = look["gradient"]?.vector ?? []
        let hasGradient = gradVector.count >= 15
        var gradValues = Self.gradientValues(gradVector, bounds: bounds)
        gradValues["hidden"] = NSNumber(value: !hasGradient)
        let mask: [String: Any] = [
          "bounds": NSValue(cgRect: CGRect(origin: .zero, size: bounds.size)),
          "position": NSValue(cgPoint: CGPoint(x: bounds.midX, y: bounds.midY)),
          "path": hasGradient ? drawing : CGMutablePath(),
        ]
        return [(layer, values)] + extra + [
          (gradient.gradient, gradValues),
          (gradient.mask, mask),
        ]
      case .rect, .ellipse:
        break
      }
      let oval = part.kind == .ellipse
      let geometry = Self.solid(look, bounds: bounds, oval: oval)
      values["transform"] = NSValue(
        caTransform3D: CATransform3DConcat(Self.tiltMatrix(geometry), Self.transform(look)))
      if !geometry.facing { values["opacity"] = NSNumber(value: 0) }
      let strokeWidth = look["strokeWidth"]?.number ?? 0
      if oval {
        values["path"] = Self.facePath(look, bounds: bounds, oval: true)
        values["fillColor"] = Self.cgColor(look["fill"])
        values["lineWidth"] = NSNumber(value: 0)
      } else {
        let drawnByPath = Self.cornerStyle(look) == "continuousPath"
        values["backgroundColor"] =
          drawnByPath ? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0) : Self.cgColor(look["fill"])
        values["borderColor"] = Self.cgColor(look["stroke"])
        values["borderWidth"] = NSNumber(
          value: Self.strokeTrim(look).trimmed || Self.centered(look) || drawnByPath ? 0 : strokeWidth)
        values["cornerRadius"] = NSNumber(value: look["cornerRadius"]?.vector?.max() ?? 0)
      }
      guard let solid = solids[part.name] else { return [(layer, values)] }
      return [(layer, values)] + solidValues(solid, look, geometry, bounds: bounds, oval: oval)
    }

    /// Values for a solid's side, walls, back and shade (spec §3.3 to §3.5).
    private func solidValues(
      _ solid: SolidLayers, _ look: BBALook, _ geometry: BBASolidGeometry, bounds: CGRect,
      oval: Bool
    ) -> [(layer: CALayer, values: [String: Any])] {
      let anchorX = (look["anchorX"]?.number ?? 0.5) * bounds.width
      let anchorY = (look["anchorY"]?.number ?? 0.5) * bounds.height
      let outline = Self.polygon(geometry.outline, dx: anchorX, dy: anchorY)
      let depth = look["extrude"]?.number ?? 0
      let clear = CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0)
      let side: [String: Any] = [
        "transform": NSValue(caTransform3D: Self.transform(look)),
        "opacity": NSNumber(value: min(max(look["opacity"]?.number ?? 1, 0), 1)),
        "path": outline,
        "fillColor": (depth > 0 ? Self.cgColor(look["extrudeFill"]) : nil) ?? clear,
        "shadowPath": outline,
        "shadowColor": Self.cgColor(look["shadowColor"]) ?? clear,
        "shadowOpacity": NSNumber(value: Float(look["shadowOpacity"]?.number ?? 0)),
        "shadowRadius": NSNumber(value: look["shadowRadius"]?.number ?? 0),
        "shadowOffset": NSValue(
          cgSize: CGSize(
            width: look["shadowOffsetX"]?.number ?? 0, height: look["shadowOffsetY"]?.number ?? 0)),
      ]
      let viewAngle = look["viewAngle"]?.number ?? BBASolidGeometry.viewElevation
      let margin =
        max(bounds.width, bounds.height) + 2 * (look["extrudeRest"]?.number ?? 0)
        / max(0.05, sin(viewAngle)) + 8
      let box = CGSize(width: bounds.width + 2 * margin, height: bounds.height + 2 * margin)
      let lit = Self.wallGradient(
        geometry, color: look["extrudeFill"]?.vector, dx: anchorX + margin, dy: anchorY + margin,
        box: box)
      let walls: [String: Any] = [
        "bounds": NSValue(cgRect: CGRect(origin: .zero, size: box)),
        "position": NSValue(cgPoint: CGPoint(x: bounds.width / 2, y: bounds.height / 2)),
        "colors": lit.colors, "locations": lit.locations,
        "startPoint": NSValue(cgPoint: lit.start), "endPoint": NSValue(cgPoint: lit.end),
      ]
      let wallMask: [String: Any] = [
        "bounds": NSValue(cgRect: CGRect(origin: .zero, size: box)),
        "position": NSValue(cgPoint: CGPoint(x: box.width / 2, y: box.height / 2)),
        "path": Self.polygon(geometry.outline, dx: anchorX + margin, dy: anchorY + margin),
      ]
      let back: [String: Any] = [
        "path": Self.polygon(geometry.back?.points ?? [], dx: anchorX, dy: anchorY),
        "fillColor": geometry.back.map {
          Self.shaded((look["backFill"] ?? look["fill"])?.vector, $0.shade)
        } ?? clear,
      ]
      let faceShade = geometry.faceShade
      let shadeColor =
        abs(faceShade - 1) < 1e-4
        ? clear
        : faceShade < 1
          ? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1 - faceShade)
          : CGColor(srgbRed: 1, green: 1, blue: 1, alpha: min(1, (faceShade - 1) * 0.6))
      let shade: [String: Any] = [
        "path": Self.facePath(look, bounds: bounds, oval: oval), "fillColor": shadeColor,
      ]
      let strokeWidth = look["strokeWidth"]?.number ?? 0
      let trim = Self.strokeTrim(look)
      let drawnByPath = !oval && Self.cornerStyle(look) == "continuousPath"
      let drawn =
        strokeWidth > 0 && trim.length > 0
        && (oval || trim.trimmed || Self.centered(look) || drawnByPath)
      let strokeLine = Self.strokeOutline(look, bounds: bounds, oval: oval, width: strokeWidth)
      let strokePath = trim.trimmed ? Self.continued(strokeLine) : Self.closed(strokeLine)
      let strokeColor = (drawn ? Self.cgColor(look["stroke"]) : nil) ?? clear
      let end = trim.start + trim.length
      let stroke: [String: Any] = [
        "path": strokePath, "strokeColor": strokeColor, "lineWidth": NSNumber(value: strokeWidth),
        "strokeStart": NSNumber(value: trim.trimmed ? trim.start / 2 : 0),
        "strokeEnd": NSNumber(value: trim.trimmed ? end / 2 : 1),
      ]
      let wrap: [String: Any] = [
        "path": strokePath, "strokeColor": clear, "lineWidth": NSNumber(value: strokeWidth),
        "strokeStart": NSNumber(value: 0), "strokeEnd": NSNumber(value: 0),
      ]
      let face = Self.gradientValues(look["gradient"]?.vector ?? [], bounds: bounds)
      let faceMask: [String: Any] = [
        "bounds": NSValue(cgRect: CGRect(origin: .zero, size: bounds.size)),
        "position": NSValue(cgPoint: CGPoint(x: bounds.midX, y: bounds.midY)),
        "path": Self.facePath(look, bounds: bounds, oval: oval),
      ]
      let fill: [String: Any] = [
        "path": drawnByPath ? Self.facePath(look, bounds: bounds, oval: false) : CGMutablePath(),
        "fillColor": (drawnByPath ? Self.cgColor(look["fill"]) : nil) ?? clear,
      ]
      return [
        (solid.side, side), (solid.walls, walls), (solid.wallMask, wallMask), (solid.back, back),
        (solid.shade, shade), (solid.stroke, stroke), (solid.strokeWrap, wrap),
        (solid.gradient, face), (solid.gradientMask, faceMask), (solid.fill, fill),
      ]
    }

    /// A gradient look value (spec §3.1) as `CAGradientLayer` values over `bounds`; no colors when there is none.
    static func gradientValues(_ gradient: [Double], bounds: CGRect) -> [String: Any] {
      var values: [String: Any] = [
        "bounds": NSValue(cgRect: CGRect(origin: .zero, size: bounds.size)),
        "position": NSValue(cgPoint: CGPoint(x: bounds.midX, y: bounds.midY)),
      ]
      guard gradient.count >= 15 else {
        values["colors"] = [CGColor]()
        return values
      }
      let stops = stride(from: 5, to: gradient.count - 4, by: 5).map {
        Array(gradient[$0..<($0 + 5)])
      }
      values["type"] =
        gradient[0] == 1 ? CAGradientLayerType.radial.rawValue : CAGradientLayerType.axial.rawValue
      values["startPoint"] = NSValue(cgPoint: CGPoint(x: gradient[1], y: gradient[2]))
      values["endPoint"] = NSValue(cgPoint: CGPoint(x: gradient[3], y: gradient[4]))
      values["locations"] = stops.map { NSNumber(value: $0[0]) }
      values["colors"] = stops.map {
        CGColor(srgbRed: $0[1], green: $0[2], blue: $0[3], alpha: $0[4])
      }
      return values
    }

    /// Where a trimmed stroke starts (0 to 1, from 12 o'clock clockwise), how much of the way round it runs (it may run on past 12 o'clock), and whether it is trimmed at all.
    /// A part that sets `trim` or `trimStart` stays on the traced-twice path even when its stroke runs the whole way round,
    /// so a fill that reaches 1 keeps one path from frame to frame: Core Animation can't blend the twice-traced path into
    /// the closed one, and for a frame it drew a lap and a half with a stray cap past 12 o'clock.
    static func strokeTrim(_ look: BBALook) -> (start: Double, length: Double, trimmed: Bool) {
      let (start, length) = BBATrim.solidTrim(look)
      let setsTrim =
        look["trim"] != nil || look["trimStart"] != nil || look["trimEnd"] != nil || look["trimOffset"] != nil
      return (start, length, setsTrim || length < 1 || start > 0)
    }

    /// `outline` traced twice as one unbroken subpath, so a trim from `start / 2` to `end / 2`
    /// runs on through 12 o'clock without a seam where two round caps would overlap.
    static func continued(_ outline: CGPath) -> CGPath {
      let path = CGMutablePath()
      for lap in 0..<2 {
        outline.applyWithBlock { element in
          let e = element.pointee
          switch e.type {
          case .moveToPoint:
            if lap == 0 { path.move(to: e.points[0]) } else { path.addLine(to: e.points[0]) }
          case .addLineToPoint: path.addLine(to: e.points[0])
          case .addQuadCurveToPoint: path.addQuadCurve(to: e.points[1], control: e.points[0])
          case .addCurveToPoint:
            path.addCurve(to: e.points[2], control1: e.points[0], control2: e.points[1])
          case .closeSubpath: break
          @unknown default: break
          }
        }
      }
      return path
    }

    /// True when the stroke's center line runs on the edge (`strokeAlign` `center`) rather than inside it.
    static func centered(_ look: BBALook) -> Bool { look["strokeAlign"]?.text == "center" }

    /// `outline` as one closed subpath, for a stroke all the way round with no caps.
    static func closed(_ outline: CGPath) -> CGPath {
      let path = CGMutablePath()
      path.addPath(outline)
      path.closeSubpath()
      return path
    }

    /// `bounds` inset on every side, shrunk to its center instead of `CGRect.null` when the inset
    /// is more than half its size. A null rect sits at infinity, and a path moved there floods
    /// the log with a CoreGraphics error on every frame.
    static func insetBox(_ bounds: CGRect, by inset: Double) -> CGRect {
      let box = bounds.insetBy(dx: inset, dy: inset)
      guard box.isNull || !box.minX.isFinite || !box.minY.isFinite else { return box }
      guard bounds.minX.isFinite, bounds.minY.isFinite, !bounds.isNull else { return .zero }
      return CGRect(x: bounds.midX, y: bounds.midY, width: 0, height: 0)
    }

    /// The outline a stroke follows, inset by half its width (none when centered), from 12 o'clock clockwise.
    static func strokeOutline(_ look: BBALook, bounds: CGRect, oval: Bool, width: Double) -> CGPath
    {
      let inset = centered(look) ? 0 : width / 2
      if oval { return facePath(look, bounds: bounds, oval: true, inset: inset) }
      let box = insetBox(bounds, by: inset)
      if BBACorners.isContinuous(cornerStyle(look)) {
        return continuousOutline(look, box: box, inset: inset, closed: false)
      }
      let radius = max(
        0,
        min((look["cornerRadius"]?.vector?.max() ?? 0) - inset, box.width / 2, box.height / 2))
      let path = CGMutablePath()
      path.move(to: CGPoint(x: box.midX, y: box.minY))
      path.addArc(
        tangent1End: CGPoint(x: box.maxX, y: box.minY),
        tangent2End: CGPoint(x: box.maxX, y: box.maxY),
        radius: radius)
      path.addArc(
        tangent1End: CGPoint(x: box.maxX, y: box.maxY),
        tangent2End: CGPoint(x: box.minX, y: box.maxY),
        radius: radius)
      path.addArc(
        tangent1End: CGPoint(x: box.minX, y: box.maxY),
        tangent2End: CGPoint(x: box.minX, y: box.minY),
        radius: radius)
      path.addArc(
        tangent1End: CGPoint(x: box.minX, y: box.minY),
        tangent2End: CGPoint(x: box.midX, y: box.minY),
        radius: radius)
      path.addLine(to: CGPoint(x: box.midX, y: box.minY))
      return path
    }

    /// The lit walls as one axial gradient (spec §3.5). A solid is convex, so
    /// its visible wall strips run in order along the line through them; each
    /// stop takes the shade of the strips around it.
    static func wallGradient(
      _ geometry: BBASolidGeometry, color: [Double]?, dx: Double, dy: Double, box: CGSize
    ) -> (colors: [CGColor], locations: [NSNumber], start: CGPoint, end: CGPoint) {
      let count = wallStops
      let locations = (0..<count).map { NSNumber(value: Double($0) / Double(count - 1)) }
      let strips = geometry.walls
      guard !strips.isEmpty else {
        let clear = CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0)
        return (
          Array(repeating: clear, count: count), locations, CGPoint(x: 0, y: 0.5),
          CGPoint(x: 1, y: 0.5)
        )
      }
      let centers = strips.map { strip in
        (
          x: strip.points.reduce(0) { $0 + $1.x } / Double(strip.points.count) + dx,
          y: strip.points.reduce(0) { $0 + $1.y } / Double(strip.points.count) + dy
        )
      }
      let meanX = centers.reduce(0) { $0 + $1.x } / Double(centers.count)
      let meanY = centers.reduce(0) { $0 + $1.y } / Double(centers.count)
      var xx = 0.0
      var xy = 0.0
      var yy = 0.0
      for center in centers {
        xx += (center.x - meanX) * (center.x - meanX)
        xy += (center.x - meanX) * (center.y - meanY)
        yy += (center.y - meanY) * (center.y - meanY)
      }
      let angle = centers.count > 1 ? 0.5 * atan2(2 * xy, xx - yy) : 0
      let axis = (x: cos(angle), y: sin(angle))
      func along(_ x: Double, _ y: Double) -> Double { (x - meanX) * axis.x + (y - meanY) * axis.y }
      let extents = strips.flatMap { $0.points.map { along($0.x + dx, $0.y + dy) } }
      let low = extents.min() ?? 0
      let high = extents.max() ?? 0
      let span = max(high - low, 1e-6)
      let samples = zip(centers, strips).map { ((along($0.x, $0.y) - low) / span, $1.shade) }
        .sorted { $0.0 < $1.0 }
      func shade(at t: Double) -> Double {
        guard let first = samples.first, let last = samples.last else { return 1 }
        if t <= first.0 { return first.1 }
        if t >= last.0 { return last.1 }
        let index = samples.firstIndex { $0.0 >= t } ?? samples.count - 1
        let (a, b) = (samples[index - 1], samples[index])
        let amount = b.0 - a.0 < 1e-9 ? 0 : (t - a.0) / (b.0 - a.0)
        return a.1 + (b.1 - a.1) * amount
      }
      let colors = locations.map { shaded(color, shade(at: $0.doubleValue)) }
      func unit(_ t: Double) -> CGPoint {
        CGPoint(
          x: (meanX + axis.x * t) / box.width, y: (meanY + axis.y * t) / box.height)
      }
      return (colors, locations, unit(low), unit(high))
    }

    /// Clips a part's children to its outline when its look says so (spec §3.1).
    func applyClip(_ part: BBAComponent.Part, _ look: BBALook, _ layer: CALayer) {
      let clips = (look["clip"]?.number ?? 0) != 0
      let pathClip = part.kind == .rect && Self.cornerStyle(look) == "continuousPath"
      guard part.kind == .ellipse || pathClip else {
        layer.masksToBounds = clips
        return
      }
      guard let solid = solids[part.name] else { return }
      guard clips else {
        layer.mask = nil
        return
      }
      let mask = solid.clip ?? CAShapeLayer()
      solid.clip = mask
      mask.frame = layer.bounds
      mask.path =
        pathClip
        ? Self.facePath(look, bounds: layer.bounds, oval: false)
        : CGPath(ellipseIn: layer.bounds, transform: nil)
      layer.mask = mask
    }
  }
#endif
