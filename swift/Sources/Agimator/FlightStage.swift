import Foundation
import QuartzCore

#if canImport(SceneKit)
import SceneKit
import SwiftUI

#if canImport(AppKit) && !targetEnvironment(macCatalyst)
import AppKit
#elseif canImport(UIKit)
import UIKit
#endif

/// Generic window-wide coordinator that owns ONE persistent live `BBAScene3DView` inside a GPU-transformed
/// native host and flies it smoothly between registered source and destination slots using a BrainblastAnimator
/// flight timeline (e.g. `scene3d.flight.timeline`).
@MainActor
public final class BBAFlightStageController: ObservableObject {
  @Published public private(set) var hiddenSourceKey: String?
  @Published public private(set) var isVisible: Bool = false
  @Published public private(set) var isFlying: Bool = false
  @Published public private(set) var currentState: String
  @Published public private(set) var isCustomOrbit: Bool = false

  public let document: BBADocument
  public let sceneController: BBAScene3DController
  public let baseStageSize: CGFloat
  public let stageWidthScale: CGFloat
  public let stageHeightScale: CGFloat
  public let coordinateSpaceName: String

  public var onEvent: ((String) -> Void)?
  public var onCue: ((String, Double?) -> Void)?
  public var onPoseChanged: ((BBAScene3DEvaluatedPose) -> Void)?
  public var onPresentationChanged: (() -> Void)?

  weak var hostView: BBAFlightHostView?

  private var slotRects: [String: CGRect] = [:]
  private var activeDestinationKey: String?
  private var activeSourceKey: String?
  private var isAwaitingDestination: Bool = false
  private var arrivalState: String?
  private var currentCenter: CGPoint = CGPoint(x: 560, y: 260)
  private var currentScale: CGFloat = 1.0

  private var flightPlayer: BBAPlayer?
  private var arrivalTask: Task<Void, Never>?
  private var resolveColor: BBAColorResolver?

  public init(
    document: BBADocument,
    params: [String: Double] = [:],
    resolveColor: BBAColorResolver? = nil,
    coordinateSpaceName: String = "BBAFlightWindow"
  ) throws {
    self.document = document
    self.resolveColor = resolveColor
    self.coordinateSpaceName = coordinateSpaceName
    let ctrl = try BBAScene3DController(document: document, params: params, resolveColor: resolveColor)
    self.sceneController = ctrl
    self.currentState = ctrl.currentState
    let flightCfg = document.scene3d?.flight
    self.baseStageSize = CGFloat(flightCfg?.baseStageSize ?? 224)
    self.stageWidthScale = CGFloat(flightCfg?.stageWidthScale ?? 2.15)
    self.stageHeightScale = CGFloat(flightCfg?.stageHeightScale ?? 1.68)

    ctrl.onPoseChanged = { [weak self] pose in
      guard let self else { return }
      self.currentState = ctrl.currentState
      self.isCustomOrbit = ctrl.isCustomOrbit
      self.hostView?.applyPose(pose)
      self.onPoseChanged?(pose)
    }
    ctrl.onCue = { [weak self] cue, value in
      self?.onCue?(cue, value)
    }
    ctrl.onEvent = { [weak self] event in
      self?.onEvent?(event)
    }
  }

  func attachHost(_ view: BBAFlightHostView) {
    self.hostView = view
    view.configure(scene3d: sceneController.scene3d)
    view.applyPose(sceneController.currentPose)
    syncHostTransform()
  }

  public func registerSlotRect(_ rect: CGRect, for key: String) {
    guard rect.width > 8, rect.height > 8 else { return }
    slotRects[key] = rect
  }

