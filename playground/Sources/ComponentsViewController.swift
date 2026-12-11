import Agimator
import AgimatorLibrary
import UIKit

/// Every component in the library on a Light and a Dark panel sized to it, in a scroll view, with its
/// props, a state switcher, its timelines and a readout. A narrow component
/// with timelines gets the panels side by side, clipped, with room above it
/// to fall from. Launch arguments `-component <name>`, `-state <name>`, `-title <text>` and `-timeline <name>
/// -frame <n>` (a frozen frame) set the first screen, and `-play <name>` plays a
/// timeline a second and a half after launch, for screenshots.
@MainActor
final class ComponentsViewController: UIViewController {
  private var componentName = BBALibrary.componentNames.first ?? ""
  private var document: BBADocument?
  private var views: [BBAComponentView] = []
  private var props: [String: BBAPropValue] = [:]
  private var forced: String?
  private let panels = UIStackView()
  private let controls = UIStackView()
  private let readout = UILabel()
  private var lastEvent = ""

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    let defaults = UserDefaults.standard
    if let title = defaults.string(forKey: "title") { props["title"] = .text(title) }
    forced = defaults.string(forKey: "state")
    if let name = defaults.string(forKey: "component"), BBALibrary.componentNames.contains(name) {
      componentName = name
    }
    layOut()
    load(componentName)
    if let timeline = defaults.string(forKey: "timeline") {
      let frame = defaults.double(forKey: "frame")
      for (name, value) in timelineProps(timeline) { set(name, value) }
      if forced == nil, let state = timelineEntry(timeline)?["state"] as? String {
        forced = state
        for componentView in views { componentView.showState(state) }
      }
      for componentView in views { try? componentView.showTimelineFrame(timeline, frame: frame) }
    }
    if let timeline = defaults.string(forKey: "play") {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
        self?.play(timeline)
      }
    }
  }

  private func layOut() {
    panels.axis = .vertical
    panels.spacing = 12
    panels.distribution = .fill
    controls.axis = .vertical
    controls.spacing = 10
    readout.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
    readout.textColor = .secondaryLabel
    readout.accessibilityIdentifier = "readout"
    let column = UIStackView(arrangedSubviews: [panels, readout, controls])
    column.axis = .vertical
    column.spacing = 14
    column.translatesAutoresizingMaskIntoConstraints = false
    let scroll = UIScrollView()
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.alwaysBounceVertical = true
    scroll.keyboardDismissMode = .interactive
    view.addSubview(scroll)
    scroll.addSubview(column)
    NSLayoutConstraint.activate([
      scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      scroll.topAnchor.constraint(equalTo: view.topAnchor),
      scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      column.leadingAnchor.constraint(
        equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 16),
      column.trailingAnchor.constraint(
        equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -16),
      column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 12),
      column.bottomAnchor.constraint(
        equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
      column.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -32),
    ])
  }

  private func load(_ name: String) {
    componentName = name
    document = try? BBALibrary.document(named: name)?.get()
    rebuild()
  }

  private func rebuild() {
    views.forEach { $0.superview?.removeFromSuperview() }
    views = []
    panels.arrangedSubviews.forEach { $0.removeFromSuperview() }
    guard let document, let component = document.component else { return }
    let animated = !component.timelineNames.isEmpty
    for prop in component.props
    where prop.kind == .text && props[prop.name] == nil && prop.defaultValue == .text("") {
      props[prop.name] = .text("UNLOCK NOW")
    }
    var built: [(style: UIUserInterfaceStyle, panel: UIView, view: BBAComponentView)] = []
    for style in [UIUserInterfaceStyle.light, .dark] {
      let panel = UIView()
      panel.overrideUserInterfaceStyle = style
      let appearance: BBATheme.Appearance = style == .dark ? .dark : .light
      let colors = document.theme?.colorResolver(appearance)
      let page: BBARGBA = colors?("shared.surfaces.page") ?? (1, 1, 1, 1)
      panel.backgroundColor = UIColor(
        red: page.red, green: page.green, blue: page.blue, alpha: page.alpha)
      panel.layer.cornerRadius = 20
      panel.layer.borderWidth = 1
      panel.layer.borderColor = UIColor.separator.cgColor
      panel.clipsToBounds = true
      guard
        let componentView = try? BBAComponentView(
          document: document, props: props, resolveColor: colors, reduceMotion: false)
      else { continue }
      let themeName = style == .dark ? "dark" : "light"
      componentView.accessibilityIdentifier = "component.\(themeName)"
      componentView.translatesAutoresizingMaskIntoConstraints = false
      let events = Set(["tap"] + component.events)
      for event in events {
        componentView.on(event) { [weak self] in
          self?.lastEvent = "\(event) (\(themeName))"
          self?.updateReadout()
        }
      }
      componentView.onStateChange = { [weak self] _ in self?.updateReadout() }
      for timeline in component.timelineNames {
        for cue
          in (try? componentView.component.prepareTimeline(
            timeline, props: props, fps: document.fps))?.cues ?? []
        {
          componentView.on(cue.emit) { [weak self] (value: Double?) in
            self?.lastEvent = "\(cue.emit)\(value.map { " \($0)" } ?? "")"
            self?.updateReadout()
          }
        }
      }
      built.append((style, panel, componentView))
    }
    let naturalSize =
      built.first?.view.sizeThatFits(CGSize(width: 10_000, height: 10_000))
      ?? CGSize(width: 10_000, height: 0)
    let narrow = animated && naturalSize.width < 200
    panels.axis = narrow ? .horizontal : .vertical
    panels.distribution = narrow ? .fillEqually : .fill
    for (_, panel, componentView) in built {
      panel.addSubview(componentView)
      if narrow {
        let size = componentView.sizeThatFits(CGSize(width: 10_000, height: 10_000))
        let verticalAnchor =
          size.height >= 120
          ? componentView.centerYAnchor.constraint(equalTo: panel.centerYAnchor)
          : componentView.bottomAnchor.constraint(equalTo: panel.bottomAnchor, constant: -28)
        NSLayoutConstraint.activate([
          componentView.centerXAnchor.constraint(equalTo: panel.centerXAnchor),
          componentView.widthAnchor.constraint(equalToConstant: size.width),
          verticalAnchor,
          panel.heightAnchor.constraint(equalToConstant: size.height >= 120 ? 240 : 300),
        ])
      } else {
        NSLayoutConstraint.activate([
          componentView.leadingAnchor.constraint(equalTo: panel.leadingAnchor, constant: 24),
          componentView.trailingAnchor.constraint(equalTo: panel.trailingAnchor, constant: -24),
          componentView.topAnchor.constraint(equalTo: panel.topAnchor, constant: 44),
          componentView.bottomAnchor.constraint(equalTo: panel.bottomAnchor, constant: -32),
        ])
      }
      panels.addArrangedSubview(panel)
      if forced != nil { componentView.showState(forced) }
      views.append(componentView)
    }
    rebuildControls(component)
    updateReadout()
  }

  private func set(_ name: String, _ value: BBAPropValue) {
    props[name] = value
    for componentView in views { try? componentView.setProps([name: value]) }
    updateReadout()
  }

  private func rebuildControls(_ component: BBAComponent) {
    controls.arrangedSubviews.forEach { $0.removeFromSuperview() }
    let names = BBALibrary.componentNames
    if names.count > 1 {
      let picker = UIButton(configuration: .bordered())
      picker.configuration?.title = componentName
      picker.configuration?.image = UIImage(systemName: "chevron.up.chevron.down")
      picker.configuration?.imagePlacement = .trailing
      picker.configuration?.imagePadding = 6
      picker.showsMenuAsPrimaryAction = true
      picker.menu = UIMenu(
        children: names.map { name in
          UIAction(title: name, state: name == componentName ? .on : .off) { [weak self] _ in
            self?.props = [:]
            self?.load(name)
          }
        })
      picker.accessibilityIdentifier = "components"
      controls.addArrangedSubview(picker)
    }
    for prop in component.props {
      let label = UILabel()
      label.text = prop.name
      label.font = .preferredFont(forTextStyle: .subheadline)
      let control: UIView
      switch prop.kind {
      case .text:
        let field = UITextField()
        field.borderStyle = .roundedRect
        field.text = (props[prop.name] ?? prop.defaultValue).displayText
        field.addAction(
          UIAction { [weak self, weak field] _ in self?.set(prop.name, .text(field?.text ?? "")) },
          for: .editingChanged)
        control = field
      case .bool:
        let toggle = UISwitch()
        toggle.isOn = (props[prop.name] ?? prop.defaultValue) == .bool(true)
        toggle.addAction(
          UIAction { [weak self, weak toggle] _ in
            self?.set(prop.name, .bool(toggle?.isOn ?? false))
          }, for: .valueChanged)
        control = toggle
      case .enumeration(let values):
        let segments = UISegmentedControl(items: values)
        segments.selectedSegmentIndex =
          values.firstIndex(of: (props[prop.name] ?? prop.defaultValue).displayText) ?? 0
        segments.addAction(
          UIAction { [weak self, weak segments] _ in
            guard let index = segments?.selectedSegmentIndex, values.indices.contains(index) else {
              return
            }
            self?.set(prop.name, .text(values[index]))
          }, for: .valueChanged)
        control = Self.wrapSegmentsIfNeeded(segments, itemCount: values.count)
      case .number, .list:
        continue
      }
      control.accessibilityIdentifier = "prop.\(prop.name)"
      let row = UIStackView(arrangedSubviews: [label, control])
      row.spacing = 12
      row.alignment = .center
      label.setContentHuggingPriority(.required, for: .horizontal)
      controls.addArrangedSubview(row)
    }
    let states = ["live"] + component.stateNames
    let chips = UISegmentedControl(items: states)
    chips.selectedSegmentIndex = forced.flatMap { states.firstIndex(of: $0) } ?? 0
    chips.accessibilityIdentifier = "states"
    chips.addAction(
      UIAction { [weak self, weak chips] _ in
        guard let self, let index = chips?.selectedSegmentIndex else { return }
        self.forced = index == 0 ? nil : states[index]
        for componentView in self.views { componentView.showState(self.forced) }
        self.updateReadout()
      }, for: .valueChanged)
    controls.addArrangedSubview(Self.wrapSegmentsIfNeeded(chips, itemCount: states.count))
    guard !component.timelineNames.isEmpty else { return }
    var configuration = UIButton.Configuration.bordered()
    configuration.titleLineBreakMode = .byTruncatingTail
    let buttons = component.timelineNames.map { name in
      UIButton(
        configuration: configuration,
        primaryAction: UIAction(title: "▶ \(name)") { [weak self] _ in
          self?.play(name)
        })
    }
    let grid = UIStackView()
    grid.axis = .vertical
    grid.spacing = 8
    grid.accessibilityIdentifier = "timelines"
    for start in stride(from: 0, to: buttons.count, by: Self.timelinesPerRow) {
      let rowButtons = Array(buttons[start..<min(start + Self.timelinesPerRow, buttons.count)])
      let spacers = (rowButtons.count..<Self.timelinesPerRow).map { _ in UIView() }
      let row = UIStackView(arrangedSubviews: rowButtons + spacers)
      row.spacing = 8
      row.distribution = .fillEqually
      grid.addArrangedSubview(row)
    }
    controls.addArrangedSubview(grid)
  }

  /// Wraps wide segmented controls in a horizontal scroll view so labels stay legible instead of truncating to ellipses.
  private static func wrapSegmentsIfNeeded(_ segments: UISegmentedControl, itemCount: Int) -> UIView {
    guard itemCount > 5 else { return segments }
    segments.apportionsSegmentWidthsByContent = true
    segments.translatesAutoresizingMaskIntoConstraints = false
    let scroll = UIScrollView()
    scroll.showsHorizontalScrollIndicator = false
    scroll.alwaysBounceHorizontal = true
    scroll.addSubview(segments)
    NSLayoutConstraint.activate([
      segments.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
      segments.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
      segments.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      segments.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      segments.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
      segments.widthAnchor.constraint(greaterThanOrEqualTo: scroll.frameLayoutGuide.widthAnchor),
    ])
    return scroll
  }

  /// Sets the props and state `timeline` is designed around (its `with` and `state`, spec components §7.1), then plays it on every panel.
  private func play(_ timeline: String) {
    let entry = timelineEntry(timeline)
    let with = timelineProps(from: entry)
    for (name, value) in with { set(name, value) }
    let state = entry?["state"] as? String
    let stateChanged = state != forced
    forced = state
    if stateChanged {
      for componentView in views { componentView.showState(forced) }
    }
    if !with.isEmpty || stateChanged, let component = document?.component { rebuildControls(component) }
    for componentView in views { try? componentView.play(timeline) }
  }

  /// Parsed bundle documents cached once so tapping timelines never re-parses the full bundle JSON on the main thread.
  private static let bundleDocuments: [String: Any] = {
    guard let data = BBALibrary.bundleText.data(using: .utf8),
      let bundle = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let documents = bundle["documents"] as? [String: Any]
    else { return [:] }
    return documents
  }()

  /// A timeline's entry in the bundle, for its `with` and `state`.
  private func timelineEntry(_ timeline: String) -> [String: Any]? {
    guard let document = Self.bundleDocuments[componentName] as? [String: Any],
      let component = document["component"] as? [String: Any],
      let timelines = component["timelines"] as? [String: Any]
    else { return nil }
    return timelines[timeline] as? [String: Any]
  }

  /// A timeline's `with` props, read from the bundle.
  private func timelineProps(_ timeline: String) -> [String: BBAPropValue] {
    timelineProps(from: timelineEntry(timeline))
  }

  private func timelineProps(from entry: [String: Any]?) -> [String: BBAPropValue] {
    guard let with = entry?["with"] as? [String: Any] else { return [:] }
    var props: [String: BBAPropValue] = [:]
    for (name, value) in with {
      if let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() {
        props[name] = .bool(number.boolValue)
      } else if let number = value as? NSNumber {
        props[name] = .number(number.doubleValue)
      } else if let text = value as? String {
        props[name] = .text(text)
      }
    }
    return props
  }

  /// Timeline buttons per row; more wrap onto the next row.
  private static let timelinesPerRow = 2

  private func updateReadout() {
    let state = views.first?.componentState ?? ""
    readout.text =
      "state: \(state)\(forced == nil ? "" : " (forced)")\(lastEvent.isEmpty ? "" : " · last event: \(lastEvent)")"
  }
}
