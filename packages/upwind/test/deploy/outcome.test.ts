import { afterEach, describe, expect, it, vi } from 'vitest';

import { outcomeOf, report, UNCONFIRMED_EXIT } from '../../src/deploy/outcome.ts';

/** What a switched deployment that did not answer in time is told to do next, by who switched it. */

const ORIGIN = new URL('https://shop-edge.example.workers.dev/');

function reported(context: Parameters<typeof report>[3]): { code: number; said: string } {
  const said: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((text: string) => {
    said.push(text);
  });
  const code = report({ kind: 'unconfirmed' }, 'dpl_x', ORIGIN, context);
  return { code, said: said.join('\n') };
}

describe('an unconfirmed switch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names the command a deploy confirms it with, and exits as unconfirmed', () => {
    const deploy = reported({ confirmWith: '`upwind deploy --prebuilt`' });

    expect(deploy.code).toBe(UNCONFIRMED_EXIT);
    expect(deploy.said).toContain(
      '`upwind deploy --prebuilt` confirms it without deploying it again',
    );
  });

  it('names no deploy after a rollback, which would put the bundle on this machine back', () => {
    const rollback = reported({});

    expect(rollback.code).toBe(UNCONFIRMED_EXIT);
    expect(rollback.said).not.toMatch(/upwind deploy[ `]/u);
    expect(rollback.said).toContain('`upwind deployments` says what the edge serves');
  });

  it('does not say the edge’s reach was left as it was: a switch narrows it', () => {
    expect(reported({}).said).not.toMatch(/reach/u);
  });
});

describe('a deployment live and failing its checks', () => {
  it('is a first deployment only where it was the project’s first', () => {
    const failing = { kind: 'failing', reasons: ['/ answered 500'] } as const;
    const input = { checks: [], previous: undefined };

    expect(outcomeOf(failing, 'dpl_x', ORIGIN, { ...input, first: true }).kind).toBe(
      'first-failing',
    );
    expect(outcomeOf(failing, 'dpl_x', ORIGIN, { ...input, first: false }).kind).toBe(
      'live-failing',
    );
  });
});
