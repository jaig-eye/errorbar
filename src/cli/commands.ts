import path from 'node:path';
import { type Comparison, compare } from '../compare/compare';
import { loadConfig } from '../config/load';
import { ConfigError } from '../errors';
import { detectGit } from '../git';
import { renderReport } from '../report/markdown';
import { commonError, isBroken } from '../results/errors';
import { importFile } from '../results/import';
import { readResults, writeOutput, writeResults } from '../results/io';
import { checkConfig, runConfig } from '../runner/run';
import { mean } from '../stats/bootstrap';
import {
  DEFAULT_GATE,
  type GateSettings,
  RESULTS_SCHEMA_VERSION,
  type ResultsFile,
} from '../types';
import { didYouMean } from '../util/suggest';
import { NPX, VERSION } from '../version';
import { type FlagSpec, numberOption, type ParsedArgs, parseArgs } from './args';
import { initProject } from './init';

/** Where the CLI writes. Real streams in production; captured strings in tests. */
export interface Io {
  out(text: string): void;
  err(text: string): void;
}

const USAGE = `evalfence ${VERSION}: an LLM eval regression gate

Usage:
  evalfence init [DIR] [--mock]
      Write a starter config, dataset, prompt and GitHub workflow. --mock needs no API key.

  evalfence check [--config evalfence.yaml] [--suite NAME] [--trials N]
      Check the config, datasets, prompts and API keys without calling a model.

  evalfence run [--config evalfence.yaml] [--out .evalfence/results.json] [--suite NAME]
               [--trials N] [--baseline base.json]
      Run the suites and write a results file. With --baseline, also compare and set the exit code.

  evalfence compare BASE.json HEAD.json [--format markdown|json] [--out FILE]
               [--max-drop N] [--confidence N] [--min-cases N] [--on-inconclusive warn|fail|pass]
      Compare two results files. Exit code 1 means a regression, 2 means a broken run.

  evalfence import SCORES.jsonl --suite NAME [--out .evalfence/results.json]
      Turn scores from another tool into a results file.

Exit codes: 0 no regression, 1 regression, 2 error.
Docs: https://github.com/jaig-eye/evalfence#readme
`;

const DEFAULT_OUT = '.evalfence/results.json';

/** The flags each command accepts. Anything else is an error, so typos never pass silently. */
const SPECS: Record<string, FlagSpec> = {
  run: {
    values: ['config', 'out', 'suite', 'trials', 'baseline'],
    switches: ['quiet'],
    positionals: 0,
  },
  check: { values: ['config', 'suite', 'trials'], switches: [], positionals: 0 },
  compare: {
    values: ['format', 'out', 'max-drop', 'confidence', 'min-cases', 'on-inconclusive'],
    switches: [],
    positionals: 2,
  },
  import: { values: ['suite', 'out'], switches: [], positionals: 1 },
  init: { values: [], switches: ['mock'], positionals: 1 },
};

// The same limits the config schema puts on these settings.
const TRIALS = { min: 1, max: 50, integer: true };
const MAX_DROP = { min: 0, max: 1 };
const CONFIDENCE = { min: 0.5, max: 1, exclusive: true };
const MIN_CASES = { min: 2, max: Number.POSITIVE_INFINITY, integer: true };

function exitCodeFor(comparison: Comparison): number {
  if (comparison.overall === 'error') return 2;
  return comparison.overall === 'fail' ? 1 : 0;
}

/** Gate settings given on the command line, which win over the ones stored in the results. */
function gateOverrides(parsed: ParsedArgs): Partial<GateSettings> {
  const overrides: Partial<GateSettings> = {};
  const maxDrop = numberOption(parsed, 'max-drop', MAX_DROP);
  const confidence = numberOption(parsed, 'confidence', CONFIDENCE);
  const minCases = numberOption(parsed, 'min-cases', MIN_CASES);
  const onInconclusive = parsed.values.get('on-inconclusive');
  if (maxDrop !== undefined) overrides.max_drop = maxDrop;
  if (confidence !== undefined) overrides.confidence = confidence;
  if (minCases !== undefined) overrides.min_cases = minCases;
  if (onInconclusive !== undefined) {
    if (onInconclusive !== 'warn' && onInconclusive !== 'fail' && onInconclusive !== 'pass') {
      throw new ConfigError('--on-inconclusive must be warn, fail or pass');
    }
    overrides.on_inconclusive = onInconclusive;
  }
  return overrides;
}

/** Plain scores for a run that has nothing to compare with. */
function describeScores(results: ResultsFile): string {
  const lines: string[] = [];
  for (const suite of results.suites) {
    const tokens = suite.usage.input_tokens + suite.usage.output_tokens;
    lines.push(
      `${suite.name}: ${suite.cases.length} cases × ${suite.trials} trials` +
        (tokens > 0 ? `, ${tokens} tokens` : '') +
        (suite.errors.errored > 0 ? `, ${suite.errors.errored} errored trials` : ''),
    );
    const problem = commonError(suite);
    if (problem) lines.push(`  most common error: ${problem}`);
    for (const name of Object.keys(suite.metrics)) {
      const perCase = suite.cases.flatMap((c) => {
        const scores = c.trials
          .map((t) => t.scores[name])
          .filter((s): s is number => typeof s === 'number');
        return scores.length > 0 ? [mean(scores)] : [];
      });
      lines.push(`  ${name.padEnd(24)} ${perCase.length > 0 ? mean(perCase).toFixed(3) : '–'}`);
    }
  }
  return lines.join('\n');
}

