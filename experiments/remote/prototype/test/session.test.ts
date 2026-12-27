import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';

import { readProject } from '../src/project.ts';
import { RemoteSession } from '../src/session.ts';

const scratch = mkdtempSync(join(tmpdir(), 'ur-test-'));
const home = join(scratch, 'home');
const root = join(scratch, 'project');
mkdirSync(home);
process.env.HOME = home;
process.env.PATH = join(import.meta.dirname, 'bin') + delimiter + process.env.PATH;

/** A dev server that answers with a file of its source, and names the revision it was started with. */
const SERVER = `
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
createServer((request, response) => {
  if (request.url === '/crash') process.exit(3);
  if (request.url === '/large') return response.end(Buffer.alloc(20 << 20, 1));
  if (request.url === '/env') return response.end(String(process.env.DUMMY));
  let body = '';
  request.on('data', (chunk) => (body += chunk)).on('end', () => response.end(readFileSync('a.txt', 'utf8') + body));
}).listen(process.env.PORT, 'localhost');`;

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, stdio: 'pipe' },
  );

let session: RemoteSession;
let remote: string;
let port: number;

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 1000; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`never: ${what}`);
}
const there = (path: string) =>
  existsSync(join(remote, path)) ? readFileSync(join(remote, path), 'utf8') : undefined;
/** Every file git has here is there with the same content, and nothing else is. */
function assertSame() {
  const list = (cwd: string) =>
    execFileSync(
      'find',
      ['.', '-type', 'f', '-not', '-path', './.git*', '-not', '-path', './node_modules/*'],
      { cwd, encoding: 'utf8' },
    )
      .split('\n')
      .sort();
  const mine = list(root).filter((path) => !/secret|\.env|\.log$/.test(path));
  assert.deepEqual(list(remote), mine);
  for (const path of mine.filter(Boolean))
    assert.equal(there(path), readFileSync(join(root, path), 'utf8'), path);
}

before(async () => {
  put('package.json', JSON.stringify({ name: 'app', scripts: { dev: 'node server.cjs' } }));
  put('server.cjs', SERVER);
  put('a.txt', 'one');
  put('.gitignore', '*.log\nnode_modules/\n');
  put('ignored.log', 'x');
  put('.env.local', 'SECRET=1');
  put('certs/secret.pem', 'x');
  put('src/deep/b.txt', 'b');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'one');
  const project = { ...readProject(root), install: 'true' };
  session = new RemoteSession({ host: 'fake', project, env: { DUMMY: 'given' } });
  remote = join(home, '.upwind-remote', 'sessions', project.id, 'src');
  await session.connect();
  await session.sync();
  await session.install();
  await session.startDev(4700);
  port = await session.forward(0);
});
after(async () => {
  await session.stop();
  rmSync(scratch, { recursive: true, force: true });
});

test('the first synchronization leaves out what is ignored and what looks like a secret', () => {
  assertSame();
  assert.equal(there('ignored.log'), undefined);
  assert.equal(there('.env.local'), undefined);
  assert.equal(there('certs/secret.pem'), undefined);
  assert.deepEqual([...session.tree.ignore.withheld].sort(), ['.env.local', 'certs/secret.pem']);
});

test('variables are given only by name', async () => {
  assert.equal(await (await fetch(`http://localhost:${port}/env`)).text(), 'given');
});

test('a change, a new directory, a rename and a removal arrive', async () => {
  put('a.txt', 'two');
  put('src/new/very/c.txt', 'c');
  await until(() => there('a.txt') === 'two' && there('src/new/very/c.txt') === 'c', 'written');
  put('src/new/very/d.txt', 'd');
  await until(
    () => there('src/new/very/d.txt') === 'd',
    'written into a directory made after the start',
  );
  renameSync(join(root, 'src/new'), join(root, 'src/renamed'));
  await until(
    () => there('src/renamed/very/d.txt') === 'd' && !existsSync(join(remote, 'src/new')),
    'renamed',
  );
  rmSync(join(root, 'src/renamed'), { recursive: true });
  await until(() => !existsSync(join(remote, 'src/renamed')), 'removed');
  assertSame();
});

test('a new file that git ignores, or that looks like a secret, stays here', async () => {
  put('later.log', 'x');
  put('.env.production', 'SECRET=2');
  put('marker.txt', 'after');
  await until(() => there('marker.txt') === 'after', 'the marker');
  assert.equal(there('later.log'), undefined);
  assert.equal(there('.env.production'), undefined);
});

