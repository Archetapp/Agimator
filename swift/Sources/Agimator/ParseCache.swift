import Foundation
import os

/// Values parsed from source text, kept so the same text is read once.
///
/// A file's expressions, color tokens, easings and stroke strings never change while it is
/// loaded, yet looks and timelines read them on every press, layout and sample. Shared across
/// threads; it empties itself when it grows past `limit`, so live-edited files can't grow it forever.
final class BBAParseCache<Value: Sendable>: Sendable {
  private let storage = OSAllocatedUnfairLock<[String: Value]>(initialState: [:])
  private let limit: Int

  init(limit: Int = 4096) {
    self.limit = limit
  }

  /// The value parsed from `source`, parsing it the first time. A parse that throws is not kept.
  func value(_ source: String, parse: (String) throws -> Value) rethrows -> Value {
    if let cached = storage.withLock({ $0[source] }) { return cached }
    let value = try parse(source)
    let limit = self.limit
    storage.withLock { entries in
      if entries.count >= limit { entries.removeAll(keepingCapacity: true) }
      entries[source] = value
    }
    return value
  }
}
