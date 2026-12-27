/** Seeded xorshift64 — deterministic and portable (Rust harness uses the same). */

export class Rng {
  private state: bigint;

  constructor(seed: number) {
    this.state = BigInt(seed || 1) | 1n;
  }

  next(): bigint {
    let x = this.state;
    x ^= x << 13n;
    x ^= x >> 7n;
    x ^= x << 17n;
    x &= (1n << 64n) - 1n;
    this.state = x;
    return x;
  }

  float(lo: number, hi: number): number {
    const u = Number(this.next() >> 11n) / Number(1n << 53n);
    return lo + (hi - lo) * u;
  }

  int(n: number): number {
    if (n <= 0) return 0;
    return Number(this.next() % BigInt(n));
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)]!;
  }
}
