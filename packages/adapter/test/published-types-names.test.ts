import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createProgram,
  findConfigFile,
  flattenDiagnosticMessageText,
  parseJsonConfigFileContent,
  readConfigFile,
  sys,
} from 'typescript';
import { describe, expect, it } from 'vitest';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const PROGRAM_TIMEOUT_MS = 60_000;

/**
 * The names a module exports, types included, as the compiler resolves them: a type-level check
 * can enumerate only the values, so this is how a type-only export is seen at all.
 */
function exportedNames(files: readonly string[]): string[][] {
  const configFile = findConfigFile(PACKAGE, (file) => sys.fileExists(file));
  if (configFile === undefined) throw new Error(`no tsconfig.json at or above ${PACKAGE}`);
  const config = readConfigFile(configFile, (file) => sys.readFile(file));
  if (config.error !== undefined) {
    throw new Error(flattenDiagnosticMessageText(config.error.messageText, '\n'));
  }
  const { options } = parseJsonConfigFileContent(config.config, sys, path.dirname(configFile));
  const program = createProgram({ rootNames: [...files], options });
  const checker = program.getTypeChecker();
  return files.map((file) => {
    const sourceFile = program.getSourceFile(file);
    const symbol = sourceFile && checker.getSymbolAtLocation(sourceFile);
    if (symbol === undefined) throw new Error(`${file} is not a module`);
    return checker
      .getExportsOfModule(symbol)
      .map((exported) => exported.name)
      .toSorted((a, b) => a.localeCompare(b));
  });
}

describe('the published main entry', () => {
  it(
    'declares every name the sources export, types included, and no other',
    () => {
      const [source = [], published = []] = exportedNames([
        path.join(PACKAGE, 'src/index.ts'),
        path.join(PACKAGE, 'types/index.d.ts'),
      ]);

      // Guards the comparison itself: an empty list on both sides would be equal.
      expect(source).toContain('createAdapter');
      expect(source).toContain('UpwindConfig');
      expect(published).toStrictEqual(source);
    },
    PROGRAM_TIMEOUT_MS,
  );
});
