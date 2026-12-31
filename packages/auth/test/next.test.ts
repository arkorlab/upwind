import { afterEach, describe, expect, it, vi } from 'vitest';

import { projectDatabase } from '../src/database.ts';
import { toNextHandler } from '../src/next.ts';

const basePath = '/docs/api/auth';
const request = new Request(`http://localhost${basePath}/get-session`);

function mount(database: unknown) {
  const runMigrations = vi.fn();
  const auth = {
    options: { basePath, database },
    $context: Promise.resolve({ runMigrations }),
    handler: vi.fn(() => Promise.resolve(new Response('handled'))),
  };
  return { auth, runMigrations };
}

describe('a hand-written auth route', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('serves only the matching mount and shares one local schema migration between methods', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const { auth, runMigrations } = mount(projectDatabase());

    const { GET: generated } = toNextHandler({ auth });
    const { GET: mismatched } = toNextHandler({ auth }, { basePath: '/api/auth' });

    expect((await generated(request)).status).toBe(404);
    expect((await mismatched(request)).status).toBe(404);
    expect(runMigrations).not.toHaveBeenCalled();
    expect(auth.handler).not.toHaveBeenCalled();

    const { GET: get, POST: post } = toNextHandler({ auth }, { basePath });
    const replies = await Promise.all([
      get(request),
      post(new Request(request.url, { method: 'POST' })),
    ]);

    expect(replies.map((reply) => reply.status)).toStrictEqual([200, 200]);
    expect(runMigrations).toHaveBeenCalledTimes(1);
    expect(runMigrations).toHaveBeenCalledBefore(auth.handler);
    expect(auth.handler).toHaveBeenCalledTimes(2);
  });

  it('leaves a project-configured database alone', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const { auth, runMigrations } = mount({});
    const { GET: get } = toNextHandler({ default: auth }, { basePath });

    expect((await get(request)).status).toBe(200);
    expect(runMigrations).not.toHaveBeenCalled();
  });

  it('identifies the custom path in production errors and never migrates', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);
    vi.stubEnv('BETTER_AUTH_SECRETS', undefined);
    vi.stubEnv('AUTH_SECRET', undefined);
    const { auth, runMigrations } = mount(projectDatabase());
    const { GET: get } = toNextHandler({ auth }, { basePath });

    const response = await get(request);

    expect(response.status).toBe(500);
    await expect(response.text()).resolves.toContain(basePath);
    expect(auth.handler).not.toHaveBeenCalled();

    vi.stubEnv('AUTH_SECRET', 'configured-key');

    expect((await get(request)).status).toBe(200);
    expect(runMigrations).not.toHaveBeenCalled();
  });
});
