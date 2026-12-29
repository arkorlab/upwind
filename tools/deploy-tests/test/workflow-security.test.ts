import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { REVIEWED } from '../src/reviewed.ts';

/* eslint-disable sonarjs/no-os-command-from-path -- integration fixtures run the installed Git, GPG, and Bash using only private temporary files. */

/** `count` different projects of a host, as `ADAPTER_TEST_PROJECT_IDS` lists them. */
function projects(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `project-${String(index + 1)}`);
}

const CANARY_VERSION = '16.5.0-canary.25';
const CANARY_TAG = `v${CANARY_VERSION}`;
const CANARY_COMMIT = 'a'.repeat(40);
const STABLE_SCHEDULE = '23 17 * * *';
const CANARY_SCHEDULE = '23 18 * * *';
const SKIPPED_SCHEDULE = '23 19 * * *';

interface NetworkReply {
  readonly registry?: string;
  readonly curlStatus?: number;
  readonly refs?: string;
  readonly gitStatus?: number;
}

interface NetworkCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** Every external lookup is answered locally, and recorded independently of its response. */
const NETWORK_STUB = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const command = path.basename(process.argv[1]);
fs.appendFileSync(process.env.PLAN_COMMAND_LOG, JSON.stringify({ command, args: process.argv.slice(2) }) + '\\n');
process.stdout.write(process.env[command === 'curl' ? 'PLAN_REGISTRY' : 'PLAN_REFS']);
process.exit(Number(process.env[command === 'curl' ? 'PLAN_CURL_STATUS' : 'PLAN_GIT_STATUS']));
`;

/** Every shard of `targets` under each of `nodes`, in the order the plan lists them. */
function lanes(targets: readonly string[], nodes: readonly string[], total: number) {
  return targets.flatMap((target) => {
    return nodes.flatMap((node) =>
      Array.from({ length: total }, (_, index) => ({ target, node, shard: index + 1 })),
    );
  });
}

describe('workflow security', () => {
  const repository = path.resolve(import.meta.dirname, '../../..');
  const script = path.join(repository, '.github/scripts/verify-release.sh');
  const dirs: string[] = [];
  // GPG agent socket names must fit the Unix socket path limit, including on macOS.
  const tempRoot = process.platform === 'win32' ? os.tmpdir() : '/tmp';
  let keys: string;
  const keyNames = [
    'Trusted Upwind Test <trusted@example.invalid>',
    'Other Upwind Test <other@example.invalid>',
  ];
  function temporary(): string {
    const dir = mkdtempSync(path.join(tempRoot, 'upwind-release-security-'));
    dirs.push(dir);
    return dir;
  }
  function git(dir: string, ...args: string[]): string {
    return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GNUPGHOME: keys },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  beforeAll(() => {
    keys = mkdtempSync(path.join(tempRoot, 'upwind-release-keys-'));
    for (const name of keyNames)
      execFileSync(
        'gpg',
        [
          '--batch',
          '--pinentry-mode',
          'loopback',
          '--passphrase',
          '',
          '--quick-generate-key',
          name,
          'ed25519',
          'sign',
          '0',
        ],
        { env: { ...process.env, GNUPGHOME: keys }, stdio: 'pipe' },
      );
  }, 20_000);

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  afterAll(() => {
    spawnSync('gpgconf', ['--homedir', keys, '--kill', 'gpg-agent']);
    rmSync(keys, { recursive: true, force: true });
  });

  function fixture(): { work: string; trusted: string } {
    const base = temporary();
    const remote = path.join(base, 'remote.git');
    const work = path.join(base, 'work');
    mkdirSync(remote);
    mkdirSync(work);
    git(remote, 'init', '--bare');
    git(work, 'init', '--initial-branch=main');
    git(work, 'config', 'user.name', 'Release Test');
    git(work, 'config', 'user.email', 'release@example.invalid');
    git(work, 'config', 'gpg.program', 'gpg');
    git(work, 'remote', 'add', 'origin', remote);
    mkdirSync(path.join(work, '.github'));
    const policy = execFileSync('gpg', ['--armor', '--export', keyNames[0] ?? ''], {
      env: { ...process.env, GNUPGHOME: keys },
    });
    writeFileSync(path.join(work, '.github/release-signers.asc'), policy);
    git(work, 'add', '.');
    git(work, 'commit', '-m', 'trusted policy');
    git(work, 'push', 'origin', 'main');
    return { work, trusted: git(work, 'rev-parse', 'HEAD') };
  }
  function tag(work: string, name: string, signer: string, message = 'test release'): void {
    git(work, '-c', 'gpg.format=openpgp', 'tag', '-s', '-u', signer, '-m', message, name);
    git(work, 'push', 'origin', `refs/tags/${name}`);
  }
  function verify(work: string, name: string) {
    const output = path.join(work, 'outputs');
    const result = spawnSync('bash', [script], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        TAG: name,
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: work,
      },
    });
    return { ...result, output };
  }

  describe('release verification binds policy, signature, tag name, ancestry, and checkout', () => {
    it('selects the signed commit even when a different branch has the tag name', () => {
      const { work, trusted } = fixture();
      tag(work, 'v1.0.0', keyNames[0] ?? '', 'test release\n\ntag fake-message-name');
      git(work, 'checkout', '-b', 'v1.0.0');
      writeFileSync(path.join(work, '.github/release-signers.asc'), 'attacker policy');
      git(work, 'add', '.');
      git(work, 'commit', '-m', 'shadow tag with branch');
      git(work, 'push', 'origin', 'refs/heads/v1.0.0');
      git(work, 'checkout', 'main');
      const result = verify(work, 'v1.0.0');

      expect(result.status).toBe(0);
      expect(readFileSync(result.output, 'utf8')).toContain(`commit=${trusted}\n`);
      expect(git(work, 'rev-parse', 'HEAD')).toBe(trusted);
      expect(git(work, 'rev-parse', 'HEAD')).not.toBe(git(work, 'rev-parse', 'refs/heads/v1.0.0'));
    });

    it('refuses an unsigned annotated tag', () => {
      const { work } = fixture();
      git(work, 'tag', '-a', 'v1.0.7', '-m', 'unsigned');
      git(work, 'push', 'origin', 'refs/tags/v1.0.7');

      const result = verify(work, 'v1.0.7');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('release tag signature is not trusted');
      expect(existsSync(result.output)).toBe(false);
    });

    it('refuses a valid OpenPGP signature from an untrusted key', () => {
      const { work } = fixture();
      tag(work, 'v1.0.1', keyNames[1] ?? '');

      const result = verify(work, 'v1.0.1');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('release tag signature is not trusted');
      expect(existsSync(result.output)).toBe(false);
    });

    it('refuses a trusted signed tag object reused under a different release name', () => {
      const { work } = fixture();
      tag(work, 'v1.0.4', keyNames[0] ?? '', 'test release\n\ntag v2.0.0');
      git(work, 'update-ref', 'refs/tags/v2.0.0', git(work, 'rev-parse', 'refs/tags/v1.0.4'));
      git(work, 'push', 'origin', 'refs/tags/v2.0.0');

      const result = verify(work, 'v2.0.0');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('signed tag name does not match requested release tag');
      expect(existsSync(result.output)).toBe(false);
    });

    it('refuses a trusted signer on a commit outside the default-branch snapshot', () => {
      const { work } = fixture();
      git(work, 'checkout', '-b', 'outside');
      writeFileSync(path.join(work, 'outside'), 'unreviewed');
      git(work, 'add', '.');
      git(work, 'commit', '-m', 'outside main');
      tag(work, 'v1.0.2', keyNames[0] ?? '');
      git(work, 'checkout', 'main');

      const result = verify(work, 'v1.0.2');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('release tag is outside the trusted branch history');
      expect(existsSync(result.output)).toBe(false);
    });

    it('refuses lightweight tags without publishing a release revision', () => {
      const { work } = fixture();
      git(work, 'tag', 'v1.0.3');
      git(work, 'push', 'origin', 'refs/tags/v1.0.3');
      const result = verify(work, 'v1.0.3');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('release requires an annotated tag object');
      expect(existsSync(result.output)).toBe(false);
    });

    it('refuses multiline tags before publishing any output', () => {
      const { work } = fixture();
      const result = verify(work, 'v1.0.3\ncommit=forged');

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('release tag must be a single line');
      expect(existsSync(result.output)).toBe(false);
    });
  });

  function deployTestsWorkflow(): string {
    return readFileSync(path.join(repository, '.github/workflows/deploy-tests.yaml'), 'utf8');
  }

  function workflowSetting(name: string): string {
    const line = deployTestsWorkflow()
      .split('\n')
      .find((entry) => entry.startsWith(`  ${name}: '`));
    const value = /^ {2}[A-Z_]+: '([^']+)'$/u.exec(line ?? '')?.[1];
    if (value === undefined) throw new Error(`the workflow sets no ${name}`);
    return value;
  }

  /** The plan step run as a dispatch of `ref` asks, with `asked` in place of what a test changes. */
  function plan(
    ref: string,
    asked: Readonly<Record<string, string>> = {},
    reply: NetworkReply = {},
  ) {
    const workflow = deployTestsWorkflow();
    const marker = '        run: |\n';
    const step = workflow
      .slice(workflow.indexOf(marker) + marker.length)
      .split('\n  deploy-tests:', 1)[0];
    const body = (step ?? '')
      .split('\n')
      .map((line) => (line.startsWith(' '.repeat(10)) ? line.slice(10) : line))
      .join('\n');
    const base = temporary();
    const output = path.join(base, 'output');
    const summaryFile = path.join(base, 'summary');
    const commandLog = path.join(base, 'commands');
    const bin = path.join(base, 'bin');
    mkdirSync(bin);
    for (const command of ['curl', 'git']) {
      writeFileSync(path.join(bin, command), NETWORK_STUB, { mode: 0o755 });
    }
    const result = spawnSync('bash', ['-c', body], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}`,
        PLAN_COMMAND_LOG: commandLog,
        PLAN_REGISTRY: reply.registry ?? JSON.stringify({ canary: CANARY_VERSION }),
        PLAN_CURL_STATUS: String(reply.curlStatus ?? 0),
        PLAN_REFS: reply.refs ?? `${CANARY_COMMIT}\trefs/tags/${CANARY_TAG}\n`,
        PLAN_GIT_STATUS: String(reply.gitStatus ?? 0),
        EVENT: 'workflow_dispatch',
        SCHEDULE: '',
        TARGET: 'node',
        NEXTJS_REF: ref,
        NIGHTLY_NEXTJS_REF: workflowSetting('NIGHTLY_NEXTJS_REF'),
        RUNNER_SHARDS: workflowSetting('RUNNER_SHARDS'),
        SKIPPED_SHARDS: workflowSetting('SKIPPED_SHARDS'),
        TESTS: 'all',
        SHARDS: '1',
        ONLY: '',
        CONCURRENCY: '',
        CACHE: '',
        NODE: '',
        POPULATION: '',
        BUNDLER: '',
        PROJECT_IDS: '',
        PROJECT_ID: '',
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summaryFile,
        ...asked,
      },
    });
    const commands = existsSync(commandLog)
      ? readFileSync(commandLog, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as NetworkCommand)
      : [];
    const summary = existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8') : '';
    return { ...result, output, commands, summary };
  }

  /** The most shards a host's whole manifest is cut into unasked, as the workflow sets it. */
  function hostShards(): number {
    return Number(workflowSetting('HOST_SHARDS'));
  }

  it.each(['v16.4.3\nmatrix={}', 'v16.4.3\rtotal=1', 'v16.4.3\r\nparallel=256', ''])(
    'rejects output injection before writing any plan output: %j',
    (ref) => {
      const result = plan(ref);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('nextjsRef must be a nonempty single line');
      expect(() => readFileSync(result.output)).toThrow(/ENOENT/u);
    },
  );

  it('preserves a normal ref and the validated shard plan', () => {
    const result = plan('v16.4.3');

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain('nextjs=v16.4.3\n');
    expect(readFileSync(result.output, 'utf8')).toContain('total=1\nparallel=1\nconcurrency=2\n');
    expect(result.commands).toStrictEqual([]);
  });

  it.each([CANARY_TAG, 'v16.4.0-rc.1', 'v15.0.0-beta.3', 'v16.10.12'])(
    'takes a dispatch of a release tag of Next.js: %s',
    (ref) => {
      const result = plan(ref);

      expect(result.status).toBe(0);
      expect(readFileSync(result.output, 'utf8')).toContain(`nextjs=${ref}\n`);
    },
  );

  it('checks a release tag out as a tag, never as a branch of the same name', () => {
    const checkout = deployTestsWorkflow()
      .split('\n')
      .find(
        (line) => line.trimStart().startsWith('ref:') && line.includes('needs.plan.outputs.nextjs'),
      );

    expect(checkout).toContain(
      "startsWith(needs.plan.outputs.nextjs, 'v') && format('refs/tags/{0}', needs.plan.outputs.nextjs)",
    );
  });

  it.each([
    'canary',
    'refs/heads/canary',
    CANARY_COMMIT,
    '16.4.3',
    'v16.4',
    'v16.4.3-canary',
    'v16.4.3-alpha.1',
    'v16.4.3 --upload-pack=touch',
    'v16.4.3-canary.1.x',
  ])('refuses a dispatch of anything but a release tag of Next.js: %j', (ref) => {
    const result = plan(ref);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('nextjsRef must be a release tag of Next.js');
    expect(existsSync(result.output)).toBe(false);
  });

  it.each([STABLE_SCHEDULE, CANARY_SCHEDULE])(
    'runs both local targets under Node.js 24 and 26 over the whole manifest on schedule %s',
    (schedule) => {
      const result = plan('ignored', {
        EVENT: 'schedule',
        SCHEDULE: schedule,
        TARGET: 'host',
        TESTS: 'ignored',
        ONLY: '9',
        CONCURRENCY: '8',
      });
      const total = Number(workflowSetting('RUNNER_SHARDS'));
      const matrix = { include: lanes(['cloudflare', 'node'], ['24', '26'], total) };
      const output = readFileSync(result.output, 'utf8');

      expect(result.status).toBe(0);
      expect(total).toBe(64);
      expect(matrix.include).toHaveLength(256);
      expect(deployTestsWorkflow()).toContain(`    - cron: '${schedule}'`);
      expect(output).toContain(`matrix=${JSON.stringify(matrix)}\n`);
      expect(output).toContain('total=64\nparallel=256\nconcurrency=2\n');
      expect(output).toContain('tests=all\ncache=none\n');
      expect(output).toContain('population=upstream\n');
    },
  );

  it('defaults a dispatch to the release the nights run, which the reviewed cases read', () => {
    const nightly = workflowSetting('NIGHTLY_NEXTJS_REF');

    expect(deployTestsWorkflow()).toContain(
      `        default: '${nightly}'\n        type: string\n`,
    );
    expect(REVIEWED.some(({ next }) => `v${next.version}` === nightly)).toBe(true);
  });

  it('runs what the supported release skips in deploy mode on both local targets, on its own schedule', () => {
    const result = plan('ignored', {
      EVENT: 'schedule',
      SCHEDULE: SKIPPED_SCHEDULE,
      TARGET: 'host',
      TESTS: 'ignored',
      ONLY: '9',
      POPULATION: 'upstream',
    });
    const total = Number(workflowSetting('SKIPPED_SHARDS'));
    const matrix = { include: lanes(['cloudflare', 'node'], ['24', '26'], total) };
    const output = readFileSync(result.output, 'utf8');

    expect(result.status).toBe(0);
    expect(total).toBe(8);
    expect(deployTestsWorkflow()).toContain(`    - cron: '${SKIPPED_SCHEDULE}'`);
    expect(output).toContain(`matrix=${JSON.stringify(matrix)}\n`);
    expect(output).toContain(`nextjs=${workflowSetting('NIGHTLY_NEXTJS_REF')}\n`);
    expect(output).toContain('population=skipped\n');
    expect(result.summary).toContain('what Next.js skips in deploy mode');
    expect(result.commands).toStrictEqual([]);
  });

  it('cuts a dispatch of what Next.js skips into the skipped run’s shards where it names none', () => {
    const result = plan('v16.4.3', { POPULATION: 'skipped', SHARDS: '' });
    const output = readFileSync(result.output, 'utf8');

    expect(result.status).toBe(0);
    expect(output).toContain(`total=${workflowSetting('SKIPPED_SHARDS')}\n`);
    expect(output).toContain('population=skipped\n');
  });

  it.each(['everything', 'skipped\nmatrix={}'])(
    'refuses a population there is none of: %j',
    (asked) => {
      const result = plan('v16.4.3', { POPULATION: asked });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('population must be upstream or skipped');
      expect(existsSync(result.output)).toBe(false);
    },
  );

  it('builds with Turbopack where a dispatch names no bundler, and says so where it names webpack', () => {
    const unsaid = plan('v16.4.3', { TARGET: 'opennext' });
    const webpack = plan('v16.4.3', { TARGET: 'opennext', BUNDLER: 'webpack' });

    expect(unsaid.status).toBe(0);
    expect(readFileSync(unsaid.output, 'utf8')).toContain('bundler=turbopack\n');
    expect(unsaid.summary).not.toContain('webpack');
    expect(webpack.status).toBe(0);
    expect(readFileSync(webpack.output, 'utf8')).toContain('bundler=webpack\n');
    expect(webpack.summary).toContain('every application built with webpack');
  });

  it.each([
    { target: 'opennext', bundler: 'rspack', says: 'bundler must be turbopack or webpack' },
    {
      target: 'opennext',
      bundler: 'webpack\ntotal=9',
      says: 'bundler must be turbopack or webpack',
    },
    { target: 'vinext', bundler: 'webpack', says: 'vinext builds with Vite' },
    { target: 'compare', bundler: 'webpack', says: 'vinext builds with Vite' },
  ])('refuses to build with $bundler for $target', ({ target, bundler, says }) => {
    const result = plan('v16.4.3', { TARGET: target, BUNDLER: bundler });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(says);
    expect(existsSync(result.output)).toBe(false);
  });

  it("has vinext's cache as a dispatch asks for it, and no other than the two it knows", () => {
    const asked = plan('v16.4.3', { TARGET: 'vinext', VINEXT_CACHE: 'response-store' });
    const unsaid = plan('v16.4.3', { TARGET: 'vinext' });
    const unknown = plan('v16.4.3', { TARGET: 'vinext', VINEXT_CACHE: 'kv\ntotal=9' });

    expect(readFileSync(asked.output, 'utf8')).toContain('vinext-cache=response-store\n');
    expect(readFileSync(unsaid.output, 'utf8')).toContain('vinext-cache=kv\n');
    expect(unknown.status).not.toBe(0);
    expect(existsSync(unknown.output)).toBe(false);
  });

  it('tests a release of Upwind where a dispatch names one, by its tag alone', () => {
    const asked = plan('v16.4.3', { TARGET: 'compare', UPWIND_REF: 'v0.9.0' });
    const unsaid = plan('v16.4.3', { TARGET: 'compare' });

    expect(readFileSync(asked.output, 'utf8')).toContain('upwind=v0.9.0\n');
    expect(asked.summary).toContain('Upwind as released: v0.9.0');
    expect(readFileSync(unsaid.output, 'utf8')).toContain('upwind=\n');
  });

  it.each([
    { target: 'compare', ref: 'main', says: 'must be a release tag of Upwind' },
    { target: 'compare', ref: 'v0.9.0\ntotal=9', says: 'must be a release tag of Upwind' },
    { target: 'opennext', ref: 'v0.9.0', says: 'upwindRef is for the targets that test Upwind' },
  ])('refuses the release $ref of Upwind for $target', ({ target, ref, says }) => {
    const result = plan('v16.4.3', { TARGET: target, UPWIND_REF: ref });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(says);
    expect(existsSync(result.output)).toBe(false);
  });

  it('leaves the Edge routes of the applications as written, unless a dispatch says otherwise', () => {
    const asked = plan('v16.4.3', { TARGET: 'opennext', EDGE_ROUTES: 'nodejs' });
    const unsaid = plan('v16.4.3', { TARGET: 'opennext' });
    const unknown = plan('v16.4.3', { TARGET: 'opennext', EDGE_ROUTES: 'none' });

    expect(readFileSync(asked.output, 'utf8')).toContain('edge-routes=nodejs\n');
    expect(asked.summary).toContain('a diagnosis');
    expect(readFileSync(unsaid.output, 'utf8')).toContain('edge-routes=as-written\n');
    expect(unknown.status).not.toBe(0);
    expect(existsSync(unknown.output)).toBe(false);
  });

  it('tells the suites that an adapter made the deployment, unless a dispatch says otherwise', () => {
    const asked = plan('v16.4.3', { TARGET: 'next', NEXT_ADAPTER: '0' });
    const unsaid = plan('v16.4.3', { TARGET: 'next' });
    const unknown = plan('v16.4.3', { TARGET: 'next', NEXT_ADAPTER: '1\ntotal=9' });

    expect(readFileSync(asked.output, 'utf8')).toContain('next-adapter=0\n');
    expect(readFileSync(unsaid.output, 'utf8')).toContain('next-adapter=1\n');
    expect(unknown.status).not.toBe(0);
    expect(existsSync(unknown.output)).toBe(false);
  });

  it('tells the listing and the run of the suites the same bundler and the same adapter', () => {
    const workflow = deployTestsWorkflow();
    const given = (name: string) =>
      workflow.split('\n').filter((line) => line.trimStart().startsWith(`${name}:`));

    expect(new Set(given('IS_TURBOPACK_TEST')).size).toBe(1);
    expect(given('IS_TURBOPACK_TEST')).toHaveLength(2);
    expect(new Set(given('IS_WEBPACK_TEST')).size).toBe(1);
    expect(given('IS_WEBPACK_TEST')).toHaveLength(2);
    expect(new Set(given('NEXT_ENABLE_ADAPTER')).size).toBe(1);
    // And what is kept of the run says which it was.
    expect(given('NEXT_ENABLE_ADAPTER')).toHaveLength(3);
  });

  it.each([
    { listed: 'sixteen projects', ids: projects(16), total: 8, parallel: 8 },
    { listed: 'three projects', ids: projects(3), total: 6, parallel: 1 },
  ])(
    'cuts what Next.js skips on a host a piece a project, into no more than the runner’s: $listed',
    ({ ids, total, parallel }) => {
      const result = plan('v16.4.3', {
        TARGET: 'host',
        POPULATION: 'skipped',
        SHARDS: '',
        PROJECT_IDS: ids.join(' '),
        PROJECT_ID: '',
        HOST_SHARDS: String(hostShards()),
      });
      const output = readFileSync(result.output, 'utf8');

      expect(result.status).toBe(0);
      expect(output).toContain(
        `total=${String(total)}\nparallel=${String(parallel)}\nconcurrency=1\n`,
      );
      expect(output).toContain('population=skipped\n');
    },
  );

  /** The cap is the default's: a `shards` that is given is used as it is, as for any other run. */
  it('uses a `shards` given for what Next.js skips on a host as it is', () => {
    const result = plan('v16.4.3', {
      TARGET: 'host',
      POPULATION: 'skipped',
      SHARDS: '12',
      PROJECT_IDS: projects(16).join(' '),
      PROJECT_ID: '',
      HOST_SHARDS: String(hostShards()),
    });
    const output = readFileSync(result.output, 'utf8');

    expect(result.status).toBe(0);
    expect(output).toContain('total=12\n');
    expect(output).toContain('population=skipped\n');
  });

  it('starts on a schedule or a dispatch alone, and never for a pull request', () => {
    const workflow = deployTestsWorkflow();
    const triggers = workflow.slice(
      workflow.indexOf('\non:\n'),
      workflow.indexOf('\npermissions:'),
    );

    expect([...triggers.matchAll(/^ {2}(\w+):/gmu)].map(([, name]) => name)).toStrictEqual([
      'schedule',
      'workflow_dispatch',
    ]);
  });

  it('runs a dispatch under the Node.js versions it names', () => {
    const result = plan('v16.4.3', { TARGET: 'cloudflare', NODE: '24 26', SHARDS: '2' });

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain(
      `matrix=${JSON.stringify({ include: lanes(['cloudflare'], ['24', '26'], 2) })}\n`,
    );
    expect(result.summary).toContain('cloudflare under Node.js 24 26');
  });

  it.each(['opennext', 'vinext', 'next'])(
    'takes %s where a dispatch asks for it, and no night does',
    (name) => {
      const asked = plan('v16.4.3', { TARGET: name });
      const night = plan('', { EVENT: 'schedule', SCHEDULE: STABLE_SCHEDULE });

      expect(asked.status).toBe(0);
      expect(readFileSync(asked.output, 'utf8')).toContain(
        `matrix=${JSON.stringify({ include: lanes([name], ['24'], 1) })}\n`,
      );
      expect(readFileSync(night.output, 'utf8')).not.toContain(`"target":"${name}"`);
    },
  );

  it('runs everything a comparison is of in one run, where a dispatch asks for it', () => {
    const result = plan('v16.4.3', { TARGET: 'compare', SHARDS: '64' });
    const targets = ['cloudflare', 'opennext', 'vinext', 'next'];

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain(
      `matrix=${JSON.stringify({ include: lanes(targets, ['24'], 64) })}\n`,
    );
    expect(result.summary).toContain('cloudflare opennext vinext next under Node.js 24');
  });

  it.each(['22', '26 24', '24\nmatrix={}', 'latest'])(
    'refuses a Node.js the lanes do not have: %j',
    (node) => {
      const result = plan('v16.4.3', { NODE: node });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('node must be 24, 26 or both');
      expect(existsSync(result.output)).toBe(false);
    },
  );

  it('refuses Node.js 26 for a host, which builds and serves on its own runtime', () => {
    const result = plan('v16.4.3', { TARGET: 'host', NODE: '26', PROJECT_IDS: 'project-1' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('node must be 24 there');
  });

  function canaryPlan(reply: NetworkReply = {}) {
    return plan('', { EVENT: 'schedule', SCHEDULE: CANARY_SCHEDULE }, reply);
  }

  it('keeps the stable nightly release without querying npm or GitHub', () => {
    const result = plan('', { EVENT: 'schedule', SCHEDULE: STABLE_SCHEDULE });

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain(
      `nextjs=${workflowSetting('NIGHTLY_NEXTJS_REF')}\n`,
    );
    expect(result.commands).toStrictEqual([]);
  });

  it('resolves the published Canary once and pins every shard to its exact release tag', () => {
    const result = canaryPlan();

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain(`nextjs=${CANARY_COMMIT}\n`);
    expect(result.summary).toContain(`Next.js canary: ${CANARY_TAG} (${CANARY_COMMIT})`);
    expect(result.commands.map(({ command }) => command)).toStrictEqual(['curl', 'git']);
    expect(result.commands[0]?.args).toContain(
      'https://registry.npmjs.org/-/package/next/dist-tags',
    );
    expect(result.commands[1]?.args).toStrictEqual([
      'ls-remote',
      '--exit-code',
      'https://github.com/vercel/next.js.git',
      `refs/tags/${CANARY_TAG}`,
      `refs/tags/${CANARY_TAG}^{}`,
    ]);
  });

  it('pins an annotated Canary tag to its peeled commit instead of its tag object', () => {
    const tagObject = 'b'.repeat(40);
    const result = canaryPlan({
      refs: `${CANARY_COMMIT}\trefs/tags/${CANARY_TAG}^{}\n${tagObject}\trefs/tags/${CANARY_TAG}\n`,
    });

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain(`nextjs=${CANARY_COMMIT}\n`);
    expect(result.summary).toContain(`Next.js canary: ${CANARY_TAG} (${CANARY_COMMIT})`);
    expect(result.summary).not.toContain(tagObject);
  });

  it('rejects an unrecognized scheduled event instead of silently running the stable release', () => {
    const result = plan('', { EVENT: 'schedule', SCHEDULE: '23 20 * * *' });

    expect(result.status).not.toBe(0);
    expect(existsSync(result.output)).toBe(false);
    expect(result.commands).toStrictEqual([]);
  });

  it.each([
    undefined,
    null,
    25,
    [CANARY_VERSION],
    '',
    'canary',
    '16.5.0',
    '16.5.0-rc.25',
    '16.5.0-canary.*',
    `${CANARY_VERSION}\n`,
    `${CANARY_VERSION}\nmatrix={}`,
    `${CANARY_VERSION}\rtotal=1`,
  ])('rejects an invalid registry Canary before looking up its tag: %j', (canary) => {
    const result = canaryPlan({ registry: JSON.stringify({ canary }) });

    expect(result.status).not.toBe(0);
    expect(existsSync(result.output)).toBe(false);
    expect(result.commands.map(({ command }) => command)).toStrictEqual(['curl']);
  });

  it.each([
    { failure: 'HTTP failure', reply: { curlStatus: 22 } },
    { failure: 'invalid JSON', reply: { registry: '{' } },
  ])('fails planning without outputs on $failure', ({ reply }) => {
    const result = canaryPlan(reply);

    expect(result.status).not.toBe(0);
    expect(existsSync(result.output)).toBe(false);
    expect(result.commands.map(({ command }) => command)).toStrictEqual(['curl']);
  });

  it.each([
    { failure: 'tag lookup failure', reply: { gitStatus: 2 } },
    { failure: 'missing tag', reply: { refs: '' } },
    { failure: 'unrelated tag', reply: { refs: `${CANARY_COMMIT}\trefs/tags/v16.5.0\n` } },
    { failure: 'malformed commit', reply: { refs: `invalid\trefs/tags/${CANARY_TAG}\n` } },
    {
      failure: 'uppercase commit',
      reply: { refs: `${'A'.repeat(40)}\trefs/tags/${CANARY_TAG}\n` },
    },
  ])('fails planning without outputs on $failure', ({ reply }) => {
    const result = canaryPlan(reply);

    expect(result.status).not.toBe(0);
    expect(existsSync(result.output)).toBe(false);
    expect(result.commands.map(({ command }) => command)).toStrictEqual(['curl', 'git']);
  });

  it.each([
    { listed: 'five projects', ids: projects(5), total: 6, parallel: 1 },
    { listed: 'sixteen projects', ids: projects(16), total: 16, parallel: 16 },
    {
      listed: 'an id repeated eighth',
      ids: [...projects(7), 'project-1', 'project-8'],
      total: 7,
      parallel: 7,
    },
  ])(
    'cuts a host’s whole manifest into a shard a project when no shards are asked for: $listed',
    ({ ids, total, parallel }) => {
      const result = plan('v16.4.3', {
        TARGET: 'host',
        SHARDS: '',
        PROJECT_IDS: ids.join(' '),
        PROJECT_ID: '',
        HOST_SHARDS: String(hostShards()),
      });

      expect(result.status).toBe(0);
      expect(readFileSync(result.output, 'utf8')).toContain(
        `total=${String(total)}\nparallel=${String(parallel)}\nconcurrency=1\n`,
      );
    },
  );

  it('cuts a host’s whole manifest into no more shards than the workflow’s HOST_SHARDS', () => {
    const most = hostShards();
    const result = plan('v16.4.3', {
      TARGET: 'host',
      SHARDS: '',
      PROJECT_IDS: projects(most + 8).join(' '),
      PROJECT_ID: '',
      HOST_SHARDS: String(most),
    });

    expect(result.status).toBe(0);
    expect(readFileSync(result.output, 'utf8')).toContain(
      `total=${String(most)}\nparallel=${String(most)}\nconcurrency=1\n`,
    );
  });

  /** What the deploy hook tells a build for `target` in the variable `name`, handed `limit`. */
  function told(name: string, target: string, limit: string): string {
    const hook = readFileSync(
      path.join(repository, 'tools/deploy-tests/scripts/e2e-deploy.sh'),
      'utf8',
    );
    const start = hook.indexOf('case "$target" in\n  host)\n');
    const end = hook.indexOf('\nesac\n', start);
    if (start === -1 || end === -1) {
      throw new Error('the deploy hook tells a build nothing by target');
    }
    const result = spawnSync(
      'bash',
      ['-c', `set -euo pipefail\n${hook.slice(start, end)}\nesac\nprintf '%s' "\${${name}-unset}"`],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env['PATH'],
          target,
          cache: 'hosted',
          adapter_dir: repository,
          ADAPTER_TEST_FUNCTION_LIMIT_BYTES: limit,
        },
      },
    );
    if (result.status !== 0 || result.stderr !== '') {
      throw new Error(`the deploy hook failed for ${target}: ${result.stderr}`);
    }
    return result.stdout;
  }

  it('tells a host’s builds the most the host takes a Worker at, and the runner’s nothing', () => {
    const limit = workflowSetting('HOST_FUNCTION_LIMIT_BYTES');
    const workflow = deployTestsWorkflow();
    const suite = workflow.slice(workflow.indexOf('      - name: Run the suite\n'));
    const step = suite.slice(0, suite.indexOf('\n      - name: ', 1));

    // 60 MiB: the host refused a Worker of 62.4 MiB, which the platform's 64 MiB let a build make.
    expect(Number(limit)).toBe(60 * 1024 * 1024);
    expect(step).toMatch(
      /^ {10}ADAPTER_TEST_FUNCTION_LIMIT_BYTES: \$\{\{ matrix\.target == 'host' && env\.HOST_FUNCTION_LIMIT_BYTES \|\| '' \}\}$/mu,
    );
    expect(told('UPWIND_FUNCTION_LIMIT_BYTES', 'host', limit)).toBe(limit);
    expect(told('UPWIND_FUNCTION_LIMIT_BYTES', 'host', '')).toBe('unset');
  });

  it('has a build for Cloudflare’s runtime split as `upwind deploy` does, over the limit a run names', () => {
    const variables = [
      'UPWIND_BUILD_SPLIT_ROUTING',
      'UPWIND_BUILD_SPLIT_BY_SIZE',
      'UPWIND_FUNCTION_LIMIT_BYTES',
    ];
    const all = (target: string, limit: string): string[] =>
      variables.map((name) => told(name, target, limit));

    expect(all('cloudflare', '')).toStrictEqual(['1', '1', 'unset']);
    expect(all('cloudflare', '4194304')).toStrictEqual(['1', '1', '4194304']);
    expect(all('account', '4194304')).toStrictEqual(['1', '1', '4194304']);
    // A host says itself how its builds are split, and a native build has no Function to hold.
    expect(all('host', '4194304')).toStrictEqual(['unset', 'unset', '4194304']);
    expect(all('node', '4194304')).toStrictEqual(['unset', 'unset', 'unset']);
  });

  it('pins every downstream release checkout to the verification output', () => {
    const workflow = readFileSync(path.join(repository, '.github/workflows/publish.yaml'), 'utf8');

    expect(workflow).not.toMatch(/ref: \$\{\{ inputs\.tag \}\}/u);
    expect(workflow.match(/ref: \$\{\{ needs\.verify\.outputs\.commit \}\}/gu)).toHaveLength(4);
    expect(workflow).toContain('needs: [verify, build]');
    expect(workflow).toContain('needs: [verify, publish]');
    expect(workflow).toContain('needs: [verify, provenance]');
  });

  /** One job of `publish.yaml`, as written: from its name to the next job's. */
  function releaseJob(name: string): string {
    const workflow = readFileSync(path.join(repository, '.github/workflows/publish.yaml'), 'utf8');
    const start = workflow.indexOf(`\n  ${name}:\n`);
    if (start === -1) throw new Error(`publish.yaml has no ${name} job`);
    const rest = workflow.slice(start + 1);
    const next = /\n {2}[a-z-]+:\n/u.exec(rest.slice(1));
    return next === null ? rest : rest.slice(0, next.index + 1);
  }

  /** Lines of a job that would install, restore or run anything of the repository's. */
  const RUNS_THE_REPOSITORY = [
    '- uses: pnpm/',
    '- uses: actions/cache',
    '- run: pnpm',
    'pnpm ',
    '- run: npm ci',
    '- run: npm install',
    'npm ci',
    'npm install',
    'npx ',
    'cache:',
    'registry-url:',
  ];

  it('publishes from a job that installs and runs nothing of the repository', () => {
    const publish = releaseJob('publish');
    const workflow = readFileSync(path.join(repository, '.github/workflows/publish.yaml'), 'utf8');
    const running = publish
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => RUNS_THE_REPOSITORY.some((start) => line.startsWith(start)));

    expect(workflow.match(/id-token: write/gu)).toHaveLength(1);
    expect(publish).toContain('id-token: write');
    expect(publish).toContain('environment: release');
    expect(running).toStrictEqual([]);
    expect(publish).toContain('sha256sum --check --strict SHA256SUMS');
    expect(publish).toMatch(/npm publish "\$\{dir\}\/\$\{file\}" "\$@"/u);
  });

  it('installs, checks and packs what is published where nothing can publish it', () => {
    const build = releaseJob('build');
    const lines = build.split('\n').map((line) => line.trim());

    expect(lines.filter((line) => line.startsWith('id-token:'))).toStrictEqual([]);
    // What it packs is what is published, so no store a cache brought back goes into it.
    expect(
      lines.filter((line) => line.startsWith('cache:') || line.startsWith('- uses: actions/cache')),
    ).toStrictEqual([]);
    expect(lines).toContain('- run: pnpm install --frozen-lockfile');
    expect(lines).toContain('- run: pnpm test');
    expect(lines).toContain('name: tarballs');
  });
});
