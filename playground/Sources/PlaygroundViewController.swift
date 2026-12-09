import BrainblastAnimator
import BrainblastAnimatorLibrary
import UIKit

/// The playground's one screen: a stage whose scene origin is its center,
/// a stand-in layer for each host target, and controls to pick and replay
/// an animation. Connects to the editor on 127.0.0.1:4142 and replays every
/// edit to the animation on screen, or switches to the edited one.
@MainActor
final class PlaygroundViewController: UIViewController {
  private let stage = UIView()
  private let sceneLayer = CALayer()
  private var targetLayers: [String: CALayer] = [:]
  private let animationButton = UIButton(configuration: .gray())
  private let timelineButton = UIButton(configuration: .gray())
  private let playButton = UIButton(configuration: .filled())
  private let loopSwitch = UISwitch()
  private let statusLabel = UILabel()
  private var document: BBADocument?
  private var animationName = BBALibrary.names.first ?? ""
  private var choice = ""
  private var player: BBAPlayer?
  private var sequence: BBASequencePlayer?

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    layOut()
    load(animationName)
    let link = BBALiveLink.shared
    link.onStatus = { [weak self] status in self?.statusLabel.text = "Editor: \(status)" }
    link.onEdit = { [weak self] edit in self?.receive(edit) }
    if let url = URL(string: "http://127.0.0.1:4142/live") { link.connect(to: url) }
    statusLabel.text = "Editor: connecting to 127.0.0.1:4142…"
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    sceneLayer.position = CGPoint(x: stage.bounds.midX, y: stage.bounds.midY)
    let targets = targetLayers.keys.sorted()
    for (index, name) in targets.enumerated() {
      let spacing: CGFloat = 84
      let x = stage.bounds.midX + (CGFloat(index) - CGFloat(targets.count - 1) / 2) * spacing
      targetLayers[name]?.position = CGPoint(x: x, y: stage.bounds.midY)
    }
    CATransaction.commit()
  }

  private func layOut() {
    stage.translatesAutoresizingMaskIntoConstraints = false
    stage.clipsToBounds = true
    stage.backgroundColor = .secondarySystemBackground
    stage.layer.cornerRadius = 20
    stage.layer.addSublayer(sceneLayer)
    playButton.configuration?.title = "Play"
    playButton.addAction(UIAction { [weak self] _ in self?.play() }, for: .touchUpInside)
    statusLabel.font = .preferredFont(forTextStyle: .footnote)
    statusLabel.textColor = .secondaryLabel
    statusLabel.numberOfLines = 2
    let loopLabel = UILabel()
    loopLabel.text = "Loop"
    let controls = UIStackView(arrangedSubviews: [animationButton, timelineButton, playButton, loopLabel, loopSwitch])
    controls.spacing = 10
    controls.alignment = .center
    let column = UIStackView(arrangedSubviews: [stage, controls, statusLabel])
    column.axis = .vertical
    column.spacing = 12
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
      column.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
      column.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
    ])
  }

  private func receive(_ edit: BBALiveEdit) {
    statusLabel.text = "Editor: \(edit.saved ? "saved" : "draft") \(edit.document.name)"
    if edit.document.name != animationName {
      animationName = edit.document.name
      document = edit.document.themed(try? BBALibrary.bundle.get().theme)
      choice = edit.timeline ?? edit.document.timelines.keys.sorted().first ?? ""
      rebuildMenus()
      rebuildTargets()
    } else {
      document = edit.document.themed(try? BBALibrary.bundle.get().theme)
      if let timeline = edit.timeline, edit.document.timelines[timeline] != nil { choice = timeline }
      rebuildMenus()
    }
    play()
  }

  private func load(_ name: String) {
    animationName = name
    document = try? BBALibrary.document(named: name)?.get()
    let sequences = (document?.sequences.keys.sorted() ?? []).map { "sequence:\($0)" }
    choice = sequences.first ?? document?.timelines.keys.sorted().first ?? ""
    rebuildMenus()
    rebuildTargets()
    play()
  }

  private func rebuildMenus() {
    animationButton.configuration?.title = animationName
    animationButton.menu = UIMenu(children: BBALibrary.names.map { name in
      UIAction(title: name, state: name == animationName ? .on : .off) { [weak self] _ in self?.load(name) }
    })
    animationButton.showsMenuAsPrimaryAction = true
    let sequences = (document?.sequences.keys.sorted() ?? []).map { "sequence:\($0)" }
    let timelines = document?.timelines.keys.sorted() ?? []
    timelineButton.configuration?.title = choice
    timelineButton.menu = UIMenu(children: (sequences + timelines).map { option in
      UIAction(title: option, state: option == choice ? .on : .off) { [weak self] _ in
        self?.choice = option
        self?.rebuildMenus()
        self?.play()
      }
    })
    timelineButton.showsMenuAsPrimaryAction = true
  }

  private func rebuildTargets() {
    targetLayers.values.forEach { $0.removeFromSuperlayer() }
    targetLayers = [:]
    for name in document?.targets.keys.sorted() ?? [] {
      let layer = CALayer()
      layer.bounds = CGRect(x: 0, y: 0, width: 64, height: 64)
      layer.cornerRadius = 14
      layer.backgroundColor = UIColor.systemIndigo.cgColor
      let label = CATextLayer()
      label.string = name
      label.fontSize = 11
      label.alignmentMode = .center
      label.foregroundColor = UIColor.white.cgColor
      label.contentsScale = view.traitCollection.displayScale
      label.frame = CGRect(x: 0, y: 24, width: 64, height: 16)
      layer.addSublayer(label)
      stage.layer.addSublayer(layer)
      targetLayers[name] = layer
    }
    view.setNeedsLayout()
  }

  private func play() {
    player?.stop()
    player = nil
    sequence?.stop()
    sequence = nil
    guard let document else { return }
    let hasScene = !document.nodes.isEmpty
    if choice.hasPrefix("sequence:") {
      sequence = try? BBASequencePlayer(
        document: document, sequence: String(choice.dropFirst("sequence:".count)), layers: targetLayers,
        scene: hasScene ? sceneLayer : nil, reduceMotion: false)
      sequence?.play()
      return
    }
    guard document.timelines[choice] != nil else { return }
    let player = try? BBAPlayer(
      document: document, timeline: choice, layers: targetLayers, scene: hasScene ? sceneLayer : nil,
      reduceMotion: false)
    player?.onEnd { [weak self] in
      guard let self, self.loopSwitch.isOn else { return }
      Task { @MainActor in
        try? await Task.sleep(for: .milliseconds(500))
        if self.loopSwitch.isOn { self.play() }
      }
    }
    player?.play()
    self.player = player
  }
}
