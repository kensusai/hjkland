/**
 * Deterministic seeded RNG (R13: same seed → same exercise). Pure math from
 * an explicit seed, so it belongs in core; ambient randomness (Math.random)
 * stays banned — callers needing "true" randomness inject RandomSource.
 * xmur3 string hash feeding mulberry32, both public-domain standards.
 */
import type { RandomSource } from "../ports";

export function seededRandom(seed: string): RandomSource {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = (h ^ (h >>> 16)) >>> 0;
  return {
    next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** Uniform integer in [0, n). */
export function nextInt(rng: RandomSource, n: number): number {
  return Math.floor(rng.next() * n);
}

/** Pick one element. @throws RangeError on an empty list (caller bug). */
export function pick<T>(rng: RandomSource, items: readonly T[]): T {
  if (items.length === 0) throw new RangeError("pick from empty list");
  return items[nextInt(rng, items.length)]!;
}

/**
 * Pick `count` different elements, in random order (partial Fisher–Yates).
 * @throws RangeError when the list has fewer than `count` items (caller bug).
 */
export function pickDistinct<T>(
  rng: RandomSource,
  items: readonly T[],
  count: number,
): T[] {
  if (count > items.length) {
    throw new RangeError(`cannot pick ${count} distinct of ${items.length}`);
  }
  const pool = [...items];
  for (let i = 0; i < count; i++) {
    const j = i + nextInt(rng, pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, count);
}
