import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

import { isCredentialVariable } from '../deploy/credentials.ts';

/**
 * The environment what `upwind try` runs is given: what a program needs to run on this machine, and
 * nothing else of the shell it was started from. A shell holds tokens and production values under
 * names nobody can list, so the names that pass are listed instead. `--env-file` is the one way in
 * for a value of the project's.
 *
 * It is a reduction, not a boundary: an install and a build run as the person does, and can read
 * the files the person can.
 */

const PASSED: ReadonlySet<string> = new Set([
  'ALL_PROXY',
  'APPDATA',
  'ASDF_DATA_DIR',
  'ASDF_DIR',
  'BUN_INSTALL',
  'COMSPEC',
  'COREPACK_HOME',
  'FNM_DIR',
  'FNM_MULTISHELL_PATH',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'LANG',
  'LOCALAPPDATA',
  'LOGNAME',
  'MISE_DATA_DIR',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'NUMBER_OF_PROCESSORS',
  'NVM_DIR',
  'PATH',
  'PATHEXT',
  'PNPM_HOME',
  'PROCESSOR_ARCHITECTURE',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'SHELL',
  'SSL_CERT_DIR',
  'SSL_CERT_FILE',
  'SYSTEMDRIVE',
  'SYSTEMROOT',
  'TEMP',
  'TMP',
  'TMPDIR',
  'TZ',
  'USER',
  'USERNAME',
  'USERPROFILE',
  'VOLTA_HOME',
  'WINDIR',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
]);
/** What a package manager reads of where packages come from and are kept, and no more of its own. */
const NPM_PASSED = /^npm_config_(?:cache|cafile|https_proxy|noproxy|proxy|registry|store_dir)$/iu;

/** What every program of the run is told, whatever the shell said. */
const SAID: Readonly<Record<string, string>> = {
  // The runs inside are part of this one, which is what is counted.
  UPWIND_TELEMETRY_DISABLED: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  // Nothing waits on a question.
  COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
  // The lockfile has to take the two packages, on a machine Yarn thinks is CI as well.
  YARN_ENABLE_IMMUTABLE_INSTALLS: 'false',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
};

export type Environment = Readonly<Record<string, string>>;

/** The environment of the run's programs, out of this process's. */
export function childEnvironment(env: Readonly<Record<string, string | undefined>>): Environment {
  const passed = Object.entries(env).filter((entry): entry is [string, string] => {
    const [name, value] = entry;
    const known = PASSED.has(name.toUpperCase()) || name.startsWith('LC_') || NPM_PASSED.test(name);
    return value !== undefined && known;
  });
  return { ...Object.fromEntries(passed), ...SAID };
}

/** The variables of the files, a later one winning, but for a Cloudflare credential: none is taken. */
export async function variablesOf(files: readonly string[]): Promise<Environment> {
  const variables: Record<string, string> = {};
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      throw new Error(`--env-file ${file} could not be read`);
    }
    const read = Object.entries(parseEnv(text));
    for (const [name, value] of read) {
      if (value !== undefined && !isCredentialVariable(name)) {
        variables[name] = value;
      }
    }
  }
  return variables;
}

/**
 * What a value is written between, the first that leaves it as it is. A `\n` between double quotes
 * is read as a line's end.
 */
const QUOTES: readonly (readonly [quote: string, changes: RegExp])[] = [
  ["'", /'/u],
  ['`', /`/u],
  ['"', /"|\\n/u],
];

/** A variable as `parseEnv` reads it back, whatever it holds. */
function lineOf(name: string, value: string): string {
  // One that fits between none was read from a line without any around it, and is written as one.
  const [quote] = QUOTES.find(([, changes]) => !changes.test(value)) ?? [''];
  return `${name}=${quote}${value}${quote}\n`;
}

/** The variables as a file only this user reads, for a command that takes them from one. */
export async function writeVariables(file: string, variables: Environment): Promise<void> {
  const lines = Object.entries(variables).map(([name, value]) => lineOf(name, value));
  await writeFile(file, lines.join(''), { mode: 0o600 });
}
