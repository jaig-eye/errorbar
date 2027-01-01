import { normInv, tInv } from './normal';

/**
 * Smallest true change a paired comparison of `n` cases can reliably (80% power by default)
 * detect, given the standard deviation of the per-case deltas. Uses t quantiles, like the
 * interval does, so a small suite is not promised more than it can see.
 */
export function minDetectableEffect(
  deltaSd: number,
  n: number,
  confidence = 0.95,
  power = 0.8,
): number {
  if (n < 1) return Number.POSITIVE_INFINITY;
  const df = Math.max(1, n - 1);
  return ((tInv(1 - (1 - confidence) / 2, df) + tInv(power, df)) * deltaSd) / Math.sqrt(n);
}

/** Cases needed for a paired comparison to detect a change of `effect` at the given power. */
export function casesNeeded(
  deltaSd: number,
  effect: number,
  confidence = 0.95,
  power = 0.8,
): number {
  if (effect <= 0) return Number.POSITIVE_INFINITY;
  if (deltaSd === 0) return 0;
  // The normal answer is a few cases too low for a small suite; step up from there. For a huge
  // one the two agree, and stepping could stall on rounding.
  const z = normInv(1 - (1 - confidence) / 2) + normInv(power);
  let n = Math.max(1, Math.ceil(((z * deltaSd) / effect) ** 2));
  if (n > 100_000) return n;
  while (minDetectableEffect(deltaSd, n, confidence, power) > effect) n++;
  return n;
}

/**
 * Largest share of cases a change could ruin without any of them landing in a suite of `n`.
 * If a share `f` breaks, `n` cases miss it with probability (1 - f)^n; this is the `f` where that
 * falls to the one-sided error level. A ruined case loses at most 1 point, so it is also the
 * largest average drop that can go completely unseen.
 */
export function unseenDrop(n: number, confidence = 0.95): number {
  if (n < 1) return 1;
  return 1 - ((1 - confidence) / 2) ** (1 / n);
}

/** Cases needed before a drop of `drop` can no longer go completely unseen. */
export function casesToSee(drop: number, confidence = 0.95): number {
  if (drop <= 0) return Number.POSITIVE_INFINITY;
  if (drop >= 1) return 1;
  return Math.ceil(Math.log((1 - confidence) / 2) / Math.log1p(-drop));
}
