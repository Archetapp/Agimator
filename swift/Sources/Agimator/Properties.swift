import Foundation

/// How a property's values are stored and interpolated.
public enum BBAValueKind: Sendable, Equatable {
  case scalar
  case color
  case point
  case strokes
  case path
}

/// How an animated value combines with the target's resting state, and with
/// other tracks on the same property.
public enum BBAComposition: Sendable, Equatable {
  case add
  case multiply
  case replace
}

/// A motion property every runtime knows.
public struct BBAPropertySpec: Sendable, Equatable {
  public let kind: BBAValueKind
  public let composition: BBAComposition
  public let holdOnly: Bool
}

/// The v0 motion properties. Matches `web/src/props.ts`.
public enum BBAProperties {
  public static let all: [String: BBAPropertySpec] = [
    "translateX": .init(kind: .scalar, composition: .add, holdOnly: false),
    "translateY": .init(kind: .scalar, composition: .add, holdOnly: false),
    "scale": .init(kind: .scalar, composition: .multiply, holdOnly: false),
    "scaleX": .init(kind: .scalar, composition: .multiply, holdOnly: false),
    "scaleY": .init(kind: .scalar, composition: .multiply, holdOnly: false),
    "rotate": .init(kind: .scalar, composition: .add, holdOnly: false),
    "rotateX": .init(kind: .scalar, composition: .add, holdOnly: false),
    "rotateY": .init(kind: .scalar, composition: .add, holdOnly: false),
    "opacity": .init(kind: .scalar, composition: .multiply, holdOnly: false),
    "anchorX": .init(kind: .scalar, composition: .replace, holdOnly: false),
    "anchorY": .init(kind: .scalar, composition: .replace, holdOnly: false),
    "cornerRadius": .init(kind: .scalar, composition: .replace, holdOnly: false),
    "borderWidth": .init(kind: .scalar, composition: .replace, holdOnly: false),
    "shadowOpacity": .init(kind: .scalar, composition: .replace, holdOnly: false),
    "shadowRadius": .init(kind: .scalar, composition: .replace, holdOnly: false),
    "backgroundColor": .init(kind: .color, composition: .replace, holdOnly: false),
    "borderColor": .init(kind: .color, composition: .replace, holdOnly: false),
    "shadowColor": .init(kind: .color, composition: .replace, holdOnly: false),
    "zIndex": .init(kind: .scalar, composition: .replace, holdOnly: true),
    "strokes": .init(kind: .strokes, composition: .replace, holdOnly: true),
  ]

  /// True for `x-` properties the host interprets itself.
  public static func isCustom(_ prop: String) -> Bool {
    guard prop.hasPrefix("x-"), prop.count > 2 else { return false }
    let name = prop.dropFirst(2)
    guard let first = name.first, first.isASCII, first.isLowercase else { return false }
    return name.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
  }

  private static let scene3DExtraScalars: Set<String> = [
    "translateZ", "rotateZ", "scaleZ",
    "peel", "arch", "curl", "cornerCurl",
    "wave.lobes", "wave.amplitude", "wave.phase",
    "wave.secondaryLobes", "wave.secondaryAmplitude", "wave.secondaryPhase",
  ]

  static func scene3DTrackKind(_ prop: String) -> BBAValueKind? {
    if prop == "d" { return .path }
    if scene3DExtraScalars.contains(prop) { return .scalar }
    if prop.hasPrefix("morph."), prop.count > 6 {
      let rest = prop.dropFirst(6)
      if let first = rest.first, first.isASCII, first.isLowercase,
         rest.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) {
        return .scalar
      }
    }
    return nil
  }

  /// The kind of value a track holds; custom `x-` properties take theirs from the first key.
  static func kind(of track: BBARawTrack, allowScene3DProps: Bool = false) -> BBAValueKind? {
    if let known = all[track.prop] { return known.kind }
    if allowScene3DProps, let s3d = scene3DTrackKind(track.prop) { return s3d }
    guard isCustom(track.prop) else { return nil }
    switch track.keys.first?.value {
    case .list: return .point
    case .single(.string(let text)) where text.hasPrefix("token:"): return .color
    default: return .scalar
    }
  }
}