test('a large file is patched, and sent whole when the other copy is not what was expected', async () => {
  const large = Array.from({ length: 40_000 }, (_, i) => `line ${i}`).join('\n');
  put('large.txt', large);
  await until(() => there('large.txt') === large, 'the large file');
  const before = session.transferred.out;
  const edited = large.replace('line 20000', 'line twenty thousand');
  put('large.txt', edited);
  await until(() => there('large.txt') === edited, 'the patch');
  assert.ok(session.transferred.out - before < 2000, 'only the changed part is sent');
  writeFileSync(join(remote, 'large.txt'), 'something else wrote this');
  put('large.txt', `${edited}\nend`);
  await until(() => there('large.txt') === `${edited}\nend`, 'the whole file');
});

test('a file that becomes executable, a link, and a link out of the project', async () => {
  symlinkSync('a.txt', join(root, 'link.txt'));
  symlinkSync('/etc/hostname', join(root, 'outside.txt'));
  put('marker.txt', 'links');
  await until(() => there('marker.txt') === 'links', 'the marker');
  await until(() => there('link.txt') === readFileSync(join(root, 'a.txt'), 'utf8'), 'the link');
  assert.equal(existsSync(join(remote, 'outside.txt')), false);
  rmSync(join(root, 'link.txt'));
  rmSync(join(root, 'outside.txt'));
  put('script.sh', '#!/bin/sh\n');
  await until(() => there('script.sh') !== undefined, 'the script');
  chmodSync(join(root, 'script.sh'), 0o755);
  await until(() => (statSync(join(remote, 'script.sh')).mode & 0o100) !== 0, 'executable');
});

test('switching branches converges', async () => {
  git('add', '-A');
  git('commit', '-qm', 'two');
  git('checkout', '-qb', 'other');
  rmSync(join(root, 'src'), { recursive: true });
  put('src', 'a file where a directory was');
  for (let i = 0; i < 300; i += 1) put(`many/${i % 7}/${i}.txt`, `${i}`);
  git('add', '-A');
  git('commit', '-qm', 'other');
  await until(() => there('many/5/299.txt') === '299', 'the other branch');
  for (const branch of ['-', '-', '-']) git('checkout', '-q', branch);
  await until(
    () => there('src/deep/b.txt') === 'b' && !existsSync(join(remote, 'many')),
    'the first branch',
  );
  await new Promise((r) => setTimeout(r, 300));
  assertSame();
});

test('many writes and removals end the same on both sides', async () => {
  for (let i = 0; i < 500; i += 1) {
    const path = `churn/${i % 23}.txt`;
    if (i % 3 === 2) rmSync(join(root, path), { force: true });
    else put(path, `${i}`);
    if (i % 10 === 0) await new Promise((r) => setTimeout(r, 1));
  }
  put('marker.txt', 'churned');
  await until(() => there('marker.txt') === 'churned', 'the marker');
  assertSame();
});

test('requests with a body, and a response larger than the window', async () => {
  const answer = await fetch(`http://localhost:${port}/`, {
    method: 'POST',
    body: 'x'.repeat(300_000),
  });
  assert.equal((await answer.text()).length, readFileSync(join(root, 'a.txt')).length + 300_000);
  const large = await (await fetch(`http://localhost:${port}/large`)).arrayBuffer();
  assert.equal(large.byteLength, 20 << 20);
});

test('a lost connection comes back, with what changed meanwhile, to the same dev server', async () => {
  const { pids } = await session.request<{ pids: number[] }>('usage');
  writeFileSync(join(home, 'offline'), '');
  const lost = new Promise((r) => session.once('state', r));
  process.kill(session.sshPid!);
  await lost;
  put('a.txt', 'changed while away');
  rmSync(join(root, 'marker.txt'));
  await new Promise((r) => setTimeout(r, 300));
  assert.notEqual(there('a.txt'), 'changed while away');
  const back = new Promise((r) => session.once('state', r));
  rmSync(join(home, 'offline'));
  assert.equal(await back, 'connected');
  await until(
    () => there('a.txt') === 'changed while away' && there('marker.txt') === undefined,
    'caught up',
  );
  assert.deepEqual((await session.request<{ pids: number[] }>('usage')).pids, pids);
  assert.equal(await (await fetch(`http://localhost:${port}/`)).text(), 'changed while away');
});

test('a crashed dev server is reported, and starts again', async () => {
  const exited = new Promise<{ code: number }>((r) => session.once('dev-exit', r));
  await fetch(`http://localhost:${port}/crash`).catch(() => {});
  assert.equal((await exited).code, 3);
  await session.startDev(4700);
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);
});

test('the remote side never changes a file here, and says what it changed there', async () => {
  writeFileSync(join(remote, 'a.txt'), 'written by a generator there');
  assert.deepEqual(await session.request('changed-here'), ['a.txt']);
  assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'changed while away');
  await session.sync();
  assert.equal(there('a.txt'), 'changed while away');
});

test('a path that leaves the session is refused', async () => {
  await assert.rejects(session.request('read', { path: '../../../secret' }), /leaves the session/);
});
