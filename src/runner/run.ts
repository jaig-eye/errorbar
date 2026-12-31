import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveFrom } from '../config/load';
import { isJudgeMetric, requiredSecrets, secretValues, targetProvider } from '../config/resolve';
import type { Config, LoadedConfig, SuiteConfig } from '../config/types';
import { type DatasetRow, loadDataset, rowHash, rowInput } from '../dataset';
import { BudgetExceededError, ConfigError, MissingSecretError } from '../errors';
import { buildMetrics } from '../metrics';
import type { Metric } from '../metrics/types';
import { createProvider, type ProviderDeps } from '../providers';
import { CallBudget } from '../providers/budget';
import type { HttpDeps } from '../providers/http';
import { importFile } from '../results/import';
import { createCommandTarget } from '../targets/command';
import { createPromptTarget } from '../targets/prompt';
import type { Target, TargetResponse } from '../targets/types';
import {
  addUsage,
  type CaseResult,
  DEFAULT_GATE,
  emptyUsage,
  type GateSettings,
  RESULTS_SCHEMA_VERSION,
  type ResultsFile,
  type SuiteResult,
  type TrialResult,
  type Usage,
} from '../types';
import { mapPool } from '../util/pool';
import {
  compilePatterns,
  errorMessage,
  redact,
  scrubSecrets,
  truncate,
  truncateMiddle,
} from '../util/text';
import { VERSION } from '../version';

const MAX_STORED_OUTPUT = 4000;
const MAX_STORED_ERROR = 300;

export interface RunOptions {
  loaded: LoadedConfig;
  env?: NodeJS.ProcessEnv;
  /** Run only the suite with this name. */
  suite?: string;
  /** Overrides the number of trials per case. */
  trials?: number;
  log?: (message: string) => void;
  http?: Partial<HttpDeps>;
  git?: ResultsFile['git'];
  now?: () => Date;
}

interface SuiteContext {
  loaded: LoadedConfig;
  config: Config;
  gate: GateSettings;
  providerDeps: ProviderDeps;
  redactors: RegExp[];
  /** API key values, which must never reach a results file or a report. */
  secrets: string[];
  trialsOverride?: number;
  log: (message: string) => void;
}

/** Creates what is under test: a prompt sent to a model, or the user's own command. */
function buildTarget(suite: SuiteConfig, rows: DatasetRow[], ctx: SuiteContext): Target {
  const target = suite.target;
  if (target?.type === 'command') {
    const cwd = resolveFrom(ctx.loaded, target.cwd ?? '.');
    if (!existsSync(cwd)) {
      throw new ConfigError(`suite "${suite.name}": the target's cwd ${cwd} does not exist`);
    }
    return createCommandTarget({
      config: target,
      cwd,
    });
  }
  if (target?.type === 'prompt') {
    const provider = targetProvider(suite, ctx.config);
    if (!provider) throw new ConfigError(`suite "${suite.name}" has no provider`);
    return createPromptTarget({
      config: target,
      provider,
      promptPath: resolveFrom(ctx.loaded, target.prompt),
      systemPath: target.system ? resolveFrom(ctx.loaded, target.system) : undefined,
      rows,
      client: createProvider(provider, ctx.providerDeps),
    });
  }
  throw new ConfigError(`suite "${suite.name}" has no target`);
}

/** Removes API keys and `redact` matches. Always clean first and shorten second. */
function clean(text: string, ctx: SuiteContext): string {
  return redact(scrubSecrets(text, ctx.secrets), ctx.redactors);
}

/** Keeps a score inside 0-1, and turns anything that is not a number into "no score". */
function scoreOf(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0, value));
}

