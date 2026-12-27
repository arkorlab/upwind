/**
 * Real builds of a small application on this system: from nothing, again, after an edit, in new
 * worktrees, and what each hands on, compared with a build that nothing was kept for. For a trial
 * on Windows and macOS, on a branch of its own. Nothing is deployed.
 *
 *   node trial/run.mjs <work dir>
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const root = path.dirname(here);
const work = path.resolve(process.argv[2]);
const app = path.join(work, 'app');
const tar = path.join(work, 'tar');
const windows = process.platform === 'win32';
const results = [];
const base = { ...process.env, CI: '1', NEXT_TELEMETRY_DISABLED: '1', UPWIND_TELEMETRY_DISABLED: '1', NEXT_DEPLOYMENT_ID: 'dpl_R7j4hhuawX4MYjD6r7AaB' };

function run(command, args, cwd, env = {}) {
  const from = performance.now();
  // `pnpm` is a script on Windows, which only a shell starts.
  const quoted = windows ? args.map((arg) => (/[\s"]/u.test(arg) ? `"${arg}"` : arg)) : args;
  const done = spawnSync(command, quoted, { cwd, env: { ...base, ...env }, shell: windows, encoding: 'utf8', maxBuffer: 2 ** 28, timeout: 600_000 });
  return { code: done.status, text: `${done.stdout ?? ''}${done.stderr ?? ''}${done.error ?? ''}`, seconds: ((performance.now() - from) / 1000).toFixed(1) };
}

function must(done, what) {
  if (done.code !== 0) { console.log(done.text.slice(-6000)); throw new Error(`${what}: exit ${done.code}`); }
  return done;
}

function step(name, body) {
  console.log(`::group::${name}`);
  let ok = true; let said = '';
  try { said = String(body() ?? ''); } catch (error) { ok = false; said = String(error?.stack ?? error); }
  console.log(said); console.log('::endgroup::');
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}: ${said.split('\n')[0]}`);
  results.push({ name, ok, said: said.split('\n')[0] });
}

async function stepAsync(name, body) {
  let ok = true; let said = '';
  try { said = String(await body()); } catch (error) { ok = false; said = String(error?.stack ?? error); }
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}: ${said}`);
  results.push({ name, ok, said: said.split('\n')[0] });
}

const upwind = (dir, args, env) => run(path.join(dir, 'node_modules', '.bin', windows ? 'upwind.CMD' : 'upwind'), args, dir, env);
const SAYS = /upwind: built in .*|Seeded Turbopack cache.*|this worktree starts.*|error TS\d+.*|Finished TypeScript in .*|.*wide tree.*/gu;
const said = (text) => [...new Set(text.match(SAYS) ?? [])].join(' | ');

function build(dir, env = {}, expected = 0) {
  rmSync(path.join(dir, '.arkor'), { recursive: true, force: true });
  const done = upwind(dir, ['build'], env);
  if (done.code !== expected) { console.log(done.text.slice(-6000)); throw new Error(`exit ${done.code}, not ${expected}`); }
  return `exit ${done.code}, ${done.seconds} s; ${said(done.text)}\n${done.text.slice(-3000)}`;
}

const compare = (a, b) => {
  const { text } = must(run('node', [path.join(here, 'blobs.mjs'), a, b], work), 'the comparison');
  // Next.js leaves the order of the two titles of its page for what is not there to chance.
  const other = text.split('\n').filter((line) => line.includes('differs at') && !line.includes('404: This page could not be found'));
  if (other.length > 0) throw new Error(`not the same: ${other.join('\n')}`);
  return `the same but for keys\n${text}`;
};

function linked(dir) {
  const counts = { own: 0, linked: 0 };
  const walk = (at) => { for (const entry of readdirSync(at, { withFileTypes: true })) { const file = path.join(at, entry.name); if (entry.isDirectory()) walk(file); else counts[statSync(file).nlink > 1 ? 'linked' : 'own'] += 1; } };
  const kept = path.join(dir, '.next', 'cache', 'upwind');
  if (existsSync(kept)) walk(kept);
  return `${counts.linked} files linked, ${counts.own} of its own`;
}

