/** Cut text to at most `max` characters, marking the cut. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/** Shortens from the middle: a stack trace names the actual error on its last line. */
export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)} … ${text.slice(-(max - head - 3))}`;
}

/** One line with no backticks, so untrusted text cannot break out of a Markdown code span. */
export function inlineSafe(text: string): string {
  return text.replace(/`/g, "'").replace(/\s+/g, ' ').trim();
}

/** Removes known secret values. Call it before shortening: half a key no longer matches. */
export function scrubSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    // Very short values would match ordinary text.
    if (secret.length >= 8) out = out.split(secret).join('[redacted]');
  }
  return out;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Compile user-supplied patterns once. Throws a readable error for a bad pattern. */
export function compilePatterns(patterns: readonly string[], what: string): RegExp[] {
  return patterns.map((pattern) => {
    try {
      return new RegExp(pattern, 'g');
    } catch (error) {
      throw new Error(
        `${what}: invalid regular expression ${JSON.stringify(pattern)} (${errorMessage(error)})`,
      );
    }
  });
}

export function redact(text: string, patterns: readonly RegExp[]): string {
  let out = text;
  for (const pattern of patterns) out = out.replace(pattern, '[redacted]');
  return out;
}

/** Longest run of backticks in `text`, used to pick a Markdown fence that cannot be closed early. */
function longestBacktickRun(text: string): number {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return longest;
}

export function fenced(text: string): string {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${fence}text\n${text}\n${fence}`;
}
