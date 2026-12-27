import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';
import {
  checkStartOrigin,
  startHostname,
  startKeepAliveTimeout,
  startPort,
} from './environment.ts';

export interface StartOptions {
  readonly projectDir: string;
  readonly port?: number | undefined;
  readonly hostname?: string | undefined;
  readonly origin?: string | undefined;
  readonly cacheDir?: string | undefined;
  /** How long an idle connection stays open after its last answer, in milliseconds. */
  readonly keepAliveTimeout?: number | undefined;
  readonly envFiles: readonly string[];
}

export type StartRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: StartOptions };

export function parseStartRequest(args: readonly string[]): StartRequest {
  const given = parseCommandArgs('start', args);
  const { answer, positionals } = given;
  if (answer !== undefined) return { answer };
  if (positionals.length > 1) throw new Error('`upwind start` takes at most one directory');
  const projectDir = path.resolve(positionals[0] ?? '.');
  const port = given.value('port');
  const hostname = given.value('hostname');
  const origin = given.value('origin');
  const cacheDir = given.value('cache-dir');
  // Spelled as `next start` spells it.
  const keepAliveTimeout = given.value('keepAliveTimeout');
  checkStartOrigin(origin);
  return {
    answer: undefined,
    options: {
      projectDir,
      ...(port !== undefined && { port: startPort(port) }),
      ...(hostname !== undefined && { hostname: startHostname(hostname) }),
      ...(origin !== undefined && { origin }),
      ...(cacheDir !== undefined && { cacheDir: path.resolve(cacheDir) }),
      ...(keepAliveTimeout !== undefined && {
        keepAliveTimeout: startKeepAliveTimeout(keepAliveTimeout),
      }),
      envFiles: given.values('env-file').map((file) => path.resolve(file)),
    },
  };
}
