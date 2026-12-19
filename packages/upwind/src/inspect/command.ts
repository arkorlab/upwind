import {
  type LocalStack,
  startStack,
  type StackOptions,
  BROWSER_NAVIGATION,
} from '@stayingupwind/local';
import { ciOf } from '@stayingupwind/telemetry';

import { readSecrets, reservedNames } from '../deploy/env.ts';
import { BUNDLE_PATH } from '../deploy/preflight.ts';
import { shippedStackScripts } from '../deploy/shipped.ts';
import { recordStage } from '../diagnostics.ts';
import { setJson, toJson } from '../output.ts';
import { readBuild, storageOf } from '../preview/command.ts';
import { drawsInPlace, type Progress, startProgress } from '../preview/progress.ts';
import { readPreviewSettings } from '../preview/settings.ts';
import { printable } from '../printable.ts';
import { answerOf, describeAnswer, type InspectedAnswer, refusalOfPath } from './answer.ts';
import type { InspectOptions } from './args.ts';

/**
 * `upwind inspect /path`: one path of the build `upwind build` left, asked of it served on this
 * machine as a preview serves it, twice — as an anonymous `GET`, and as a browser's navigation to
 * the page — and what each answer says of how it was served (`answer.ts`).
 *
 * Only the build served here is asked, and only by a path: no URL, no other host, no redirect
 * followed. Nothing of the person running it goes with either request — no cookie, no
 * authorization — and nothing is deployed or read of an account.
 */

/** How long one answer may take, to its last byte. */
const ANSWER_MS = 30_000;

/** The two ways the path is asked, each by what it sends. */
const REQUESTS: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ['anonymous GET', { accept: '*/*', 'user-agent': 'upwind-inspect/1.0' }],
  [
    'browser navigation GET',
    {
      ...BROWSER_NAVIGATION,
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'none',
      'sec-fetch-user': '?1',
    },
  ],
];

export interface InspectIo {
  readonly fetch?: typeof fetch | undefined;
  /** Starts the stack, where a test runs one of its own. */
  readonly start?: ((options: StackOptions) => Promise<LocalStack>) | undefined;
}

/** One request, and its answer read to the end; why there was none, where there was none. */
async function ask(
  url: URL,
  request: readonly [string, Readonly<Record<string, string>>],
  send: typeof fetch,
): Promise<InspectedAnswer | string> {
  const [name, headers] = request;
  const started = performance.now();
  try {
    const response = await send(url, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    const headersMs = performance.now() - started;
    // Read to its last byte, each chunk let go as it comes: how long the whole answer took is what
    // is said, and a large file is never held whole.
    await response.body?.pipeTo(new WritableStream());
    return answerOf({
      request: name,
      status: response.status,
      headers: response.headers,
      headersMs,
      totalMs: performance.now() - started,
    });
  } catch (error) {
    return `${name}: not answered: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function progressOf(): Progress {
  return startProgress({
    isTTY: drawsInPlace(process.stderr, ciOf(process.env).isCi),
    write: (text) => {
      process.stderr.write(text);
    },
  });
}

/** What `upwind inspect` exits with. */
export async function runInspect(options: InspectOptions, io: InspectIo = {}): Promise<number> {
  const refused = refusalOfPath(options.path);
  if (refused !== undefined) {
    recordStage('refused-path');
    console.error(`upwind: ${refused}`);
    return 1;
  }
  const build = await readBuild(options.projectDir);
  if (build === undefined) {
    recordStage('no-build');
    console.error(
      `upwind: ${BUNDLE_PATH} is not in ${options.projectDir}; build the project first, with \`upwind build\``,
    );
    return 1;
  }
  const settings = await readPreviewSettings(options.projectDir);
  const secrets = await readSecrets({
    files: options.envFiles,
    names: settings.secrets,
    env: process.env,
    reserved: reservedNames(settings.storage),
  });
  const progress = progressOf();
  const stackOptions: StackOptions = {
    bundleDir: build.bundleDir,
    port: 0,
    env: Object.fromEntries(secrets),
    hostnames: settings.hostnames,
    cspNonce: settings.cspNonce,
    storage: storageOf(settings.storage),
    images: settings.images,
    scripts: await shippedStackScripts(),
    log: (message) => {
      progress.above(() => {
        process.stderr.write(`${message}\n`);
      });
    },
  };
  progress.phase(
    'starting the stack: the edge, the runtime cache and the Functions, under workerd',
  );
  let stack: LocalStack;
  try {
    stack = await (io.start ?? startStack)(stackOptions);
  } catch (error) {
    progress.stop();
    recordStage('stack-unstarted');
    throw new Error(
      `the build could not be served here: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  try {
    const url = new URL(options.path, stack.url);
    if (url.origin !== new URL(stack.url).origin) {
      // `refusalOfPath` keeps every other host out; this says so where a URL parser disagrees.
      throw new Error(
        '`upwind inspect` asks the build served here, and that path names another host',
      );
    }
    const answers: (InspectedAnswer | string)[] = [];
    for (const request of REQUESTS) {
      progress.phase(`asking ${options.path} — ${request[0]}`);
      answers.push(await ask(url, request, io.fetch ?? fetch));
    }
    progress.stop();
    console.log(
      printable(
        `upwind: ${options.path} of ${stack.deploymentId}, as this machine serves the build — nothing deployed was asked`,
      ),
    );
    // What the answers say is the app's, and printed with its control characters escaped: a header
    // can carry a terminal's own sequences.
    for (const answer of answers) {
      console.log(
        printable(typeof answer === 'string' ? answer : describeAnswer(answer).join('\n')),
      );
    }
    console.log(
      "  x-nextjs-cache is Next.js's own cache, behind the edge: a HIT there does not say the edge served the answer from storage. What no header says is unknown.",
    );
    setJson({
      path: options.path,
      deploymentId: stack.deploymentId,
      answers: toJson(
        answers.map((answer) => (typeof answer === 'string' ? { error: answer } : answer)),
      ),
    });
    const unanswered = answers.some((answer) => typeof answer === 'string');
    if (unanswered) {
      recordStage('unanswered');
    }
    return unanswered ? 1 : 0;
  } finally {
    progress.stop();
    await stack.dispose();
  }
}
