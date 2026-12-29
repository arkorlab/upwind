import { describe, expect, it } from 'vitest';

import dispatcher from '../src/dispatcher.ts';
import { DISPATCH_ORIGIN_BINDING } from '../src/protocol.ts';

interface Seen {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** The dispatcher's bindings for two deployments, each noting what it is handed. */
function bound(): { readonly env: Record<string, unknown>; readonly seen: Map<string, Seen> } {
  const seen = new Map<string, Seen>();
  const workflow = (name: string) => {
    return {
      fetch: async (request: Request): Promise<Response> => {
        seen.set(name, {
          url: request.url,
          method: request.method,
          headers: Object.fromEntries(request.headers),
          body: await request.text(),
        });
        return Response.json({ timeoutSeconds: 5 }, { headers: { 'x-from': name } });
      },
    };
  };
  return {
    env: {
      dpl_a: workflow('A'),
      dpl_b: workflow('B'),
      [DISPATCH_ORIGIN_BINDING]: 'https://site.example/',
    },
    seen,
  };
}

function delivery(headers: Record<string, string>): Request {
  return new Request('https://workflow.invalid/', { method: 'POST', headers, body: '{"runId":1}' });
}

describe('the dispatcher', () => {
  it('hands a delivery to its deployment’s Function as it came, at the site’s address', async () => {
    const { env, seen } = bound();
    const response = await dispatcher.fetch(
      delivery({ 'x-workflow-deployment': 'dpl_b', 'x-workflow-message-id': 'msg_1' }),
      env,
    );

    expect([...seen.keys()]).toStrictEqual(['B']);
    expect(seen.get('B')).toMatchObject({
      url: 'https://site.example/',
      method: 'POST',
      headers: { 'x-workflow-message-id': 'msg_1' },
      body: '{"runId":1}',
    });
    expect(response.headers.get('x-from')).toBe('B');
    await expect(response.json()).resolves.toStrictEqual({ timeoutSeconds: 5 });
  });

  it.each([
    { 'x-workflow-deployment': 'dpl_c' },
    { 'x-workflow-deployment': 'toString' },
    { 'x-workflow-deployment': DISPATCH_ORIGIN_BINDING },
    {},
  ])('says it has no Function for %o, and asks none', async (headers) => {
    const { env, seen } = bound();
    const response = await dispatcher.fetch(delivery(headers), env);

    expect(response.status).toBe(410);
    expect(response.headers.get('x-workflow-dispatch-missing')).toBe('1');
    expect(seen.size).toBe(0);
  });
});