  public func updateDestinationRect(_ rect: CGRect, for key: String) {
    guard key == activeDestinationKey, rect.width > 8, rect.height > 8 else { return }

    if isAwaitingDestination {
      isAwaitingDestination = false
      let targetArrival = arrivalState
      startFlight(
        fromCenter: currentCenter,
        fromScale: currentScale,
        toCenter: CGPoint(x: rect.midX, y: rect.midY),
        toScale: rect.width / baseStageSize,
        onComplete: nil
      )
      if let targetArrival {
        let delayMs = Int(document.scene3d?.flight?.openDelayMs ?? 45)
        arrivalTask?.cancel()
        arrivalTask = Task { [weak self] in
          try? await Task.sleep(for: .milliseconds(delayMs))
          guard !Task.isCancelled else { return }
          await MainActor.run {
            guard let self, self.activeDestinationKey == key, self.isVisible else { return }
            self.sceneController.transition(to: targetArrival)
            self.currentState = self.sceneController.currentState
          }
        }
      }
    } else if !isFlying && isVisible {
      currentCenter = CGPoint(x: rect.midX, y: rect.midY)
      currentScale = rect.width / baseStageSize
      syncHostTransform()
    }
  }

  /// Lifts the persistent 3D object from `sourceKey`, flies it smoothly via `scene3d.flight.timeline`
  /// into `destinationKey`, and optionally transitions to `arrivalState` mid-flight.
  public func present(
    params: [String: Double] = [:],
    colorSlots: [String: BBARGBA] = [:],
    imageSlots: [String: BBAPlatformImage] = [:],
    componentTextures: [String: BBAComponentTexture] = [:],
    fromKey sourceKey: String?,
    destinationKey: String,
    startState: String? = nil,
    arrivalState: String? = nil
  ) {
    flightPlayer?.stop()
    flightPlayer = nil
    arrivalTask?.cancel()
    arrivalTask = nil

    self.activeDestinationKey = destinationKey
    self.activeSourceKey = sourceKey
    self.arrivalState = arrivalState

    sceneController.updateParams(params, colorSlots: colorSlots)
    hostView?.updateParams(scene3d: sceneController.scene3d)
    hostView?.resetPeelCache()
    for (slot, color) in colorSlots { hostView?.setSlotColorForce(color, for: slot) }
    for (slot, img) in imageSlots { hostView?.setSlotImage(img, for: slot) }
    for (slot, comp) in componentTextures { hostView?.setComponentTexture(comp, for: slot) }

    sceneController.snap(to: startState ?? sceneController.scene3d.initialState)
    currentState = sceneController.currentState
    isCustomOrbit = false

    if let startRect = sourceKey.flatMap({ slotRects[$0] }) {
      currentCenter = CGPoint(x: startRect.midX, y: startRect.midY)
      currentScale = startRect.width / baseStageSize
    } else {
      currentCenter = CGPoint(x: 560, y: 240)
      currentScale = 0.88
    }

    isFlying = true
    isAwaitingDestination = true
    isVisible = true
    hiddenSourceKey = sourceKey

    hostView?.applyPose(sceneController.currentPose)
    syncHostTransform()
  }

  /// Flies the live 3D object straight back to its source slot while smoothly returning to `returnState`.
  public func dismissBackToSource(returnState: String? = nil, afterFlight: @escaping () -> Void) {
    flightPlayer?.stop()
    flightPlayer = nil
    arrivalTask?.cancel()
    arrivalTask = nil

    let targetState = returnState ?? sceneController.scene3d.initialState
    if sceneController.currentState != targetState || sceneController.isCustomOrbit {
      sceneController.transition(to: targetState)
      currentState = sceneController.currentState
    }

    let returnKey = activeSourceKey
    let targetRect = returnKey.flatMap { slotRects[$0] }

    activeDestinationKey = nil
    isAwaitingDestination = false
    isFlying = true
    syncHostTransform()

    afterFlight()

    if let targetRect {
      startFlight(
        fromCenter: currentCenter,
        fromScale: currentScale,
        toCenter: CGPoint(x: targetRect.midX, y: targetRect.midY),
        toScale: targetRect.width / baseStageSize,
        onComplete: { [weak self] in
          guard let self, self.activeDestinationKey == nil else { return }
          self.hiddenSourceKey = nil
          self.isVisible = false
          self.isFlying = false
          self.activeSourceKey = nil
          self.syncHostTransform()
        }
      )
    } else {
      hideImmediately()
    }
  }

