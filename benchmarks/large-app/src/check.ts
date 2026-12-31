/**
 * Serves a built application on this machine and asks every route of it for its answer, which is
 * worked out here as well, from the same modules, by plain Node.js.
 *
 *   node src/check.ts <app> [--out <dir>] [--command 'upwind preview']
 *
 * A build that finished says nothing about whether it runs: every module of a route has a part in
 * its answer, so one that was bundled wrong shows. Nothing leaves this machine.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { request } from '../../build-comparison/src/lib/http.ts';
import { stopOnSignals } from '../../build-comparison/src/lib/process.ts';
import { freePort, startServer } from '../../build-comparison/src/lib/server.ts';
import { commandEnv, resolveCommand } from '../../build-comparison/src/lib/workspace.ts';
import { type AppOptions, routesOf } from './app.ts';
import { readOptions } from './generate.ts';

/** What each route is asked: numbers that take different ways through its modules. */
const ASKED = [1, 7, 4_242, 1_234_567];
const AT_ONCE = 8;
const READY_TIMEOUT_MS = 120_000;

/** One request, and what is wrong with a response to it, if anything is. */
interface Probe {
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly wrong: (text: string) => string | undefined;
}

type Answer = (n: number) => number;

function expected(answer: number, given: string | undefined): string | undefined {
  return given === String(answer) ? undefined : `answered ${given ?? 'nothing'}, not ${answer}`;
}

/** Every route, and every prerendered page once. */
async function* probesOf(appDir: string, options: AppOptions): AsyncGenerator<Probe> {
  const routes = routesOf(options);
  for (const { name, kind } of routes.answering) {
    const file = pathToFileURL(path.join(appDir, 'lib', name, 'answer.js'));
    const { answer } = (await import(file.href)) as { answer: Answer };
    for (const n of ASKED) {
      yield kind === 'page'
        ? {
            path: `/${name}`,
            headers: { 'x-n': String(n) },
            wrong: (html) => expected(answer(n), /data-answer="(\d+)"/u.exec(html)?.[1]),
          }
        : {
            path: `/api/${name}?n=${n}`,
            wrong: (json) => expected(answer(n), /"answer":(\d+)/u.exec(json)?.[1]),
          };
    }
  }
  for (const page of routes.prerendered) {
    yield {
      path: `/${page}`,
      wrong: (html) => (html.includes(`data-page="${page}"`) ? undefined : 'is not that page'),
    };
  }
  for (const { path: asked, holds } of routes.triggers) {
    yield { path: asked, wrong: (text) => (text.includes(holds) ? undefined : `has no ${holds}`) };
  }
}

/** Asks for each, some at a time, and hands back what is wrong: a line for each response that is. */
async function ask(baseUrl: string, probes: AsyncGenerator<Probe>): Promise<[number, string[]]> {
  const wrong: string[] = [];
  let asked = 0;
  const visitor = async (): Promise<void> => {
    for await (const { path: target, headers, wrong: wrongWith } of probes) {
      asked += 1;
      const response = await request(`${baseUrl}${target}`, { ...(headers && { headers }) });
      const failure =
        response.status === 200 && response.complete
          ? wrongWith(response.text)
          : `HTTP ${response.status ?? 'nothing'} ${response.error ?? ''}`;
      if (failure !== undefined) {
        wrong.push(`${target} ${JSON.stringify(headers ?? {})}: ${failure}`);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, visitor));
  return [asked, wrong];
}

const { values, positionals } = parseArgs({
  options: {
    out: { type: 'string' },
    command: { type: 'string', default: 'upwind preview' },
  },
  allowPositionals: true,
});
const [app, ...rest] = positionals;
if (app === undefined || rest.length > 0) {
  process.stderr.write(
    "usage: node src/check.ts <app> [--out <dir>] [--command 'upwind preview']\n",
  );
  process.exit(2);
}
stopOnSignals();
const appDir = path.resolve(app);
const env = commandEnv(appDir);
const out = path.resolve(values.out ?? env['TMPDIR'] ?? appDir);
mkdirSync(out, { recursive: true });
mkdirSync(env['TMPDIR'] ?? out, { recursive: true });
const port = await freePort();
const server = await startServer({
  command: [...resolveCommand(appDir, values.command.split(' ')), '--port', String(port)],
  cwd: appDir,
  env,
  port,
  logFile: path.join(out, 'check-server.log'),
  readyPath: '/',
  readyLog: undefined,
  readyTimeoutMs: READY_TIMEOUT_MS,
});
if ('failure' in server) {
  process.stdout.write(`${values.command}: ${server.failure}; see ${out}/check-server.log\n`);
  process.exit(1);
}
try {
  const [asked, wrong] = await ask(server.baseUrl, probesOf(appDir, await readOptions(appDir)));
  process.stdout.write(
    `${values.command}: ready in ${Math.round(server.readyMs)} ms; ${asked - wrong.length} of ${asked} responses right\n`,
  );
  for (const line of wrong.slice(0, 20)) process.stdout.write(`  ${line}\n`);
  process.exitCode = wrong.length === 0 ? 0 : 1;
} finally {
  await server.stop();
}
