#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs, parseEnv } from 'node:util';

import { readProject } from './project.ts';
import { type BatchTrace, RemoteSession } from './session.ts';

const HELP = `upwind-remote <command> [directory] --host <ssh destination>

  dev      synchronize, install, run the project's dev server there and serve it on localhost
  status   memory and CPU of the remote dev server, and files the remote side changed
  stop     stop the remote dev server and its agent; its copy of the source and its caches stay

  --host <destination>     what you would give to ssh (or UPWIND_REMOTE_HOST)
  --ssh-config <file>      another file than ~/.ssh/config
  --port <port>            local port, 3000 unless set
  --env-file <file>        give the dev server these variables; no .env file is sent otherwise
  --env <NAME>             give it this variable of yours, if it is set
  --include <path>         send a file that is held back because it looks like a secret
  --dev-command <command>  instead of the project's own; $PORT is the port to listen on
  --usd-per-hour <rate>    price of the machine, for the estimate printed when you leave
  --idle-minutes <n>       stop the remote dev server this long after you leave, 30 unless set, 0 for never
  --stop-on-exit           stop it when you leave
  --verbose                say what each save cost`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string', default: process.env.UPWIND_REMOTE_HOST },
    'ssh-config': { type: 'string' },
    port: { type: 'string', default: '3000' },
    'env-file': { type: 'string', multiple: true, default: [] },
    env: { type: 'string', multiple: true, default: [] },
    include: { type: 'string', multiple: true, default: [] },
    'dev-command': { type: 'string' },
    'usd-per-hour': { type: 'string' },
    'idle-minutes': { type: 'string', default: '30' },
    'stop-on-exit': { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
const [command, directory = '.'] = positionals;
if (values.help || !command || !values.host) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}

const project = readProject(resolve(directory), values['dev-command']);
const env: Record<string, string> = Object.assign(
  {},
  ...values['env-file'].map((file) => parseEnv(readFileSync(file, 'utf8'))),
  ...values.env.map((name) =>
    process.env[name] === undefined ? {} : { [name]: process.env[name] },
  ),
);
const session = new RemoteSession({
  host: values.host,
  sshArgs: values['ssh-config'] ? ['-F', values['ssh-config']] : [],
  project,
  env,
  sync: { include: values.include },
});
const say = (text: string) => console.log(`\x1b[2m[remote]\x1b[0m ${text}`);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
session.on('warning', say);

try {
  const began = performance.now();
  await session.connect();
  if (command === 'status') {
    const usage = await session.request<any>('usage');
    say(
      `dev server: ${Math.round(usage.pssMiB)} MiB, ${usage.cpuSeconds.toFixed(1)} CPU s, up ${Math.round(usage.devUptimeSeconds)}s`,
    );
    say(
      `machine: ${usage.machine.cpus} × ${usage.machine.model}, ${Math.round(usage.machine.memoryMiB / 1024)} GiB`,
    );
    const changed = await session.request<string[]>('changed-here');
    if (changed.length > 0) say(`changed on the remote and not here: ${changed.join(', ')}`);
    await session.close();
  } else if (command === 'stop') {
    await session.stop();
    say('stopped');
  } else if (command === 'dev') {
    say(`connected to ${values.host} in ${seconds(performance.now() - began)}`);
    session.on('log', (text: string) => process.stdout.write(text));
    session.on('state', (state: string) =>
      say(state === 'connected' ? 'connected again' : 'connection lost, reconnecting'),
    );
    session.on('dev-exit', ({ code, signal }) =>
      say(`the dev server ended (${signal ?? code}). Save a file or run this again to restart it.`),
    );
    if (values.verbose) {
      session.on('batch', (t: BatchTrace) =>
        say(
          `${t.paths.length} file(s), ${t.bytes} bytes: read ${(t.readAt - t.seenAt).toFixed(1)} ms, there and back ${(t.ackedAt - t.sentAt).toFixed(1)} ms`,
        ),
      );
    }
    const sync = await session.sync();
    say(
      `${sync.sent} of ${sync.files} files sent (${(sync.bytes / 1024).toFixed(0)} KiB), ${sync.deleted} removed, ${seconds(sync.ms)}`,
    );
    const withheld = [...session.tree.ignore.withheld];
    if (withheld.length > 0) say(`not sent, because they may hold secrets: ${withheld.join(', ')}`);
    const install = await session.install();
    if (!install.skipped) say(`dependencies installed in ${seconds(install.ms)}`);
    await session.request('idle', { minutes: Number(values['idle-minutes']) });
    const wanted = Number(values.port);
    const dev = await session.startDev(wanted);
    // Only now, so that whatever waits for the port finds a server behind it.
    const port = await session.forward(wanted);
    say(
      `${dev.reused ? 'the dev server was still running' : `dev server up in ${seconds(dev.ms)}`}: http://localhost:${port} (${seconds(performance.now() - began)} in all)`,
    );

    let down = false;
    let working = false;
    session.on('dev-exit', () => (down = true));
    session.on('batch', ({ paths }: BatchTrace) => {
      // Dependencies changed here have to change there too. A crashed dev server is started again by
      // the next save, which may be what fixes it.
      const dependencies = paths.some((path) =>
        /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$/.test(
          path,
        ),
      );
      if (working || !(down || dependencies)) return;
      working = true;
      void (async () => {
        try {
          // A package manager writes its files one after the other. The key is read once they are quiet.
          await new Promise((r) => setTimeout(r, dependencies ? 1000 : 0));
          const again = await session.install(
            readProject(resolve(directory), values['dev-command']),
          );
          if (again.skipped && !down) return;
          if (!again.skipped)
            say(`dependencies installed again in ${seconds(again.ms)}, restarting the dev server`);
          await session.request('stop-dev');
          await session.startDev(wanted);
          down = false;
        } catch (error) {
          say((error as Error).message);
        } finally {
          working = false;
        }
      })();
    });
    const leave = async () => {
      const hours = (performance.now() - began) / 3_600_000;
      const { in: received, out } = session.transferred;
      say(
        `${(received / 1048576).toFixed(1)} MiB received, ${(out / 1048576).toFixed(1)} MiB sent`,
      );
      if (values['usd-per-hour'])
        say(
          `about $${(hours * Number(values['usd-per-hour'])).toFixed(3)} of machine time (estimate, compute only)`,
        );
      if (values['stop-on-exit']) await session.stop();
      else {
        say('the remote session keeps running: `upwind-remote stop` ends it');
        await session.close();
      }
      process.exit(0);
    };
    process.on('SIGINT', leave);
    process.on('SIGTERM', leave);
  } else {
    console.log(HELP);
    process.exit(1);
  }
} catch (error) {
  say((error as Error).message);
  process.exit(1);
}
