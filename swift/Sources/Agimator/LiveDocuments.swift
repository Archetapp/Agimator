import Foundation

/// Documents pushed in while the app runs, such as edits streamed from the
/// editor, which generated code reads before its bundled copy. Empty unless
/// a DEBUG live link fills it.
public final class BBALiveDocuments: @unchecked Sendable {
  public static let shared = BBALiveDocuments()

  private let lock = NSLock()
  private var documents: [String: BBADocument] = [:]

  /// The live document named `name`, if one was pushed in.
  public static func document(named name: String) -> BBADocument? {
    shared.lock.lock()
    defer { shared.lock.unlock() }
    return shared.documents[name]
  }

  /// Replaces the live copy of `document.name`.
  public static func set(_ document: BBADocument) {
    shared.lock.lock()
    shared.documents[document.name] = document
    shared.lock.unlock()
  }

  /// Names of every document currently overridden in `BBALiveDocuments`.
  public static func names() -> [String] {
    shared.lock.lock()
    defer { shared.lock.unlock() }
    return shared.documents.keys.sorted()
  }

  /// Drops every live copy, so generated code reads its bundled files again.
  public static func clear() {
    shared.lock.lock()
    shared.documents = [:]
    shared.lock.unlock()
  }
}
