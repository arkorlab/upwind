import { isGuardedNodeVersion, type GuardedNodeVersion } from '@stayingupwind/core/util';

import { AuditError } from './dependencies.ts';

/** The native artifact executes under the same exact Node loader as its producer. */
export function nodeGuardVersion(): GuardedNodeVersion {
  const version = process.versions.node;
  if (!isGuardedNodeVersion(version))
    throw new AuditError(
      'Fixed Next initialization requires Node 24.22.1, 24.22.3, 24.24.0, 26.13.0, 26.13.1, 26.15.0 or 26.15.1',
    );
  return version;
}

export { type GuardedNodeVersion } from '@stayingupwind/core/util';
