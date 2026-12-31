// The mistakes people make in their first ten minutes. Each one should say what to do next,
// and none of them may cost a model call or look like a clean run.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../src/cli/commands';
import { compare } from '../src/compare/compare';
import { loadConfig } from '../src/config/load';
import { runConfig } from '../src/runner/run';
import { didYouMean } from '../src/util/suggest';
import { flatCases, makeResults, makeSuite, tempDir } from './helpers';

async function cli(...argv: string[]) {
  let out = '';
  const code = await main(argv, {
    out: (text) => {
      out += text;
    },
    err: () => {},
  });
  return { code, out };
}

/** A starter project on the mock provider. */
async function project() {
  const dir = tempDir();
  const init = await cli('init', dir, '--mock');
  const config = path.join(dir, 'evalfence.yaml');
  const edit = (from: string, to: string) =>
    writeFileSync(config, readFileSync(config, 'utf8').replace(from, to));
  return { dir, config, edit, init, results: path.join(dir, 'out/results.json') };
}

describe('getting started', () => {
  it('does not ask for an API key when the starter uses the mock provider', async () => {
    const { init, dir } = await project();
    expect(init.out).toContain('No API key is needed');
    const workflow = readFileSync(path.join(dir, '.github/workflows/evals.yml'), 'utf8');
    expect(workflow).not.toContain('ANTHROPIC_API_KEY');
    expect(workflow).toMatch(/uses: jaig-eye\/evalfence@v0\n$/);
  });

  it('points at init when there is no config', async () => {
    const missing = path.join(tempDir(), 'evalfence.yaml');
    await expect(cli('run', '--config', missing)).rejects.toThrow('evalfence init');
  });

  it('accepts evalfence.yml', async () => {
    const { config } = await project();
    renameSync(config, config.replace('.yaml', '.yml'));
    expect((await cli('check', '--config', config)).code).toBe(0);
  });

  it('shows help after a command', async () => {
    expect((await cli('run', '--help')).out).toContain('Usage:');
    expect((await cli('compare', '-h')).out).toContain('Usage:');
  });
});

describe('typos', () => {
  it('suggests the nearest word, and stays quiet when nothing is near', () => {
    expect(didYouMean('contians', ['contains', 'equals'])).toBe(' Did you mean "contains"?');
    expect(didYouMean('banana', ['contains', 'equals'])).toBe('');
    expect(didYouMean('x', ['run', 'mrr'])).toBe('');
  });

  it('suggests commands, flags, metric types and config options', async () => {
    const { config, edit } = await project();
    await expect(cli('rnu')).rejects.toThrow('"run"');
    await expect(cli('run', '--confg', 'x')).rejects.toThrow('"config"');
    await expect(cli('run', 'my.yaml')).rejects.toThrow('--config my.yaml');
    edit('type: contains', 'type: contians');
    await expect(cli('check', '--config', config)).rejects.toThrow('"contains"');
    edit('type: contians', 'type: contains');
    edit('max_drop', 'max_dorp');
    await expect(cli('check', '--config', config)).rejects.toThrow('"max_drop"');
  });
});

