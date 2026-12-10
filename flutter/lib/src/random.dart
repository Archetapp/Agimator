/// SplitMix64 seeded PRNG shared identically across every Agimator runtime.
///
/// Uses Dart [BigInt] masked to 64-bit unsigned arithmetic so results match
/// bit-for-bit on Dart VM, AOT native, and Dart JS/Wasm targets.
class SplitMix64 {
  static final BigInt _golden = BigInt.parse('9e3779b97f4a7c15', radix: 16);
  static final BigInt _mixOne = BigInt.parse('bf58476d1ce4e5b9', radix: 16);
  static final BigInt _mixTwo = BigInt.parse('94d049bb133111eb', radix: 16);
  static const double _twoTo53 = 9007199254740992.0;

  BigInt _state;

  /// Seeds with `floor(seed)` interpreted as a 64-bit two's-complement integer.
  SplitMix64(num seed)
      : _state = BigInt.from(seed.floorToDouble()).toUnsigned(64);

  /// The next raw 64-bit unsigned output.
  BigInt nextBits() {
    _state = (_state + _golden).toUnsigned(64);
    var mixed = _state;
    mixed = ((mixed ^ (mixed >> 30)) * _mixOne).toUnsigned(64);
    mixed = ((mixed ^ (mixed >> 27)) * _mixTwo).toUnsigned(64);
    return (mixed ^ (mixed >> 31)).toUnsigned(64);
  }

  /// The next double in `[0, 1)`, derived from the top 53 bits.
  double next() {
    return (nextBits() >> 11).toDouble() / _twoTo53;
  }
}

/// Convenience factory creating a [SplitMix64] generator for [seed].
SplitMix64 splitMix64(num seed) => SplitMix64(seed);

/// The [index]-th number (0-based) of the SplitMix64 stream seeded with [seed].
double randomAt(num seed, num index) {
  final generator = SplitMix64(seed);
  var value = generator.next();
  final steps = index.floor();
  for (var step = 0; step < steps; step += 1) {
    value = generator.next();
  }
  return value;
}

/// Alias for [randomAt] returning the [index]-th value from [seed].
double seededRandom(num seed, num index) => randomAt(seed, index);

/// Deterministic 32-bit FNV-1a hash of [input], useful for deriving numeric seeds.
int hashString(String input) {
  var hash = 0x811c9dc5;
  for (var i = 0; i < input.length; i += 1) {
    hash ^= input.codeUnitAt(i);
    hash = (hash * 0x01000193) & 0xffffffff;
  }
  return hash;
}

/// The [index]-th pick (0-based) of a random sequence over [count] timelines:
/// `floor(randomAt(seed, index) * count)`, incremented modulo [count] when it
/// would repeat [previous].
int sequencePick(num seed, int index, int count, int? previous) {
  if (count <= 0) return 0;
  var pick = (randomAt(seed, index) * count).floor();
  if (pick >= count) pick = count - 1;
  if (pick < 0) pick = 0;
  if (count > 1 && pick == previous) {
    pick = (pick + 1) % count;
  }
  return pick;
}
