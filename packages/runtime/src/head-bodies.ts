import { AsyncLocalStorage } from 'node:async_hooks';

import { releaseStream } from '@stayingupwind/core/util';

import type { NodeHandler } from './app-module.ts';

/**
 * The body a route handler made for a `HEAD`, let go of once the answer is sent without it.
 *
 * A route handler that exports only `GET` answers `HEAD` with it (`autoImplementMethods`), body and
 * all, and Next.js sends the headers alone. Until 16.5.2 it ended the response there and left the
 * body as it was: neither read nor cancelled, so a stream that produces on its own — on a timer, or
 * from an upstream it copies — went on producing into a queue nobody reads, for as long as the
 * process lived (GHSA-88fg-wmqf-r2vf). An application runs the Next.js it was built with, so the
 * body is released here, for every release the adapter supports; one that cancels it itself has
 * nothing left to release.
 *
 * The response never leaves Next.js — what comes back over `node:http` is headers — so it is noted
 * where the route module hands it over (`AppRouteRouteModule.handle`), for the invocation it was
 * made in, and released when that invocation is done with it. Not before: a route whose answers are
 * kept reads the body to keep it, for a `HEAD` as for a `GET`, and that body is read by then. A
 * route on the edge runtime hands its response back, and is released with it (`withoutBody`).
 */

/** What the route module of a route handler has of interest here. */
interface RouteModule {
  handle: (...args: unknown[]) => unknown;
}

interface Answer {
  readonly body: ReadableStream<Uint8Array> | null;
}

/** The answers made in the `HEAD` being invoked; none in an invocation of another method. */
const invocations = new AsyncLocalStorage<Answer[]>();
/** The handler given out for each route handler's own, whose route module notes its answers. */
const releasing = new WeakMap<NodeHandler, NodeHandler>();

function routeModuleOf({
  routeModule,
}: {
  readonly routeModule?: unknown;
}): RouteModule | undefined {
  // Only a route handler's has a `handle`: a page's renders, and a Pages API route's is given the
  // Node.js response to write to, which keeps nothing written to a `HEAD`.
  return typeof routeModule === 'object' &&
    routeModule !== null &&
    typeof Reflect.get(routeModule, 'handle') === 'function'
    ? (routeModule as RouteModule)
    : undefined;
}

async function noted(answers: Answer[], handled: unknown): Promise<unknown> {
  const answer = await handled;
  answers.push(answer as Answer);
  return answer;
}

/** Have the route module note what it answers a `HEAD` with. */
function noteAnswers(routeModule: RouteModule): void {
  const answering = routeModule.handle;
  routeModule.handle = function handle(this: unknown, ...args: unknown[]): unknown {
    const handled = Reflect.apply(answering, this, args);
    const answers = invocations.getStore();
    return answers === undefined ? handled : noted(answers, handled);
  };
}

/** Not awaited, and never a failure of the answer: that is sent, whatever becomes of its body. */
function release(answer: Answer): void {
  try {
    const { body } = answer;
    if (body !== null && !body.locked) releaseStream(body, 'HEAD: body not sent');
  } catch {
    // A body that cannot be cancelled is one nothing here can release.
  }
}

async function invokedForHead(invoke: () => Promise<unknown>): Promise<unknown> {
  const answers: Answer[] = [];
  try {
    return await invocations.run(answers, invoke);
  } finally {
    for (const answer of answers) release(answer);
  }
}

/**
 * The handler of `module`, an entrypoint's, releasing the bodies it makes for a `HEAD` — or the
 * handler itself, where the entrypoint is no route handler. Any other method costs a comparison.
 */
export function releasingHeadBodies(module: {
  readonly handler: unknown;
  readonly routeModule?: unknown;
}): NodeHandler {
  const handler = module.handler as NodeHandler;
  const given = releasing.get(handler);
  if (given !== undefined) return given;
  const routeModule = routeModuleOf(module);
  if (routeModule === undefined) return handler;
  noteAnswers(routeModule);
  const released: NodeHandler = (request, response, context) => {
    return request.method === 'HEAD'
      ? invokedForHead(() => handler(request, response, context))
      : handler(request, response, context);
  };
  releasing.set(handler, released);
  return released;
}
