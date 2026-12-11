import Foundation

/// The platform's text engine: the size of `text` in the style token `style`, wrapped to `maxWidth`.
/// A wrapped string is `maxWidth` wide, or as wide as its widest line when `hugLines` is true
/// (spec components.md §3.1).
public typealias BBATextMeasurer = (
  _ text: String, _ style: String, _ maxWidth: Double, _ hugLines: Bool
) -> (width: Double, height: Double)

/// A laid-out frame relative to the parent part.
public struct BBAPartFrame: Sendable, Equatable {
  public var x: Double
  public var y: Double
  public var width: Double
  public var height: Double

  public init(x: Double, y: Double, width: Double, height: Double) {
    self.x = x
    self.y = y
    self.width = width
    self.height = height
  }
}

extension BBAComponent {
  enum Sizing: Equatable {
    case fixed(Double)
    case fill
    case hug
  }

  struct LayoutNode {
    let name: String
    let isText: Bool
    let width: Sizing
    let height: Sizing
    let minWidth: Double
    let minHeight: Double
    /// The most width the part takes: points, `.fill` for the width it is offered; nil for no limit.
    var maxWidth: Sizing? = nil
    let alignX: String
    let alignY: String
    let padding: (top: Double, right: Double, bottom: Double, left: Double)
    let stack: String
    let gap: Double
    var extrude: Double = 0
    /// Points a childless rect or ellipse draws past its laid-out frame on every side.
    var outset: Double = 0
    /// A path's viewBox size, its hug size.
    var box: (width: Double, height: Double) = (0, 0)
    let text: String
    let style: String
    /// A text's most lines before it ends in an ellipsis; 0 for no limit.
    let maxLines: Double
    /// A wrapped text is as wide as its widest line rather than the width it is offered.
    var hugLines = false
    /// Below 1, the text stays on one line and its font shrinks to fit, to this share of its size at most.
    var minScale: Double = 1
    /// False when `present <= 0`: excluded from layout, takes 0 space and adds no gap.
    var present: Bool = true
    let children: [LayoutNode]
  }

  /// Lays the component out in a proposed size (spec §4): its own size and every part's parent-relative frame.
  /// Under `.rightToLeft` every frame is mirrored in its parent (spec §4.1); sizes don't change.
  public func layout(
    props: [String: BBAPropValue], proposed: (width: Double, height: Double),
    theme: BBATheme? = nil,
    direction: BBALayoutDirection = .leftToRight,
    measure: @escaping BBATextMeasurer
  ) throws -> (size: (width: Double, height: Double), frames: [String: BBAPartFrame]) {
    let root = try layoutTree(props, theme: theme)
    var engine = LayoutEngine(measure: measure, rightToLeft: direction == .rightToLeft)
    let size = engine.size(root, proposed.width, proposed.height)
    engine.place(root, size.0, size.1)
    return ((size.0, size.1), engine.frames)
  }

  func layoutTree(_ props: [String: BBAPropValue], theme: BBATheme? = nil) throws -> LayoutNode {
    let scope = Self.scope(props)
    let fields = self.fields(props: props, state: nil)
    func sizing(_ raw: JSONValue?, _ fallback: Sizing, _ path: String) throws -> Sizing {
      guard let raw else { return fallback }
      if raw.string == "fill" { return .fill }
      if raw.string == "hug" { return .hug }
      return .fixed(try Self.number(raw, scope, path, theme: theme))
    }
    func optionalNumber(_ raw: JSONValue?, _ path: String) throws -> Double {
      guard let raw else { return 0 }
      return try Self.number(raw, scope, path, theme: theme)
    }
    func build(_ name: String) throws -> LayoutNode {
      let part = part(name)!
      let own = fields[name] ?? [:]
      let fallback: Sizing = part.kind == .text || part.kind == .path ? .hug : .fill
      let viewBox = part.kind == .path
        ? try Self.resolvePathViewBox(own, scope, name, theme: theme)
        : [0, 0, 0, 0]
      var padding = (top: 0.0, right: 0.0, bottom: 0.0, left: 0.0)
      if let raw = own["padding"] {
        if let sides = raw.array {
          let values = try sides.enumerated().map {
            try Self.number($1, scope, "\(name).padding[\($0)]", theme: theme)
          }
          padding = (values[0], values[1], values[2], values[3])
        } else {
          let all = try Self.number(raw, scope, "\(name).padding", theme: theme)
          padding = (all, all, all, all)
        }
      }
      return LayoutNode(
        name: name, isText: part.kind == .text,
        width: try sizing(own["width"], fallback, "\(name).width"),
        height: try sizing(own["height"], fallback, "\(name).height"),
        minWidth: try optionalNumber(own["minWidth"], "\(name).minWidth"),
        minHeight: try optionalNumber(own["minHeight"], "\(name).minHeight"),
        maxWidth: own["maxWidth"] == nil ? nil : try sizing(own["maxWidth"], .fill, "\(name).maxWidth"),
        alignX: own["alignX"]?.string ?? "center", alignY: own["alignY"]?.string ?? "center",
        padding: padding,
        stack: own["stack"]?.string ?? "overlay",
        gap: try optionalNumber(own["gap"], "\(name).gap"),
        extrude: part.kind.isSolid ? try Self.restingDepth(own, scope, name, theme: theme) : 0,
        outset: part.kind.isSolid ? try optionalNumber(own["outset"], "\(name).outset") : 0,
        box: part.kind == .path ? (viewBox[2], viewBox[3]) : (0, 0),
        text: Self.text(own["text"], props),
        style: own["style"]?.string.map { String($0.dropFirst("token:".count)) } ?? "",
        maxLines: try optionalNumber(own["maxLines"], "\(name).maxLines"),
        hugLines: own["hugLines"]?.bool == true,
        minScale: own["minScale"] == nil ? 1 : try optionalNumber(own["minScale"], "\(name).minScale"),
        present: own["present"] == nil ? true : try optionalNumber(own["present"], "\(name).present") > 0,
        children: try part.children.map(build))
    }
    let root = rootSize(props: props)
    return LayoutNode(
      name: "", isText: false, width: try sizing(root.width, .fill, "component.width"),
      height: try sizing(root.height, .hug, "component.height"),
      minWidth: 0, minHeight: 0, alignX: "center", alignY: "center", padding: (0, 0, 0, 0),
      stack: "overlay", gap: 0, text: "",
      style: "", maxLines: 0, children: try rootParts.map(build))
  }
}

