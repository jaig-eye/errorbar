import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ConfigError } from '../errors';
import { RESULTS_SCHEMA_VERSION, type ResultsFile } from '../types';
import { readTextFile } from '../util/files';
import { errorMessage } from '../util/text';

/** Checks that `text` is a results file this version can compare. */
export function parseResults(text: string, source: string): ResultsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`${source} is not valid JSON: ${errorMessage(error)}`);
  }
  const file = raw as Partial<ResultsFile> | null;
  if (!file || typeof file !== 'object' || !Array.isArray(file.suites)) {
    throw new ConfigError(`${source} is not an evalfence results file`);
  }
  if (file.schema !== RESULTS_SCHEMA_VERSION) {
    throw new ConfigError(
      `${source} uses results schema ${String(file.schema)}, but this evalfence reads schema ${RESULTS_SCHEMA_VERSION}. Re-run the baseline with the same evalfence version.`,
    );
  }
  for (const suite of file.suites) {
    if (typeof suite?.name !== 'string' || !Array.isArray(suite.cases) || !suite.metrics) {
      throw new ConfigError(`${source} has a malformed suite`);
    }
  }
  return file as ResultsFile;
}

/** Reads a results file written by `run`, `import` or the Action. */
export function readResults(file: string): ResultsFile {
  const text = readTextFile(file, 'results file');
  return parseResults(text, file);
}

/** Writes a file, creating the folders above it first. */
export function writeOutput(file: string, text: string): void {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, text);
}

export function writeResults(file: string, results: ResultsFile): void {
  writeOutput(file, `${JSON.stringify(results, null, 2)}\n`);
}
