import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { askedByAction } from './action-request.ts';

/**
 * Each environment a Function runs in gives Next.js a `fetch` to wrap that keeps the redirects of a
 * Server Action on the application's origin (`action-redirects.ts`): in workerd, in the Node.js
 * server, and in a container.
 */

// What a container is told of its deployment as it starts, which none of this reads.
vi.mock(import('../src/node-bindings.ts'), () => ({ nodeFunctionEnv: () => ({}) }));
// Both bind what only workerd has.
vi.mock(import('../src/resources.ts'), () => ({ installResources: vi.fn() }));
vi.mock(import('../src/node-resources.ts'), () => ({ installResources: vi.fn() }));

describe('the fetch an environment gives Next.js', () => {
  const beneath = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('__ARKOR_WORKFLOW_SDK__', false);
    beneath.mockReset();
    beneath.mockResolvedValue(
      new Response(null, { status: 307, headers: { location: 'https://idp.test/' } }),
    );
    vi.stubGlobal('fetch', beneath);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    { name: 'workerd', load: () => import('../src/environment.ts') },
    { name: 'the Node.js server', load: () => import('../src/native/environment.ts') },
    { name: 'a container', load: () => import('../src/node-environment.ts') },
  ])('follows no redirect of an action to another origin, in $name', async ({ load }) => {
    await load();
    const response = await fetch('https://app.test/sign-in', askedByAction({ method: 'GET' }));

    expect(response.status).toBe(307);
    expect(beneath.mock.calls.map(([input, init]) => [input, init?.redirect])).toStrictEqual([
      ['https://app.test/sign-in', 'manual'],
    ]);
  });
});
