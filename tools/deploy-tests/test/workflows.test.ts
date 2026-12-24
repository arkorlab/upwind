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

/** The script of a step, as its shell reads it. */
function scriptOf(step: string): string {
  const [, script = ''] = step.split('        run: |\n', 2);
  return script.replaceAll(/^ {10}/gmu, '');
}

describe('every workflow', () => {
  /** A group that a pull request's runs share, and each other run has to itself. */
  const APART =
    /^ {2}group: [a-z-]+-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.run_id \}\}$/mu;

  it('ends each run that a push to `main`, a schedule or a tag started', () => {
    const started = [...workflows].filter(([, text]) =>
      /^ {2}(?:push|schedule|workflow_run):/mu.test(under('on', text)),
    );
    const dropping = started.filter(([, text]) => {
      const rule = under('concurrency', text);
      // Beside the run under way, a group holds one that waits unless it is told to hold them all.
      const waits =
        /^ {2}cancel-in-progress: false$/mu.test(rule) && /^ {2}queue: max$/mu.test(rule);
      return !waits && !APART.test(rule);
    });

    expect(started.length).toBeGreaterThan(5);
    expect(dropping.map(([file]) => file)).toStrictEqual([]);
  });
});

describe('the deployment to a Cloudflare account', () => {
  const jobs = jobsOf('deploy-cloudflare.yaml');

  /** The first job's question, where the environment has the secrets it is told of. */
  function ask(token: boolean, account: boolean) {
    const [step = ''] = stepsOf(jobs.get('credentials') ?? '');
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- Bash runs only the workflow's own script, on two flags.
    return spawnSync('bash', ['-c', scriptOf(step)], {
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
    const given = [...jobs].flatMap(([name, job]) => {
      return stepsOf(job)
        .filter((step) => /\$\{\{ secrets\.\w+ \}\}/u.test(step))
        .map((step) => `${name}: ${step.trim().split(' --', 1)[0] ?? ''}`);
    });

    expect(jobs.get('build')).toMatch(/^ {4}needs: credentials$/mu);
    expect(jobs.get('deploy')).toMatch(/^ {4}needs: build$/mu);
    expect(given).toStrictEqual(['deploy: - run: pnpm check:deploy-cloudflare run']);
  });
});
