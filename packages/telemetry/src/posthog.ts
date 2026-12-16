import { spawn } from 'node:child_process';

import { defined, type Properties, type Value } from './properties.ts';

/**
 * Where events go, and how they get there without a command waiting for them.
 *
 * The project key is a PostHog *project API key* (`phc_…`): it can write events into one project and
 * read nothing, which is why PostHog's own SDKs ship it in every page they are on, and why it is in
 * this source rather than in a secret. An empty key is a release that reports nothing
 * (`consent.ts`).
 */
export const POSTHOG_HOST = 'https://us.i.posthog.com';
export const POSTHOG_PROJECT_KEY = '';

/** What PostHog's batch endpoint takes: one request, any number of events. */
export interface CapturedEvent {
  readonly event: string;
  readonly distinctId: string;
  readonly timestamp: string;
  readonly properties: Properties;
}

/**
 * The longest body one sender is handed. It travels in an environment variable, and Windows takes
 * none longer than 32,767 characters; a batch longer than this is sent as several.
 */
export const MAX_BODY = 30_000;

function bodyOf(key: string, events: readonly CapturedEvent[]): string {
  return JSON.stringify({
    api_key: key,
    batch: events.map((event) => {
      return {
        event: event.event,
        timestamp: event.timestamp,
        properties: { distinct_id: event.distinctId, ...defined(event.properties) },
      };
    }),
  });
}

/** An event made to fit on its own: what a single oversized event loses is its stack. */
function shrunk(event: CapturedEvent): CapturedEvent {
  const list = event.properties['$exception_list'];
  if (!Array.isArray(list)) {
    return { ...event, properties: { ...event.properties, truncated: true } };
  }
  const bare: Value[] = (list as readonly Value[]).map((entry) => {
    return typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? { ...(entry as Readonly<Record<string, Value>>), stacktrace: { type: 'raw', frames: [] } }
      : entry;
  });
  return { ...event, properties: { ...event.properties, $exception_list: bare, truncated: true } };
}

/** The events as request bodies, each under `MAX_BODY`, in the order they were captured. */
export function batchBodies(key: string, events: readonly CapturedEvent[]): string[] {
  const bodies: string[] = [];
  let pending: CapturedEvent[] = [];
  for (const original of events) {
    let event = original;
    if (bodyOf(key, [event]).length > MAX_BODY) {
      event = shrunk(event);
      if (bodyOf(key, [event]).length > MAX_BODY) {
        continue;
      }
    }
    if (pending.length > 0 && bodyOf(key, [...pending, event]).length > MAX_BODY) {
      bodies.push(bodyOf(key, pending));
      pending = [];
    }
    pending.push(event);
  }
  if (pending.length > 0) {
    bodies.push(bodyOf(key, pending));
  }
  return bodies;
}

/**
 * What the sender runs: one `fetch`, abandoned after ten seconds, whose failure is nobody's
 * business. It reads what to send from its environment, so nothing of it is on a command line.
 */
const SENDER = [
  'const url = process.env.UPWIND_TELEMETRY_URL, body = process.env.UPWIND_TELEMETRY_BODY;',
  "fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(10000) }).catch(() => {});",
].join('\n');

/**
 * Hand a body to a process of its own, and return at once.
 *
 * Detached and unreferenced, so that this process can end — and it usually is ending: most commands
 * here end with `process.exit`, from places that cannot wait for a request, so events are delivered
 * from the `exit` event, where nothing asynchronous runs any more. Starting a process is
 * synchronous; what that process then does is not this one's to wait for. A build that ended in
 * a second is not made a second longer by being counted.
 *
 * The sender is given this environment, for a proxy it names, without `NODE_OPTIONS`: what a project
 * asks every Node.js it starts to load — a loader, an `--import`, a debugger — is not for this.
 */
export function sendDetached(
  url: string,
  body: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const childEnv: NodeJS.ProcessEnv = {
    ...env,
    UPWIND_TELEMETRY_URL: url,
    UPWIND_TELEMETRY_BODY: body,
  };
  Reflect.deleteProperty(childEnv, 'NODE_OPTIONS');
  try {
    const child = spawn(process.execPath, ['--no-warnings', '-e', SENDER], {
      detached: true,
      env: childEnv,
      stdio: 'ignore',
      windowsHide: true,
    });
    // A sender that could not start is an event lost, not an error of the command.
    child.on('error', () => {
      // Lost, as above.
    });
    child.unref();
  } catch {
    // The same, raised synchronously instead: a process table that is full, say.
  }
}

export function batchUrl(host: string): string {
  let base = host;
  while (base.endsWith('/')) {
    base = base.slice(0, -1);
  }
  return `${base}/batch/`;
}
