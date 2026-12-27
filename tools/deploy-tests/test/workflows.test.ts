import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * What holds in every workflow of this repository, read in their own text: each is a line somebody
 * could leave out, or put in, without anything else failing.
 */

const DIRECTORY = path.resolve(import.meta.dirname, '../../../.github/workflows');
/** Without their comments, which name what a workflow does not do. */
const workflows = new Map(
  readdirSync(DIRECTORY)
    .filter((file) => file.endsWith('.yaml'))
    .map((file) => {
      const text = readFileSync(path.join(DIRECTORY, file), 'utf8');
      return [file, text.replaceAll(/^ *#.*\n/gmu, '')];
    }),
);

/** What a workflow says under one of the keys at its left edge. */
function under(key: string, text: string): string {
  const [, rest = ''] = text.split(`\n${key}:`, 2);
  return rest.split(/^\S/mu, 1)[0] ?? '';
}

/** Each job of a workflow, by its key. */
function jobsOf(file: string): ReadonlyMap<string, string> {
  const jobs = under('jobs', workflows.get(file) ?? '').split(/^(?= {2}[\w-]+:$)/mu);
  return new Map(jobs.slice(1).map((job) => [job.slice(2, job.indexOf(':')), job]));
}

function stepsOf(job: string): string[] {
  return job.split(/^(?= {6}- )/mu).slice(1);
}

/** What a step runs, as its workflow writes it. */
function runOf(step: string): string {
  const [, rest = ''] = step.split(/^(?: {6}- | {8})run: /mu, 2);
  return rest.split(/^ {8}\S/mu, 1)[0] ?? '';
}

/** Each job of every workflow. */
const jobs = [...workflows.keys()].flatMap((file) =>
  [...jobsOf(file)].map(([name, text]) => ({ name: `${file}: ${name}`, text })),
);

describe('every workflow', () => {
  /** What lets a run under way be cancelled by a push to its own pull request, or by nothing. */
  const TO_ITS_END =
    /^ {2}cancel-in-progress: (?:false|\$\{\{ github\.event_name == 'pull_request' \}\})$/mu;

  it('ends each run that a push to `main`, a schedule or a tag started', () => {
    const started = [...workflows].filter(([, text]) =>
      /^ {2}(?:push|schedule|workflow_run):/mu.test(under('on', text)),
    );
    const cancelled = started.filter(([, text]) => !TO_ITS_END.test(under('concurrency', text)));

    expect(started.length).toBeGreaterThan(5);
    expect(cancelled.map(([file]) => file)).toStrictEqual([]);
  });

  /**
   * Beside the run under way a group holds one that waits, the newest, unless it is told to hold them
   * all. The newest commit of `main` holds what the ones before it brought; a deployment, a benchmark
   * or a release that was asked for by itself is in no other run.
   */
  it('drops no run that was asked for by itself while it waits', () => {
    const waiting = [...workflows].filter(([, text]) =>
      /^ {2}queue: max$/mu.test(under('concurrency', text)),
    );

    expect(waiting.map(([file]) => file)).toStrictEqual([
      'benchmark-publish.yaml',
      'benchmark.yaml',
      'deploy-tests-account.yaml',
      'deploy-tests.yaml',
      'release.yaml',
    ]);
    // Started by a release, the checks share no group with a merge, whose run would take their place.
    expect(under('concurrency', workflows.get('ci.yaml') ?? '')).toMatch(
      /^ {2}group: ci-\$\{\{ inputs\.revision && github\.run_id \|\| github\.ref \}\}$/mu,
    );
  });

  it('starts from a token that reads at most, and lets write only the jobs that have to', () => {
    const more = [...workflows].filter(
      ([, text]) => !['contents: read', '{}'].includes(under('permissions', text).trim()),
    );
    const writing = jobs.filter(({ text }) => /^ {6}[a-z-]+: write$/mu.test(text));

    expect(more.map(([file]) => file)).toStrictEqual([]);
    expect(writing.map(({ name }) => name)).toStrictEqual([
      'benchmark-publish.yaml: publish',
      'publish.yaml: unreleased',
      'publish.yaml: publish',
      'publish.yaml: draft',
      // For the three before it, which are given no more than the job that calls them.
      'release.yaml: release',
    ]);
  });

  // It runs what it is told to check out, with the caches a run of its caller may write.
  it('is told which commit to check by the release alone, of those that call `ci.yaml`', () => {
    const calling = jobs.filter(({ text }) => text.includes('uses: ./.github/workflows/ci.yaml'));

    expect(calling.map(({ name }) => name)).toStrictEqual(['publish.yaml: checks']);
  });

  it('leaves its token in a checkout only for a job that pushes', () => {
    const keeping = jobs.filter(({ text }) => {
      const checkouts = stepsOf(text).filter((step) => step.includes('uses: actions/checkout@'));
      return checkouts.some((step) => !step.includes('persist-credentials: false'));
    });

    expect(keeping.map(({ name }) => name)).toStrictEqual(['benchmark-publish.yaml: publish']);
    expect(keeping.every(({ text }) => text.includes(' push origin HEAD:'))).toBe(true);
  });

  it('hands a script what it is to know in its environment, and never as part of its text', () => {
    const running = jobs.filter(({ text }) => stepsOf(text).some((step) => runOf(step) !== ''));
    const written = running.filter(({ text }) => {
      const scripts = stepsOf(text).map((step) => runOf(step));
      return scripts.some((script) => script.includes('${{'));
    });

    expect(running.length).toBeGreaterThan(30);
    expect(written.map(({ name }) => name)).toStrictEqual([]);
  });
});

describe('the deployment to a Cloudflare account', () => {
  const deployment = jobsOf('deploy-cloudflare.yaml');

  /** The first job's question, where the environment has the secrets it is told of. */
  function ask(token: boolean, account: boolean) {
    const [step = ''] = stepsOf(deployment.get('credentials') ?? '');
    const script = runOf(step)
      .replace('|\n', '')
      .replaceAll(/^ {10}/gmu, '');
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- Bash runs only the workflow's own script, on two flags.
    return spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'],
        CLOUDFLARE_API_TOKEN: String(token),
        CLOUDFLARE_ACCOUNT_ID: String(account),
      },
    });
  }

  it.each([
    [false, false, 'CLOUDFLARE_API_TOKEN and no CLOUDFLARE_ACCOUNT_ID'],
    [false, true, 'CLOUDFLARE_API_TOKEN'],
    [true, false, 'CLOUDFLARE_ACCOUNT_ID'],
  ])(
    'fails and says what is missing where the token is set: %j, and the id: %j',
    (token, account, missing) => {
      const asked = ask(token, account);

      expect(asked.status).toBe(1);
      // One line, of a title that holds neither of the characters a command's parameters end at.
      expect(asked.stdout).toMatch(/^::error title=[^,:]+::Nothing was deployed, .+\n$/u);
      expect(asked.stdout).toContain(`the cloudflare-e2e environment holds no ${missing}. `);
    },
  );

  it('goes on where both are set, and says nothing', () => {
    expect(ask(true, true)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('asks before it builds, and gives the credentials to the one step that deploys', () => {
    const given = [...deployment].flatMap(([name, job]) => {
      return stepsOf(job)
        .filter((step) => /\$\{\{ secrets\.\w+ \}\}/u.test(step))
        .map((step) => `${name}: ${step.trim().split(' --', 1)[0] ?? ''}`);
    });

    expect(deployment.get('build')).toMatch(/^ {4}needs: credentials$/mu);
    expect(deployment.get('deploy')).toMatch(/^ {4}needs: build$/mu);
    expect(given).toStrictEqual(['deploy: - run: pnpm check:deploy-cloudflare run']);
  });
});
