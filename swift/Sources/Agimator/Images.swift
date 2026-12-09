import Foundation
import ImageIO

/// The images an `image` part draws (spec components §3.6), by name. The
/// generated library registers its bundled `images/` the first time its
/// bundle loads; a host may register its own loader too. Later loaders win.
public enum BBAImages {
  /// PNG (or any ImageIO format) bytes for a name, or nil when the loader doesn't have it.
  public typealias Loader = @Sendable (String) -> Data?

  private static let store = Store()

  /// Adds a loader, asked before the ones already registered.
  public static func register(_ loader: @escaping Loader) {
    store.register(loader)
  }

  /// The decoded image for `name`, cached, or nil when no loader has it.
  public static func cgImage(named name: String) -> CGImage? {
    store.image(named: name)
  }

  private final class Store: @unchecked Sendable {
    private let lock = NSLock()
    private var loaders: [Loader] = []
    private var cache: [String: CGImage] = [:]

    func register(_ loader: @escaping Loader) {
      lock.withLock {
        loaders.insert(loader, at: 0)
        cache = [:]
      }
    }

    func image(named name: String) -> CGImage? {
      guard !name.isEmpty else { return nil }
      return lock.withLock {
        if let cached = cache[name] { return cached }
        for loader in loaders {
          guard
            let data = loader(name),
            let source = CGImageSourceCreateWithData(data as CFData, nil),
            let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
          else { continue }
          cache[name] = image
          return image
        }
        return nil
      }
    }
  }
}
