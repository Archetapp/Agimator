const GOLDEN = BigInt("0x9e3779b97f4a7c15");
const MIX_ONE = BigInt("0xbf58476d1ce4e5b9");
const MIX_TWO = BigInt("0x94d049bb133111eb");
const [SHIFT_11, SHIFT_27, SHIFT_30, SHIFT_31] = [11, 27, 30, 31].map((bits) => BigInt(bits)) as [bigint, bigint, bigint, bigint];

/**
 * SplitMix64, the seeded generator every runtime shares. The same seed gives
 * the same sequence on iOS, web and Android, and matches the web lightning
 * bolt's generator.
 */
export class SplitMix64 {
  private state: bigint;

  /** Seeds with `floor(seed)` taken as a 64-bit two's-complement integer. */
  constructor(seed: number) {
    this.state = BigInt.asUintN(64, BigInt(Math.floor(seed)));
  }

  /** The next raw 64-bit output. */
  nextBits(): bigint {
    this.state = BigInt.asUintN(64, this.state + GOLDEN);
    let mixed = this.state;
    mixed = BigInt.asUintN(64, (mixed ^ (mixed >> SHIFT_30)) * MIX_ONE);
    mixed = BigInt.asUintN(64, (mixed ^ (mixed >> SHIFT_27)) * MIX_TWO);
    return mixed ^ (mixed >> SHIFT_31);
  }

  /** The next number in `[0, 1)`, from the top 53 bits. */
  next(): number {
    return Number(this.nextBits() >> SHIFT_11) / 2 ** 53;
  }
}

/** The `index`-th number (0-based) of the stream seeded with `seed`. */
export function randomAt(seed: number, index: number): number {
  const generator = new SplitMix64(seed);
  let value = generator.next();
  for (let step = 0; step < Math.floor(index); step += 1) value = generator.next();
  return value;
}
