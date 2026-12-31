import { readFileSync } from 'node:fs';
import { ConfigError } from '../errors';
import { errorMessage } from './text';

/** Turns Node's file errors into something a person can act on. */
function describeFileError(error: unknown): string {
  switch ((error as NodeJS.ErrnoException | null)?.code) {
    case 'ENOENT':
      return 'the file does not exist';
    case 'EISDIR':
      return 'it is a folder, not a file';
    case 'EACCES':
    case 'EPERM':
      return 'permission denied';
    default:
      return errorMessage(error);
  }
}

/**
 * Reads a text file the user pointed at. Drops the invisible byte order mark some Windows
 * editors and PowerShell put first, because JSON.parse rejects it with a baffling message.
 */
export function readTextFile(file: string, what: string): string {
  try {
    return readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    throw new ConfigError(`Could not read the ${what} ${file}: ${describeFileError(error)}`);
  }
}
