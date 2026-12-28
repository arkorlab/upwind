import { channel } from 'node:diagnostics_channel';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { completeNextStartup } from '../../src/dev/next-startup.ts';

const warnings = channel('console.warn');
const boundary =
  '⚠ Warning: Next.js ignored bun.lock in /private because it is outside the current Git repository (/private/app).\n' +
  ' To use this directory, set `turbopack.root` in your Next.js config.\n';

describe('completeNextStartup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('explains an ignored root once without repeating local paths', async () => {
    const said = vi.spyOn(console, 'log').mockReturnValue();
    await completeNextStartup(
      () => Promise.resolve(),
      () => {
        warnings.publish([boundary]);
        warnings.publish([boundary]);
        return Promise.resolve();
      },
    );

    expect(said).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('turbopack.root'));
    expect(said).not.toHaveBeenCalledWith(expect.stringContaining('/private'));
  });

  it('leaves other warnings alone and stops listening even on failure', async () => {
    const said = vi.spyOn(console, 'log').mockReturnValue();
    const subscribed = warnings.hasSubscribers;
    const failure = new Error('cannot prepare');

    await expect(
      completeNextStartup(
        () => Promise.resolve(),
        () => {
          warnings.publish([
            'Warning: Next.js inferred your workspace root, but it may not be correct.',
          ]);
          warnings.publish(['turbopack.root should be absolute']);
          warnings.publish([new Error(boundary)]);
          return Promise.reject(failure);
        },
      ),
    ).rejects.toBe(failure);
    expect(warnings.hasSubscribers).toBe(subscribed);
    expect(said).not.toHaveBeenCalled();
  });
});
