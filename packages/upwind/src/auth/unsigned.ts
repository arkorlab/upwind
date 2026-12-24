import { areAuthKeys, AUTH_SECRET_ENVS, authKeys } from '@stayingupwind/core/paas';

import { authLayout } from './layout.ts';

/**
 * What a deployment of this project would lack, when the secrets it is given hold no key for its
 * auth config to sign sessions with. Said alike by a deploy and by a preview, which serve the same
 * build.
 *
 * A warning and no refusal: the config may name a key itself, which only its own code knows.
 */
export function unsignedAuthWarning(
  projectDir: string,
  secrets: ReadonlyMap<string, string>,
): string | undefined {
  if (authLayout(projectDir) === undefined || areAuthKeys(authKeys((name) => secrets.get(name)))) {
    return undefined;
  }
  return `the project signs users in, and none of ${AUTH_SECRET_ENVS.join(', ')} is among the secrets with a value it can sign with; unless its auth configuration names one itself, signing in will fail, and so will every page and route that reads a session — name one in deploy.secrets or an --env-file`;
}
