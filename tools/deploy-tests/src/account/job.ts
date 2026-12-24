import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { Budget, WINDOW_MS } from './budget.ts';
import { runCanary } from './canary.ts';
import { asker, emptyTally } from './cloudflare.ts';
import { Ledger } from './ledger.ts';
import { Relay, type RelayOptions } from './relay.ts';
import { readSettings } from './settings.ts';
import { clear, readPlace, survey } from './survey.ts';
import { errorText } from './teardown.ts';

/**
 * Everything of a run that holds the Cloudflare token.
 *
 *   node src/account/job.ts sweep       delete what runs of a day ago or more left
 *   node src/account/job.ts preflight   may a run be made on this account?
 *   node src/account/job.ts cleanup     delete what this run left; fail where something stays
 *   node src/account/job.ts relay       ask Cloudflare for what a shard's CLIs may, until SIGTERM
 *
 * The settings are in the environment (`settings.ts`), or in the JSON file `--config` names, or the
 * credential `--credential` does. No application's code runs in the jobs of the first three, or as
 * the user of the fourth (`scripts/account-job.sh`).
 */

const USAGE = 'usage: node src/account/job.ts <preflight|sweep|cleanup|relay>';
/** How long Cloudflare is given to empty a bucket before it is asked to delete it. */
const EMPTYING_MS = 15_000;
/** How long a shard's end waits for its last buckets; what is left then is the clean-up job's. */
const FINISH_MS = 120_000;
/** The most Workers and routes a run has at once, and what Cloudflare takes of each. */
const ROOM = 100;
const MAX_SCRIPTS = 500;
const MAX_ROUTES = 1000;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string' },
    /** The same file as a credential systemd gave this service: its name below their directory. */
    credential: { type: 'string' },
    /** The relay's: where it leaves its port and, at its end, its report. */
    state: { type: 'string' },
    port: { type: 'string', default: '0' },
    /** Where the API is; a check without an account points this at one of its own. */
    api: { type: 'string' },
  },
  strict: true,
});

function say(line: string): void {
  console.log(`account: ${line}`);
}

function given(): Readonly<Record<string, unknown>> {
  const file =
    values.credential === undefined
      ? values.config
      : path.join(process.env['CREDENTIALS_DIRECTORY'] ?? '', values.credential);
  return file === undefined
    ? process.env
    : (JSON.parse(readFileSync(file, 'utf8')) as Readonly<Record<string, unknown>>);
}

/** Listen until this is told to end, then delete what is left and say what was done. */
function startRelay(options: Omit<RelayOptions, 'emptyingMs' | 'log'>): void {
  const { state } = values;
  if (state === undefined) {
    throw new Error('relay: --state is required');
  }
  mkdirSync(state, { recursive: true });
  const relay = new Relay({
    ...options,
    log: say,
    ...(values.api !== undefined && { emptyingMs: 0 }),
  });
  const write = (name: string, value: unknown): void => {
    writeFileSync(path.join(state, name), `${JSON.stringify(value)}\n`);
  };
  relay.server.listen(Number(values.port), '127.0.0.1', () => {
    const { port } = relay.server.address() as AddressInfo;
    // The name on `workers.dev` is for the workflow to mask: it is in the URLs the CLIs print.
    write('ready.json', { port, subdomain: options.subdomain });
    say(`listening on 127.0.0.1:${String(port)}`);
  });
  const stop = async (): Promise<void> => {
    const report = await relay.finish(FINISH_MS);
    write('report.json', report);
    say(`${String(report.requests)} request(s) for ${String(report.applications)} application(s)`);
    relay.server.closeAllConnections();
    relay.server.close();
  };
  process.once('SIGTERM', () => {
    // eslint-disable-next-line @typescript-eslint/no-floating-promises -- the process ends with it.
    stop();
  });
}

async function main(): Promise<void> {
  const [command] = positionals;
  if (command === undefined || !['cleanup', 'preflight', 'relay', 'sweep'].includes(command)) {
    throw new Error(USAGE);
  }
  const settings = readSettings(given());
  const { account, domain, runId, token } = settings;
  const budget = new Budget({ limit: settings.limit });
  const tally = emptyTally();
  const ask = asker({
    token,
    budget,
    tally,
    base: values.api,
    // The relay's log is what says which of the CLIs' requests was answered what.
    log: command === 'relay' ? say : undefined,
  });
  if (command === 'cleanup' && values.api === undefined) {
    // The last shards' requests still count at Cloudflare, and this job's budget knows of none.
    await sleep(WINDOW_MS);
  }
  const { place, zone, subdomain } = await readPlace(ask, account, domain);
  const ledger = new Ledger(runId);

  if (command === 'relay') {
    startRelay({ ask, budget, tally, ledger, account, zone, subdomain, domain });
    return;
  }

  if (command === 'preflight') {
    const there = await survey(ask, place, domain);
    if (there.scripts + ROOM > MAX_SCRIPTS || there.routes + ROOM > MAX_ROUTES) {
      throw new Error(
        `the account has ${String(there.scripts)} Workers and the zone ${String(there.routes)} routes: a run needs room for ${String(ROOM)} more of each`,
      );
    }
    await runCanary({ ask, place, ledger, domain, fetch, wait: sleep, now: Date.now });
    say(`the token may deploy, and the domain serves what it deploys`);
    return;
  }

  const left = await clear({
    ask,
    place,
    domain,
    reach: { runId, stale: command === 'sweep', now: Date.now() },
    log: say,
    emptyingMs: values.api === undefined ? EMPTYING_MS : 0,
    wait: sleep,
  });
  for (const item of left) {
    say(`still there: ${item.kind} ${item.what}`);
  }
  if (command === 'sweep' && tally.requests + ROOM > settings.limit) {
    // `preflight` is next, with a budget that knows of none of these.
    await sleep(WINDOW_MS);
  }
  if (command === 'sweep' && left.length > 0) {
    console.log(
      `::warning::${String(left.length)} thing(s) an earlier run left could not be deleted`,
    );
  } else if (left.length > 0) {
    throw new Error(`${String(left.length)} thing(s) of this suite's are still on the account`);
  }
}

try {
  await main();
} catch (error) {
  console.error(`account: ${errorText(error)}`);
  process.exitCode = 1;
}