struct LayoutEngine {
  let measure: BBATextMeasurer
  /// Mirrors every frame in its parent (spec §4.1): rows run right to left, start is the right edge, padding's left is the trailing side.
  let rightToLeft: Bool
  var frames: [String: BBAPartFrame] = [:]

  init(measure: @escaping BBATextMeasurer, rightToLeft: Bool = false) {
    self.measure = measure
    self.rightToLeft = rightToLeft
  }

  private static func align(_ mode: String, _ space: Double, _ size: Double) -> Double {
    switch mode {
    case "start": return 0
    case "end": return space - size
    default: return (space - size) / 2
    }
  }

  /// A part's size when offered `offerW` × `offerH`, raised to its minimums, plus the room its extrusion stands on.
  func size(_ node: BBAComponent.LayoutNode, _ offerW: Double, _ offerH: Double) -> (Double, Double)
  {
    guard node.present else { return (0, 0) }
    let natural = naturalSize(node, offerW, max(0, offerH - node.extrude))
    let limit: Double
    switch node.maxWidth {
    case .fixed(let value)?: limit = value
    case .fill?: limit = offerW
    default: limit = .infinity
    }
    return (max(min(natural.0, limit), node.minWidth), max(natural.1, node.minHeight) + node.extrude)
  }

  private mutating func zeroTree(_ node: BBAComponent.LayoutNode) {
    frames[node.name] = BBAPartFrame(x: 0, y: 0, width: 0, height: 0)
    for child in node.children { zeroTree(child) }
  }

  private func fixedSize(_ sizing: BBAComponent.Sizing, _ offer: Double) -> Double? {
    switch sizing {
    case .fixed(let value): return value
    case .fill: return offer
    case .hug: return nil
    }
  }

  private func naturalSize(_ node: BBAComponent.LayoutNode, _ offerW: Double, _ offerH: Double) -> (
    Double, Double
  ) {
    let fixedW = fixedSize(node.width, offerW)
    let fixedH = fixedSize(node.height, offerH)
    if let fixedW, let fixedH { return (fixedW, fixedH) }
    let padding = node.padding
    let content = self.content(
      node, max(0, (fixedW ?? offerW) - padding.left - padding.right),
      max(0, (fixedH ?? offerH) - padding.top - padding.bottom))
    return (
      fixedW ?? content.0 + padding.left + padding.right,
      fixedH ?? content.1 + padding.top + padding.bottom
    )
  }

  private func content(_ node: BBAComponent.LayoutNode, _ innerW: Double, _ innerH: Double) -> (
    Double, Double
  ) {
    if node.isText {
      if node.minScale < 1 {
        let line = measure(node.text, node.style, 100_000, false)
        return (min(line.width, innerW), line.height)
      }
      let measured = measure(node.text, node.style, innerW, node.hugLines)
      guard node.maxLines > 0 else { return (measured.width, measured.height) }
      let line = measure(node.text, node.style, 100_000, false).height
      return (measured.width, min(measured.height, node.maxLines * line))
    }
    if node.box != (0, 0) { return node.box }
    let active = node.children.filter(\.present)
    if active.isEmpty { return (0, 0) }
    let gaps = node.gap * Double(active.count - 1)
    let sizes = stackSizes(node, active, innerW, innerH, gaps)
    func sum(_ width: Bool) -> Double {
      zip(active, sizes).reduce(0) { total, pair in
        (width ? pair.0.width : pair.0.height) == .fill
          ? total : total + (width ? pair.1.0 : pair.1.1)
      }
    }
    func most(_ width: Bool) -> Double {
      zip(active, sizes).reduce(0) { largest, pair in
        (width ? pair.0.width : pair.0.height) == .fill
          ? largest : max(largest, width ? pair.1.0 : pair.1.1)
      }
    }
    switch node.stack {
    case "row": return (sum(true) + gaps, most(false))
    case "column": return (most(true), sum(false) + gaps)
    default: return (most(true), most(false))
    }
  }

