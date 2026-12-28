import { afterEach, describe, expect, it, vi } from 'vitest';

import { reserveUpwindPrefix } from '../src/dev-prefix.ts';

const emptyRewrites = () => Promise.resolve([]);
const project = { rewrites: undefined, basePath: undefined, i18n: undefined };

describe('what the adapter reports about dev routing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('explains the reservation when the Upwind dev server is present', async () => {
    vi.stubEnv('UPWIND_DEV_ADDRESS', 'http://127.0.0.1:3010');
    const log = vi.spyOn(console, 'log').mockReturnValue();
    const rewrites = reserveUpwindPrefix(project);
    const rules = await rewrites?.();

    expect(rules).toHaveProperty('beforeFiles.0.source', '/__upwind');
    expect(rules).toHaveProperty('beforeFiles.0.destination', 'http://127.0.0.1:3010/__upwind');
    expect(log).toHaveBeenCalledWith(
      '  Next.js loaded Upwind. We handle /__upwind. Next.js still serves your pages and /_next.',
    );
  });

  it('stays silent for plain next dev, even with existing rewrites', () => {
    vi.stubEnv('UPWIND_DEV_ADDRESS', undefined);
    const log = vi.spyOn(console, 'log').mockReturnValue();

    expect(reserveUpwindPrefix({ ...project, rewrites: emptyRewrites })).toBe(emptyRewrites);
    expect(log).not.toHaveBeenCalled();
  });
});