  public func hideImmediately() {
    flightPlayer?.stop()
    flightPlayer = nil
    arrivalTask?.cancel()
    arrivalTask = nil
    activeDestinationKey = nil
    activeSourceKey = nil
    hiddenSourceKey = nil
    isAwaitingDestination = false
    isVisible = false
    isFlying = false
    syncHostTransform()
  }

  public func setSlotImage(_ image: BBAPlatformImage?, for slot: String) {
    hostView?.setSlotImage(image, for: slot)
  }

  public func setComponentTexture(_ spec: BBAComponentTexture, for name: String) {
    hostView?.setComponentTexture(spec, for: name)
  }

  public func setSlotColor(_ rgba: BBARGBA, for slot: String) {
    hostView?.setSlotColorForce(rgba, for: slot)
  }

  public func transition(to state: String) {
    sceneController.transition(to: state)
    currentState = sceneController.currentState
    isCustomOrbit = sceneController.isCustomOrbit
  }

  public func runAction(_ name: String, onComplete: (() -> Void)? = nil) {
    sceneController.runAction(name, onComplete: onComplete)
  }

  public func holdPeel(sheetNode: String, progress: Double, forward: Bool = true) {
    sceneController.clearOrbit()
    sceneController.holdPeel(sheetNode: sheetNode, progress: progress, forward: forward)
  }

  public func clearOrbit() {
    sceneController.clearOrbit()
    isCustomOrbit = false
  }

  private func startFlight(
    fromCenter: CGPoint,
    fromScale: CGFloat,
    toCenter: CGPoint,
    toScale: CGFloat,
    onComplete: (() -> Void)?
  ) {
    flightPlayer?.stop()
    flightPlayer = nil
    isFlying = true
    syncHostTransform()

    let cfg = document.scene3d?.flight
    let tlName = cfg?.timeline ?? "bookFlight"
    let targetName = cfg?.target ?? "transition"
    let progressProp = cfg?.progressProp ?? "x-flight"

    guard document.timelines[tlName] != nil else {
      currentCenter = toCenter
      currentScale = toScale
      isFlying = false
      syncHostTransform()
      onComplete?()
      return
    }

    do {
      let player = try BBAPlayer(
        document: document,
        timeline: tlName,
        layers: [:],
        params: sceneController.timelineParams,
        scene: nil,
        resolveColor: resolveColor
      )
      player.onFrame { [weak self] frame, _ in
        guard let self else { return }
        let t = CGFloat(frame[targetName]?[progressProp]?.scalar ?? 1.0)
        self.currentCenter = CGPoint(
          x: fromCenter.x + (toCenter.x - fromCenter.x) * t,
          y: fromCenter.y + (toCenter.y - fromCenter.y) * t
        )
        self.currentScale = fromScale + (toScale - fromScale) * t
        self.syncHostTransform()
      }
      player.onEnd { [weak self] in
        guard let self else { return }
        self.currentCenter = toCenter
        self.currentScale = toScale
        self.isFlying = false
        self.syncHostTransform()
        onComplete?()
      }
      self.flightPlayer = player
      player.play()
    } catch {
      NSLog("BrainblastAnimator: Failed to start flight timeline \(tlName): \(error)")
      currentCenter = toCenter
      currentScale = toScale
      isFlying = false
      syncHostTransform()
      onComplete?()
    }
  }

  private func syncHostTransform() {
    hostView?.updatePresentation(
      isVisible: isVisible,
      isInteractive: isVisible && !isFlying,
      center: currentCenter,
      scale: currentScale
    )
    onPresentationChanged?()
  }
}