mkdirSync(work, { recursive: true });
step('pack', () => {
  mkdirSync(tar, { recursive: true });
  for (const name of ['core', 'runtime', 'adapter', 'upwind']) must(run('pnpm', ['pack', '--pack-destination', tar], path.join(root, 'packages', name)), `pack ${name}`);
  return readdirSync(tar).join(' ');
});
step('generate and install', () => {
  must(run('node', [path.join(root, 'benchmarks/large-app/src/generate.ts'), app, '--routes', '5', '--handlers', '2', '--pages', '3', '--route-modules', '4', '--module-kib', '40'], root), 'generate');
  const version = /^upwind-(.+)\.tgz$/u.exec(readdirSync(tar).find((name) => name.startsWith('upwind-')))[1];
  const file = (name) => `file:${path.join(tar, `${name}-${version}.tgz`).replaceAll('\\', '/')}`;
  writeFileSync(path.join(app, 'package.json'), `${JSON.stringify({ name: 'trial', private: true, type: 'module', packageManager: 'pnpm@12.18.0', dependencies: { next: '16.5.3', react: '19.3.1', 'react-dom': '19.3.1', upwind: file('upwind'), '@stayingupwind/adapter': file('stayingupwind-adapter') }, devDependencies: { typescript: '5.8.2', '@types/react': '19.2.0', '@types/react-dom': '19.2.0', '@types/node': '24.7.0' } }, null, 2)}\n`);
  writeFileSync(path.join(app, 'pnpm-workspace.yaml'), `packages: []\nallowBuilds: { esbuild: true, workerd: true, sharp: false }\nminimumReleaseAge: 0\noverrides:\n  upwind: '${file('upwind')}'\n  '@stayingupwind/adapter': '${file('stayingupwind-adapter')}'\n  '@stayingupwind/core': '${file('stayingupwind-core')}'\n  '@stayingupwind/runtime': '${file('stayingupwind-runtime')}'\n`);
  writeFileSync(path.join(app, '.gitignore'), 'node_modules\n.next\n.arkor\n.upwind\nnext-env.d.ts\n');
  writeFileSync(path.join(app, '.gitattributes'), '* -text\n');
  const options = readFileSync(path.join(app, 'next.config.mjs'), 'utf8');
  writeFileSync(path.join(app, 'next.config.mjs'), options.replace('export default {', 'export default {\n  experimental: { turbopackSeedCacheFromWorktree: true },'));
  mkdirSync(path.join(app, 'units'), { recursive: true });
  writeFileSync(path.join(app, 'units/count.ts'), 'export const unit: number = 1;\n');
  writeFileSync(path.join(app, 'units/label.ts'), "export const unit: string = 'one';\n");
  writeFileSync(path.join(app, 'units/index.ts'), "import { unit } from '#unit';\nimport './count';\nimport './label';\nexport const units: number = unit;\n");
  writeFileSync(path.join(app, 'units/package.json'), '{ "imports": { "#unit": "./count.ts" } }\n');
  writeFileSync(path.join(app, 'tsconfig.json'), `${JSON.stringify({ compilerOptions: { target: 'ES2017', lib: ['dom', 'dom.iterable', 'esnext'], allowJs: true, skipLibCheck: true, strict: true, noEmit: true, incremental: true, module: 'esnext', moduleResolution: 'bundler', resolveJsonModule: true, isolatedModules: true, esModuleInterop: true, jsx: 'react-jsx', allowImportingTsExtensions: true, plugins: [{ name: 'next' }] }, include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts', '.next/dev/types/**/*.ts'], exclude: ['node_modules'] }, null, 2)}\n`);
  const done = must(run('pnpm', ['install', '--no-frozen-lockfile'], app), 'install');
  must(run('git', ['init', '-q', '-b', 'main', '.'], app), 'git init');
  must(run('git', ['add', '-A'], app), 'git add');
  must(run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'app'], app), 'git commit');
  return `installed\n${done.text.slice(-1500)}`;
});
const { edit } = await import(pathToFileURL(path.join(root, 'benchmarks/large-app/src/before.ts')).href);
const saved = (name) => path.join(work, name);
const keep = (dir, name) => { rmSync(saved(name), { recursive: true, force: true }); cpSync(path.join(dir, '.arkor'), saved(name), { recursive: true }); };