/** Sends a report to a file when `--out` was given, otherwise to stdout. */
function emit(text: string, out: string | undefined, io: Io): void {
  if (out) writeOutput(out, text);
  else io.out(text);
}

async function runCommand(parsed: ParsedArgs, io: Io): Promise<number> {
  const loaded = loadConfig(parsed.values.get('config') ?? 'evalfence.yaml');
  const quiet = parsed.switches.has('quiet');
  // Read the baseline first: finding out it is missing after a paid run is too late.
  const baselinePath = parsed.values.get('baseline');
  const baseline = baselinePath ? readResults(baselinePath) : undefined;
  const results = await runConfig({
    loaded,
    suite: parsed.values.get('suite'),
    trials: numberOption(parsed, 'trials', TRIALS),
    git: detectGit(process.env, loaded.dir),
    log: quiet ? undefined : (message) => io.err(`${message}\n`),
  });
  const out = parsed.values.get('out') ?? DEFAULT_OUT;
  writeResults(out, results);
  io.err(`Wrote ${out}\n`);

  if (!baseline) {
    io.out(`${describeScores(results)}\n`);
    return results.suites.some((s) => isBroken(s, results.gate.max_error_rate)) ? 2 : 0;
  }
  const comparison = compare(baseline, results);
  io.out(renderReport(comparison));
  return exitCodeFor(comparison);
}

/** Finds every setup problem that can be found for free. */
async function checkCommand(parsed: ParsedArgs, io: Io): Promise<number> {
  const loaded = loadConfig(parsed.values.get('config') ?? 'evalfence.yaml');
  const suites = await checkConfig({
    loaded,
    suite: parsed.values.get('suite'),
    trials: numberOption(parsed, 'trials', TRIALS),
  });
  const lines = suites.map((s) =>
    s.kind === 'import'
      ? `  ${s.name}: ${s.cases} imported cases`
      : `  ${s.name}: ${s.cases} cases × ${s.trials} trials, about ${s.model_calls} model calls`,
  );
  io.out(`${loaded.path} is ready to run.\n${lines.join('\n')}\n`);
  if (suites.some((s) => s.kind === 'command')) {
    io.out('Your own command was not started, and calls it makes are not counted.\n');
  }
  return 0;
}

function compareCommand(parsed: ParsedArgs, io: Io): number {
  const [basePath, headPath] = parsed.positionals;
  if (!basePath || !headPath) throw new ConfigError('compare needs BASE.json and HEAD.json');
  const comparison = compare(readResults(basePath), readResults(headPath), gateOverrides(parsed));
  const format = parsed.values.get('format') ?? 'markdown';
  if (format !== 'markdown' && format !== 'json') {
    throw new ConfigError('--format must be markdown or json');
  }
  emit(
    format === 'json' ? `${JSON.stringify(comparison, null, 2)}\n` : renderReport(comparison),
    parsed.values.get('out'),
    io,
  );
  return exitCodeFor(comparison);
}

function importCommand(parsed: ParsedArgs, io: Io): number {
  const file = parsed.positionals[0];
  const suite = parsed.values.get('suite');
  if (!file || !suite) throw new ConfigError('import needs SCORES.jsonl and --suite NAME');
  const results: ResultsFile = {
    schema: RESULTS_SCHEMA_VERSION,
    tool: { name: 'evalfence', version: VERSION },
    created_at: new Date().toISOString(),
    git: detectGit(process.env, process.cwd()),
    gate: { ...DEFAULT_GATE },
    suites: [importFile(path.resolve(file), suite)],
  };
  const out = parsed.values.get('out') ?? DEFAULT_OUT;
  writeResults(out, results);
  io.err(`Wrote ${out}\n`);
  io.out(`${describeScores(results)}\n`);
  return 0;
}

function initCommand(parsed: ParsedArgs, io: Io): number {
  const directory = parsed.positionals[0] ?? '.';
  const mock = parsed.switches.has('mock');
  const written = initProject({ directory, mock });
  const cd = path.resolve(directory) === process.cwd() ? '' : ` in ${directory}`;
  const next = mock
    ? `run \`${NPX} run\`${cd}. No API key is needed.`
    : `set ANTHROPIC_API_KEY, then run \`${NPX} check\`${cd}. On GitHub, add the key as a repository secret.`;
  io.out(`Created:\n${written.map((f) => `  ${f}`).join('\n')}\n\nNext: ${next}\n`);
  return 0;
}

/** Runs one command and returns its exit code. Setup problems are thrown as `ConfigError`. */
export async function main(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    io.out(USAGE);
    return 0;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    io.out(`${VERSION}\n`);
    return 0;
  }
  const spec = SPECS[command];
  if (!spec)
    throw new ConfigError(
      `Unknown command "${command}".${didYouMean(command, Object.keys(SPECS))} Run \`${NPX} help\`.`,
    );
  if (rest.includes('--help') || rest.includes('-h')) {
    io.out(USAGE);
    return 0;
  }
  const parsed = parseArgs(rest, spec);
  switch (command) {
    case 'run':
      return runCommand(parsed, io);
    case 'check':
      return checkCommand(parsed, io);
    case 'compare':
      return compareCommand(parsed, io);
    case 'import':
      return importCommand(parsed, io);
    default:
      return initCommand(parsed, io);
  }
}
