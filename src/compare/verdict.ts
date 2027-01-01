import { type BootstrapResult, pairedBootstrap } from '../stats/bootstrap';
import { holmAdjust } from '../stats/holm';
import { casesNeeded, casesToSee, minDetectableEffect, unseenDrop } from '../stats/power';
import type { GateSettings } from '../types';

export type Verdict = 'regression' | 'improved' | 'pass' | 'inconclusive';

export interface TestInput {
  /** Identifies the test; also seeds its bootstrap. */
  key: string;
  /** One value per paired case: the mean of that case's trials. Same order on both sides. */
  base: readonly number[];
  head: readonly number[];
  max_drop: number;
}

export interface TestOutput {
  key: string;
  stat: BootstrapResult;
  /** Holm-adjusted one-sided p-value for "quality dropped". */
  adj_p: number;
  /** Smallest change this many cases can detect at 80% power. */
  mde: number;
  /**
   * Cases needed to detect a change of `max_drop` at 80% power, and to be allowed to pass.
   * null when max_drop is 0 or there is no useful number to give.
   */
  cases_needed: number | null;
  verdict: Verdict;
}

/**
 * The decision rule, in one place.
 *
 *  - regression:   a drop that is statistically real (Holm-adjusted) AND at least `max_drop`.
 *  - improved:     the whole interval is above zero.
 *  - pass:         the interval rules out any drop bigger than `max_drop`, and there are enough
 *                  cases that a breakage that big could not have been missed entirely.
 *  - inconclusive: none of the above. The suite is too small or too noisy to say.
 */
export function decideVerdict(
  stat: BootstrapResult,
  adjP: number,
  maxDrop: number,
  gate: GateSettings,
): Verdict {
  if (stat.n < gate.min_cases) return 'inconclusive';
  const alphaOneSided = (1 - gate.confidence) / 2;
  if (adjP < alphaOneSided && stat.mean <= -maxDrop) return 'regression';
  if (stat.lo > 0) return 'improved';
  if (stat.lo >= -maxDrop && !couldHideDrop(stat, maxDrop, gate)) return 'pass';
  return 'inconclusive';
}

/**
 * True when a breakage bigger than `max_drop` could have missed every case in the suite. The
 * interval cannot show this: resampling only ever sees the cases that are there. A drop already
 * seen adds to the unseen one; a gain does not pay for it.
 */
function couldHideDrop(stat: BootstrapResult, maxDrop: number, gate: GateSettings): boolean {
  return Math.min(0, stat.mean) - unseenDrop(stat.n, gate.confidence) < -maxDrop;
}

/** More than this is not advice anyone can use. */
const MAX_CASES_ADVICE = 100_000;

/** Cases needed to detect a drop of `max_drop` and, if the mean stays put, to be allowed to pass. */
function casesForVerdict(
  stat: BootstrapResult,
  maxDrop: number,
  gate: GateSettings,
): number | null {
  if (maxDrop <= 0) return null;
  const detect = casesNeeded(stat.sd, maxDrop, gate.confidence);
  // What is left of max_drop after the drop already seen has to cover the rest of the interval.
  const room = maxDrop + Math.min(0, stat.mean);
  const needed =
    room > 0
      ? Math.max(
          detect,
          casesNeeded(stat.sd, room, gate.confidence, 0.5),
          casesToSee(room, gate.confidence),
        )
      : detect;
  return needed > MAX_CASES_ADVICE ? null : needed;
}

/**
 * Runs every test, then corrects the regression p-values together (Holm) so that gating
 * five metrics does not make a false alarm five times as likely.
 */
export function evaluateFamily(inputs: readonly TestInput[], gate: GateSettings): TestOutput[] {
  const stats = inputs.map((input) => {
    const deltas = input.head.map((value, i) => value - (input.base[i] as number));
    return pairedBootstrap(deltas, {
      resamples: gate.bootstrap,
      confidence: gate.confidence,
      seed: `${gate.seed}:${input.key}`,
    });
  });

  // Tests that cannot reach a verdict because they are too small stay out of the family:
  // they cannot be regressions, so counting them would only make the correction harsher.
  const inFamily = stats.map((stat) => stat.n >= gate.min_cases);
  const familyIndexes = stats.flatMap((_, i) => (inFamily[i] ? [i] : []));
  const adjusted = holmAdjust(familyIndexes.map((i) => (stats[i] as BootstrapResult).pDrop));
  const adjustedByIndex = new Map(familyIndexes.map((index, k) => [index, adjusted[k] as number]));

  return inputs.map((input, i) => {
    const stat = stats[i] as BootstrapResult;
    const adjP = adjustedByIndex.get(i) ?? 1;
    const verdict = decideVerdict(stat, adjP, input.max_drop, gate);
    const needed = casesForVerdict(stat, input.max_drop, gate);
    // The estimate assumes a symmetric interval. When a lopsided one proves it too low, say nothing.
    const tooLow = verdict === 'inconclusive' && needed !== null && needed <= stat.n;
    return {
      key: input.key,
      stat,
      adj_p: adjP,
      mde: minDetectableEffect(stat.sd, stat.n, gate.confidence),
      cases_needed: tooLow ? null : needed,
      verdict,
    };
  });
}
