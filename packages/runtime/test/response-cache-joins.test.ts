import ResponseCache1643 from 'next-16-4-3/dist/server/response-cache/index.js';
import ResponseCache from 'next/dist/server/response-cache/index.js';
import { describe, expect, it } from 'vitest';

import { type RequestContext, withRequestContext } from '../src/cache/context.ts';
import { joinedWithinRequests } from '../src/response-cache-joins.ts';

type Made = new (options: { minimalMode: boolean; route: string }) => {
  get: (
    key: string,
    render: () => Promise<unknown>,
    context: Record<string, unknown>,
  ) => Promise<{ readonly value: { readonly props: string } } | null>;
};

const KEY = '/page';
const ASKED = { isOnDemandRevalidate: false, isFallback: false, isRoutePPREnabled: true };

/** A request the runtime is answering, as far as the response cache can tell one from another. */
function request<T>(work: () => Promise<T>): Promise<T> {
  return withRequestContext({} as RequestContext, work);
}

/**
 * An entrypoint whose route module makes Next.js's response cache on its first render, as
 * `RouteModule.getResponseCache` does, and whose renders say which render of the module they were.
 */
function entrypoint(Cache: Made) {
  let renders = 0;
  let cache: InstanceType<Made> | undefined;
  const routeModule = {
    getResponseCache(): InstanceType<Made> {
      cache ??= new Cache({ minimalMode: true, route: KEY });
      return cache;
    },
  };
  const module = { routeModule };
  joinedWithinRequests(module);
  /** The render `gate` holds until it settles, answered with which render it was. */
  async function render(gate?: Promise<undefined>): Promise<string> {
    const entry = await module.routeModule.getResponseCache().get(
      KEY,
      async () => {
        renders += 1;
        const which = `render ${String(renders)}`;
        await gate;
        return { value: { kind: 'REDIRECT', props: which } };
      },
      ASKED,
    );
    return entry?.value.props ?? 'none';
  }
  return { render, renders: () => renders };
}

describe.each([
  ['installed', ResponseCache as unknown as Made],
  ['16.4.3', ResponseCache1643 as unknown as Made],
])('the response cache of Next.js (%s), its renders joined within a request', (_name, Cache) => {
  it('renders for each request, whatever another has in flight', async () => {
    const page = entrypoint(Cache);
    const held = Promise.withResolvers<undefined>();

    const first = request(() => page.render(held.promise));
    const second = await request(() => page.render());
    held.resolve(undefined);

    expect(second).toBe('render 2');
    await expect(first).resolves.toBe('render 1');
    expect(page.renders()).toBe(2);
  });

  it("joins a render in flight of the request's own", async () => {
    const page = entrypoint(Cache);
    const held = Promise.withResolvers<undefined>();

    const both = request(() => {
      const one = page.render(held.promise);
      const other = page.render();
      held.resolve(undefined);
      return Promise.all([one, other]);
    });

    await expect(both).resolves.toStrictEqual(['render 1', 'render 1']);
    expect(page.renders()).toBe(1);
  });

  it('renders again once the render the request had in flight has settled', async () => {
    const page = entrypoint(Cache);

    const one = await request(async () => [await page.render(), await page.render()]);

    expect(one).toStrictEqual(['render 1', 'render 2']);
  });
});