describe('nothing is spent on a run that cannot finish', () => {
  it('reads the baseline before running', async () => {
    const { config, results } = await project();
    await expect(
      cli('run', '--config', config, '--out', results, '--baseline', 'nope.json'),
    ).rejects.toThrow('does not exist');
    expect(existsSync(results)).toBe(false);
  });

  it('checks every suite before running the first', async () => {
    const { dir, config } = await project();
    const calls = path.join(dir, 'calls.txt');
    writeFileSync(
      path.join(dir, 'target.mjs'),
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(calls)}, 'started');`,
    );
    writeFileSync(
      config,
      `version: 1
suites:
  - name: first
    dataset: evals/capitals.jsonl
    target: { type: command, command: [node, target.mjs] }
    metrics: [{ type: contains }]
  - name: second
    dataset: evals/missing.jsonl
    target: { type: command, command: [node, target.mjs] }
    metrics: [{ type: contains }]
`,
    );
    await expect(cli('run', '--config', config)).rejects.toThrow('missing.jsonl');
    expect(existsSync(calls)).toBe(false);
  });

  it.each(['0', '-1', '2.5', '51'])('rejects --trials %s', async (trials) => {
    const { config } = await project();
    await expect(cli('run', '--config', config, '--trials', trials)).rejects.toThrow(
      'a whole number from 1 to 50',
    );
  });

  it('check counts the calls a run would make', async () => {
    const { config } = await project();
    const { code, out } = await cli('check', '--config', config);
    expect(code).toBe(0);
    expect(out).toContain('capitals: 12 cases × 3 trials, about 36 model calls');
  });
});

describe('review findings stay fixed', () => {
  /** Runs a one-off command target over the starter dataset and returns the first stored error. */
  async function firstError(script: string, env: Record<string, string>) {
    const { dir, config } = await project();
    writeFileSync(path.join(dir, 'target.mjs'), script);
    writeFileSync(
      config,
      `version: 1
suites:
  - name: s
    dataset: evals/capitals.jsonl
    trials: 1
    target: { type: command, command: [node, target.mjs] }
    metrics: [{ type: contains }]
`,
    );
    const results = await runConfig({ loaded: loadConfig(config), env });
    return results.suites[0]?.cases[0]?.trials[0]?.error ?? '';
  }

  it('removes a key that sits across the point where an error is shortened', async () => {
    const key = `sk-${'k'.repeat(60)}`;
    // Slide the key across the whole message, so some position lands on every cut.
    for (const before of [40, 60, 80, 180, 260]) {
      const reply = JSON.stringify(`${'x'.repeat(before)}${key}${'y'.repeat(300)}`);
      const error = await firstError(
        `import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', (line) =>
  console.log(JSON.stringify({ id: JSON.parse(line).id, error: ${reply} })));`,
        { ANTHROPIC_API_KEY: key },
      );
      expect(error).toContain('the command reported');
      expect(error).not.toContain('kkkk');
    }
  });

  it('keeps the end of a long stack trace, where the real error is', async () => {
    const error = await firstError(
      `console.error('at frame\\n'.repeat(100) + 'ModuleNotFoundError: faiss');
process.exitCode = 1; process.stdin.destroy();`,
      {},
    );
    expect(error).toContain('ModuleNotFoundError: faiss');
  });

  it('check fails when max_calls is too low for the run', async () => {
    const { config, edit } = await project();
    edit('version: 1', 'version: 1\nmax_calls: 10');
    await expect(cli('check', '--config', config)).rejects.toThrow('max_calls is 10');
  });

  it('rejects a blank number and out-of-range gate settings', async () => {
    const { config, results } = await project();
    await cli('run', '--config', config, '--out', results);
    const again = (...flags: string[]) => cli('compare', results, results, ...flags);
    await expect(again('--max-drop=')).rejects.toThrow('must be a number');
    await expect(again('--confidence', '95')).rejects.toThrow('between 0.5 and 1');
    expect((await again('--confidence', '0.9995')).code).toBe(0);
  });
});

describe('problems are explained', () => {
  it('reads a dataset saved with a byte order mark', async () => {
    const { dir, config } = await project();
    const file = path.join(dir, 'evals/capitals.jsonl');
    writeFileSync(file, `\uFEFF${readFileSync(file, 'utf8')}`);
    expect((await cli('check', '--config', config)).code).toBe(0);
  });

  it('shows why trials errored, in the run and in the report', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(401).end('invalid key');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { config, edit, results } = await project();
      const { port } = server.address() as AddressInfo;
      edit('type: mock', `type: openai\n    model: m\n    base_url: http://127.0.0.1:${port}`);
      edit('    accuracy: 0.9\n', '');
      const run = await cli('run', '--config', config, '--out', results);
      expect(run.code).toBe(2);
      expect(run.out).toContain('API error 401: invalid key');
      const report = await cli('compare', results, results);
      expect(report.code).toBe(2);
      expect(report.out).toContain('Most common error: `OpenAI-compatible API error 401');
    } finally {
      server.close();
    }
  });

  it('says when a gated metric is no longer checked', () => {
    const base = makeSuite({ cases: flatCases(12, 'slop', () => [1, 1, 1]) });
    const head = makeSuite({ cases: flatCases(12, 'other', () => [1, 1, 1]) });
    base.metrics = { slop: { kind: 'rubric', config_hash: 'a', gate: true } };
    head.metrics = { other: { kind: 'rubric', config_hash: 'b', gate: true } };
    const [suite] = compare(makeResults([base]), makeResults([head])).suites;
    expect(suite?.notes.join()).toContain('`slop` was checked in the baseline but is missing');
  });

  it('creates the folder a report is written to', async () => {
    const { dir, config, results } = await project();
    await cli('run', '--config', config, '--out', results);
    const report = path.join(dir, 'new/folder/report.md');
    expect((await cli('compare', results, results, '--out', report)).code).toBe(0);
    expect(existsSync(report)).toBe(true);
  });
});
