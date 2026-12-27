import { cspMarkers } from './csp-nonce.ts';
import type { AnsweredNonce } from './passthrough-nonce.ts';
import type { PassthroughInput } from './passthrough.ts';
import { safeDiagnosticField } from './responses.ts';
import { dispatchedOf } from './upstream.ts';

/** What of a passthrough its `x-arkor-edge` tells. */
type Told = Pick<PassthroughInput, 'app' | 'metrics' | 'reason' | 'validated'>;

function diagnosticIdentity(value: string): string {
  // Headers trim terminal spaces, so an identity cannot leave one unescaped.
  return safeDiagnosticField(value).replaceAll(' ', '%20');
}

/**
 * What `x-arkor-edge` says of a passthrough: why. And for a validated request to a deployment split
 * across app Workers, which one it asked first — what a probe of each is judged by, and what an
 * edge that does not know the probe's claim never says.
 */
export function passthroughDebug(
  input: Told,
  answer: Response,
  nonce: AnsweredNonce | undefined,
): string {
  // Foreground regeneration must identify the already selected deployment and its loaded policy.
  // This only extends the existing header; dispatch and the original response stream are unchanged.
  const identity =
    input.reason === 'regenerate' && input.metrics !== undefined && input.app !== undefined
      ? `;m=${diagnosticIdentity(input.metrics.manifestId)};policy=${input.metrics.policyId};scope=${diagnosticIdentity(input.app.deploymentId)}`
      : '';
  const csp =
    nonce === undefined
      ? ''
      : cspMarkers(nonce.value, nonce.setting.mode, nonce.setting.strictDynamic);
  const debug = `passthrough;reason=${input.reason}${identity}${csp}`;
  const dispatched = input.validated === true ? dispatchedOf(answer) : undefined;
  return dispatched === undefined ? debug : `${debug};fn=${dispatched.asked}`;
}
