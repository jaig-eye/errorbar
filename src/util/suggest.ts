/** Edits that turn `a` into `b`. Two swapped neighbours, the usual typo, count as one edit. */
function editDistance(a: string, b: string): number {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const replace = (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      let best = Math.min(replace, (previous[j] as number) + 1, (current[j - 1] as number) + 1);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (beforePrevious[j - 2] as number) + 1);
      }
      current.push(best);
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[b.length] as number;
}

/** ` Did you mean "run"?` when a typo is close to a known word, otherwise an empty string. */
export function didYouMean(input: string, known: readonly string[]): string {
  const [best] = known
    .map((word) => ({ word, distance: editDistance(input.toLowerCase(), word.toLowerCase()) }))
    .sort((a, b) => a.distance - b.distance);
  // Allow two edits in most words, but only one in words of two or three letters.
  if (!best || best.distance > Math.min(2, Math.floor(best.word.length / 2))) return '';
  return ` Did you mean "${best.word}"?`;
}
