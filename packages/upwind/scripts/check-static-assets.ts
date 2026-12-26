import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { parseDeployRequest } from '../src/deploy/args.ts';
import type { StaticSiteVersion } from '../src/deploy/cloudflare/static-assets.ts';
import { runDeploy } from '../src/deploy/command.ts';
import { COMPATIBILITY_DATE, MAIN_MODULE } from '../src/deploy/uploads.ts';
import { moduleText, type RunningSite, runStaticSite } from '../test/deploy/workers/static-site.ts';
import { cliOf, copySources, packAll, succeed } from './check-deploy-build.ts';

/**
 * `upwind deploy --static-assets` as an application outside this workspace runs it: the packages
 * packed as a release packs them, and `fixtures/next-static-assets` copied and installed from them
 * with npm. Then:
 *
 * - the installed command's own `--dry-run --json`, which builds the copy and says what a deploy
 *   would make of it;
 * - a deploy to an account that is not there: this checkout's command, with every request it makes
 *   of Cloudflare answered here, and what it uploads kept;
 * - that upload run on Cloudflare's runtime with its own serving of files, and asked for what a
 *   browser and a router ask a site for.
 *
 * Nothing here holds a credential or reaches an account, so it runs wherever a pull request runs.
 *
 *   node scripts/check-static-assets.ts --out <dir>
 */

