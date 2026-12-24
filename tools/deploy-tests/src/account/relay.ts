import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

import type { Budget } from './budget.ts';
import { PLACEHOLDER_ACCOUNT } from './client.ts';
import { type Ask, json, resultOf, shown, type Tally } from './cloudflare.ts';
import { EndedError, type Ledger, type Made } from './ledger.ts';
import { appOf, hostOf, routeOf } from './names.ts';
import { Policy, PolicyRefusalError, type Request, type Verdict } from './policy.ts';
import { Emptying, type Place, takeDown } from './teardown.ts';
import { rebuiltUpload, RefusedUploadError } from './upload.ts';

/**
 * The relay: the one process of a shard that holds the Cloudflare token.
 *
 * It listens on this machine alone, for two kinds of request. The CLIs' are to Cloudflare's API, at
 * the paths Cloudflare has them, and each is judged (`policy.ts`), kept to the budget (`budget.ts`)
 * and asked with the token in place of whatever the CLI sent. The hooks' are its own, below
 * `CONTROL`: a name for an application, leave to deploy it, its route, and its end.
 *
 * Whoever can reach it may do what a deployment of this job may, and no more; that is why who asks
 * is not asked. What keeps the token here is that this runs as a user of its own, which nothing
 * else in the job does.
 */

export const CONTROL = '/deploy-tests/';
export const API = '/client/v4';

/** The largest body taken: a Worker is at most 64 MiB, and files are uploaded some at a time. */
const MAX_BODY_BYTES = 209_715_200;
/** How long Cloudflare is given to empty a bucket before it is deleted. */
const EMPTYING_MS = 30_000;
const MAX_REFUSALS = 50;

const OK = 200;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const SERVER_ERROR = 500;
const BAD_GATEWAY = 502;
const UNAVAILABLE = 503;
const TOO_LARGE = 413;

export interface RelayOptions {
  readonly ask: Ask;
  readonly budget: Budget;
  readonly tally: Tally;
  readonly ledger: Ledger;
  /** The account's real id, its zone's, its name on `workers.dev`, and the domain of the zone. */
  readonly account: string;
  readonly zone: string;
  readonly subdomain: string;
  readonly domain: string;
  readonly log: (line: string) => void;
  /** How long a bucket is given to empty; a test makes it none. */
  readonly emptyingMs?: number;
}

/** What a job did on the account, for the run's summary. */
export interface RelayReport {
  readonly applications: number;
  readonly requests: number;
  readonly throttled: number;
  readonly forbidden: readonly string[];
  /** What a CLI asked for that is not let through: the suites of those applications say nothing. */
  readonly refused: readonly string[];
  /** What is still on the account, for the run's clean-up to take. */
  readonly left: readonly string[];
}

/** A request that is answered with a refusal, and the status it is refused with. */
class RefusedRequestError extends Error {
  readonly status: number;

  constructor(message: string, options: ErrorOptions & { readonly status: number }) {
    super(message, options);
    this.name = 'RefusedRequestError';
    this.status = options.status;
  }
}

async function bodyOf(request: http.IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new RefusedRequestError('the body is larger than any upload of a Worker', {
        status: TOO_LARGE,
      });
    }
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function jsonOf(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new RefusedRequestError('the body is not JSON', { status: BAD_REQUEST });
  }
}

/** A path in decoded parts: a part that decodes to more than one is refused where it is judged. */
function partsOf(pathname: string): string[] {
  try {
    return pathname
      .split('/')
      .slice(1)
      .map((part) => decodeURIComponent(part));
  } catch {
    throw new RefusedRequestError('the path does not decode', { status: BAD_REQUEST });
  }
}