// MARK: - Native Host View (macOS AppKit & iOS UIKit)

#if canImport(AppKit) && !targetEnvironment(macCatalyst)
@MainActor
final class BBAFlightHostView: NSView {
  private let stageWidth: CGFloat
  private let stageHeight: CGFloat
  private let sceneView: BBAScene3DView
  private weak var controller: BBAFlightStageController?

  private var itemVisible: Bool = false
  private var itemInteractive: Bool = false
  private var itemCenter: CGPoint = CGPoint(x: 560, y: 260)
  private var itemScale: CGFloat = 1.0

  override var isFlipped: Bool { true }

  init(stageWidth: CGFloat, stageHeight: CGFloat, controller: BBAFlightStageController) {
    self.stageWidth = stageWidth
    self.stageHeight = stageHeight
    self.controller = controller
    self.sceneView = BBAScene3DView(frame: CGRect(x: 0, y: 0, width: stageWidth, height: stageHeight))
    super.init(frame: .zero)

    wantsLayer = true
    layer?.backgroundColor = NSColor.clear.cgColor
    sceneView.wantsLayer = true
    sceneView.isHidden = true
    addSubview(sceneView)

    let pan = NSPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    sceneView.addGestureRecognizer(pan)

    let click = NSClickGestureRecognizer(target: self, action: #selector(handleClick(_:)))
    sceneView.addGestureRecognizer(click)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func hitTest(_ point: NSPoint) -> NSView? {
    guard itemVisible && itemInteractive else { return nil }
    let localPoint = convert(point, from: superview)
    let baseSize = controller?.baseStageSize ?? 224
    let hitW = stageWidth * itemScale
    let hitH = baseSize * 1.14 * itemScale
    let hitRect = CGRect(
      x: itemCenter.x - hitW * 0.5,
      y: itemCenter.y - hitH * 0.5,
      width: hitW,
      height: hitH
    )
    return hitRect.contains(localPoint) ? sceneView : nil
  }

  func configure(scene3d: BBAScene3D) { sceneView.configure(scene3d: scene3d) }
  func updateParams(scene3d: BBAScene3D) { sceneView.updateParams(scene3d: scene3d) }
  func resetPeelCache() { sceneView.resetPeelCache() }
  func setSlotImage(_ image: BBAPlatformImage?, for slot: String) { sceneView.setSlotImage(image, for: slot) }
  func setComponentTexture(_ spec: BBAComponentTexture, for name: String) { sceneView.setComponentTexture(spec, for: name) }
  func setSlotColorForce(_ rgba: BBARGBA, for slot: String) { sceneView.setSlotColorForce(rgba, for: slot) }
  func applyPose(_ pose: BBAScene3DEvaluatedPose) { sceneView.applyPose(pose) }

  func updatePresentation(isVisible: Bool, isInteractive: Bool, center: CGPoint, scale: CGFloat) {
    itemVisible = isVisible
    itemInteractive = isInteractive
    itemCenter = center
    itemScale = max(scale, 0.05)

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    sceneView.isHidden = !isVisible
    sceneView.isPlaying = isVisible
    if sceneView.frame.size != CGSize(width: stageWidth, height: stageHeight) {
      sceneView.frame = CGRect(x: 0, y: 0, width: stageWidth, height: stageHeight)
    }
    let tx = center.x - (stageWidth * itemScale) * 0.5
    let ty = center.y - (stageHeight * itemScale) * 0.5
    sceneView.layer?.transform = CATransform3DConcat(
      CATransform3DMakeScale(itemScale, itemScale, 1.0),
      CATransform3DMakeTranslation(tx, ty, 0)
    )
    CATransaction.commit()
  }

  @objc private func handlePan(_ recognizer: NSPanGestureRecognizer) {
    let t = recognizer.translation(in: self)
    let size = CGSize(width: t.x, height: t.y)
    switch recognizer.state {
    case .began, .changed:
      controller?.sceneController.handleDragChanged(translation: size)
    case .ended, .cancelled:
      controller?.sceneController.handleDragEnded(translation: size)
    default:
      break
    }
  }

  @objc private func handleClick(_ recognizer: NSClickGestureRecognizer) {
    let loc = recognizer.location(in: sceneView)
    let normX = Double(loc.x / max(stageWidth, 1))
    controller?.sceneController.handleTap(normalizedX: normX)
  }
}

private struct BBAFlightHostRepresentable: NSViewRepresentable {
  let controller: BBAFlightStageController

  func makeNSView(context: Context) -> BBAFlightHostView {
    let host = BBAFlightHostView(
      stageWidth: controller.baseStageSize * controller.stageWidthScale,
      stageHeight: controller.baseStageSize * controller.stageHeightScale,
      controller: controller
    )
    controller.attachHost(host)
    return host
  }

  func updateNSView(_ nsView: BBAFlightHostView, context: Context) {
    if controller.hostView !== nsView { controller.attachHost(nsView) }
  }
}

#elseif canImport(UIKit)
@MainActor
final class BBAFlightHostView: UIView {
  private let stageWidth: CGFloat
  private let stageHeight: CGFloat
  private let sceneView: BBAScene3DView
  private weak var controller: BBAFlightStageController?

  private var itemVisible: Bool = false
  private var itemInteractive: Bool = false
  private var itemCenter: CGPoint = .zero
  private var itemScale: CGFloat = 1.0

  init(stageWidth: CGFloat, stageHeight: CGFloat, controller: BBAFlightStageController) {
    self.stageWidth = stageWidth
    self.stageHeight = stageHeight
    self.controller = controller
    self.sceneView = BBAScene3DView(frame: CGRect(x: 0, y: 0, width: stageWidth, height: stageHeight))
    super.init(frame: .zero)

    backgroundColor = .clear
    sceneView.isHidden = true
    addSubview(sceneView)

    let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    sceneView.addGestureRecognizer(pan)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    sceneView.addGestureRecognizer(tap)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard itemVisible && itemInteractive else { return nil }
    let baseSize = controller?.baseStageSize ?? 224
    let hitW = stageWidth * itemScale
    let hitH = baseSize * 1.14 * itemScale
    let hitRect = CGRect(x: itemCenter.x - hitW * 0.5, y: itemCenter.y - hitH * 0.5, width: hitW, height: hitH)
    return hitRect.contains(point) ? sceneView : nil
  }

  func configure(scene3d: BBAScene3D) { sceneView.configure(scene3d: scene3d) }
  func updateParams(scene3d: BBAScene3D) { sceneView.updateParams(scene3d: scene3d) }
  func resetPeelCache() { sceneView.resetPeelCache() }
  func setSlotImage(_ image: BBAPlatformImage?, for slot: String) { sceneView.setSlotImage(image, for: slot) }
  func setComponentTexture(_ spec: BBAComponentTexture, for name: String) { sceneView.setComponentTexture(spec, for: name) }
  func setSlotColorForce(_ rgba: BBARGBA, for slot: String) { sceneView.setSlotColorForce(rgba, for: slot) }
  func applyPose(_ pose: BBAScene3DEvaluatedPose) { sceneView.applyPose(pose) }

  func updatePresentation(isVisible: Bool, isInteractive: Bool, center: CGPoint, scale: CGFloat) {
    itemVisible = isVisible
    itemInteractive = isInteractive
    itemCenter = center
    itemScale = max(scale, 0.05)

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    sceneView.isHidden = !isVisible
    sceneView.isPlaying = isVisible
    sceneView.bounds = CGRect(x: 0, y: 0, width: stageWidth, height: stageHeight)
    sceneView.center = center
    sceneView.layer.transform = CATransform3DMakeScale(itemScale, itemScale, 1.0)
    CATransaction.commit()
  }

  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    let t = recognizer.translation(in: self)
    let size = CGSize(width: t.x, height: t.y)
    switch recognizer.state {
    case .began, .changed:
      controller?.sceneController.handleDragChanged(translation: size)
    case .ended, .cancelled:
      controller?.sceneController.handleDragEnded(translation: size)
    default:
      break
    }
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    let loc = recognizer.location(in: sceneView)
    let normX = Double(loc.x / max(stageWidth, 1))
    controller?.sceneController.handleTap(normalizedX: normX)
  }
}

private struct BBAFlightHostRepresentable: UIViewRepresentable {
  let controller: BBAFlightStageController

