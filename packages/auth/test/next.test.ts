import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toNextHandler } from '../src/next.ts';

/** A route a project wrote itself, which says where it is and has the checks of upwind's own. */

const basePath = '/docs/api/auth';
const request = new Request(`http://localhost${basePath}/get-session`);

describe('a hand-written auth route', () => {
  const handler = vi.fn<(asked: Request) => Promise<Response>>();
  const auth = { options: { basePath }, handler };

  beforeEach(() => {
    handler.mockResolvedValue(new Response('handled'));
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);
    vi.stubEnv('BETTER_AUTH_SECRETS', undefined);
    vi.stubEnv('AUTH_SECRET', undefined);
  });

  afterEach(() => {
    handler.mockReset();
    vi.unstubAllEnvs();
  });

  it('serves only the path that the config says too', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const { GET: generated } = toNextHandler({ auth });
    const { GET: mismatched } = toNextHandler({ auth }, { basePath: '/api/auth' });

    expect((await generated(request)).status).toBe(404);
    expect((await mismatched(request)).status).toBe(404);
    expect(handler).not.toHaveBeenCalled();

    const { GET: get, POST: post } = toNextHandler({ default: auth }, { basePath });
    const replies = await Promise.all([
      get(request),
      post(new Request(request.url, { method: 'POST' })),
    ]);

    expect(replies.map((reply) => reply.status)).toStrictEqual([200, 200]);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('says what to set in a production run without a key, and answers once there is one', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { GET: get } = toNextHandler({ auth }, { basePath });
    const refusal = await get(request);

    expect(refusal.status).toBe(500);
    await expect(refusal.text()).resolves.toContain('Set AUTH_SECRET');
    expect(handler).not.toHaveBeenCalled();

    vi.stubEnv('AUTH_SECRET', 'configured-key');

    expect((await get(request)).status).toBe(200);
  });
});
