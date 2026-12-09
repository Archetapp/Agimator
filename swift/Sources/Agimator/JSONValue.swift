import Foundation

/// A parsed JSON value that keeps object keys in file order, which matters
/// for emitter `let` values (later ones read earlier ones) and for particle
/// numbering. Kept loose so the loader can report every problem with its path.
enum JSONValue: Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSONValue])
  case object([(key: String, value: JSONValue)])

  /// Parses JSON text.
  static func parse(_ text: String) throws -> JSONValue {
    var reader = JSONReader(bytes: Array(text.utf8))
    reader.skipSpace()
    let value = try reader.value()
    reader.skipSpace()
    guard reader.index == reader.bytes.count else {
      throw reader.error("Unexpected text after the JSON value")
    }
    return value
  }

  /// Object members by key (the last wins for repeated keys), or nil when not an object.
  var object: [String: JSONValue]? {
    guard case .object(let entries) = self else { return nil }
    return Dictionary(entries.map { ($0.key, $0.value) }, uniquingKeysWith: { _, last in last })
  }

  /// Object members in file order, or nil when not an object.
  var entries: [(key: String, value: JSONValue)]? {
    if case .object(let entries) = self { return entries }
    return nil
  }

  var array: [JSONValue]? {
    if case .array(let value) = self { return value }
    return nil
  }

  var string: String? {
    if case .string(let value) = self { return value }
    return nil
  }

  var bool: Bool? {
    if case .bool(let value) = self { return value }
    return nil
  }

  var number: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  /// A number or a string, the two forms a time or scalar can take.
  var numberOrString: BBANumberOrString? {
    switch self {
    case .number(let value): return .number(value)
    case .string(let value): return .string(value)
    default: return nil
    }
  }
}

struct JSONSyntaxError: Error, CustomStringConvertible {
  let message: String
  let offset: Int
  var description: String { "\(message) at byte \(offset)" }
}

struct JSONReader {
  let bytes: [UInt8]
  var index = 0

  init(bytes: [UInt8]) {
    self.bytes = bytes
  }

  func error(_ message: String) -> JSONSyntaxError {
    JSONSyntaxError(message: message, offset: index)
  }

  mutating func skipSpace() {
    while index < bytes.count, [0x20, 0x09, 0x0A, 0x0D].contains(bytes[index]) { index += 1 }
  }

  mutating func value() throws -> JSONValue {
    guard index < bytes.count else { throw error("Unexpected end of JSON") }
    switch bytes[index] {
    case UInt8(ascii: "{"): return try object()
    case UInt8(ascii: "["): return try array()
    case UInt8(ascii: "\""): return .string(try string())
    case UInt8(ascii: "t"): return try literal("true", .bool(true))
    case UInt8(ascii: "f"): return try literal("false", .bool(false))
    case UInt8(ascii: "n"): return try literal("null", .null)
    default: return .number(try number())
    }
  }

  private mutating func literal(_ word: String, _ value: JSONValue) throws -> JSONValue {
    let expected = Array(word.utf8)
    guard index + expected.count <= bytes.count,
      Array(bytes[index..<(index + expected.count)]) == expected
    else {
      throw error("Unexpected character")
    }
    index += expected.count
    return value
  }

  private mutating func expect(_ char: Character) throws {
    guard index < bytes.count, bytes[index] == char.asciiValue else {
      throw error("Expected \"\(char)\"")
    }
    index += 1
  }

  private mutating func object() throws -> JSONValue {
    try expect("{")
    var entries: [(key: String, value: JSONValue)] = []
    skipSpace()
    if index < bytes.count, bytes[index] == UInt8(ascii: "}") {
      index += 1
      return .object(entries)
    }
    while true {
      skipSpace()
      let key = try string()
      skipSpace()
      try expect(":")
      skipSpace()
      entries.append((key, try value()))
      skipSpace()
      if index < bytes.count, bytes[index] == UInt8(ascii: ",") {
        index += 1
        continue
      }
      try expect("}")
      return .object(entries)
    }
  }

  private mutating func array() throws -> JSONValue {
    try expect("[")
    var items: [JSONValue] = []
    skipSpace()
    if index < bytes.count, bytes[index] == UInt8(ascii: "]") {
      index += 1
      return .array(items)
    }
    while true {
      skipSpace()
      items.append(try value())
      skipSpace()
      if index < bytes.count, bytes[index] == UInt8(ascii: ",") {
        index += 1
        continue
      }
      try expect("]")
      return .array(items)
    }
  }

  private mutating func number() throws -> Double {
    let start = index
    while index < bytes.count, "+-0123456789.eE".utf8.contains(bytes[index]) { index += 1 }
    guard index > start, let text = String(bytes: bytes[start..<index], encoding: .utf8),
      let value = Double(text),
      value.isFinite
    else {
      index = start
      throw error("Expected a value")
    }
    return value
  }

  private mutating func string() throws -> String {
    try expect("\"")
    var units: [UInt16] = []
    var raw: [UInt8] = []
    func flush() {
      if !raw.isEmpty {
        units += Array(String(decoding: raw, as: UTF8.self).utf16)
        raw.removeAll()
      }
    }
    while index < bytes.count {
      let byte = bytes[index]
      index += 1
      if byte == UInt8(ascii: "\"") {
        flush()
        return String(decoding: units, as: UTF16.self)
      }
      guard byte == UInt8(ascii: "\\") else {
        raw.append(byte)
        continue
      }
      flush()
      guard index < bytes.count else { break }
      let escape = bytes[index]
      index += 1
      switch escape {
      case UInt8(ascii: "n"): units.append(0x0A)
      case UInt8(ascii: "t"): units.append(0x09)
      case UInt8(ascii: "r"): units.append(0x0D)
      case UInt8(ascii: "b"): units.append(0x08)
      case UInt8(ascii: "f"): units.append(0x0C)
      case UInt8(ascii: "u"):
        guard index + 4 <= bytes.count,
          let hex = String(bytes: bytes[index..<(index + 4)], encoding: .utf8),
          let unit = UInt16(hex, radix: 16)
        else { throw error("Bad \\u escape") }
        units.append(unit)
        index += 4
      default: units.append(UInt16(escape))
      }
    }
    throw error("Unterminated string")
  }
}