/** Asks the target once and scores the answer. Errors are recorded, never scored as zero. */
async function runTrial(
  row: DatasetRow,
  trial: number,
  target: Target,
  metrics: Metric[],
  ctx: SuiteContext,
  respond: (response: TargetResponse) => void,
): Promise<TrialResult> {
  const result: TrialResult = { scores: {} };
  let response: TargetResponse;
  try {
    response = await target.run({ row, trial });
  } catch (error) {
    for (const metric of metrics) result.scores[metric.name] = null;
    result.error = truncateMiddle(clean(errorMessage(error), ctx), MAX_STORED_ERROR);
    return result;
  }
  respond(response);

  result.output = truncate(clean(response.output, ctx), MAX_STORED_OUTPUT);
  result.latency_ms = Math.round(response.latency_ms);
  if (response.contexts) result.context_ids = response.contexts.map((c) => c.id);

  for (const metric of metrics) {
    try {
      result.scores[metric.name] = scoreOf(
        await metric.score({ row, output: response.output, trial, contexts: response.contexts }),
      );
    } catch (error) {
      result.scores[metric.name] = null;
      result.metric_errors ??= {};
      result.metric_errors[metric.name] = truncateMiddle(
        clean(errorMessage(error), ctx),
        MAX_STORED_ERROR,
      );
    }
  }
  return result;
}

/** A suite with its files read and its settings checked, ready to run. */
interface PreparedSuite {
  suite: SuiteConfig;
  rows: DatasetRow[];
  trials: number;
  metrics: Metric[];
  target: Target;
  judgeUsage: Usage;
  judgeModels: Map<string, Set<string>>;
}

/** Everything about a suite that can fail without calling a model. */
function prepareSuite(suite: SuiteConfig, ctx: SuiteContext): PreparedSuite {
  const rows = loadDataset(resolveFrom(ctx.loaded, suite.dataset as string));
  const trials = ctx.trialsOverride ?? suite.trials ?? ctx.config.defaults?.trials ?? 3;

  const judgeUsage = emptyUsage();
  const judgeModels = new Map<string, Set<string>>();
  const metrics = buildMetrics(suite, ctx.config, {
    createJudge: (cfg) => createProvider(cfg, ctx.providerDeps),
    onJudgeUse: (name, completion) => {
      addUsage(judgeUsage, {
        calls: 1,
        input_tokens: completion.usage.input_tokens,
        output_tokens: completion.usage.output_tokens,
        latency_ms: completion.latency_ms,
      });
      const seen = judgeModels.get(name) ?? new Set<string>();
      seen.add(completion.model);
      judgeModels.set(name, seen);
    },
  });
  const target = buildTarget(suite, rows, ctx);
  return { suite, rows, trials, metrics, target, judgeUsage, judgeModels };
}

async function runSuite(prepared: PreparedSuite, ctx: SuiteContext): Promise<SuiteResult> {
  const { suite, rows, trials, metrics, target, judgeUsage, judgeModels } = prepared;
  const started = performance.now();
  const concurrency = suite.concurrency ?? ctx.config.defaults?.concurrency ?? 4;

  const targetUsage = emptyUsage();
  const models = new Set<string>();
  const tasks = rows.flatMap((row) =>
    Array.from({ length: trials }, (_, trial) => ({ row, trial })),
  );
  ctx.log(`${suite.name}: ${rows.length} cases × ${trials} trials`);

  let done = 0;
  let nextReport = 0.25;
  let outcomes: Array<TrialResult | undefined>;
  try {
    outcomes = await mapPool(
      tasks,
      concurrency,
      async ({ row, trial }) => {
        const result = await runTrial(row, trial, target, metrics, ctx, (response) => {
          addUsage(targetUsage, response.usage);
          if (response.model) models.add(response.model);
        });
        done++;
        if (done / tasks.length >= nextReport && done < tasks.length) {
          ctx.log(`${suite.name}: ${done}/${tasks.length} trials`);
          nextReport += 0.25;
        }
        return result;
      },
      () => ctx.providerDeps.budget.exceeded,
    );
  } finally {
    await target.close();
  }
  if (ctx.providerDeps.budget.exceeded) {
    throw new BudgetExceededError(ctx.providerDeps.budget.max as number);
  }

  const cases: CaseResult[] = rows.map((row, i) => ({
    id: row.id,
    input_hash: rowHash(row),
    input: clean(rowInput(row), ctx),
    trials: outcomes.slice(i * trials, (i + 1) * trials) as TrialResult[],
  }));
  const allTrials = cases.flatMap((c) => c.trials);
  const errored = allTrials.filter((t) => t.error || t.metric_errors).length;

  const usage = emptyUsage();
  addUsage(usage, targetUsage);
  addUsage(usage, judgeUsage);

  return {
    name: suite.name,
    kind: target.kind,
    trials,
    config_hash: target.configHash,
    target_model: target.targetModel,
    models: [...models].sort(),
    metrics: Object.fromEntries(
      metrics.map((metric) => [
        metric.name,
        {
          ...metric.meta,
          judge_models: judgeModels.has(metric.name)
            ? [...(judgeModels.get(metric.name) as Set<string>)].sort()
            : undefined,
        },
      ]),
    ),
    cases,
    usage,
    duration_ms: Math.round(performance.now() - started),
    errors: { trials: allTrials.length, errored },
  };
}

