import { channel } from 'node:diagnostics_channel';

const ROOT_HELP = 'https://upwind.surf/docs/resources/troubleshooting#the-turbopackroot-warning';

function advice(message: string): string | undefined {
  if (
    message.includes('Warning: Next.js ignored ') &&
    message.includes('To use this directory, set `turbopack.root`')
  ) {
    return "Next.js skipped a parent folder. If your app doesn't use it, you're all set.";
  }
  if (
    message.includes('Next.js inferred your workspace root') &&
    message.includes('multiple lockfiles') &&
    message.includes('`turbopack.root`')
  ) {
    return 'If Next.js picked the right workspace, leave your lockfiles as they are.';
  }
  return undefined;
}

function listen(observe: (args: unknown) => void): () => void {
  // Bun 1.4 implements diagnostics_channel but doesn't publish console.warn events.
  // Forward the original arguments and leave any later console hooks in place.
  if (process.versions['bun'] !== undefined) {
    const original = console.warn;
    let active = true;
    const forward = (...args: unknown[]): void => {
      original.apply(console, args);
      if (active) observe(args);
    };
    console.warn = forward;
    return () => {
      active = false;
      if (console.warn === forward) console.warn = original;
    };
  }
  const warnings = channel('console.warn');
  warnings.subscribe(observe);
  return () => {
    warnings.unsubscribe(observe);
  };
}

/** Next.js chooses the root before the adapter runs. Never echo the paths from its warning. */
export function explainRootWarnings(): () => void {
  const seen = new Set<string>();
  const stop = listen((args) => {
    const message: unknown = Array.isArray(args) ? args[0] : undefined;
    if (typeof message !== 'string') return;
    const tip = advice(message);
    if (tip === undefined || seen.has(tip)) return;
    seen.add(tip);
    // Next.js can print both warnings in one call to loadConfig. Explain them together
    // after the originals, then stop listening.
    if (seen.size > 1) return;
    queueMicrotask(() => {
      stop();
      const lines = [
        'upwind: `turbopack.root` tells Next.js where to look for your app and its imports.',
        ...seen,
        `Need a different folder? ${ROOT_HELP}`,
      ];
      console.error(lines.join('\n        '));
    });
  });
  return stop;
}
