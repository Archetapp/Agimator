import Foundation

/// SplitMix64, the seeded generator every runtime shares, so a seed gives
/// the same sequence on iOS, web and Android.
public struct BBASplitMix64: Sendable {
  private var state: UInt64

  /// Seeds with `floor(seed)` taken as a 64-bit two's-complement integer.
  public init(seed: Double) {
    let whole = seed.rounded(.down)
    if whole >= 0 {
      state = whole >= 18_446_744_073_709_551_616 ? UInt64.max : UInt64(whole)
    } else {
      state = UInt64(bitPattern: whole <= -9_223_372_036_854_775_808 ? Int64.min : Int64(whole))
    }
  }

  /// The next raw 64-bit output.
  public mutating func nextBits() -> UInt64 {
    state &+= 0x9E37_79B9_7F4A_7C15
    var mixed = state
    mixed = (mixed ^ (mixed >> 30)) &* 0xBF58_476D_1CE4_E5B9
    mixed = (mixed ^ (mixed >> 27)) &* 0x94D0_49BB_1331_11EB
    return mixed ^ (mixed >> 31)
  }

  /// The next number in `[0, 1)`, from the top 53 bits.
  public mutating func next() -> Double {
    Double(nextBits() >> 11) / 9_007_199_254_740_992
  }

  /// The `index`-th number (0-based) of the stream seeded with `seed`.
  public static func value(seed: Double, index: Double) -> Double {
    var generator = BBASplitMix64(seed: seed)
    var value = generator.next()
    var step = 0.0
    while step < index.rounded(.down) {
      value = generator.next()
      step += 1
    }
    return value
  }
}
