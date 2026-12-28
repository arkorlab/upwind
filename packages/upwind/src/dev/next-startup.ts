import { channel } from 'node:diagnostics_channel';

const ROOT_HELP = 'https://upwind.surf/docs/resources/troubleshooting#the-turbopackroot-warning';

/** Release a constructed server if preparation or the remaining startup work fails. */
export async function completeNextStartup<Result>(
  close: () => Promise<void>,
  start: () => Promise<Result>,
): Promise<Result> {
  // Next.js decides which files count before the adapter runs. Listen for its actual boundary
  // warning during startup only, without replacing console.warn or retaining the paths it prints.
  const warnings = channel('console.warn');
  const seen = { ignoredRoot: false };
  const observe = (args: unknown): void => {
    const message: unknown = Array.isArray(args) ? args[0] : undefined;
    if (
      typeof message === 'string' &&
      message.includes('Warning: Next.js ignored ') &&
      message.includes('To use this directory, set `turbopack.root`')
    ) {
      seen.ignoredRoot = true;
    }
  };
  warnings.subscribe(observe);
  try {
    return await start();
  } catch (error) {
    try {
      await close();
    } catch {
      // Application cleanup can contain secrets; report the component and preserve startup's error.
      console.warn('upwind: failed to close partially started Next.js');
    }
    throw error;
  } finally {
    warnings.unsubscribe(observe);
    if (seen.ignoredRoot) {
      console.log(
        `  upwind: Leave turbopack.root unset if the directory Next.js ignored is unrelated to this app.\n          If you need files there, see ${ROOT_HELP}`,
      );
    }
  }
}