interface PreparedRun {
  ctx: SuiteContext;
  /** In config order. An imported suite is already complete. */
  suites: Array<{ imported: SuiteResult } | { prepared: PreparedSuite }>;
}

/**
 * Reads and checks every suite up front, so a typo in the last one is found before the first
 * one has cost anything. Command targets are not started here; they start on their first request.
 */
function prepareRun(options: RunOptions): PreparedRun {
  const { loaded } = options;
  const { config } = loaded;
  const env = options.env ?? process.env;
  const log = options.log ?? (() => {});
  const gate: GateSettings = { ...DEFAULT_GATE, ...config.gate };

  const suites = config.suites.filter((s) => !options.suite || s.name === options.suite);
  if (suites.length === 0) {
    throw new ConfigError(
      `No suite named "${options.suite}". Suites in ${path.basename(loaded.path)}: ${config.suites.map((s) => s.name).join(', ')}`,
    );
  }

  const missing = requiredSecrets({ ...config, suites }, env);
  if (missing.length > 0) throw new MissingSecretError(missing);

  const ctx: SuiteContext = {
    loaded,
    config,
    gate,
    providerDeps: {
      env,
      budget: new CallBudget(config.max_calls),
      seed: gate.seed,
      http: options.http,
    },
    redactors: compilePatterns(config.redact ?? [], 'redact'),
    secrets: secretValues(config, env),
    trialsOverride: options.trials,
    log,
  };

  return {
    ctx,
    suites: suites.map((suite) => {
      if (suite.results === undefined) return { prepared: prepareSuite(suite, ctx) };
      log(`${suite.name}: importing ${suite.results}`);
      return { imported: importFile(resolveFrom(loaded, suite.results), suite.name) };
    }),
  };
}

export interface SuiteCheck {
  name: string;
  kind: 'import' | 'prompt' | 'command';
  cases: number;
  trials: number;
  /** Calls evalfence itself will make: the prompt target and any judges, without retries. */
  model_calls: number;
}

/** Checks a config the way `runConfig` would, without calling a model or starting a command. */
export async function checkConfig(options: RunOptions): Promise<SuiteCheck[]> {
  const checks = prepareRun(options).suites.map((entry): SuiteCheck => {
    if ('imported' in entry) {
      const { name, cases, trials } = entry.imported;
      return { name, kind: 'import', cases: cases.length, trials, model_calls: 0 };
    }
    const { suite, rows, trials, target } = entry.prepared;
    const kind = suite.target?.type === 'command' ? 'command' : 'prompt';
    const judges = (suite.metrics ?? []).filter(isJudgeMetric).length;
    const perTrial = judges + (kind === 'prompt' ? 1 : 0);
    void target.close();
    return {
      name: suite.name,
      kind,
      cases: rows.length,
      trials,
      model_calls: rows.length * trials * perTrial,
    };
  });
  const calls = checks.reduce((sum, check) => sum + check.model_calls, 0);
  const max = options.loaded.config.max_calls;
  if (max !== undefined && calls > max) {
    throw new ConfigError(
      `This run needs about ${calls} model calls, but max_calls is ${max}. Raise max_calls, or use fewer cases or trials.`,
    );
  }
  return checks;
}

/** Runs every suite in a config and returns the results file. */
export async function runConfig(options: RunOptions): Promise<ResultsFile> {
  const { ctx, suites } = prepareRun(options);
  const results: SuiteResult[] = [];
  for (const entry of suites) {
    results.push('imported' in entry ? entry.imported : await runSuite(entry.prepared, ctx));
  }

  return {
    schema: RESULTS_SCHEMA_VERSION,
    tool: { name: 'evalfence', version: VERSION },
    created_at: (options.now?.() ?? new Date()).toISOString(),
    git: options.git ?? {},
    gate: ctx.gate,
    suites: results,
  };
}
