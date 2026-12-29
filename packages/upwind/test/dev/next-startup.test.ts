import { spawnSync } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { completeNextStartup, prepareForDev } from '../../src/dev/next-startup.ts';

const warnings = channel('console.warn');
const boundary =
  '⚠ Warning: Next.js ignored bun.lock in /private because it is outside the current Git repository (/private/app).\n' +
  ' To use this directory, set `turbopack.root` in your Next.js config.\n';

const duplicates =
  'Warning: Next.js inferred your workspace root, but it may not be correct.\n We detected multiple lockfiles and selected the directory of /private/app/yarn.lock as the root directory.\n To silence this warning, set `turbopack.root` in your Next.js config.';

describe('completeNextStartup', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('only uses the adapter choice of this dev server', async () => {
    const targets = channel('upwind:dev-target');
    const prepare = () => {
      targets.publish('node');
      return Promise.resolve();
    };

    await expect(prepareForDev('/app', prepare)).resolves.toBe('node');
    await expect(prepareForDev('/app', () => Promise.resolve())).resolves.toBeUndefined();
  });

  it('provides the app directory only during preparation, even when startup fails', async () => {
    vi.stubEnv('UPWIND_PROJECT_DIR', '/other');
    const prepare = () => {
      expect(process.env['UPWIND_PROJECT_DIR']).toBe('/repo/apps/web');

      return Promise.reject(new Error('startup failed'));
    };

    await expect(prepareForDev('/repo/apps/web', prepare)).rejects.toThrow('startup failed');
    expect(process.env['UPWIND_PROJECT_DIR']).toBe('/other');
  });

  it('explains an ignored root once without repeating local paths', async () => {
    const said = vi.spyOn(console, 'error').mockReturnValue();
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

  it('explains a guessed workspace only when the warning actually mentions Turbopack', async () => {
    const said = vi.spyOn(console, 'error').mockReturnValue();
    await completeNextStartup(
      () => Promise.resolve(),
      () => {
        warnings.publish([duplicates.replace('turbopack.root', 'outputFileTracingRoot')]);
        warnings.publish([duplicates]);
        return Promise.resolve();
      },
    );

    expect(said).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('picked the right workspace'),
    );
    expect(said).not.toHaveBeenCalledWith(expect.stringContaining('/private'));
  });

  it('groups back-to-back root warnings into one explanation', async () => {
    const said = vi.spyOn(console, 'error').mockReturnValue();
    await completeNextStartup(
      () => Promise.resolve(),
      () => {
        warnings.publish([boundary]);
        warnings.publish([duplicates]);
        return Promise.resolve();
      },
    );

    expect(said).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('parent folder'));
    expect(said).toHaveBeenCalledWith(expect.stringContaining('picked the right workspace'));
  });

  it.skipIf(process.env['UPWIND_BUN_INTEGRATION'] !== '1')(
    'keeps both warnings and restores the console when running directly under Bun',
    () => {
      const script = `
        import { completeNextStartup } from '../../src/dev/next-startup.ts';
        const original = console.warn;
        await completeNextStartup(async () => {}, async () => {
          console.warn(${JSON.stringify(boundary)});
          console.warn(${JSON.stringify(duplicates)});
        });
        if (console.warn !== original) throw new Error('still listening');
        console.warn('after startup');
      `;
      const result = spawnSync('bun', ['--eval', script], {
        cwd: import.meta.dirname,
        encoding: 'utf8',
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toContain(boundary);
      expect(result.stderr).toContain(duplicates);
      expect(result.stderr.split('tells Next.js where')).toHaveLength(2);
      expect(result.stderr).toContain('after startup');
    },
  );

  it('leaves other warnings alone and stops listening even on failure', async () => {
    const said = vi.spyOn(console, 'error').mockReturnValue();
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
