#if DEBUG
  import Foundation
  #if canImport(UIKit)
    import UIKit
  #elseif canImport(AppKit)
    import AppKit
  #endif

  /// A live edit from the editor: the document, and the timeline being edited.
  public struct BBALiveEdit: Sendable {
    public let document: BBADocument
    public let timeline: String?
    public let saved: Bool
  }

  /// Listens to the editor's `/live` event stream (Server-Sent Events) and
  /// puts every valid draft and save into `BBALiveDocuments`, so the next
  /// play of that animation uses it. Also responds to Studio `capture` requests
  /// with a live screenshot and an inspection of mounted `BBAComponentView` and
  /// `BBAScene3DView` instances so the Agimator agent can see the live app.
  /// DEBUG builds only; reconnects every two seconds while the editor is away.
  @MainActor
  public final class BBALiveLink {
    public static let shared = BBALiveLink()

    /// Called on the main actor for every edit received.
    public var onEdit: ((BBALiveEdit) -> Void)?
    /// Called on the main actor when the stream connects or drops.
    public var onStatus: ((String) -> Void)?
    public private(set) var url: URL?
    private let clientId = "ios-\(UUID().uuidString.prefix(8).lowercased())"
    private var task: Task<Void, Never>?

    /// Starts listening to `url` (for example `http://127.0.0.1:4142/live`), replacing any earlier link.
    public func connect(to url: URL) {
      disconnect()
      self.url = url
      task = Task { [weak self] in
        while !Task.isCancelled {
          await self?.listen(to: url)
          try? await Task.sleep(for: .seconds(2))
        }
      }
    }

    public func disconnect() {
      task?.cancel()
      task = nil
      url = nil
    }

    private func makeLiveRequest(url: URL) -> URLRequest {
      var request = URLRequest(url: url)
      request.timeoutInterval = 3600
      request.setValue(clientId, forHTTPHeaderField: "X-BBA-Client-Id")
      if let appName = Self.appName {
        request.setValue(appName, forHTTPHeaderField: "X-BBA-App")
      }
      if let bundleId = Bundle.main.bundleIdentifier {
        request.setValue(bundleId, forHTTPHeaderField: "X-BBA-Bundle")
      }
      #if canImport(UIKit)
        request.setValue(UIDevice.current.systemName, forHTTPHeaderField: "X-BBA-Platform")
        request.setValue(UIDevice.current.name, forHTTPHeaderField: "X-BBA-Device")
        request.setValue(UIDevice.current.systemVersion, forHTTPHeaderField: "X-BBA-OS")
        request.setValue("capture,inspect", forHTTPHeaderField: "X-BBA-Capabilities")
      #elseif canImport(AppKit)
        request.setValue("macOS", forHTTPHeaderField: "X-BBA-Platform")
        request.setValue(Host.current().localizedName ?? "Mac", forHTTPHeaderField: "X-BBA-Device")
        request.setValue(ProcessInfo.processInfo.operatingSystemVersionString, forHTTPHeaderField: "X-BBA-OS")
      #endif
      #if targetEnvironment(simulator)
        request.setValue("1", forHTTPHeaderField: "X-BBA-Simulator")
        if let udid = ProcessInfo.processInfo.environment["SIMULATOR_UDID"], !udid.isEmpty {
          request.setValue(udid, forHTTPHeaderField: "X-BBA-Simulator-UDID")
        }
      #else
        request.setValue("0", forHTTPHeaderField: "X-BBA-Simulator")
      #endif
      return request
    }

    private static var appName: String? {
      (Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
        ?? (Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String)
    }

    static func reportURL(from liveURL: URL) -> URL? {
      guard var components = URLComponents(url: liveURL, resolvingAgainstBaseURL: false) else { return nil }
      if components.path.hasSuffix("/live") {
        components.path = String(components.path.dropLast("/live".count)) + "/api/live/report"
      } else {
        components.path = "/api/live/report"
      }
      components.query = nil
      return components.url
    }

    private func listen(to url: URL) async {
      do {
        let request = makeLiveRequest(url: url)
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
        onStatus?("connected to \(url.host() ?? "editor")")
        var event = ""
        for try await line in bytes.lines {
          if line.hasPrefix("event: ") {
            event = String(line.dropFirst(7))
          } else if line.hasPrefix("data: ") {
            let data = String(line.dropFirst(6))
            if event == "document" {
              receive(data)
            } else if event == "capture" {
              let liveURL = url
              Task { @MainActor [weak self] in
                await self?.handleCapture(data, liveURL: liveURL)
              }
            }
          }
        }
      } catch {
        onStatus?("disconnected: \(error.localizedDescription)")
      }
    }

    private func receive(_ data: String) {
      guard let payload = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
        let text = payload["text"] as? String,
        let document = try? BBADocument(json: text)
      else { return }
      BBALiveDocuments.set(document)
      onEdit?(BBALiveEdit(document: document, timeline: payload["timeline"] as? String, saved: payload["saved"] as? Bool ?? false))
    }

    private func handleCapture(_ data: String, liveURL: URL) async {
      guard let payload = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
        let requestId = payload["requestId"] as? String,
        let reportURL = Self.reportURL(from: liveURL)
      else { return }

      let maxWidth = (payload["maxWidth"] as? Double).map { CGFloat($0) } ?? 780
      let includeHierarchy = payload["includeHierarchy"] as? Bool ?? true
      let report = buildCaptureReport(requestId: requestId, maxWidth: maxWidth, includeHierarchy: includeHierarchy)

      guard let body = try? JSONSerialization.data(withJSONObject: report) else { return }
      var request = URLRequest(url: reportURL)
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.timeoutInterval = 10
      request.httpBody = body
      _ = try? await URLSession.shared.data(for: request)
    }

    private func buildCaptureReport(requestId: String, maxWidth: CGFloat, includeHierarchy: Bool) -> [String: Any] {
      #if canImport(UIKit)
        let scenes = UIApplication.shared.connectedScenes
          .compactMap { $0 as? UIWindowScene }
        let activeScene = scenes.first(where: { $0.activationState == .foregroundActive })
          ?? scenes.first(where: { $0.activationState == .foregroundInactive })
          ?? scenes.first
        let visibleWindows = (activeScene?.windows ?? [])
          .filter { !$0.isHidden && $0.alpha > 0.01 && !$0.bounds.isEmpty }
          .sorted { $0.windowLevel.rawValue < $1.windowLevel.rawValue }

        guard let primaryWindow = visibleWindows.first(where: { $0.isKeyWindow }) ?? visibleWindows.last else {
          return [
            "requestId": requestId,
            "ok": false,
            "error": "No visible UIWindow in the active scene.",
          ]
        }

        let bounds = primaryWindow.bounds
        let screenScale = primaryWindow.screen.scale
        let pixelWidth = bounds.width * screenScale
        let targetScale: CGFloat = pixelWidth > maxWidth && bounds.width > 0 ? maxWidth / bounds.width : screenScale
        let renderFormat = UIGraphicsImageRendererFormat()
        renderFormat.scale = max(1, targetScale)
        renderFormat.opaque = false

        let renderer = UIGraphicsImageRenderer(bounds: bounds, format: renderFormat)
        let image = renderer.image { ctx in
          for window in visibleWindows {
            if !window.drawHierarchy(in: window.bounds, afterScreenUpdates: false) {
              window.layer.render(in: ctx.cgContext)
            }
          }
        }
        guard let pngData = image.pngData() else {
          return [
            "requestId": requestId,
            "ok": false,
            "error": "Failed to encode live window screenshot as PNG.",
          ]
        }

        var inspection: [String: Any] = [
          "appName": Self.appName ?? "",
          "bundleId": Bundle.main.bundleIdentifier ?? "",
          "platform": UIDevice.current.systemName,
          "deviceName": UIDevice.current.name,
          "osVersion": UIDevice.current.systemVersion,
          "appearance": primaryWindow.traitCollection.userInterfaceStyle == .dark ? "dark" : "light",
          "screenSize": [
            "width": Double(bounds.width),
            "height": Double(bounds.height),
            "scale": Double(screenScale),
          ],
          "liveDocuments": BBALiveDocuments.names(),
        ]
        #if targetEnvironment(simulator)
          inspection["isSimulator"] = true
          if let udid = ProcessInfo.processInfo.environment["SIMULATOR_UDID"], !udid.isEmpty {
            inspection["simulatorUdid"] = udid
          }
        #else
          inspection["isSimulator"] = false
        #endif

        if includeHierarchy {
          var controllers: [String] = []
          if let rootVC = primaryWindow.rootViewController {
            Self.collectVisibleViewControllers(rootVC, into: &controllers)
          }
          inspection["viewControllers"] = controllers

          var components: [[String: Any]] = []
          var scene3ds: [[String: Any]] = []
          for window in visibleWindows {
            Self.collectAgimatorViews(in: window, window: window, components: &components, scene3ds: &scene3ds)
          }
          inspection["components"] = components
          if !scene3ds.isEmpty {
            inspection["scene3ds"] = scene3ds
          }
        }

        return [
          "requestId": requestId,
          "ok": true,
          "imageBase64": pngData.base64EncodedString(),
          "mimeType": "image/png",
          "width": Int((image.size.width * image.scale).rounded()),
          "height": Int((image.size.height * image.scale).rounded()),
          "inspection": inspection,
        ]
      #else
        return [
          "requestId": requestId,
          "ok": false,
          "error": "In-app window capture is only implemented on UIKit platforms.",
        ]
      #endif
    }

    #if canImport(UIKit)
      private static func collectVisibleViewControllers(_ vc: UIViewController, into list: inout [String]) {
        let name = String(describing: type(of: vc))
        if !list.contains(name) { list.append(name) }
        if let nav = vc as? UINavigationController, let top = nav.topViewController {
          collectVisibleViewControllers(top, into: &list)
        } else if let tab = vc as? UITabBarController, let selected = tab.selectedViewController {
          collectVisibleViewControllers(selected, into: &list)
        }
        if let presented = vc.presentedViewController {
          collectVisibleViewControllers(presented, into: &list)
        }
      }

      private static func ownerViewControllerName(for view: UIView) -> String? {
        var responder: UIResponder? = view.next
        while let current = responder {
          if let vc = current as? UIViewController {
            return String(describing: type(of: vc))
          }
          responder = current.next
        }
        return nil
      }

      private static func serializeProps(_ props: [String: BBAPropValue]) -> [String: Any] {
        var out: [String: Any] = [:]
        for (key, value) in props {
          switch value {
          case .text(let str): out[key] = str
          case .bool(let flag): out[key] = flag
          case .number(let num): out[key] = num
          case .list(let items): out[key] = items
          }
        }
        return out
      }

      private static func round1(_ value: CGFloat) -> Double {
        (Double(value) * 10).rounded() / 10
      }

      private static func collectAgimatorViews(
        in view: UIView,
        window: UIWindow,
        components: inout [[String: Any]],
        scene3ds: inout [[String: Any]]
      ) {
        if let comp = view as? BBAComponentView {
          let rect = comp.convert(comp.bounds, to: window)
          var entry: [String: Any] = [
            "doc": comp.document.name,
            "state": comp.componentState,
            "props": serializeProps(comp.props),
            "inputs": comp.inputs,
            "frame": [
              "x": round1(rect.origin.x),
              "y": round1(rect.origin.y),
              "width": round1(rect.size.width),
              "height": round1(rect.size.height),
            ],
            "visible": !comp.isHidden && comp.alpha > 0.01 && !rect.isEmpty,
            "appearance": comp.traitCollection.userInterfaceStyle == .dark ? "dark" : "light",
            "liveOverride": BBALiveDocuments.document(named: comp.document.name) != nil,
          ]
          if let forced = comp.forced { entry["forcedState"] = forced }
          if let playing = comp.playing {
            entry["playingTimeline"] = [
              "name": playing.timeline.name,
              "frame": (playing.frame * 10).rounded() / 10,
              "loop": playing.timeline.loop,
            ]
          }
          if let frozen = comp.frozen {
            entry["frozenTimeline"] = [
              "name": frozen.timeline.name,
              "frame": (frozen.frame * 10).rounded() / 10,
            ]
          }
          if let accId = comp.accessibilityIdentifier, !accId.isEmpty {
            entry["accessibilityId"] = accId
          }
          if let owner = ownerViewControllerName(for: comp) {
            entry["ownerViewController"] = owner
          }
          components.append(entry)
        }
        #if canImport(SceneKit)
          if let sceneView = view as? BBAScene3DView {
            let rect = sceneView.convert(sceneView.bounds, to: window)
            var entry: [String: Any] = [
              "frame": [
                "x": round1(rect.origin.x),
                "y": round1(rect.origin.y),
                "width": round1(rect.size.width),
                "height": round1(rect.size.height),
              ],
              "visible": !sceneView.isHidden && sceneView.alpha > 0.01 && !rect.isEmpty,
            ]
            if let docName = sceneView.debugController?.document.name { entry["doc"] = docName }
            if let stateName = sceneView.debugController?.currentState { entry["state"] = stateName }
            if let accId = sceneView.accessibilityIdentifier, !accId.isEmpty {
              entry["accessibilityId"] = accId
            }
            if let owner = ownerViewControllerName(for: sceneView) {
              entry["ownerViewController"] = owner
            }
            scene3ds.append(entry)
          }
        #endif

        for subview in view.subviews {
          collectAgimatorViews(in: subview, window: window, components: &components, scene3ds: &scene3ds)
        }
      }
    #endif
  }
#endif
