import { randomInt } from 'node:crypto';

/**
 * What a run against a Cloudflare account calls everything it makes there, and how it tells its own
 * from everything else.
 *
 * The account holds more than this suite's Workers, so a name is the only thing that says what may
 * be deleted. Every one is a function of the run and of the hour it was made in — `dt-<run id>-<hour>
 * <random>` — and the three questions asked of it are answered from it alone: is it this tool's, is
 * it this run's, and how old is it. Nothing is asked of a list, a tag or a date an API gives, since a
 * KV namespace has none of them.
 *
 * The shapes below are exact on purpose. What an adapter's CLI makes for an application is known by
 * name — the Workers, the stores and the lock `upwind deploy` makes for a project, the cache
 * namespace a vinext deployment is provisioned with — so a name that only begins like one of them is
 * somebody else's, and is left alone.
 */

/* eslint-disable security/detect-non-literal-regexp -- Each is built of the constants here alone. */

/** What an application is called: 24 characters at most, which is what a project's name may be. */
const APP = String.raw`dt-([1-9]\d{0,10})-([\da-z]{3})[\da-z]{6}`;
const APP_NAME = new RegExp(`^${APP}$`, 'u');
const RUN_ID = /^[1-9]\d{0,10}$/u;

const HOUR_MS = 3_600_000;
/** What the hours in a name are counted from, 2026-01-01 UTC; three digits of base 36 last until 2031. */
const FIRST_HOUR = 490_896;
const BASE = 36;
const HOUR_DIGITS = 3;
const RANDOM_DIGITS = 6;

/** How old something another run left has to be before it is deleted: no run lasts a day. */
export const STALE_MS = 86_400_000;

export type Kind = 'script' | 'kv' | 'bucket';

/** Every name of a kind this tool can have made, the application's name first in each. */
const SHAPES: Readonly<Record<Kind, readonly RegExp[]>> = {
  script: [
    // OpenNext's and vinext's one Worker, and the Workers `upwind deploy` keeps for a project.
    new RegExp(`^(${APP})(?:-(?:agent|cache|cache-read|edge|prefetch))?$`, 'u'),
    // A deployment's Functions: its id as a base32 label, then the Function's role.
    new RegExp(String.raw`^(${APP})-[2-7a-z]{25}-(?:app(?:-\d{1,3})?|go-proxy|mw)$`, 'u'),
  ],
  kv: [
    new RegExp(`^upwind:(${APP}):(?:cache|edge)-state$`, 'u'),
    new RegExp(`^(${APP})-vinext-kv-cache$`, 'u'),
  ],
  bucket: [
    new RegExp(`^(${APP})-(?:artifacts|cache)$`, 'u'),
    new RegExp(`^upwind--(${APP})--deploy-lock$`, 'u'),
  ],
};

/* eslint-enable security/detect-non-literal-regexp */

/** The run an application is of, and the hour it was made in. */
export interface AppName {
  readonly name: string;
  readonly runId: string;
  readonly madeAt: number;
}

export function isRunId(value: string): boolean {
  return RUN_ID.test(value);
}

/** A new application's name: this run's, of this hour, and otherwise random. */
export function mintAppName(runId: string, now: number = Date.now()): string {
  if (!isRunId(runId)) {
    throw new Error('a run id is 1 to 11 digits: a longer one leaves no room in a project name');
  }
  const hour = (Math.floor(now / HOUR_MS) - FIRST_HOUR).toString(BASE).padStart(HOUR_DIGITS, '0');
  if (hour.length !== HOUR_DIGITS || hour.startsWith('-')) {
    throw new Error('the hour is outside what a name can say');
  }
  const random = randomInt(BASE ** RANDOM_DIGITS)
    .toString(BASE)
    .padStart(RANDOM_DIGITS, '0');
  return `dt-${runId}-${hour}${random}`;
}

/** An application's name read back; nothing for any other name. */
export function readAppName(name: string): AppName | undefined {
  const found = APP_NAME.exec(name);
  const [, runId, hour] = found ?? [];
  if (runId === undefined || hour === undefined) {
    return undefined;
  }
  return { name, runId, madeAt: (Number.parseInt(hour, BASE) + FIRST_HOUR) * HOUR_MS };
}

/** The application something of a kind was made for; nothing where this tool cannot have made it. */
export function appOf(kind: Kind, name: string): AppName | undefined {
  const shapes = SHAPES[kind];
  for (const shape of shapes) {
    const app = shape.exec(name)?.[1];
    if (app !== undefined) {
      return readAppName(app);
    }
  }
  return undefined;
}

/** The hostname an application is served on. */
export function hostOf(app: string, domain: string): string {
  return `${app}.${domain}`;
}

/** The route that gives an application its hostname. */
export function routeOf(app: string, domain: string): string {
  return `${hostOf(app, domain)}/*`;
}

/** The application a route is of; nothing for a route of any other shape, host or path. */
export function appOfRoute(pattern: string, domain: string): AppName | undefined {
  const end = `.${domain}/*`;
  return pattern.endsWith(end) ? readAppName(pattern.slice(0, -end.length)) : undefined;
}

/** Whose leavings a clean-up takes: this run's alone, or those of any run a day old as well. */
export interface Reach {
  readonly runId: string;
  readonly stale: boolean;
  readonly now: number;
}

/** Whether something made for an application may be deleted. */
export function mayDelete(app: AppName | undefined, reach: Reach): boolean {
  if (app === undefined) {
    return false;
  }
  // Counted from the end of the hour it was made in, which is all its name says.
  const age = reach.now - (app.madeAt + HOUR_MS);
  return app.runId === reach.runId || (reach.stale && age > STALE_MS);
}