const FIXTURE = 'next-static-assets';
const SITE = 'upwind-ci-static';
const OK = 200;
const CREATED = 201;
const TEMPORARY_REDIRECT = 307;
const PERMANENT_REDIRECT = 308;
const NOT_MODIFIED = 304;
const NOT_FOUND = 404;
/** What Cloudflare says of a Worker the account has not got. */
const NO_SUCH_WORKER = 10_007;
/** How long the installed command may take to build the copy and judge it: ten minutes. */
const COMMAND_MS = 600_000;
const DOCUMENT = 'private, no-cache';
const HASHED = 'public, max-age=31536000, immutable';
/** A script or a stylesheet, as a document asks for it. */
const HASHED_FILE = /(?:src|href)="(\/_next\/static\/[^"?]+)/gu;
const PAYLOAD = { rsc: '1' };
const TREE = { rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_tree' };
/** Files whose names a URL spells otherwise than a disk does, by a path that asks for each. */
const FILES: readonly (readonly [string, string])[] = [
  ['/hello%20world.txt', 'hello world.txt'],
  ['/%E5%86%99%E7%9C%9F.txt', '写真.txt'],
  ['/icon@2x.txt', 'icon@2x.txt'],
  ['/icon%402x.txt', 'icon@2x.txt'],
  ['/50%25%20off.txt', '50% off.txt'],
];
/**
 * Every page of the fixture a visitor is given whole, by what its document says. Next.js hands a
 * page its parameter as the path spells it, so that is how the document has it.
 */
const PAGES: readonly (readonly [string, string])[] = [
  ['/', 'Home'],
  ['/about', 'About'],
  ['/posts/hello', '<h1>Post: <!-- -->hello</h1>'],
  [
    '/posts/%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF',
    '%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF</h1>',
  ],
  ['/posts/hello%20world', 'hello%20world</h1>'],
];

function say(text: string): void {
  console.log(`check-static-assets: ${text}`);
}

/** What the installed command says it would make, with nothing to reach an account with. */
function planOf(dir: string): void {
  // Without a credential of the machine's own: a dry run needs none.
  const env = { ...process.env, CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '' };
  const args = [cliOf(dir), 'deploy', dir, '--static-assets', '--dry-run', '--json'];
  const result = spawnSync(process.execPath, args, {
    cwd: dir,
    encoding: 'utf8',
    env,
    timeout: COMMAND_MS,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  process.stderr.write(result.stderr);
  assert.equal(result.status, 0, `the dry run exited ${String(result.status)}: ${result.stdout}`);
  const said = JSON.parse(result.stdout) as {
    readonly stage?: string;
    readonly plan?: { readonly workerName?: string; readonly resources?: unknown };
  };
  assert.equal(said.stage, 'dry-run');
  assert.equal(said.plan?.workerName, SITE);
  assert.deepEqual(said.plan.resources, { workers: 1, kv: 0, r2: 0 });
}

/** What a deploy put on the account. */
interface Uploaded {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly version: StaticSiteVersion;
}

const reply = (result: unknown, status = OK): Response =>
  Response.json({ success: true, result }, { status });

/** The files of an upload, by the hash each was sent under. */
async function filesSent(request: Request): Promise<ReadonlyMap<string, Uint8Array>> {
  assert.equal(request.headers.get('authorization'), 'Bearer mock-session');
  const sent = new Map<string, Uint8Array>();
  const form = await request.formData();
  for (const [hash, part] of form) {
    assert.ok(part instanceof Blob);
    sent.set(hash, Buffer.from(await part.text(), 'base64'));
  }
  return sent;
}

/** Deploy the copy to an account that answers as one with nothing of the project on it. */
async function deployed(dir: string): Promise<Uploaded> {
  const command = parseDeployRequest([dir, '--static-assets']);
  assert.ok(command.answer === undefined);
  const requests: string[] = [];
  const manifest = new Map<string, string>();
  const contents = new Map<string, Uint8Array>();
  const published: { version?: StaticSiteVersion } = {};
  /** The Worker, as the deploy made it before it had anything to publish. */
  const made: { subdomain?: unknown } = {};
  /** Everything a first deploy asks of the account, in the order it has to ask. */
  const steps: readonly (readonly [string, (request: Request) => Promise<Response> | Response])[] =
    [
      ['GET /workers/subdomain', () => reply({ subdomain: 'test' })],
      [
        `GET /workers/workers/${SITE}`,
        () => {
          const errors = [{ code: NO_SUCH_WORKER, message: 'not found' }];
          return Response.json({ success: false, errors }, { status: NOT_FOUND });
        },
      ],
      [
        'POST /workers/workers',
        async (request) => {
          Object.assign(made, await request.json(), { id: 'worker-1' });
          // Reachable nowhere until it is published.
          assert.deepEqual(made.subdomain, { enabled: false, previews_enabled: false });
          return reply(made);
        },
      ],
      [
        `POST /workers/scripts/${SITE}/assets-upload-session`,
        async (request) => {
          const body = (await request.json()) as {
            readonly manifest: Readonly<Record<string, { readonly hash: string }>>;
          };
          for (const [name, { hash }] of Object.entries(body.manifest)) {
            manifest.set(name, hash);
          }
          return reply({ jwt: 'mock-session', buckets: [[...new Set(manifest.values())]] });
        },
      ],
      [
        'POST /workers/assets/upload?base64=true',
        async (request) => {
          const sent = await filesSent(request);
          for (const [hash, bytes] of sent) {
            contents.set(hash, bytes);
          }
          return reply({ jwt: 'mock-complete' }, CREATED);
        },
      ],
      [
        'POST /workers/workers/worker-1/versions?deploy=true',
        async (request) => {
          published.version = (await request.json()) as StaticSiteVersion;
          return reply({ id: 'version-1' });
        },
      ],
      [
        'PATCH /workers/workers/worker-1',
        async (request) => {
          Object.assign(made, await request.json());
          return reply(made);
        },
      ],
    ];
  const code = await runDeploy(
    command.options,
    { apiToken: 'mock-account', accountId: 'test' },
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const { pathname, search } = new URL(request.url);
        const asked = `${request.method} ${pathname.replace(/^.*\/accounts\/test/u, '')}${search}`;
        // Anything else would be something of an account a static site has no use for.
        const [step, answer] = steps[requests.length] ?? [];
        requests.push(asked);
        assert.ok(answer !== undefined && asked === step, `the deploy asked for ${asked}`);
        return answer(request);
      },
    },
  );
  assert.equal(code, 0, `the deploy exited ${String(code)}`);
  assert.equal(requests.length, steps.length);
  assert.deepEqual(made, {
    id: 'worker-1',
    name: SITE,
    subdomain: { enabled: true, previews_enabled: false },
    tags: ['upwind-static-assets'],
  });
  assert.ok(published.version !== undefined);
  const files = [...manifest].map(([name, hash]) => {
    const bytes = contents.get(hash);
    assert.ok(bytes !== undefined, `${name} was not sent`);
    return [name, bytes] as const;
  });
  return { files: new Map(files), version: published.version };
}

/** The Worker that was uploaded: the one the installed command ships, with the shared settings. */
async function checkUpload(dir: string, version: StaticSiteVersion): Promise<void> {
  assert.equal(version.main_module, MAIN_MODULE);
  assert.equal(version.compatibility_date, COMPATIBILITY_DATE);
  assert.equal(version.assets.jwt, 'mock-complete');
  const shipped = path.join(path.dirname(cliOf(dir)), 'shipped', 'static-site.mjs');
  assert.equal(moduleText(version, MAIN_MODULE), await readFile(shipped, 'utf8'));
}

/** Ask for a page as a browser does, as a router does, and as a router prefetching it does. */
async function checkPages(site: RunningSite): Promise<void> {
  for (const [target, text] of PAGES) {
    const document = await site.get(target);
    assert.equal(document.status, OK, target);
    assert.equal(document.headers.get('cache-control'), DOCUMENT, target);
    assert.ok((await document.text()).includes(text), `${target} does not say ${text}`);
    for (const headers of [PAYLOAD, TREE]) {
      const answer = await site.get(target, { headers });
      assert.equal(answer.status, OK, target);
      assert.equal(answer.headers.get('content-type'), 'text/x-component', target);
      assert.equal(answer.headers.get('x-nextjs-postponed'), headers === TREE ? '2' : null, target);
      assert.ok((await answer.text()).length > 0, target);
    }
    const etag = document.headers.get('etag') ?? '';
    const again = await site.get(target, { headers: { 'if-none-match': etag } });
    assert.equal(again.status, NOT_MODIFIED, target);
  }
}

/** Every script and stylesheet a page asks for is there, to be kept for good. */
async function checkHashedFiles(site: RunningSite): Promise<void> {
  const home = await (await site.get('/')).text();
  const asked = new Set([...home.matchAll(HASHED_FILE)].map(([, name = '']) => name));
  assert.ok([...asked].some((name) => name.endsWith('.js')));
  assert.ok([...asked].some((name) => name.endsWith('.css')));
  for (const name of asked) {
    const file = await site.get(name);
    await file.body?.cancel();
    assert.equal(file.status, OK, name);
    assert.equal(file.headers.get('cache-control'), HASHED, name);
  }
}

/** What is not a page of its own: files, redirects, and paths with nothing at them. */
async function checkTheRest(site: RunningSite, files: Iterable<string>): Promise<void> {
  for (const [target, name] of FILES) {
    const file = await site.get(target);
    assert.equal(file.status, OK, target);
    assert.equal(await file.text(), name, target);
  }
  assert.equal((await (await site.get('/sample.txt')).text()).trim(), 'demo');
  assert.match(await (await site.get('/robots.txt')).text(), /User-Agent: \*/u);
  const moved = await site.get('/moved');
  assert.equal(moved.status, TEMPORARY_REDIRECT);
  assert.equal(moved.headers.get('location'), '/about');
  assert.equal((await site.get('/moved', { headers: PAYLOAD })).status, OK);
  const slash = await site.get('/about/?a=1');
  assert.equal(slash.status, PERMANENT_REDIRECT);
  assert.equal(slash.headers.get('location'), '/about?a=1');
  const hidden = [...files].filter((name) => name.startsWith('/__upwind_static/'));
  assert.ok(hidden.length > 0);
  const missed = ['/gone', '/missing', '/posts/missing', '/posts%2Fhello', ...hidden];
  for (const target of missed) {
    const missing = await site.get(target);
    assert.equal(missing.status, NOT_FOUND, target);
    assert.ok((await missing.text()).includes('Nothing here'), target);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { out: { type: 'string' } }, strict: true });
  if (values.out === undefined) {
    throw new Error('usage: check-static-assets.ts --out <dir>');
  }
  const out = path.resolve(values.out);
  process.env['NEXT_TELEMETRY_DISABLED'] = '1';
  await packAll(out);
  const dir = path.join(out, 'site');
  await copySources(FIXTURE, dir);
  await mkdir(path.join(dir, 'public'), { recursive: true });
  const names = new Set(FILES.map(([, name]) => name));
  for (const name of names) {
    await writeFile(path.join(dir, 'public', name), name);
  }
  say('installing');
  succeed('npm', ['install', '--no-audit', '--no-fund'], dir);
  say('planning a deploy with the installed command');
  planOf(dir);
  say('deploying to an account that is not there');
  const uploaded = await deployed(dir);
  await checkUpload(dir, uploaded.version);
  say(`asking the site it uploaded, of ${String(uploaded.files.size)} files`);
  const site = await runStaticSite(uploaded.version, uploaded.files);
  try {
    await checkPages(site);
    await checkHashedFiles(site);
    await checkTheRest(site, uploaded.files.keys());
  } finally {
    await site.dispose();
  }
  say('every answer is what the application built');
}

await main();