  func makeUIView(context: Context) -> BBAFlightHostView {
    let host = BBAFlightHostView(
      stageWidth: controller.baseStageSize * controller.stageWidthScale,
      stageHeight: controller.baseStageSize * controller.stageHeightScale,
      controller: controller
    )
    controller.attachHost(host)
    return host
  }

  func updateUIView(_ uiView: BBAFlightHostView, context: Context) {
    if controller.hostView !== uiView { controller.attachHost(uiView) }
  }
}
#endif

// MARK: - SwiftUI Overlay & Slot Tracking Modifiers

/// Top-level SwiftUI overlay that hosts the single persistent live 3D object above your window content.
public struct BBAFlightStageOverlay: View {
  public let controller: BBAFlightStageController

  public init(controller: BBAFlightStageController) {
    self.controller = controller
  }

  public var body: some View {
    BBAFlightHostRepresentable(controller: controller)
  }
}

/// Invisible destination frame tracker that docks the flying 3D object at the exact target coordinates.
public struct BBAFlightDestinationAnchor: View {
  public let destinationKey: String
  public let size: CGFloat
  public let controller: BBAFlightStageController

  public init(destinationKey: String, size: CGFloat, controller: BBAFlightStageController) {
    self.destinationKey = destinationKey
    self.size = size
    self.controller = controller
  }

