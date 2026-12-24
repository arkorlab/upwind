import type { AdapterOutput } from 'next';
import { describe, expect, it } from 'vitest';

import { flowRouteOf } from '../src/workflow.ts';

/**
 * Which route of a build is the Workflow SDK's: the one its queue delivers to, which gets a Function
 * of its own. Missed, it would be a route of the application that any visitor can call.
 */

function route(pathname: string): AdapterOutput['APP_ROUTE'] {
  return { pathname, runtime: 'nodejs' } as unknown as AdapterOutput['APP_ROUTE'];
}

describe('the flow route of a build', () => {
  /** `withWorkflow` writes it under `basePath`, and under the route prefix a project gave it. */
  it.each([
    ['', '/.well-known/workflow/v1/flow'],
    ['/v2', '/v2/.well-known/workflow/v1/flow'],
    ['', '/dashboard/.well-known/workflow/v1/flow'],
    ['/v2', '/v2/dashboard/team-1/.well-known/workflow/v1/flow'],
    ['/v2', '/v2/v2/a.b_c~d/.well-known/workflow/v1/flow'],
  ])('is found with the basePath "%s" at %s', (basePath, pathname) => {
    const flow = route(pathname);
    const outputs = [route(`${basePath}/api/start`), flow, route(`${pathname}.rsc`)];

    expect(flowRouteOf(outputs, basePath)).toBe(flow);
  });

  it.each([
    ['', '/api/flow'],
    ['', '/.well-known/workflow/v1/webhook/[token]'],
    ['', '/dashboard.well-known/workflow/v1/flow'],
    // Not one the SDK writes: its prefix has no parameter, and a queue has no value for one.
    ['', '/[team]/.well-known/workflow/v1/flow'],
    ['/v2', '/.well-known/workflow/v1/flow'],
    ['/.well-known/workflow/v1', '/.well-known/workflow/v1/flow'],
  ])('is not, with the basePath "%s", %s', (basePath, pathname) => {
    expect(flowRouteOf([route(pathname)], basePath)).toBeUndefined();
  });

  it('is one: a second, left by a build under another prefix, fails the build', () => {
    const paths = ['/.well-known/workflow/v1/flow', '/old/.well-known/workflow/v1/flow'];
    const outputs = paths.map((pathname) => route(pathname));

    expect(() => {
      flowRouteOf(outputs, '');
    }).toThrow(
      `more than one flow route of the Workflow SDK, and a deployment runs workflows on one: ${paths.join(', ')}.`,
    );
  });
});
