#if canImport(UIKit)
  import UIKit

  /// One of the app's elements built from its file as real UIKit views
  /// (spec/components.md): a `UIView` per part with its look on the layer, a
  /// `UILabel` per text part, laid out by the reference layout with UIKit's
  /// text engine. State changes run as Core Animation keyframes on the
  /// render server.
  @MainActor
  public final class BBAComponentView: UIControl {
    /// Turns a text style token path such as `type.button` into a font. Return a `UIFontMetrics`-scaled font to follow Dynamic Type.
    public typealias FontResolver = (String) -> UIFont

    public let document: BBADocument
    /// The component the view draws.
    public let component: BBAComponent
    /// Turns tokens into colors. Set a new resolver when the theme changes; the looks follow at once.
    public var resolveColor: BBAColorResolver {
      didSet {
        looksCache.removeAll()
        refresh()
      }
    }
    let resolveFont: FontResolver
    let reduceMotion: Bool
    var partViews: [String: UIView] = [:]
    /// Each rect's and ellipse's solid: walls and shadow just below its face in the parent's layer, and its shade on top.
    var solids: [String: SolidLayers] = [:]
    /// Each path part's gradient (spec §3.1), over its fill and masked to its drawing.
    var pathGradients: [String: (gradient: CAGradientLayer, mask: CAShapeLayer)] = [:]
    /// Each path part's second stroke piece, for a trim window `trimOffset` wraps past the path's end (spec §3.1).
    var pathTrimWraps: [String: CAShapeLayer] = [:]
    /// Each group's or rect's liquid goo silhouette (spec §3.10), under its children; built for containers with blendable children.
    var gooLayers: [String: CAShapeLayer] = [:]
    /// The last traced goo outline per container, keyed by its inputs, so equal samples trace once.
    var gooTraces: [String: (key: [Double], path: CGPath)] = [:]
    /// Every layer a look can animate, found once, since parts never gain or lose layers after they are built.
    var animatedLayers: [CALayer]?
    /// The part a touch started on when it is a button of its own (spec §7), while the touch lasts.
    var pressedPart: (name: String, event: String)?
    var props: [String: BBAPropValue]
    var inputs: [String: Bool] = ["pressed": false, "hovered": false, "focused": false]
    var pointer = BBAPointerLocation()
    var bindingStates: [BBABindingSpringState] = []
    var lastBindingTime: CFTimeInterval?
    let overlayClock = BBADisplayLinkClock()
    var timelineBlend: (from: [String: BBALook], start: CFTimeInterval, durationMs: Double, easing: BBAEasing)?
    var forced: String?
    var eventHandlers: [String: [(Double?) -> Void]] = [:]
    var focusRingLayer: CAShapeLayer?
    /// The component timeline playing now (spec §7.1), and the frame a preview froze one at.
    var playing: PlayingTimeline?
    var frozen: (timeline: BBAComponentTimeline, frame: Double, params: [String: Double])?
    var hasTimelineAnimations = false
    var hasTransitionAnimations = false
    private(set) var current: String
    var shown: [String: BBALook]
    private var running:
      (
        transition: BBAComponentTransition, from: [String: BBALook],
        to: [String: BBALook], start: CFTimeInterval
      )?
    private var layoutBounds: CGSize?
    private var measuredSize: CGSize = .zero
    /// Part frames as last put on the views, so a prop change that moves nothing skips a relayout.
    var appliedFrames: [String: BBAPartFrame] = [:]
    /// Looks by props and state: a press flips between two states many times with the same props.
    var looksCache: [BBALooksKey: [String: BBALook]] = [:]
    /// Layouts by props and proposed size: hosts ask `sizeThatFits` and the intrinsic size on every pass.
    var layoutCache: [BBALayoutKey: (size: CGSize, frames: [String: BBAPartFrame])] = [:]
    /// The text and image fields last put on labels and image views.
    var staticFields: [String: BBALook]?
    /// Each part's look as last put on its layers at the current size, so a state change only
    /// writes the parts it changes.
    private var appliedLooks: [String: BBALook] = [:]
    /// False until the first layout: looks are only put on layers that have their size, since
    /// a host that builds a view and sets its props at once would otherwise draw it twice for nothing.
    private var hasLaidOut = false
    private var hasBeenInWindow = false
    private let followsTheme: Bool
    nonisolated(unsafe) private var appearanceObserver: NSObjectProtocol?

    /// Called with the new state whenever it changes.
    public var onStateChange: ((String) -> Void)?

    /// Builds the views for `document`'s component. Without resolvers it uses the
    /// document's bundle theme, following the light/dark trait or
    /// `BBATheme.appearanceOverride`. Throws when the file has no component or a prop is wrong.
    public init(
      document: BBADocument, props: [String: BBAPropValue] = [:],
      resolveColor: BBAColorResolver? = nil,
      resolveFont: FontResolver? = nil,
      reduceMotion: Bool = UIAccessibility.isReduceMotionEnabled
    ) throws {
      guard let component = document.component else {
        throw BBAComponentError(description: "\(document.name) is not a component")
      }
      self.document = document
      self.component = component
      let theme = document.theme
      self.followsTheme = resolveColor == nil && theme != nil
      let grey: BBAColorResolver = { _ in (0.5, 0.5, 0.5, 1) }
      let themed: BBAColorResolver? = theme.map { $0.colorResolver(BBATheme.appearance()) }
      let colors: BBAColorResolver = resolveColor ?? themed ?? grey
      self.resolveColor = colors
      self.resolveFont =
        resolveFont ?? { style in theme?.font(style) ?? .preferredFont(forTextStyle: .body) }
      self.reduceMotion = reduceMotion
      self.props = try component.resolveProps(props)
      current = component.state(props: self.props)
      shown = try component.looks(props: self.props, state: current, resolveColor: colors, theme: theme)
      super.init(frame: .zero)
      buildViews()
      applyStatic()
      apply(shown)
      setUpInput()
      updateAccessibility()
      syncStateTimeline(initial: true)
      if followsTheme {
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) {
          (view: BBAComponentView, _: UITraitCollection) in
          view.followTheme()
        }
        appearanceObserver = NotificationCenter.default.addObserver(
          forName: BBATheme.appearanceDidChange, object: nil, queue: .main
        ) { [weak self] _ in
          MainActor.assumeIsolated { self?.followTheme() }
        }
      }
      registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
        (view: BBAComponentView, _: UITraitCollection) in
        view.textSizeChanged()
      }
      registerForTraitChanges([UITraitLayoutDirection.self]) {
        (view: BBAComponentView, _: UITraitCollection) in
        view.layoutDirectionChanged()
      }
    }

    /// The direction to lay out in (spec §4.1), or nil to follow `effectiveUserInterfaceLayoutDirection`:
    /// the trait collection's layout direction and `semanticContentAttribute`.
    public var preferredLayoutDirection: BBALayoutDirection? {
      didSet { if oldValue != preferredLayoutDirection { layoutDirectionChanged() } }
    }

    public override var semanticContentAttribute: UISemanticContentAttribute {
      didSet { if oldValue != semanticContentAttribute { layoutDirectionChanged() } }
    }

    /// The direction the component is laid out in (spec §4.1).
    public var layoutDirection: BBALayoutDirection {
      preferredLayoutDirection
        ?? (effectiveUserInterfaceLayoutDirection == .rightToLeft ? .rightToLeft : .leftToRight)
    }

    /// The direction the views were last laid out in, so a change can be noticed once.
    private var laidOutDirection: BBALayoutDirection = .leftToRight

    /// Lays out and draws again in the direction now in effect.
    private func layoutDirectionChanged() {
      let direction = layoutDirection
      guard direction != laidOutDirection else { return }
      // The pointer is kept along the layout direction; keep it on the same spot on screen.
      pointer = BBAPointerLocation(x: 1 - pointer.x, y: pointer.y)
      laidOutDirection = direction
      staticFields = nil
      applyStatic()
      layoutBounds = nil
      appliedLooks.removeAll()
      setNeedsLayout()
    }

    /// `looks` as drawn in the layout direction: mirrored under RTL (spec §4.1).
    func drawn(_ looks: [String: BBALook]) -> [String: BBALook] {
      layoutDirection == .rightToLeft ? BBAMirror.looks(looks, component: component) : looks
    }

    /// Recolors from the bundle theme for the appearance now in effect.
    private func followTheme() {
      guard let theme = document.theme else { return }
      resolveColor = theme.colorResolver(BBATheme.appearance(for: traitCollection))
    }

    /// Fonts follow the text size, so text is set and measured again.
    private func textSizeChanged() {
      layoutCache.removeAll()
      staticFields = nil
      applyStatic()
      layoutBounds = nil
      invalidateIntrinsicContentSize()
      setNeedsLayout()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    deinit {
      if let appearanceObserver { NotificationCenter.default.removeObserver(appearanceObserver) }
    }

    public override func didMoveToWindow() {
      super.didMoveToWindow()
      if window != nil {
        hasBeenInWindow = true
        if let run = playing, !run.clock.isRunning {
          run.clock.start { [weak self] in self?.timelineTick() }
          timelineTick()
        } else if usesLiveClock && playing == nil {
          apply(currentRenderedLooks(currentStateLooks()))
        }
      } else if hasBeenInWindow {
        playing?.clock.stop()
        overlayClock.stop()
      }
    }

    /// True when looks must be composited per display frame (reactive bindings, pose crossfade,
    /// wave contour timelines, or a state transition overlapping a timeline) rather than pre-baked
    /// into Core Animation keyframes.
    var usesLiveClock: Bool {
      component.hasBindings
        || timelineBlend != nil
        || (running != nil && (playing != nil || frozen != nil))
        || (playing?.timeline.hasWaveTracks == true)
    }

    /// The state on screen.
    public var componentState: String { current }

    /// The view that draws part `name`, for a host to put its own content in (a LaTeX answer, an
    /// icon from the app): a subview sized to its bounds with flexible width and height moves,
    /// fades, scales and flips with the part, and follows its size as the component lays out.
    public func view(forPart name: String) -> UIView? { partViews[name] }

    /// Calls `handler` for the event `name`, such as `tap`.
    public func on(_ name: String, perform handler: @escaping () -> Void) {
      eventHandlers[name, default: []].append { _ in handler() }
    }

    /// Calls `handler` with the cue's value for the event `name`, such as a timeline's `haptic` cue.
    public func on(_ name: String, perform handler: @escaping (_ value: Double?) -> Void) {
      eventHandlers[name, default: []].append(handler)
    }

    /// Changes props; layout and looks follow, and a state change eases. Props equal to the ones
    /// shown change nothing, so a host that sends the same values on every update (a SwiftUI
    /// re-render, a ticking timer) never re-lays out or re-bakes a playing timeline.
    public func setProps(_ changes: [String: BBAPropValue]) throws {
      let next = try component.resolveProps(props.merging(changes) { _, new in new })
      guard next != props else { return }
      let naturalWidth = hugsWidth ? layout(width: Self.unboundedWidth)?.size.width : nil
      let anchors = Self.anchors(shown)
      props = next
      if playing != nil || frozen != nil { resizeTimelines() }
      applyStatic()
      updateAccessibility()
      refresh()
      if bounds.width <= 0
        || naturalWidth != (hugsWidth ? layout(width: Self.unboundedWidth)?.size.width : nil)
      {
        invalidateIntrinsicContentSize()
      }
      let laidOut = layout(width: bounds.width, height: bounds.height)
      if bounds.isEmpty || laidOut?.frames != appliedFrames || laidOut?.size != measuredSize
        || Self.anchors(shown) != anchors
      {
        layoutBounds = nil
        setNeedsLayout()
      }
    }

    /// Shows a state regardless of input, for previews and screenshots; nil hands control back to the machine.
    public func showState(_ state: String?) {
      forced = state
      refresh()
    }

    // MARK: - Layout

    /// The theme's letter spacing for a text style, in points.
    private func tracking(_ style: String) -> Double {
      document.theme?.textStyles[style]?.tracking ?? 0
    }

    private func measureText(_ text: String, _ style: String, _ maxWidth: Double, _ hugLines: Bool)
      -> (
        width: Double, height: Double
      )
    {
      let font = resolveFont(style)
      let attributes: [NSAttributedString.Key: Any] = [.font: font, .kern: tracking(style)]
      let line = (text as NSString).boundingRect(
        with: CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude),
        options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attributes, context: nil)
      if Double(line.width) <= maxWidth || maxWidth <= 0 {
        return (text.isEmpty ? 0 : Double(line.width), Double(max(line.height, font.lineHeight)))
      }
      let wrapped = (text as NSString).boundingRect(
        with: CGSize(width: maxWidth, height: .greatestFiniteMagnitude),
        options: [.usesLineFragmentOrigin, .usesFontLeading],
        attributes: attributes, context: nil)
      return (hugLines ? min(maxWidth, Double(wrapped.width)) : maxWidth, Double(wrapped.height))
    }

    /// Lays the component out in `width` and `height`. A height of 0 or less proposes no limit,
    /// so a root that fills its height gets one only once the view has been given one.
    private func layout(
      width: CGFloat, height: CGFloat = 0
    ) -> (size: CGSize, frames: [String: BBAPartFrame])? {
      let direction = layoutDirection
      let key = BBALayoutKey(props: props, width: width, height: max(height, 0), direction: direction)
      if let cached = layoutCache[key] { return cached }
      let proposedHeight = height > 0 ? Double(height) : Self.unboundedHeight
      guard
        let result = try? component.layout(
          props: props, proposed: (Double(width), proposedHeight), theme: document.theme,
          direction: direction, measure: measureText)
      else {
        return nil
      }
      let laidOut = (CGSize(width: result.size.width, height: result.size.height), result.frames)
      if layoutCache.count >= 16 { layoutCache.removeAll(keepingCapacity: true) }
      layoutCache[key] = laidOut
      return laidOut
    }

    /// The width a hugging root is laid out at when nothing bounds it: wide enough for any one-line label.
    private static let unboundedWidth: CGFloat = 100_000

    /// The height proposed when the view has none yet, for measuring.
    private static let unboundedHeight: Double = 100_000

    /// True when the root hugs its content's width (the chip preset), so it has a natural width of its own.
    private var hugsWidth: Bool { component.rootSize(props: props).width?.string == "hug" }

    /// A width of 0 or less proposes no limit for a hugging root (as `UILabel` reads it), so a host
    /// asking before layout gets the natural size rather than a truncated one.
    public override func sizeThatFits(_ size: CGSize) -> CGSize {
      let width = hugsWidth && size.width <= 0 ? Self.unboundedWidth : size.width
      return layout(width: width)?.size ?? .zero
    }

    /// A hugging root reports its natural width, so Auto Layout and stack views give it room for
    /// its whole label and narrow it only when they must.
    public override var intrinsicContentSize: CGSize {
      let natural = hugsWidth ? layout(width: Self.unboundedWidth)?.size : nil
      let height =
        bounds.width > 0 ? measuredSize.height : (natural ?? layout(width: 10_000)?.size)?.height
      return CGSize(
        width: natural?.width ?? UIView.noIntrinsicMetric,
        height: height ?? UIView.noIntrinsicMetric)
    }

    public override func layoutSubviews() {
      super.layoutSubviews()
      guard bounds.size != layoutBounds,
        let result = layout(width: bounds.width, height: bounds.height)
      else { return }
      layoutBounds = bounds.size
      if result.size.height != measuredSize.height { invalidateIntrinsicContentSize() }
      measuredSize = result.size
      appliedFrames = result.frames
      laidOutDirection = layoutDirection
      let rightToLeft = laidOutDirection == .rightToLeft
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      for (name, frame) in result.frames {
        guard let view = partViews[name], let look = shown[name] else { continue }
        let anchorX = look["anchorX"]?.number ?? 0.5
        let anchor = CGPoint(x: rightToLeft ? 1 - anchorX : anchorX, y: look["anchorY"]?.number ?? 0.5)
        view.layer.anchorPoint = anchor
        view.bounds = CGRect(x: 0, y: 0, width: frame.width, height: frame.height)
        view.layer.position = CGPoint(
          x: frame.x + anchor.x * frame.width, y: frame.y + anchor.y * frame.height)
        if let side = solids[name]?.side {
          side.anchorPoint = anchor
          side.bounds = view.bounds
          side.position = view.layer.position
        }
      }
      resizeTimelines()
      hasLaidOut = true
      appliedLooks.removeAll()
      if usesLiveClock {
        apply(currentRenderedLooks(currentStateLooks()))
      } else {
        apply(settled)
      }
      CATransaction.commit()
      if playing != nil && !usesLiveClock { restartTimelineAnimations() }
    }

    // MARK: - Views and looks

    private func buildViews() {
      for part in component.parts {
        let view: UIView
        switch part.kind {
        case .text: view = UILabel()
        case .ellipse, .path: view = ShapeView()
        case .group, .rect: view = UIView()
        case .image: view = UIImageView()
        }
        view.isUserInteractionEnabled = false
        view.accessibilityIdentifier = part.name
        if let label = view as? UILabel { label.numberOfLines = 0 }
        partViews[part.name] = view
        let parent = part.parent.flatMap { partViews[$0] } ?? self
        parent.addSubview(view)
        if part.kind == .path {
          let wrap = CAShapeLayer()
          wrap.fillColor = nil
          wrap.lineCap = .round
          wrap.lineJoin = .round
          wrap.strokeEnd = 0
          view.layer.addSublayer(wrap)
          pathTrimWraps[part.name] = wrap
          let gradient = CAGradientLayer()
          let mask = CAShapeLayer()
          gradient.mask = mask
          view.layer.addSublayer(gradient)
          pathGradients[part.name] = (gradient, mask)
        }
        if part.kind.isSolid {
          let solid = SolidLayers()
          parent.layer.insertSublayer(solid.side, below: view.layer)
          solids[part.name] = solid
        }
      }
      for (name, solid) in solids {
        partViews[name]?.layer.insertSublayer(solid.strokeWrap, at: 0)
        partViews[name]?.layer.insertSublayer(solid.stroke, at: 0)
        partViews[name]?.layer.insertSublayer(solid.gradient, at: 0)
        partViews[name]?.layer.insertSublayer(solid.fill, at: 0)
        partViews[name]?.layer.addSublayer(solid.shade)
      }
      buildGooLayers()
    }

    /// Text, fonts and anchors, which states never change.
    private func applyStatic() {
      guard let looks = try? cachedLooks(current) else { return }
      let fields = staticFieldsOf(looks)
      guard fields != staticFields else { return }
      staticFields = fields
      for part in component.parts where part.kind == .text {
        guard let label = partViews[part.name] as? UILabel, let look = looks[part.name] else {
          continue
        }
        let style = look["style"]?.text ?? ""
        let font = resolveFont(style)
        label.font = font
        // Lines line up with the layout direction's leading edge (spec §4.1); each paragraph's own
        // direction comes from its text, as UIKit's natural writing direction reads it.
        let align = look["textAlign"]?.text
        let leading: NSTextAlignment = layoutDirection == .rightToLeft ? .right : .left
        let trailing: NSTextAlignment = layoutDirection == .rightToLeft ? .left : .right
        let alignment: NSTextAlignment = align == "center" ? .center : align == "end" ? trailing : leading
        label.textAlignment = alignment
        let minScale = look["minScale"]?.number ?? 1
        label.numberOfLines = minScale < 1 ? 1 : Int(look["maxLines"]?.number ?? 0)
        label.lineBreakMode = label.numberOfLines > 0 ? .byTruncatingTail : .byWordWrapping
        label.adjustsFontSizeToFitWidth = minScale < 1
        label.minimumScaleFactor = CGFloat(min(max(minScale, 0.01), 1))
        label.baselineAdjustment = .alignCenters
        let text = look["text"]?.text ?? ""
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = alignment
        paragraph.lineBreakMode = label.lineBreakMode
        // Text with no letter (digits, `9:41`, `+5`) takes the layout direction; the rest reads its own.
        let hasLetter = text.unicodeScalars.contains { $0.properties.isAlphabetic }
        paragraph.baseWritingDirection =
          hasLetter ? .natural : layoutDirection == .rightToLeft ? .rightToLeft : .leftToRight
        label.attributedText = NSAttributedString(
          string: text, attributes: [.font: font, .kern: tracking(style), .paragraphStyle: paragraph])
      }
      for part in component.parts where part.kind == .image {
        guard let view = partViews[part.name] as? UIImageView, let look = looks[part.name] else {
          continue
        }
        view.image = BBAImages.cgImage(named: look["src"]?.text ?? "").map { UIImage(cgImage: $0) }
        view.contentMode = look["fit"]?.text == "cover" ? .scaleAspectFill : .scaleAspectFit
        view.clipsToBounds = look["fit"]?.text == "cover"
      }
    }

    static func transform(_ look: BBALook) -> CATransform3D {
      func value(_ field: String, _ fallback: Double) -> CGFloat {
        CGFloat(look[field]?.number ?? fallback)
      }
      let scale = value("scale", 1)
      var matrix = CATransform3DMakeScale(scale * value("scaleX", 1), scale * value("scaleY", 1), 1)
      matrix = CATransform3DConcat(matrix, CATransform3DMakeRotation(value("rotate", 0), 0, 0, 1))
      return CATransform3DConcat(
        matrix, CATransform3DMakeTranslation(value("translateX", 0), value("translateY", 0), 0))
    }

    static func cgColor(_ value: BBALookValue?) -> CGColor? {
      guard let parts = value?.vector, parts.count == 4 else { return nil }
      return CGColor(srgbRed: parts[0], green: parts[1], blue: parts[2], alpha: parts[3])
    }

    /// Puts `looks` on the layers as model values, with no animation, mirrored under RTL (spec §4.1).
    func apply(_ logical: [String: BBALook]) {
      guard hasLaidOut else { return }
      let looks = drawn(logical)
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      for part in component.parts {
        guard let view = partViews[part.name], let look = looks[part.name],
          appliedLooks[part.name] != look
        else { continue }
        let opacity = min(max(look["opacity"]?.number ?? 1, 0), 1)
        let prevOpacity = appliedLooks[part.name].map { min(max($0["opacity"]?.number ?? 1, 0), 1) }
        if opacity <= 0 && prevOpacity == 0 && part.children.isEmpty {
          appliedLooks[part.name] = look
          continue
        }
        appliedLooks[part.name] = look
        switch part.kind {
        case .group, .image:
          view.layer.transform = Self.transform(look)
          view.layer.opacity = Float(opacity)
        case .text:
          view.layer.transform = Self.transform(look)
          view.layer.opacity = Float(opacity)
          if let label = view as? UILabel, let color = Self.cgColor(look["color"]) {
            label.textColor = UIColor(cgColor: color)
          }
        case .path:
          if let shapeLayer = view.layer as? CAShapeLayer {
            let bounds = shapeLayer.bounds
            let drawing = Self.pathDrawing(look, bounds: bounds)
            shapeLayer.transform = Self.transform(look)
            shapeLayer.opacity = Float(opacity)
            shapeLayer.path = drawing
            shapeLayer.fillColor = Self.cgColor(look["fill"])
            let strokeWidth = look["strokeWidth"]?.number ?? 0
            // The trim window (spec §3.1): `trimEnd` / `trimOffset` included, a wrapped window's second piece
            // drawn on `pathTrimWraps`, as the keyframed path in `layerValues` does.
            let pieces = BBATrim.pathTrimSegments(look)
            let clampedStart = min(max(look["trimStart"]?.number ?? 0, 0), 1)
            let main = pieces.first ?? (clampedStart, clampedStart)
            shapeLayer.strokeColor = Self.cgColor(look["stroke"])
            shapeLayer.lineWidth = CGFloat(strokeWidth)
            shapeLayer.strokeStart = CGFloat(main.start)
            shapeLayer.strokeEnd = CGFloat(max(main.end, main.start))
            shapeLayer.lineCap = .round
            shapeLayer.lineJoin = .round
            if let wrap = pathTrimWraps[part.name] {
              let second = pieces.count > 1 ? pieces[1] : nil
              wrap.bounds = CGRect(origin: .zero, size: bounds.size)
              wrap.position = CGPoint(x: bounds.midX, y: bounds.midY)
              wrap.path = drawing
              wrap.strokeColor = shapeLayer.strokeColor
              wrap.lineWidth = CGFloat(strokeWidth)
              wrap.strokeStart = CGFloat(second?.start ?? 0)
              wrap.strokeEnd = CGFloat(second?.end ?? 0)
            }
            if let gradient = pathGradients[part.name] {
              let gradVector = look["gradient"]?.vector ?? []
              let hasGradient = gradVector.count >= 15
              if hasGradient {
                gradient.gradient.isHidden = false
                for (keyPath, value) in Self.gradientValues(gradVector, bounds: bounds) {
                  gradient.gradient.setValue(value, forKeyPath: keyPath)
                }
                gradient.mask.bounds = CGRect(origin: .zero, size: bounds.size)
                gradient.mask.position = CGPoint(x: bounds.midX, y: bounds.midY)
                gradient.mask.path = drawing
              } else if !gradient.gradient.isHidden {
                gradient.gradient.isHidden = true
                gradient.gradient.colors = nil
                gradient.mask.path = nil
              }
            }
          }
        case .rect, .ellipse:
          for (layer, values) in layerValues(part, look) {
            for (keyPath, value) in values { layer.setValue(value, forKeyPath: keyPath) }
          }
          applyClip(part, look, view.layer)
          if part.kind == .rect {
            let corners = look["cornerRadius"]?.vector ?? [0, 0, 0, 0]
            var masked: CACornerMask = []
            if corners[0] > 0 { masked.insert(.layerMinXMinYCorner) }
            if corners[1] > 0 { masked.insert(.layerMaxXMinYCorner) }
            if corners[2] > 0 { masked.insert(.layerMaxXMaxYCorner) }
            if corners[3] > 0 { masked.insert(.layerMinXMaxYCorner) }
            view.layer.maskedCorners = masked
            view.layer.cornerCurve =
              BBACorners.isContinuous(Self.cornerStyle(look)) ? .continuous : .circular
          }
        }
      }
      if !gooLayers.isEmpty {
        for (layer, values) in gooValues(looks) {
          for (keyPath, value) in values { layer.setValue(value, forKeyPath: keyPath) }
        }
      }
      CATransaction.commit()
    }

    /// The settled looks with a frozen timeline frame on top, if a preview froze one.
    var settled: [String: BBALook] {
      guard let frozen else { return shown }
      return frozen.timeline.apply(atFrame: frozen.frame, to: shown)
    }

    // MARK: - States and transitions

    func computeState() -> String {
      forced ?? component.state(props: props, inputs: inputs)
    }

    /// Looks on screen now: the running transition sampled at this moment, or the settled looks.
    func onScreen() -> [String: BBALook] {
      guard let running else { return shown }
      let frame = (CACurrentMediaTime() - running.start) * document.fps
      guard frame < running.transition.frames else { return running.to }
      return BBAComponent.sample(
        running.transition, from: running.from, to: running.to, frame: frame, fps: document.fps)
    }

    /// Current state looks, advancing any active state transition and clearing it once settled.
    func currentStateLooks() -> [String: BBALook] {
      guard let running else { return shown }
      let frame = (CACurrentMediaTime() - running.start) * document.fps
      if frame >= running.transition.frames {
        self.running = nil
        return running.to
      }
      return BBAComponent.sample(
        running.transition, from: running.from, to: running.to, frame: frame, fps: document.fps)
    }

    func refresh() {
      let next = computeState()
      guard let target = try? cachedLooks(next) else { return }
      let previous = current
      let from = onScreen()
      current = next
      if next != previous { onStateChange?(next) }
      let transition =
        next == previous || reduceMotion
        ? continuingTransition()
        : component.transition(from: previous, to: next, fps: document.fps, theme: document.theme)
      shown = target
      guard hasLaidOut else {
        running = nil
        syncStateTimeline(initial: false, previousState: previous)
        return
      }
      if hasTransitionAnimations {
        removeAnimations(prefix: "bba.")
        hasTransitionAnimations = false
      }
      if let transition {
        running = (transition, from, target, CACurrentMediaTime())
      } else {
        running = nil
      }
      syncStateTimeline(initial: false, previousState: previous)
      if usesLiveClock {
        if hasTimelineAnimations {
          removeAnimations(prefix: Self.timelineKeyPrefix)
          hasTimelineAnimations = false
        }
        apply(currentRenderedLooks(currentStateLooks()))
        return
      }
      if playing != nil || frozen != nil {
        apply(settled)
        if playing != nil { restartTimelineAnimations() }
        return
      }
      apply(currentRenderedLooks(target))
      if let running {
        addAnimations(running.transition, from: running.from, to: running.to, begin: running.start)
        hasTransitionAnimations = true
      }
    }

    /// Computes base looks + active timeline + active pose crossfade blend (before reactive bindings).
    func basePoseWithBlend(_ looks: [String: BBALook]) -> [String: BBALook] {
      let target: [String: BBALook]
      if let run = playing {
        target = run.timeline.apply(atFrame: run.frame, to: looks)
      } else if let frozen {
        target = frozen.timeline.apply(atFrame: frozen.frame, to: looks)
      } else {
        target = looks
      }
      guard let blend = timelineBlend else { return target }
      let elapsedMs = (CACurrentMediaTime() - blend.start) * 1000.0
      let rawT = blend.durationMs > 0 ? elapsedMs / blend.durationMs : 1.0
      if rawT >= 1.0 {
        timelineBlend = nil
        return target
      }
      let eased = blend.easing.progress(max(0, rawT), segmentSeconds: blend.durationMs / 1000.0)
      return BBAComponent.blend(blend.from, target, progress: eased)
    }

    /// Computes final looks including pose crossfade and reactive spring bindings, starting the display link if needed.
    func currentRenderedLooks(_ looks: [String: BBALook]) -> [String: BBALook] {
      let base = basePoseWithBlend(looks)
      let needsTransitionTick = running != nil && usesLiveClock
      if !component.hasBindings {
        if playing == nil && (timelineBlend != nil || needsTransitionTick) {
          startOverlayClock()
        } else {
          overlayClock.stop()
        }
        return base
      }
      let now = CACurrentMediaTime()
      let dt = lastBindingTime.map { max(0, now - $0) } ?? 0
      lastBindingTime = now
      let stepped = component.stepBindings(
        looks: base,
        states: &bindingStates,
        props: props,
        inputs: inputs,
        state: current,
        fps: document.fps,
        size: laidOutSize,
        pointer: pointer,
        dt: dt,
        reduceMotion: reduceMotion,
        theme: document.theme
      )
      if playing == nil && (stepped.active || timelineBlend != nil || needsTransitionTick) {
        startOverlayClock()
      } else {
        if !stepped.active { lastBindingTime = nil }
        overlayClock.stop()
      }
      return stepped.looks
    }

    func startOverlayClock() {
      guard !overlayClock.isRunning else { return }
      overlayClock.start { [weak self] in
        guard let self else { return }
        let rendered = self.currentRenderedLooks(self.currentStateLooks())
        self.apply(rendered)
      }
    }

    /// The rest of a state transition still easing when the looks change within the same state
    /// (another prop changed mid-press or mid-lift): it eases on from the look on screen to the
    /// new target over the time it had left, rather than snapping to its end. Nil when none runs.
    private func continuingTransition() -> BBAComponentTransition? {
      guard !reduceMotion, let running else { return nil }
      let elapsed = (CACurrentMediaTime() - running.start) * document.fps
      let left = running.transition.frames - elapsed
      return left > 1 ? (left, running.transition.easing, running.transition.colors) : nil
    }

    /// Bakes the transition into keyframes for every layer value that changes, at 120 Hz.
    private func addAnimations(
      _ transition: BBAComponentTransition, from: [String: BBALook],
      to: [String: BBALook], begin: CFTimeInterval
    ) {
      let changing = Set(to.keys.filter { from[$0] != to[$0] })
      guard !changing.isEmpty else { return }
      let from = from.filter { changing.contains($0.key) }
      let to = to.filter { changing.contains($0.key) }
      let duration = transition.frames / document.fps
      let count = max(2, Int((duration * 120).rounded(.up)) + 1)
      let samples = (0..<count).map { index in
        BBAComponent.sample(
          transition, from: from, to: to,
          frame: transition.frames * Double(index) / Double(count - 1), fps: document.fps)
      }
      addKeyframes(samples, duration: duration, prefix: "bba.", begin: begin, parts: changing)
    }

    func emit(_ name: String, value: Double? = nil) {
      for handler in eventHandlers[name] ?? [] { handler(value) }
    }
  }

#endif