step('first build', () => build(app));
step('again', () => build(app));
step('after an edit', () => { edit(app); const text = build(app); keep(app, 'kept'); return text; });
step('of the same source, with nothing kept', () => { rmSync(path.join(app, '.next'), { recursive: true, force: true }); const text = build(app); keep(app, 'fresh'); return text; });
step('the two are the same', () => compare(saved('kept'), saved('fresh')));
step('upwind preview --check', () => { const done = must(upwind(app, ['preview', '--check']), 'preview --check'); return `exit 0, ${done.seconds} s\n${done.text.slice(-2500)}`; });

const worktree = (name) => {
  const dir = path.join(work, name);
  must(run('git', ['worktree', 'add', '-q', '--detach', dir], app), 'git worktree add');
  must(run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], dir), 'install');
  cpSync(path.join(app, 'app'), path.join(dir, 'app'), { recursive: true });
  return dir;
};
let same;
step('a new worktree', () => { same = worktree('same'); const text = build(same); if (!text.includes('this worktree starts from the type check kept in')) throw new Error(`no record taken: ${text}`); return `${text.split('\n')[0]}; ${linked(same)}\n${text}`; });
step('it is the same as the checkout’s', () => compare(path.join(same, '.arkor'), saved('fresh')));
step('a new worktree where an import leads elsewhere', () => { const dir = worktree('moved'); writeFileSync(path.join(dir, 'units/package.json'), '{ "imports": { "#unit": "./label.ts" } }\n'); const text = build(dir, {}, 1); if (!text.includes('TS2322')) throw new Error(`no type error: ${text}`); return text; });
step('the checkout where an import leads elsewhere', () => { writeFileSync(path.join(app, 'units/package.json'), '{ "imports": { "#unit": "./label.ts" } }\n'); const text = build(app, {}, 1); if (!text.includes('TS2322')) throw new Error(`no type error: ${text}`); return text; });
step('the checkout as it was', () => { writeFileSync(path.join(app, 'units/package.json'), '{ "imports": { "#unit": "./count.ts" } }\n'); return build(app); });

const node = { UPWIND_BUILD_TARGET: 'node' };
step('Node.js: first build', () => { rmSync(path.join(app, '.next'), { recursive: true, force: true }); return build(app, node); });
step('Node.js: after an edit', () => { edit(app); return build(app, node); });
await stepAsync('Node.js: its answers', async () => {
  // The harness's own check starts servers as Linux and macOS do.
  const { readOptions } = await import(pathToFileURL(path.join(root, 'benchmarks/large-app/src/generate.ts')).href);
  const { routesOf } = await import(pathToFileURL(path.join(root, 'benchmarks/large-app/src/app.ts')).href);
  const routes = routesOf(await readOptions(app));
  const port = 4391;
  const server = spawn(path.join(app, 'node_modules', '.bin', windows ? 'upwind.CMD' : 'upwind'), ['start', '--port', String(port)], { cwd: app, env: { ...base, ...node, PORT: String(port) }, shell: windows, detached: !windows });
  let log = ''; for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { log += chunk; });
  try {
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i += 1) { try { if ((await fetch(url)).ok) break; } catch {} if (i > 150) throw new Error(`no answer: ${log}`); await delay(200); }
    let asked = 0; const wrong = [];
    for (const { name, kind } of routes.answering) {
      const { answer } = await import(pathToFileURL(path.join(app, 'lib', name, 'answer.js')).href);
      for (const n of [1, 7, 4242]) {
        const response = await fetch(kind === 'page' ? `${url}/${name}` : `${url}/api/${name}?n=${n}`, { headers: { 'x-n': String(n) } });
        const text = await response.text(); asked += 1;
        const given = (kind === 'page' ? /data-answer="(\d+)"/u : /"answer":(\d+)/u).exec(text)?.[1];
        if (response.status !== 200 || given !== String(answer(n))) wrong.push(`${name} ${n}: ${response.status} ${given}`);
      }
    }
    for (const page of routes.prerendered) { const text = await (await fetch(`${url}/${page}`)).text(); asked += 1; if (!text.includes(`data-page="${page}"`)) wrong.push(page); }
    if (wrong.length > 0) throw new Error(`${wrong.length} of ${asked} wrong: ${wrong.join('; ')}\n${log}`);
    return `${asked} of ${asked} responses right`;
  } finally {
    if (windows) spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F']); else process.kill(-server.pid, 'SIGTERM');
  }
});

console.log('\n== what came of it on', process.platform, process.arch, process.version);
for (const { name, ok, said: text } of results) console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}: ${text.slice(0, 400)}`);
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