  /// Children's sizes as a stack measures them: in a row or column, a child that fills the main axis is measured at its share of what the others leave, as it is placed.
  private func stackSizes(
    _ node: BBAComponent.LayoutNode, _ active: [BBAComponent.LayoutNode], _ innerW: Double, _ innerH: Double, _ gaps: Double
  ) -> [(Double, Double)] {
    let row = node.stack == "row"
    let stacked = node.stack == "row" || node.stack == "column"
    func fills(_ child: BBAComponent.LayoutNode) -> Bool {
      stacked && (row ? child.width : child.height) == .fill
    }
    let fixed = nonFillSizes(node, active, innerW, innerH, fills)
    let count = active.filter(fills).count
    guard count > 0 else { return fixed.map { $0! } }
    let used = fixed.reduce(0.0) { $0 + ($1.map { row ? $0.0 : $0.1 } ?? 0) }
    let share = max(0, (row ? innerW : innerH) - used - gaps) / Double(count)
    return active.enumerated().map { index, child in
      fixed[index] ?? (row ? size(child, share, innerH) : size(child, innerW, share))
    }
  }

  /// The sizes of the children that don't fill the main axis (nil for those that do). In a row each is offered the width the earlier ones and the gaps before it leave, as UIKit lays a caption and then its value; elsewhere the whole content box.
  private func nonFillSizes(
    _ node: BBAComponent.LayoutNode, _ active: [BBAComponent.LayoutNode], _ innerW: Double, _ innerH: Double,
    _ fills: (BBAComponent.LayoutNode) -> Bool
  ) -> [(Double, Double)?] {
    let row = node.stack == "row"
    var used = 0.0
    return active.enumerated().map { index, child in
      if fills(child) { return nil }
      let offer = row ? max(0, innerW - used - node.gap * Double(index)) : innerW
      let measured = self.size(child, offer, innerH)
      used += measured.0
      return measured
    }
  }

  /// Places `node`'s children inside its `width` × `height` frame.
  mutating func place(_ node: BBAComponent.LayoutNode, _ width: Double, _ height: Double) {
    for child in node.children where !child.present { zeroTree(child) }
    let active = node.children.filter(\.present)
    let padding = node.padding
    let innerW = max(0, width - padding.left - padding.right)
    let innerH = max(0, height - padding.top - padding.bottom)
    func put(_ child: BBAComponent.LayoutNode, _ ltrX: Double, _ y: Double, _ size: (Double, Double)) {
      let faceHeight = max(0, size.1 - child.extrude)
      let o = child.outset
      let x = rightToLeft ? width - ltrX - size.0 : ltrX
      frames[child.name] = BBAPartFrame(
        x: x - o, y: y - o, width: size.0 + 2 * o, height: faceHeight + 2 * o)
      place(child, size.0, faceHeight)
    }
    if node.stack == "row" || node.stack == "column" {
      let row = node.stack == "row"
      let main = row ? innerW : innerH
      let gaps = node.gap * Double(max(0, active.count - 1))
      let isFill = { (child: BBAComponent.LayoutNode) in (row ? child.width : child.height) == .fill
      }
      let sizes = nonFillSizes(node, active, innerW, innerH, isFill)
      let fixed = sizes.reduce(0.0) { total, size in total + (size.map { row ? $0.0 : $0.1 } ?? 0) }
      let fills = active.filter(isFill).count
      let share = fills > 0 ? max(0, main - fixed - gaps) / Double(fills) : 0
      var cursor = 0.0
      for (index, child) in active.enumerated() {
        let size =
          sizes[index]
          ?? (row ? self.size(child, share, innerH) : self.size(child, innerW, share))
        if row {
          put(
            child, padding.left + cursor, padding.top + Self.align(child.alignY, innerH, size.1),
            size)
        } else {
          put(
            child, padding.left + Self.align(child.alignX, innerW, size.0), padding.top + cursor,
            size)
        }
        cursor += (row ? size.0 : size.1) + node.gap
      }
      return
    }
    for child in active {
      let size = self.size(child, innerW, innerH)
      put(
        child, padding.left + Self.align(child.alignX, innerW, size.0),
        padding.top + Self.align(child.alignY, innerH, size.1), size)
    }
  }
}
