import Foundation

/// Property values at one moment, by target then property.
public typealias BBAFrame = [String: [String: BBAValue]]

extension BBATrack {
  /// The track's value at `frame`, following spec §5. Matches `web/src/evaluate.ts`.
  public func value(atFrame frame: Double, fps: Double) -> BBAValue {
    guard let index = lastKeyIndex(atOrBefore: frame) else { return keys[0].value }
    if index == keys.count - 1 { return keys[index].value }
    let start = keys[index]
    let end = keys[index + 1]
    if start.easing.isHold { return start.value }
    let length = end.frame - start.frame
    let progress = start.easing.progress(
      (frame - start.frame) / length, segmentSeconds: length / fps)
    if kind == .color, let colorSpace, colorSpace != .srgb {
      return .vector(
        BBAColorMath.mixColor(
          start.value.components, end.value.components, progress, space: colorSpace, hueMode: hueMode ?? .shorter))
    }
    return Self.lerp(start.value, end.value, progress)
  }

  private func lastKeyIndex(atOrBefore frame: Double) -> Int? {
    var low = 0
    var high = keys.count - 1
    var found: Int?
    while low <= high {
      let middle = (low + high) / 2
      if keys[middle].frame <= frame {
        found = middle
        low = middle + 1
      } else {
        high = middle - 1
      }
    }
    return found
  }

  private static func lerp(_ from: BBAValue, _ to: BBAValue, _ amount: Double) -> BBAValue {
    switch (from, to) {
    case (.scalar(let a), .scalar(let b)):
      return .scalar(a + (b - a) * amount)
    case (.path(let a), .path(let b)):
      return .path(BBAPathData.interpolate(a, b, progress: amount))
    default:
      let a = from.components
      let b = to.components
      return .vector(a.indices.map { a[$0] + (b[$0] - a[$0]) * amount })
    }
  }
}

extension BBATimeline {
  /// Every animated property's value at `frame`. Tracks on one additive or
  /// multiplicative property stack, in file order.
  public func sample(atFrame frame: Double) -> BBAFrame {
    var values: BBAFrame = [:]
    for track in tracks {
      let value = track.value(atFrame: frame, fps: fps)
      var target = values[track.target] ?? [:]
      if let previous = target[track.prop]?.scalar, let next = value.scalar {
        let multiplies = BBAProperties.all[track.prop]?.composition == .multiply
        target[track.prop] = .scalar(multiplies ? previous * next : previous + next)
      } else {
        target[track.prop] = value
      }
      values[track.target] = target
    }
    return values
  }

  /// Cues whose frame is in `(from, to]`, in time order with ties in file
  /// order. Pass `from = -1` when playback starts so cues on frame 0 fire.
  public func cues(after from: Double, through to: Double) -> [BBACue] {
    cues.filter { $0.frame > from && $0.frame <= to }
  }
}