function answer(response: http.ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

/** A refusal in the envelope the CLIs read, so that each says why in its own words. */
function refusal(response: http.ServerResponse, status: number, message: string): void {
  answer(response, status, {
    success: false,
    errors: [{ code: 1, message: `deploy-tests: ${message}` }],
    messages: [],
    result: null,
  });
}

export class Relay {
  readonly #options: RelayOptions;
  readonly #policy: Policy;
  readonly #place: Place;
  readonly #emptying: Emptying;
  readonly #refused: string[] = [];
  /** The requests to Cloudflare under way, and the application of each where its path says one. */
  readonly #underWay = new Map<Promise<void>, string | undefined>();
  #claimed = 0;
  #ending = false;
  readonly server: http.Server;

  constructor(options: RelayOptions) {
    this.#options = options;
    this.#policy = new Policy(options.ledger, PLACEHOLDER_ACCOUNT, options.subdomain);
    this.#place = { account: `/accounts/${options.account}`, zone: `/zones/${options.zone}` };
    this.#emptying = new Emptying(options.ask, this.#place);
    this.server = http.createServer((request, response) => {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises -- it answers what fails in it.
      this.#handle(request, response);
    });
    // A request can wait here for its place in the budget longer than any default gives it.
    this.server.requestTimeout = 0;
    this.server.timeout = 0;
  }

  async #handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', 'https://relay.invalid');
      const body = await bodyOf(request);
      if (this.#ending) {
        throw new EndedError('the job is over');
      }
      if (url.pathname.startsWith(CONTROL)) {
        const asked = jsonOf(body) as Readonly<Record<string, unknown>>;
        answer(response, OK, await this.#control(url.pathname.slice(CONTROL.length), asked));
      } else if (url.pathname.startsWith(`${API}/`)) {
        await this.#api(request, response, url, body);
      } else {
        throw new RefusedRequestError('nothing is here', { status: FORBIDDEN });
      }
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
      } else if (error instanceof RefusedRequestError) {
        refusal(response, error.status, error.message);
      } else if (error instanceof EndedError) {
        refusal(response, UNAVAILABLE, error.message);
      } else {
        this.#options.log(`failed: ${error instanceof Error ? error.message : String(error)}`);
        refusal(response, SERVER_ERROR, 'the relay could not do this');
      }
    }
  }

  /** Make a request that `#release` waits for: one that is answered late has made something late. */
  async #tracked(app: string | undefined, run: () => Promise<void>): Promise<void> {
    const running = run();
    this.#underWay.set(running, app);
    try {
      await running;
    } finally {
      this.#underWay.delete(running);
    }
  }

  /** What the hooks ask for: see `client.ts`, which is their side of it. */
  async #control(what: string, asked: Readonly<Record<string, unknown>>): Promise<unknown> {
    const { budget, ledger, domain } = this.#options;
    if (what === 'claim') {
      const { name } = ledger.claim();
      this.#claimed += 1;
      return { name, host: hostOf(name, domain) };
    }
    const made = ledger.of(typeof asked['name'] === 'string' ? asked['name'] : undefined);
    if (made === undefined) {
      // Released already, or never given out: nothing of it is on the account.
      if (what === 'release') {
        return {};
      }
      return this.#refuse(`the hook's ${shown(what)}`, 'not an application of this job');
    }
    if (what !== 'release' && made.ending) {
      throw new EndedError();
    }
    switch (what) {
      case 'admit': {
        return { admitted: budget.admit(made.name, Number(asked['cost']) || 1) };
      }
      case 'route': {
        await this.#tracked(made.name, async () => this.#route(made, String(asked['script'])));
        budget.settle(made.name);
        return {};
      }
      case 'release': {
        budget.settle(made.name);
        await this.#release(made);
        return {};
      }
      default: {
        return this.#refuse(`the hook's ${shown(what)}`, 'nothing is here');
      }
    }
  }

  /** Give an application its hostname: a route of the zone to its Worker. */
  async #route(made: Made, script: string): Promise<void> {
    if (appOf('script', script)?.name !== made.name || !made.scripts.has(script)) {
      this.#refuse("the hook's route", 'a route goes to a Worker of the application');
    }
    const { ask, domain } = this.#options;
    const pattern = routeOf(made.name, domain);
    made.asked.route = pattern;
    const { id } = await resultOf<{ readonly id: string }>(
      ask,
      'POST',
      `${this.#place.zone}/workers/routes`,
      { ...json({ pattern, script }), app: made.name },
    );
    made.route = id;
    made.asked.route = undefined;
  }

  /** Delete an application. What could not be is still in the ledger, and tried again at the end. */
  async #release(made: Made): Promise<void> {
    // A command that was cut off has stopped, and what it had asked for has not.
    made.ending = true;
    const late = [...this.#underWay].filter(([, app]) => app === undefined || app === made.name);
    await Promise.allSettled(late.map(([request]) => request));
    const problems = [
      ...(await takeDown(this.#options.ask, this.#place, made, this.#emptying)),
      ...(await this.#emptying.settle(this.#options.emptyingMs ?? EMPTYING_MS)),
    ];
    for (const problem of problems) {
      this.#options.log(`not deleted: ${problem}`);
    }
    if (problems.length === 0) {
      this.#options.ledger.forget(made.name);
    }
  }

  async #api(
    incoming: http.IncomingMessage,
    response: http.ServerResponse,
    url: URL,
    body: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    const method = incoming.method ?? 'GET';
    const parts = partsOf(url.pathname.slice(API.length));
    const what = `${method} ${shown(url.pathname.slice(API.length))}`;
    const scoped = parts[0] === 'accounts' && parts.length > 2;
    if (scoped && parts[1] !== PLACEHOLDER_ACCOUNT) {
      this.#refuse(what, 'another account');
    }
    const request: Request = {
      method,
      parts: scoped ? parts.slice(2) : parts,
      query: url.searchParams,
    };
    const verdict = scoped ? this.#policy.judge(request) : this.#policy.judgeUnscoped(request);
    switch (verdict.kind) {
      case 'refuse': {
        this.#refuse(what, verdict.why);
        break;
      }
      case 'answer': {
        answer(response, OK, {
          success: true,
          errors: [],
          messages: [],
          result: verdict.result,
          ...(verdict.info !== undefined && { result_info: verdict.info }),
        });
        break;
      }
      case 'send': {
        await this.#tracked(verdict.app, async () => this.#send(verdict, incoming, response, body));
      }
    }
  }

  /** Refuse something a deployment has no use for, which the run's report then says. */
  #refuse(what: string, why: string): never {
    const line = `${what}: ${why}`;
    this.#options.log(`refused ${line}`);
    if (this.#refused.length < MAX_REFUSALS && !this.#refused.includes(line)) {
      this.#refused.push(line);
    }
    throw new RefusedRequestError(why, { status: FORBIDDEN });
  }

  /** The body to send for what was asked, as its rule says. */
  async #bodyFor(
    verdict: Extract<Verdict, { kind: 'send' }>,
    incoming: http.IncomingMessage,
    body: Uint8Array<ArrayBuffer>,
  ): Promise<{ readonly body?: BodyInit; readonly type?: string }> {
    const type = incoming.headers['content-type'] ?? 'application/octet-stream';
    const rule = verdict.body;
    try {
      switch (rule.as) {
        case 'none': {
          return {};
        }
        case 'bytes': {
          return { body, type };
        }
        case 'json': {
          return { body: JSON.stringify(rule.rewrite(jsonOf(body))), type: 'application/json' };
        }
        case 'upload': {
          const policy = this.#policy;
          // Of the application whose Worker this is. A preview has the name of none, and may bind
          // what any application of this job has.
          const its = (made: Made | undefined): boolean =>
            made !== undefined && [made.name, undefined].includes(verdict.app);
          return {
            // A form says its own type, with the boundary it was written with.
            body: await rebuiltUpload(body, type, {
              preview: rule.preview,
              own: {
                script: (name) => its(policy.owner('script', name)),
                kv: (id) => its(policy.ownerOfKv(id)),
                bucket: (name) => its(policy.owner('bucket', name)),
              },
            }),
          };
        }
      }
    } catch (error) {
      if (error instanceof RefusedUploadError || error instanceof PolicyRefusalError) {
        this.#refuse(`${incoming.method ?? 'GET'} ${shown(verdict.path)}`, error.message);
      }
      throw error;
    }
  }

  async #send(
    verdict: Extract<Verdict, { kind: 'send' }>,
    incoming: http.IncomingMessage,
    response: http.ServerResponse,
    given: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    const { body, type } = await this.#bodyFor(verdict, incoming, given);
    const headers: Record<string, string> = type === undefined ? {} : { 'content-type': type };
    for (const name of verdict.headers) {
      const value = incoming.headers[name];
      if (typeof value === 'string') {
        headers[name] = value;
      }
    }
    const session = verdict.session === true ? (incoming.headers.authorization ?? '') : undefined;
    verdict.before?.();
    let answered: Response;
    try {
      answered = await this.#options.ask(
        incoming.method ?? 'GET',
        `${this.#place.account}${verdict.path}`,
        { query: verdict.query, body, headers, authorization: session, app: verdict.app },
      );
    } catch (error) {
      // Nothing was answered: said as what is between the CLI and Cloudflare says it.
      this.#options.log(`no answer: ${error instanceof Error ? error.message : String(error)}`);
      throw new RefusedRequestError('Cloudflare did not answer', { status: BAD_GATEWAY });
    }
    await this.#passOn(answered, response, verdict.after);
  }

  /** Cloudflare's answer, once what it says was made is written down. */
  async #passOn(
    answered: Response,
    response: http.ServerResponse,
    after: ((result: unknown) => void) | undefined,
  ): Promise<void> {
    const bytes = Buffer.from(await answered.arrayBuffer());
    const type = answered.headers.get('content-type') ?? 'application/octet-stream';
    const text = type.includes('json') ? bytes.toString('utf8') : undefined;
    if (after !== undefined && answered.ok) {
      after(text === undefined ? undefined : (JSON.parse(text) as { result?: unknown }).result);
    }
    response.writeHead(answered.status, { 'content-type': type });
    // The account's real id is in some answers, and has no business on the CLIs' side.
    response.end(text?.replaceAll(this.#options.account, () => PLACEHOLDER_ACCOUNT) ?? bytes);
  }

  /** Delete everything still there, for as long as `ms` allows; what this job did, and what is left. */
  async finish(ms: number): Promise<RelayReport> {
    const { ledger, tally } = this.#options;
    const until = Date.now() + ms;
    const every = this.#options.emptyingMs ?? EMPTYING_MS;
    this.#ending = true;
    for (const made of ledger.all()) {
      await this.#release(made);
    }
    while (this.#emptying.left.length > 0 && Date.now() < until) {
      await sleep(every);
      await this.#emptying.settle(every);
    }
    const left = ledger.all().flatMap((made) => {
      return [
        ...((made.route ?? made.asked.route) === undefined ? [] : [`the route of ${made.name}`]),
        ...made.scripts,
        ...made.kv.values(),
        ...made.asked.kv,
        ...made.buckets,
      ];
    });
    return {
      applications: this.#claimed,
      requests: tally.requests,
      throttled: tally.throttled,
      forbidden: [...new Set(tally.forbidden)].slice(0, MAX_REFUSALS),
      refused: this.#refused,
      left: [...left, ...this.#emptying.left],
    };
  }
}
