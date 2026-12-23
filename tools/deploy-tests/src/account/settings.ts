import { isRunId } from './names.ts';

/**
 * What the jobs that hold the token are told: by their environment, or, for the relay, by a file
 * only its own user can read, holding the same names.
 */

export interface Settings {
  readonly token: string;
  readonly account: string;
  /** The zone every application is served below, one label down. */
  readonly domain: string;
  readonly runId: string;
  /** How many requests to the API this job may make in five minutes. */
  readonly limit: number;
}

const ACCOUNT = /^[\da-f]{32}$/u;
const DOMAIN = /^(?:[\da-z](?:[\da-z-]{0,61}[\da-z])?\.)+[a-z]{2,63}$/u;
const LIMIT = /^[1-9]\d{0,3}$/u;

/** Every setting, or every one that is not there: named, and never quoted. */
export function readSettings(given: Readonly<Record<string, unknown>>): Settings {
  const valueOf = (name: string): string => {
    const value = given[name];
    return typeof value === 'string' ? value.trim() : '';
  };
  const rules: readonly (readonly [string, (value: string) => boolean, string])[] = [
    ['CLOUDFLARE_API_TOKEN', (value) => value !== '', 'the token'],
    ['CLOUDFLARE_ACCOUNT_ID', (value) => ACCOUNT.test(value), 'an account id'],
    ['DEPLOY_TESTS_DOMAIN', (value) => DOMAIN.test(value), 'the domain of a zone'],
    ['RUN_ID', (value) => isRunId(value), 'a run id'],
    ['API_BUDGET', (value) => LIMIT.test(value), 'a number of requests'],
  ];
  const wrong = rules
    .filter(([name, right]) => !right(valueOf(name)))
    .map(([name, , what]) => `${name} is ${valueOf(name) === '' ? 'not set' : `not ${what}`}`);
  if (wrong.length > 0) {
    throw new Error(wrong.join('; '));
  }
  return {
    token: valueOf('CLOUDFLARE_API_TOKEN'),
    account: valueOf('CLOUDFLARE_ACCOUNT_ID'),
    domain: valueOf('DEPLOY_TESTS_DOMAIN'),
    runId: valueOf('RUN_ID'),
    limit: Number(valueOf('API_BUDGET')),
  };
}
