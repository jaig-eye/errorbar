import { ConfigError } from '../errors';
import { didYouMean } from '../util/suggest';

export interface FlagSpec {
  /** Flags that take a value: --config file.yaml or --config=file.yaml. */
  values: readonly string[];
  /** Flags that stand alone: --quiet. */
  switches: readonly string[];
  /** How many arguments without a -- the command takes. */
  positionals: number;
}

export interface ParsedArgs {
  positionals: string[];
  values: Map<string, string>;
  switches: Set<string>;
}

/** Splits a command's arguments into flags and positionals, rejecting anything unknown. */
export function parseArgs(argv: readonly string[], spec: FlagSpec): ParsedArgs {
  const parsed: ParsedArgs = { positionals: [], values: new Map(), switches: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (!arg.startsWith('--')) {
      // Ignoring an extra argument would quietly run something other than what was asked for.
      if (parsed.positionals.length >= spec.positionals) {
        const hint = spec.values.includes('config') ? ` Did you mean --config ${arg}?` : '';
        throw new ConfigError(`Unexpected argument "${arg}".${hint}`);
      }
      parsed.positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = arg.slice(2, eq === -1 ? undefined : eq);
    if (spec.switches.includes(name)) {
      parsed.switches.add(name);
    } else if (spec.values.includes(name)) {
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (value === undefined) throw new ConfigError(`--${name} needs a value`);
      parsed.values.set(name, value);
    } else {
      throw new ConfigError(
        `Unknown option --${name}.${didYouMean(name, [...spec.values, ...spec.switches])}`,
      );
    }
  }
  return parsed;
}

export interface NumberRange {
  min: number;
  max: number;
  /** True when `min` and `max` themselves are not allowed. */
  exclusive?: boolean;
  /** True when only whole numbers make sense. */
  integer?: boolean;
}

/** Reads a numeric flag. Out-of-range values are errors: `--trials 0` must not pass as a clean run. */
export function numberOption(
  parsed: ParsedArgs,
  name: string,
  range: NumberRange,
): number | undefined {
  const raw = parsed.values.get(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  // Number('') is 0, so an unset shell variable would otherwise pass as a real setting.
  if (raw.trim() === '' || !Number.isFinite(value))
    throw new ConfigError(`--${name} must be a number, got "${raw}"`);
  const outside = range.exclusive
    ? value <= range.min || value >= range.max
    : value < range.min || value > range.max;
  if (outside || (range.integer && !Number.isInteger(value))) {
    const kind = range.integer ? 'a whole number' : 'a number';
    const limits =
      range.max === Number.POSITIVE_INFINITY
        ? `of at least ${range.min}`
        : `${range.exclusive ? 'between' : 'from'} ${range.min} ${range.exclusive ? 'and' : 'to'} ${range.max}`;
    throw new ConfigError(`--${name} must be ${kind} ${limits}, got "${raw}"`);
  }
  return value;
}
