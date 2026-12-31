import type { SuiteResult } from '../types';
import { inlineSafe } from '../util/text';

/** Share of a suite's trials that errored, from 0 to 1. */
export function errorRate(suite: SuiteResult): number {
  return suite.errors.trials > 0 ? suite.errors.errored / suite.errors.trials : 0;
}

/** True when so many trials errored that the scores say nothing about quality. */
export function isBroken(suite: SuiteResult, maxErrorRate: number): boolean {
  return errorRate(suite) > maxErrorRate;
}

/**
 * The error most trials hit, on one line. "36 errored trials" does not help anyone fix a wrong
 * API key; the message behind it does.
 */
export function commonError(suite: SuiteResult): string | undefined {
  const counts = new Map<string, number>();
  for (const trial of suite.cases.flatMap((c) => c.trials)) {
    const messages = trial.error ? [trial.error] : Object.values(trial.metric_errors ?? {});
    for (const message of messages) counts.set(message, (counts.get(message) ?? 0) + 1);
  }
  const [top] = [...counts].sort(([, a], [, b]) => b - a);
  return top && inlineSafe(top[0]);
}