  public var body: some View {
    Color.clear
      .frame(width: size, height: size)
      .background(
        GeometryReader { geo in
          let rect = geo.frame(in: .named(controller.coordinateSpaceName))
          Color.clear
            .onAppear { controller.updateDestinationRect(rect, for: destinationKey) }
            .onChange(of: rect) { _, newRect in controller.updateDestinationRect(newRect, for: destinationKey) }
        }
      )
  }
}

private struct BBAFlightStageKey: EnvironmentKey {
  static let defaultValue: BBAFlightStageController? = nil
}

public extension EnvironmentValues {
  var bbaFlightStage: BBAFlightStageController? {
    get { self[BBAFlightStageKey.self] }
    set { self[BBAFlightStageKey.self] = newValue }
  }
}

public extension View {
  /// Reports this view's live window rect to the enclosing `BBAFlightStageController` so the shared 3D object
  /// lifts off and lands on the exact same pixel.
  func bbaFlightSourceSlot(id: String?, isHidden: Bool) -> some View {
    modifier(BBAFlightSourceSlotModifier(slotID: id, isHidden: isHidden))
  }
}

private struct BBAFlightSourceSlotModifier: ViewModifier {
  let slotID: String?
  let isHidden: Bool
  @Environment(\.bbaFlightStage) private var flightStage

  func body(content: Content) -> some View {
    if let slotID {
      content
        .opacity(isHidden ? 0 : 1)
        .background(
          GeometryReader { geo in
            let spaceName = flightStage?.coordinateSpaceName ?? "BBAFlightWindow"
            let rect = geo.frame(in: .named(spaceName))
            Color.clear
              .onAppear { flightStage?.registerSlotRect(rect, for: slotID) }
              .onChange(of: rect) { _, newRect in flightStage?.registerSlotRect(newRect, for: slotID) }
          }
        )
    } else {
      content
    }
  }
}
#endif
