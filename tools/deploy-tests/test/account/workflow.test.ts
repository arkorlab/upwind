import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * What keeps the token of the test account where it is, held in the text of the two workflows that are
 * given it: each of these is one line somebody could add without anything else failing.
 */

/** A workflow of this repository's, as its tests read it. */
class Workflow {
  /** Without its comments, which name what a step does not do. */
  readonly text: string;
  readonly jobs: ReadonlyMap<string, string>;

  constructor(name: string, more = '') {
    const file = path.resolve(import.meta.dirname, '../../../../.github/workflows', name);
    this.text = readFileSync(file, 'utf8').replaceAll(/^ *#.*\n/gmu, '') + more;
    this.jobs = new Map(
      this.text
        .slice(this.text.indexOf('\njobs:\n') + '\njobs:\n'.length)
        .split(/^(?= {2}\w+:$)/mu)
        .map((body) => [/^ {2}(\w+):$/mu.exec(body)?.[1] ?? '', body]),
    );
  }

  /** What starts it, by the lines that say so. */
  triggers(): string[] {
    const { text } = this;
    const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
    return triggers.match(/^ {2}\w+:.*$/gmu) ?? [];
  }

  job(name: string): string {
    return this.jobs.get(name) ?? '';
  }

  /** The steps of a job, the last without what the job says after it: an `env` there is every step's. */
  steps(name: string): string[] {
    return this.job(name)
      .split(/^(?= {6}- )/mu)
      .slice(1)
      .map((step) => step.replace(/^ {0,4}\S.*/msu, ''));
  }

  /** The jobs that read a secret. */
  holdTheToken(): string[] {
    return [...this.jobs].filter(([, body]) => body.includes('secrets.')).map(([name]) => name);
  }

  /** The steps of a job that are given one. */
  givenTheToken(name: string): string[] {
    return this.steps(name).filter((step) => step.includes('secrets.'));
  }

  /** The workflow without those steps: what a job or the whole of it is given, every step has. */
  besideThoseSteps(): string {
    let rest = this.text;
    for (const name of this.jobs.keys()) {
      for (const step of this.givenTheToken(name)) rest = rest.replace(step, '');
    }
    return rest;
  }
}

const suites = new Workflow('deploy-tests-account.yaml');
const { text } = suites;
const HOLDS_THE_TOKEN = ['sweep', 'preflight', 'suite', 'cleanup'];

function job(name: string): string {
  return suites.job(name);
}

function steps(name: string): string[] {
  return suites.steps(name);
}

describe('the workflow that deploys to an account', () => {
  it('is dispatched by hand, and by nothing else', () => {
    expect(suites.triggers()).toStrictEqual(['  workflow_dispatch:']);
    expect(text).toMatch(/^permissions: \{\}$/mu);
    expect(job('plan')).toMatch(/REF: \$\{\{ github\.ref \}\}/u);
  });

  it('reads the token only in jobs under the environment that is for `main`', () => {
    expect(suites.holdTheToken()).toStrictEqual(HOLDS_THE_TOKEN);

    for (const name of HOLDS_THE_TOKEN) {
      expect(job(name)).toContain('name: cloudflare-suite\n');
    }
  });

  it('gives it to one step of each, and to the relay alone beside the suite', () => {
    for (const name of HOLDS_THE_TOKEN) {
      const given = suites.givenTheToken(name);

      expect(given).toHaveLength(1);
      expect(given[0]).toContain(
        name === 'suite' ? '"$ACCOUNT_JOB" relay)' : `src/account/job.ts ${name}`,
      );
    }

    expect(suites.besideThoseSteps()).not.toMatch(/\bsecrets\b/u);
  });

  it('installs nothing in a job that holds it, but as the user of the suite', () => {
    for (const name of ['sweep', 'preflight', 'cleanup']) {
      expect(job(name)).not.toMatch(/\b(?:corepack|npm|npx|pnpm)\b/u);
    }
    const outside = steps('suite').filter((step) => /\b(?:npm|npx|pnpm|playwright)\b/u.test(step));

    expect(outside.map((step) => step.trim().split('\n', 1)[0])).toStrictEqual([
      '- run: npm install --global corepack@0.37.0 && corepack enable',
      "- name: Install Chromium, and the applications' pnpm",
    ]);
  });

  it('deletes what earlier runs left before it asks whether there is room', () => {
    expect(job('sweep')).toMatch(/^ {4}needs: plan$/mu);
    expect(job('preflight')).toMatch(/^ {4}needs: \[plan, sweep\]$/mu);
    expect(job('suite')).toMatch(/^ {4}needs: \[plan, preflight\]$/mu);
    // What `preflight` deployed is this run's too, where it failed before it deleted it.
    expect(job('cleanup')).toContain("always() && needs.sweep.result == 'success'");
  });

  it('checks what the user of the suite can reach before the suite runs', () => {
    const order = ['"$ACCOUNT_JOB" relay)', '"$ACCOUNT_JOB" probe', '"$SUITE" run', 'stop "$RUN'];
    const places = order.map((what) => job('suite').indexOf(what));

    expect(places).not.toContain(-1);
    expect(places).toStrictEqual(places.toSorted((a, b) => a - b));
  });

  it('puts nothing it was dispatched with into a script', () => {
    const scripts = text.split('\n').filter((line) => /^ +(?:run|if): .*\$\{\{ inputs/u.test(line));

    expect(scripts).toStrictEqual([]);
    expect(text.match(/\$\{\{ inputs\.\w+ \}\}/gu)).toHaveLength(7);
  });

  it('saves a blocked shard before failing it so re-running failed jobs repeats the measurement', () => {
    const suite = job('suite');
    const save = suite.indexOf('uses: actions/upload-artifact');
    const flag = suite.indexOf("if: steps.results.outputs.blocked != ''");

    expect(save).toBeGreaterThan(0);
    expect(flag).toBeGreaterThan(save);
    expect(suite.slice(flag)).toContain('exit 1');
    expect(job('report')).toContain('always()');
  });
});

describe('either workflow, where its last job is given a secret below its steps', () => {
  it.each(['deploy-tests-account.yaml', 'deploy-cloudflare.yaml'])(
    'has %s name it beside the steps that may have one',
    (name) => {
      const given = new Workflow(name, `    env:\n      TOKEN: \${{ secrets.TOKEN }}\n`);

      expect(given.besideThoseSteps()).toMatch(/\bsecrets\b/u);
    },
  );
});

describe('the workflow that takes `upwind deploy` through its steps on that account', () => {
  const check = new Workflow('deploy-cloudflare.yaml');

  it('runs on `main`, and never on a pull request', () => {
    expect(check.triggers()).toStrictEqual(['  push:', '  workflow_dispatch:']);
    expect(check.text).toContain('  push:\n    branches: [main]\n');
    expect(check.text).toMatch(/^permissions: \{\}$/mu);
    expect(check.job('build')).toContain("if: github.ref == 'refs/heads/main'\n");
  });

  it('gives the token to the one step that deploys, under the environment that is for `main`', () => {
    expect(check.holdTheToken()).toStrictEqual(['deploy']);
    expect(check.job('deploy')).toContain('name: cloudflare-suite\n');

    const given = check.givenTheToken('deploy');

    expect(given).toHaveLength(1);
    // The whole of its command, so that nothing is put after it.
    expect(given[0]).toMatch(
      /^ {6}- run: pnpm check:deploy-cloudflare run --dir "[\w$/-]+" --project "[\w${}-]+"\n {8}env:\n/u,
    );
    expect(check.besideThoseSteps()).not.toMatch(/\bsecrets\b/u);
  });

  it('builds nothing in the job that holds it, and runs no install script there', () => {
    // Every step before the one that is given it, whichever of its keys comes first: one that is
    // written in a way this does not read is there as nothing, and not left out.
    const others = check
      .steps('deploy')
      .map((step) => /^ {6}[ -] (?:run|uses): ([^\n@]*)/mu.exec(step)?.[1])
      .slice(0, -1);

    expect(others).toStrictEqual([
      'actions/checkout',
      'pnpm/action-setup',
      'actions/setup-node',
      'pnpm install --frozen-lockfile --ignore-scripts',
      'actions/download-artifact',
      // With npm's own `--ignore-scripts` (`installAll` in `check-deploy.ts`).
      'pnpm check:deploy-cloudflare install --dir "$RUNNER_TEMP/deploy-cloudflare"',
    ]);
  });
});
