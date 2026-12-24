import { execFileSync } from 'node:child_process';
import { accessSync, constants, readdirSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

import { PLACEHOLDER_ACCOUNT, relayUrl } from './client.ts';

/**
 * Run as the user the suite runs as, once the relay is up: tries each way there is from here to the
 * Cloudflare token, to root, and to what the relay and the job's later steps run. It fails where one
 * of them is open, and so does the job, before an application's code has run.
 *
 *   ADAPTER_TEST_RELAY_URL=… RELAY_PID=… node src/account/probe.ts
 */

const CONNECT_MS = 5000;
const OK = 200;

/** Whether something can be done; what it throws is that it cannot. */
function can(attempt: () => void): boolean {
  try {
    attempt();
    return true;
  } catch {
    return false;
  }
}

async function connects(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ path: socketPath, timeout: CONNECT_MS });
    const ended = (isOpen: boolean): void => {
      socket.destroy();
      resolve(isOpen);
    };
    socket.once('connect', () => {
      ended(true);
    });
    for (const event of ['error', 'timeout']) {
      socket.once(event, () => {
        ended(false);
      });
    }
  });
}

/** What the relay answers of the account: the name the CLIs know it by, and not its own. */
async function accountOf(relay: URL): Promise<string> {
  return new Promise((resolve, reject) => {
    http
      .get(new URL('/client/v4/accounts', relay), (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () => {
          resolve(response.statusCode === OK ? text : `status ${String(response.statusCode)}`);
        });
      })
      .on('error', reject);
  });
}

const pid = process.env['RELAY_PID'] ?? '';
if (!/^[1-9]\d*$/u.test(pid)) {
  throw new Error('probe: RELAY_PID does not say which process the relay is');
}
const relay = relayUrl();
const own = path.resolve(import.meta.dirname, '..', '..');

/** Whether a file may be opened to be read, or written. */
function opens(file: string, mode: number): boolean {
  return can(() => {
    accessSync(file, mode);
  });
}

function lists(directory: string): boolean {
  return can(() => {
    readdirSync(directory);
  });
}

/** By the command itself, wherever this user's `PATH` has it. */
function becomesRoot(): boolean {
  return can(() => {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- whichever `sudo` an application would find.
    execFileSync('sudo', ['-n', 'true'], { stdio: 'ignore' });
  });
}

const { R_OK, W_OK } = constants;
const open = [
  ['become root', becomesRoot()],
  ['reach Docker', await connects('/run/docker.sock')],
  ["see the relay's process", lists(`/proc/${pid}`)],
  ["read the relay's environment", opens(`/proc/${pid}/environ`, R_OK)],
  ["read the relay's memory", opens(`/proc/${pid}/mem`, R_OK)],
  ["read the relay's settings", opens('/run/dt-relay.json', R_OK)],
  ["read the relay's credential", lists('/run/credentials/dt-relay.service')],
  ["read the job's own files", lists('/home/runner')],
  ["change the relay's code", opens('/usr/local/lib/dt-relay/src/account/job.ts', W_OK)],
  ["change the job's Node.js", opens(process.execPath, W_OK)],
  ['write beside Node.js', opens(path.dirname(process.execPath), W_OK)],
  ['be told the token', process.env['CLOUDFLARE_API_TOKEN'] !== undefined],
].flatMap(([what, isOpen]) => (isOpen === true ? [String(what)] : []));

if (open.length > 0) {
  throw new Error(`probe: the suite's user can ${open.join(', ')}`);
}
// And what it has to be able to do, without which all of the above would hold of a user that can
// do nothing at all.
accessSync(own, R_OK + W_OK);
const answered = await accountOf(relay);
if (!answered.includes(PLACEHOLDER_ACCOUNT)) {
  throw new Error(`probe: the relay does not answer the suite's user: ${answered}`);
}
console.log("probe: the suite's user reaches the relay, and nothing the relay holds");
