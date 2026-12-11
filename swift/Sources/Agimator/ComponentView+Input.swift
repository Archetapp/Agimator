#if canImport(UIKit)
  import UIKit

  // MARK: - Input

  extension BBAComponentView {
    var isComponentDisabled: Bool { component.isDisabled(props: props) }

    func setUpInput() {
      if component.hasBindings
        || component.machine.contains(where: { $0.when?.contains { $0.name == "hovered" } ?? false })
      {
        addGestureRecognizer(
          UIHoverGestureRecognizer(target: self, action: #selector(hoverChanged(_:))))
      }
    }

    /// Holds `part` as the pressed button part and sets its `<event>Pressed` input, so the machine can sink that button.
    func setPressedPart(_ part: (name: String, event: String)?) {
      let before = pressedPart
      pressedPart = part
      guard before?.event != part?.event else { return }
      if let before { inputs["\(before.event)Pressed"] = false }
      if let part { inputs["\(part.event)Pressed"] = true }
      refresh()
    }

    func setInput(_ name: String, _ value: Bool) {
      guard inputs[name] != value else { return }
      inputs[name] = value
      refresh()
    }

    /// Updates normalized pointer coordinates `[0, 1]` from the view's top-left corner, and optional hover state,
    /// for reactive bindings (spec §7.3). Under RTL bindings read `pointerX` from the right edge (spec §4.1).
    public func setPointer(x: Double, y: Double, hovered: Bool? = nil) {
      let clamped = x.isFinite ? min(1, max(0, x)) : 0.5
      let nx = layoutDirection == .rightToLeft ? 1 - clamped : clamped
      let ny = y.isFinite ? min(1, max(0, y)) : 0.5
      let moved = nx != pointer.x || ny != pointer.y
      pointer = BBAPointerLocation(x: nx, y: ny)
      if let hovered { setInput("hovered", hovered) }
      if (moved || hovered != nil) && component.hasBindings {
        apply(currentRenderedLooks(currentStateLooks()))
      }
    }

    @objc private func hoverChanged(_ recognizer: UIHoverGestureRecognizer) {
      switch recognizer.state {
      case .began, .changed:
        let loc = recognizer.location(in: self)
        let nx = bounds.width > 0 ? Double(loc.x / bounds.width) : 0.5
        let ny = bounds.height > 0 ? Double(loc.y / bounds.height) : 0.5
        setPointer(x: nx, y: ny, hovered: true)
      default:
        setInput("hovered", false)
        if component.hasBindings { apply(currentRenderedLooks(currentStateLooks())) }
      }
    }

    /// The top-most showing part under `point` that is a button of its own, if any.
    func tapPart(at point: CGPoint) -> (name: String, event: String)? {
      for part in component.parts.reversed() {
        guard let event = part.tap, let view = partViews[part.name] else { continue }
        if let opacity = shown[part.name]?["opacity"]?.number, opacity <= 0.01 { continue }
        if view.convert(view.bounds, to: self).contains(point) { return (part.name, event) }
      }
      return nil
    }

    /// Normalized tap coordinates `[0, 1]` within component bounds and optional tapped part bounds (spec §7.2),
    /// read along the layout direction: from the right edge under RTL (spec §4.1).
    func tapLocation(at point: CGPoint, partName: String? = nil) -> BBATapLocation {
      let rightToLeft = layoutDirection == .rightToLeft
      func clamp(_ value: Double) -> Double { value.isFinite ? min(1, max(0, value)) : 0.5 }
      func along(_ value: Double) -> Double { rightToLeft ? 1 - value : value }
      let x = bounds.width > 0 ? along(clamp(Double(point.x / bounds.width))) : 0.5
      let y = bounds.height > 0 ? clamp(Double(point.y / bounds.height)) : 0.5
      guard let partName, let view = partViews[partName] else {
        return BBATapLocation(x: x, y: y, partX: x, partY: y)
      }
      let rect = view.convert(view.bounds, to: self)
      let partX = rect.width > 0 ? along(clamp(Double((point.x - rect.minX) / rect.width))) : x
      let partY = rect.height > 0 ? clamp(Double((point.y - rect.minY) / rect.height)) : y
      return BBATapLocation(x: x, y: y, partX: partX, partY: partY)
    }

    /// Emits an interaction event to host listeners and plays the first matching declarative trigger (spec §7.2).
    func fireInteractionEvent(_ name: String, tap: BBATapLocation = BBATapLocation()) {
      emit(name)
      if let resolved = try? component.resolveTrigger(
        for: name, props: props, state: current, fps: document.fps, size: laidOutSize, tap: tap)
      {
        try? play(
          resolved.timeline, params: resolved.params,
          blendIn: resolved.blendIn, blendOut: resolved.blendOut, then: resolved.then)
      }
    }

    public override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
      guard !isComponentDisabled else { return false }
      setPressedPart(tapPart(at: touch.location(in: self)))
      if pressedPart != nil { return true }
      guard handlesRootTap else { return false }
      setInput("pressed", true)
      return true
    }

    /// True when the machine reads `pressed`: only then does a touch change root pressed state (spec §6).
    var readsPressed: Bool {
      component.machine.contains { $0.when?.contains { $0.name == "pressed" } ?? false }
    }

    /// True when a root touch can press or trigger a root `"tap"` event.
    var handlesRootTap: Bool {
      readsPressed || component.hasRootTapTrigger
    }

    public override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
      if pressedPart != nil { return true }
      setInput("pressed", isTouchInside)
      return true
    }

    public override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
      if let part = pressedPart {
        setPressedPart(nil)
        if let touch {
          let point = touch.location(in: self)
          if tapPart(at: point)?.name == part.name {
            fireInteractionEvent(part.event, tap: tapLocation(at: point, partName: part.name))
          }
        }
        return
      }
      let tapped = inputs["pressed"] == true && isTouchInside
      setInput("pressed", false)
      if tapped, !isComponentDisabled {
        let tap = touch.map { tapLocation(at: $0.location(in: self)) } ?? BBATapLocation()
        fireInteractionEvent("tap", tap: tap)
        sendActions(for: .primaryActionTriggered)
      }
    }

    public override func cancelTracking(with event: UIEvent?) {
      setPressedPart(nil)
      setInput("pressed", false)
    }

    // MARK: - Hit testing

    /// Lets content a host put in a part (`view(forPart:)`) take touches: the component's own part
    /// views ignore them, but a host's button, link or text view inside one gets the touch, and a
    /// touch that lands on it doesn't press the component.
    public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
      if let host = hostContent(at: point, with: event) { return host }
      return super.hitTest(point, with: event)
    }

    func hostContent(at point: CGPoint, with event: UIEvent?) -> UIView? {
      guard isUserInteractionEnabled, !isHidden, alpha > 0.01 else { return nil }
      let own = Set(partViews.values.map(ObjectIdentifier.init))
      for part in component.parts.reversed() {
        guard let partView = partViews[part.name], isShowing(partView) else { continue }
        for child in partView.subviews.reversed() where !own.contains(ObjectIdentifier(child)) {
          if let hit = child.hitTest(child.convert(point, from: self), with: event) { return hit }
        }
      }
      return nil
    }

    /// True when a part view and every part above it are visible.
    func isShowing(_ view: UIView) -> Bool {
      var current: UIView? = view
      while let candidate = current, candidate !== self {
        if candidate.isHidden || candidate.alpha <= 0.01 { return false }
        current = candidate.superview
      }
      return true
    }

    // MARK: - Focus

    public override var canBecomeFocused: Bool {
      component.accessibility.role == "button" && !isComponentDisabled
    }

    public override func didUpdateFocus(
      in context: UIFocusUpdateContext, with coordinator: UIFocusAnimationCoordinator
    ) {
      super.didUpdateFocus(in: context, with: coordinator)
      let focused = context.nextFocusedView === self
      setInput("focused", focused)
      showFocusRing(focused)
    }

    /// Outlines the ring part `offset` points outside its edge while focused (spec §7).
    func showFocusRing(_ visible: Bool) {
      focusRingLayer?.removeFromSuperlayer()
      focusRingLayer = nil
      guard visible, let ring = component.accessibility.focusRing,
        let layer = partViews[ring.part]?.layer
      else { return }
      let color = resolveColor(String(ring.color.dropFirst("token:".count)))
      let outline = CAShapeLayer()
      let inset = -CGFloat(ring.offset + ring.width / 2)
      let ringBox = layer.bounds.insetBy(dx: inset, dy: inset)
      outline.path =
        component.part(ring.part)?.kind == .ellipse
        ? CGPath(ellipseIn: ringBox, transform: nil)
        : UIBezierPath(roundedRect: ringBox, cornerRadius: layer.cornerRadius - inset).cgPath
      outline.fillColor = nil
      outline.strokeColor = CGColor(
        srgbRed: color.red, green: color.green, blue: color.blue, alpha: color.alpha)
      outline.lineWidth = CGFloat(ring.width)
      layer.addSublayer(outline)
      focusRingLayer = outline
    }

    // MARK: - Accessibility

    func updateAccessibility() {
      let accessibility = component.accessibility
      isAccessibilityElement = accessibility.role != "none"
      if let label = accessibility.label {
        accessibilityLabel =
          label.hasPrefix("=") ? props[String(label.dropFirst())]?.displayText : label
      }
      var traits: UIAccessibilityTraits = []
      switch accessibility.role {
      case "button": traits.insert(.button)
      case "image": traits.insert(.image)
      case "header": traits.insert(.header)
      default: break
      }
      if isComponentDisabled { traits.insert(.notEnabled) }
      accessibilityTraits = traits
      isEnabled = !isComponentDisabled
    }

    public override func accessibilityActivate() -> Bool {
      guard !isComponentDisabled else { return false }
      fireInteractionEvent("tap")
      sendActions(for: .primaryActionTriggered)
      return true
    }
  }
#endif
