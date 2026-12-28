import { adapterReader, type StorageBinding } from '../deploy/config.ts';
import { type ExistingBinding, existingBindingsOf } from '../deploy/existing-bindings.ts';
import type { DeployCheck } from '../deploy/path-checks.ts';

/**
 * What a preview takes of the project's `deploy` section, read as a deploy reads it — through the
 * project's own adapter, which has to be this command's version — so that a preview serves the
 * build as the project would have it deployed: the same secrets, nonce, hostnames and checks, the
 * same storage bound under the same names, and images transformed where a deploy has them be.
 *
 * The name the project would have on an account is not read: a preview reaches none, and whether a
 * deploy would take the project is `upwind deploy --dry-run`'s to say.
 */

export interface PreviewSettings {
  /** The configuration file the settings came from, relative to the project; for messages. */
  readonly file: string | undefined;
  /** `deploy.secrets`: names read from the environment. */
  readonly secrets: readonly string[];
  readonly cspNonce:
    | { readonly mode: 'enforce' | 'report-only'; readonly strictDynamic: boolean }
    | undefined;
  /** The hostnames the edge is reached on deployed: a Function that asks one of the site is the site. */
  readonly hostnames: readonly string[];
  /** The paths a deploy asks before it switches to a deployment, each with what it expects. */
  readonly checks: readonly DeployCheck[];
  /**
   * `deploy.storage`: each store by the name its Functions bind it under, and its kind. A preview
   * binds a store of its own of each, empty, and gone when it stops.
   */
  readonly storage: readonly StorageBinding[];
  /** `deploy.images`: whether the edge transforms what `/_next/image` asks for. */
  readonly images: boolean;
  /**
   * `deploy.bindings`: resources a deployment's Functions are bound to on the account, which a
   * preview reaches none of. In place of a KV namespace, an R2 bucket and a D1 database it binds an
   * empty store of its own, as for `storage`; in place of any other, nothing.
   */
  readonly bindings: readonly ExistingBinding[];
}

/** The paths a deploy asks where the configuration names none. */
const DEFAULT_CHECKS: readonly DeployCheck[] = ['/'];

/** Read the project's settings. Runs the project's `upwind.config.ts`, when it has one. */
export async function readPreviewSettings(projectDir: string): Promise<PreviewSettings> {
  const read = await adapterReader(projectDir);
  const config = await read(projectDir);
  const deploy = config.deploy ?? {};
  return {
    file: config.file,
    secrets: deploy.secrets ?? [],
    cspNonce:
      deploy.cspNonce === undefined
        ? undefined
        : {
            mode: deploy.cspNonce.mode ?? 'enforce',
            strictDynamic: deploy.cspNonce.strictDynamic ?? false,
          },
    hostnames: deploy.hostnames ?? [],
    checks: deploy.checks ?? DEFAULT_CHECKS,
    storage: Object.entries(deploy.storage ?? {}).map(([name, kind]) => ({ name, kind })),
    images: deploy.images ?? false,
    bindings: existingBindingsOf(deploy.bindings),
  };
}
