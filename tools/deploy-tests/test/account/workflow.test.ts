import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * What keeps the token of `deploy-tests-account.yaml` where it is, held in the workflow's own text:
 * each of these is one line somebody could add without anything else failing.
 */

const file = path.resolve(
  import.meta.dirname,
  '../../../../.github/workflows/deploy-tests-account.yaml',
);
/** Without its comments, which name what a step does not do. */
const text = readFileSync(file, 'utf8').replaceAll(/^ *#.*\n/gmu, '');
const jobs = new Map(
  text
    .slice(text.indexOf('\njobs:\n') + '\njobs:\n'.length)
    .split(/^(?= {2}\w+:$)/mu)
    .map((body) => [/^ {2}(\w+):$/mu.exec(body)?.[1] ?? '', body]),
);
const HOLDS_THE_TOKEN = ['sweep', 'preflight', 'suite', 'cleanup'];

function job(name: string): string {
  return jobs.get(name) ?? '';
}

function steps(name: string): string[] {
  return job(name)
    .split(/^(?= {6}- )/mu)
    .slice(1);
}

describe('the workflow that deploys to an account', () => {
  it('is dispatched by hand, and by nothing else', () => {
    const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));

    expect(triggers.match(/^ {2}\w+:/gmu)).toStrictEqual(['  workflow_dispatch:']);
    expect(text).toMatch(/^permissions: \{\}$/mu);
    expect(job('plan')).toMatch(/REF: \$\{\{ github\.ref \}\}/u);
  });

  it('reads the token only in jobs under the environment that is for `main`', () => {
    const reading = [...jobs].filter(([, body]) => body.includes('secrets.')).map(([name]) => name);

    expect(reading).toStrictEqual(HOLDS_THE_TOKEN);

    for (const name of HOLDS_THE_TOKEN) {
      expect(job(name)).toContain('name: cloudflare-suite\n');
    }
  });

  it('gives it to one step of each, and to the relay alone beside the suite', () => {
    for (const name of HOLDS_THE_TOKEN) {
      const given = steps(name).filter((step) => step.includes('secrets.'));

      expect(given).toHaveLength(1);
      expect(given[0]).toContain(
        name === 'suite' ? '"$ACCOUNT_JOB" relay)' : `src/account/job.ts ${name}`,
      );
    }
  });

  it('installs nothing in a job that holds it, but as the user of the suite', () => {
    for (const name of ['sweep', 'preflight', 'cleanup']) {
      expect(job(name)).not.toMatch(/\b(?:corepack|npm|npx|pnpm)\b/u);
    }
    const outside = steps('suite').filter((step) => /\b(?:npm|npx|pnpm|playwright)\b/u.test(step));

    expect(outside.map((step) => step.trim().split('\n', 1)[0])).toStrictEqual([
      '- run: npm install --global corepack@0.36.0 && corepack enable',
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
