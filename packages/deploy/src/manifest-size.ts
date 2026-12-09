import { MAX_MANIFEST_BYTES, type ProjectManifest } from '@stayingupwind/core/manifest';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { EDGE_ISOLATE_BUDGET_BYTES, manifestCharge } from '@stayingupwind/host/delivery';

/**
 * Why a manifest is too large to publish, or `undefined` for one that is not: the edge keeps each
 * parsed, within the one budget its isolate holds shells, records and manifests against, and one
 * past `MAX_MANIFEST_BYTES` would take too much of it. Nor one within that, which lists so many
 * small entries that parsed it takes more than the whole budget (`manifestCharge`): no isolate
 * would hold it, and every request of the deployment would be passed through without it, its
 * `_next/` files among them, which its Workers do not carry. What makes it large is the build's —
 * its prerendered routes, files and rules — so the deployment is refused, as a bundle past any
 * other limit is.
 */
export function oversizedManifest(
  manifest: ProjectManifest,
  serialized: string,
): string | undefined {
  const bytes = encodeUtf8(serialized).byteLength;
  if (bytes > MAX_MANIFEST_BYTES) {
    return `this deployment's manifest comes to ${bytes} bytes; a manifest may be at most ${MAX_MANIFEST_BYTES}, so fewer prerendered routes, files or rules`;
  }
  const charge = Math.ceil(manifestCharge(manifest, bytes));
  return charge > EDGE_ISOLATE_BUDGET_BYTES
    ? `this deployment's manifest lists so many routes, files, pathnames and rules that the edge would take ${charge} bytes to hold it, past the ${EDGE_ISOLATE_BUDGET_BYTES} an isolate holds everything in, so fewer prerendered routes, files or rules`
    : undefined;
}
