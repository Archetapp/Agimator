#if DEBUG
  import Foundation

  /// A live edit from the editor: the document, and the timeline being edited.
  public struct BBALiveEdit: Sendable {
    public let document: BBADocument
    public let timeline: String?
    public let saved: Bool
  }

  /// Listens to the editor's `/live` event stream (Server-Sent Events) and
  /// puts every valid draft and save into `BBALiveDocuments`, so the next
  /// play of that animation uses it. DEBUG builds only; reconnects every two
  /// seconds while the editor is away.
  @MainActor
  public final class BBALiveLink {
    public static let shared = BBALiveLink()

    /// Called on the main actor for every edit received.
    public var onEdit: ((BBALiveEdit) -> Void)?
    /// Called on the main actor when the stream connects or drops.
    public var onStatus: ((String) -> Void)?
    public private(set) var url: URL?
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

    private func listen(to url: URL) async {
      do {
        var request = URLRequest(url: url)
        request.timeoutInterval = 3600
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
        onStatus?("connected to \(url.host() ?? "editor")")
        var event = ""
        for try await line in bytes.lines {
          if line.hasPrefix("event: ") {
            event = String(line.dropFirst(7))
          } else if line.hasPrefix("data: "), event == "document" {
            receive(String(line.dropFirst(6)))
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
  }
#endif
