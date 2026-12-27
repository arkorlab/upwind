import type { AdapterOutput } from 'next';
import { describe, expect, it, vi } from 'vitest';

import { warnOfNoWorld, type WorkflowBuild } from '../src/workflow-function.ts';
import { flowRouteOf } from '../src/workflow.ts';

function route(pathname: string): AdapterOutput['APP_ROUTE'] {
  return { type: 'APP_ROUTE', id: pathname, pathname, runtime: 'nodejs' } as never;
}

describe('the flow route of the Workflow SDK', () => {
  it.each([
    '/.well-known/workflow/v1/flow',
    '/v2/.well-known/workflow/v1/flow',
    '/dashboard/.well-known/workflow/v1/flow',
    '/v2/dashboard/.well-known/workflow/v1/flow',
  ])('is found at %s, under a base path and a prefix of its own', (pathname) => {
    const others = [
      route('/api/start'),
      route('/dashboard/.well-known/workflow/v1/webhook/[token]'),
      route(`${pathname}/more`),
    ];

    expect(flowRouteOf([...others, route(pathname)], '')?.pathname).toBe(pathname);
    expect(flowRouteOf(others, '')).toBeUndefined();
  });
});

describe('a build whose host may have named no World', () => {
  const build: WorkflowBuild = {
    flow: route('/.well-known/workflow/v1/flow'),
    sdk: '5.13.2',
    outputs: {} as never,
    hosts: [],
  };

  // The option is the one way to name a World: the SDK's own `setWorld()` comes with its engines,
  // which no application Function is built with.
  it('is told of the option that names one, and of nothing it cannot do', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    warnOfNoWorld(build, undefined);
    const [[said] = []] = warn.mock.calls;
    warn.mockClear();
    warnOfNoWorld(build, '/host/world.mjs');
    warnOfNoWorld({ ...build, flow: undefined }, undefined);

    expect(warn).not.toHaveBeenCalled();
    expect(said).toContain('(5.13.2), and the host named no World for it (`workflowWorldModule`)');
    expect(said).not.toContain('setWorld');

    warn.mockRestore();
  });
});
