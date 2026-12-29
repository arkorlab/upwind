import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * The hooks' side of the relay (`relay.ts`): a name for an application, leave to deploy it, its
 * route, and its end. Nothing here holds a token, or could use one.
 */

/** Where the shard's relay listens, as the hooks are told it. */
export const RELAY_ENV = 'ADAPTER_TEST_RELAY_URL';
/** The API as the relay serves it, below its own address. */
const API = '/client/v4';
const CONTROL = '/deploy-tests/';
/** What the CLIs are given for a token and for the account: neither is one. */
export const NO_TOKEN = 'the-relay-holds-it';
export const PLACEHOLDER_ACCOUNT = '00000000000000000000000000000000';

const ADMIT_POLL_MS = 2000;
const OK = 200;

/** Also recognized in Jest's failed setup by the account report. */
export const NO_API_ROOM = "the suite's hook timeout came first: the API's budget had no room";

export interface RelayClient {
  /** The API's address, for a CLI that takes one. */
  readonly api: string;
  claim(): Promise<{ readonly name: string; readonly host: string }>;
  /** Wait until the API's budget has room for a deployment of about `cost` requests. */
  admitted(name: string, cost: number, deadline: number | undefined): Promise<void>;
  /** Make a bucket of the application's. */
  createBucket(name: string): Promise<void>;
  /** Give the application its hostname, served by that Worker. */
  route(name: string, script: string): Promise<void>;
  /** Delete everything the application has on the account. */
  release(name: string): Promise<void>;
}

/** The relay's address: this machine's, or the configuration is not this tool's. */
export function relayUrl(env: NodeJS.ProcessEnv = process.env): URL {
  const value = env[RELAY_ENV] ?? '';
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url?.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new Error(`${RELAY_ENV} does not name the relay on this machine`);
  }
  return url;
}

export function relayClient(url: URL): RelayClient {
  /** `node:http` rather than `fetch`, which gives up on an answer that takes five minutes. */
  const ask = (what: string, body: unknown): Promise<Readonly<Record<string, unknown>>> => {
    return new Promise((resolve, reject) => {
      const request = http.request(
        new URL(`${CONTROL}${what}`, url),
        { method: 'POST', headers: { 'content-type': 'application/json' } },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            text += chunk;
          });
          response.on('end', () => {
            if (response.statusCode === OK) {
              resolve(JSON.parse(text) as Readonly<Record<string, unknown>>);
            } else {
              reject(new Error(`the relay refused to ${what}: ${text}`));
            }
          });
          response.on('error', reject);
        },
      );
      request.on('error', reject);
      request.end(JSON.stringify(body));
    });
  };
  const api = new URL(API, url).href;
  return {
    api,
    async claim() {
      const { name, host } = await ask('claim', {});
      return { name: String(name), host: String(host) };
    },
    async admitted(name, cost, deadline) {
      while ((await ask('admit', { name, cost }))['admitted'] !== true) {
        const left = deadline === undefined ? ADMIT_POLL_MS : deadline - Date.now();
        if (left <= 0) throw new Error(NO_API_ROOM);
        await sleep(Math.min(ADMIT_POLL_MS, left));
        if (deadline !== undefined && Date.now() >= deadline) throw new Error(NO_API_ROOM);
      }
    },
    async createBucket(name) {
      const response = await fetch(`${api}/accounts/${PLACEHOLDER_ACCOUNT}/r2/buckets`, {
        method: 'POST',
        headers: { authorization: `Bearer ${NO_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        throw new Error(`the bucket ${name} was not made: ${await response.text()}`);
      }
      await response.body?.cancel();
    },
    async route(name, script) {
      await ask('route', { name, script });
    },
    async release(name) {
      await ask('release', { name });
    },
  };
}
