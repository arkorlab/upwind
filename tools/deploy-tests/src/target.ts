/**
 * Where a fixture is served for the suite: on a host, through its public API (`host`, the default);
 * on a Cloudflare account, deployed there by upwind or by another adapter (`account`, `account/`);
 * or on this machine, on the runtime a deployment of it would run on — Cloudflare's, as a local stack
 * of the edge, the runtime cache and the Functions on workerd (`cloudflare`), or Node.js's, as the
 * native server `upwind start` runs (`node`). To compare with, `opennext` and `vinext` are built and
 * served by those adapters instead, each by its own local preview, on workerd as well. `next` is no
 * adapter at all but what they are read against: Next.js's own build and its own server, on Node.js.
 *
 * The local targets need no credential and no project: each fixture has a server of its own on a
 * port of its own, so fixtures may be served side by side.
 */

/** Another adapter, served on this machine to compare with (`account/local.ts`). */
export type PreviewedTarget = 'opennext' | 'vinext';
/** Built by something else than upwind, and a result where it fails: another adapter, or none. */
export type ComparedTarget = PreviewedTarget | 'next';
/** The targets on this machine. */
export type LocalTarget = 'cloudflare' | 'node' | ComparedTarget;
export type Target = 'host' | 'account' | LocalTarget;

export const TARGET_ENV = 'ADAPTER_TEST_TARGET';

const TARGETS: readonly Target[] = [
  'host',
  'account',
  'cloudflare',
  'node',
  'opennext',
  'vinext',
  'next',
];

function isTarget(value: string): value is Target {
  return (TARGETS as readonly string[]).includes(value);
}

/** The target the environment names; `host` where it names none. */
export function targetOf(env: NodeJS.ProcessEnv = process.env): Target {
  const value = env[TARGET_ENV]?.trim();
  if (value === undefined || value === '') {
    return 'host';
  }
  if (!isTarget(value)) {
    throw new Error(`${TARGET_ENV} must be one of ${TARGETS.join(', ')}`);
  }
  return value;
}

/** Whether the target serves a fixture on this machine rather than on a host or an account. */
export function isLocal(target: Target): target is LocalTarget {
  return target !== 'host' && target !== 'account';
}

/** Whether another adapter than upwind builds and serves the fixture, or Next.js alone does. */
export function isCompared(target: string): target is ComparedTarget {
  return target === 'opennext' || target === 'vinext' || target === 'next';
}
