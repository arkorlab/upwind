import { channel } from 'node:diagnostics_channel';

import { explainRootWarnings } from '../root-hints.ts';

export type DevTarget = 'cloudflare' | 'node' | undefined;

/** Observe the adapter Next.js actually loads, without evaluating the app's config again. */
export async function prepareForDev(prepare: () => Promise<void>): Promise<DevTarget> {
  const targets = channel('upwind:dev-target');
  const chosen: { target: DevTarget } = { target: undefined };
  const observe = (target: unknown): void => {
    if (target === 'node' || target === 'cloudflare') chosen.target = target;
  };
  targets.subscribe(observe);
  try {
    await prepare();
    return chosen.target;
  } finally {
    targets.unsubscribe(observe);
  }
}

/** Release a constructed server if preparation or the remaining startup work fails. */
export async function completeNextStartup<Result>(
  close: () => Promise<void>,
  start: () => Promise<Result>,
): Promise<Result> {
  const stopExplaining = explainRootWarnings();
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
    stopExplaining();
  }
}
