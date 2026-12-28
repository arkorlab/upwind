import { directOnDemandRoute } from '@stayingupwind/core/bundle';
import {
  type ServedStack,
  startStack,
  type StackOptions,
  BROWSER_NAVIGATION,
} from '@stayingupwind/local';
import { ciOf, note } from '@stayingupwind/telemetry';

import { readSecrets, reservedNames } from '../deploy/env.ts';
import { shippedStackScripts } from '../deploy/shipped.ts';
import { recordStage } from '../diagnostics.ts';
import { setJson, toJson } from '../output.ts';
import { ageOf, buildToServe } from '../preview/build.ts';
import { storageOf, storesOf } from '../preview/command.ts';
import { drawsInPlace, type Progress, startProgress } from '../preview/progress.ts';
import { readPreviewSettings } from '../preview/settings.ts';
import { printable } from '../printable.ts';
import {
  answerOf,
  answerProperties,
  describeAnswer,
  FAILED_OUTCOMES,
  type InspectedAnswer,
  refusalOfPath,
} from './answer.ts';
import type { InspectOptions } from './args.ts';
import { send } from './send.ts';

/**
 * `upwind inspect /path`: one path of the build `upwind build` left, asked of it served on this
 * machine as a preview serves it, twice — as an anonymous `GET`, and as a browser's navigation to
 * the page — and what each answer says of how it was served (`answer.ts`).
 *
 * Only the build served here is asked, and only by a path: no URL, no other host, no redirect
 * followed. Each request carries the headers it names and nothing else (`send.ts`) — the browser's
 * navigation its fetch metadata as a browser sends it, `sec-fetch-mode: navigate` among them — and
 * nothing of the person running it goes with either: no cookie, no authorization. Nothing is
 * deployed or read of an account.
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
  /** Starts the stack, where a test runs one of its own. */
  readonly start?: ((options: StackOptions) => Promise<ServedStack>) | undefined;
}

/** One request, and its answer read to the end; why there was none, where there was none. */
async function ask(
  url: URL,
  request: readonly [string, Readonly<Record<string, string>>],
): Promise<InspectedAnswer | string> {
  const [name, headers] = request;
  try {
    const sent = await send(url, headers, ANSWER_MS);
    return answerOf({ request: name, ...sent });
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

/** How the answers fail, where any does: none came, or one came that is no page served well. */
function failureOf(answers: readonly (InspectedAnswer | string)[]): string | undefined {
  if (answers.some((answer) => typeof answer === 'string')) {
    return 'unanswered';
  }
  const failed = answers.some(
    (answer) => typeof answer !== 'string' && FAILED_OUTCOMES.has(answer.outcome),
  );
  return failed ? 'answered-badly' : undefined;
}

/** Credit a route only if both complete responses came from the app and agree on the route. */
function matchedRouteOf(
  { bundle, manifest }: ServedStack,
  url: URL,
  answers: readonly (InspectedAnswer | string)[],
): string | undefined {
  if (
    answers.some((answer) => {
      return (
        typeof answer === 'string' ||
        answer.outcome !== 'answered' ||
        answer.edge.decision !== 'passthrough'
      );
    })
  ) {
    return undefined;
  }
  const routes = REQUESTS.map(([, headers]) =>
    directOnDemandRoute(bundle, manifest, url, new Headers(headers)),
  );
  return routes.every((route) => route === routes[0]) ? routes[0] : undefined;
}

/** What `upwind inspect` exits with. */
export async function runInspect(options: InspectOptions, io: InspectIo = {}): Promise<number> {
  const refused = refusalOfPath(options.path);
  if (refused !== undefined) {
    recordStage('refused-path');
    console.error(`upwind: ${refused}`);
    return 1;
  }
  const build = await buildToServe(options.projectDir, true);
  if (build === undefined) {
    return 1;
  }
  const warnings = await ageOf(options.projectDir, build);
  for (const warning of warnings) {
    console.warn(`upwind: ${warning}`);
  }
  setJson({ warnings });
  const settings = await readPreviewSettings(options.projectDir);
  const secrets = await readSecrets({
    files: options.envFiles,
    names: settings.secrets,
    env: process.env,
    reserved: reservedNames(storesOf(settings), build.bundle),
  });
  const progress = progressOf();
  const stackOptions: StackOptions = {
    bundleDir: build.bundleDir,
    port: 0,
    env: Object.fromEntries(secrets),
    hostnames: settings.hostnames,
    cspNonce: settings.cspNonce,
    storage: storageOf(storesOf(settings)),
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
  let stack: ServedStack;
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
      answers.push(await ask(url, request));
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
    const matchedRoute = matchedRouteOf(stack, url, answers);
    setJson({
      path: options.path,
      ...(matchedRoute !== undefined && { matchedRoute }),
      deploymentId: stack.deploymentId,
      answers: toJson(
        answers.map((answer) => (typeof answer === 'string' ? { error: answer } : answer)),
      ),
    });
    note(answerProperties(answers));
    const stage = failureOf(answers);
    if (stage !== undefined) {
      recordStage(stage);
    }
    return stage === undefined ? 0 : 1;
  } finally {
    progress.stop();
    await stack.dispose();
  }
}
