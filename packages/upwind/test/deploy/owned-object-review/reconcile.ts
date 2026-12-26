/* eslint-disable unicorn/no-keyword-prefix -- classExport describes the provider contract. */
/** Local design prototype: no requests, CLI integration, credentials or live mutations. */
export type Inventory =
  | { kind: 'absent' }
  | { kind: 'unknown' }
  | { kind: 'present'; owner: string; storage: string; classExport: string };
export interface Intent {
  owner: string;
  classExport: string;
  operationId: string;
}
export type Decision =
  | { kind: 'ready'; reason: 'verified-owner' }
  | { kind: 'hold'; reason: 'unknown' | 'incompatible' | 'not-observed-after-attempt' | 'busy' };

type Read = () => Promise<Inventory>;
type Reservation =
  | { kind: 'fresh'; recordAttempt: (operationId: string) => Promise<void> }
  | { kind: 'previous-attempt' }
  | { kind: 'unavailable' };
/** Reservation must be acquired under a per-target lock. Attempt markers are durable before create. */
export async function prepareOwner(
  intent: Intent,
  reservation: Reservation,
  read: Read,
  createOnce: (intent: Intent) => Promise<void>,
): Promise<Decision> {
  if (reservation.kind === 'unavailable') return { kind: 'hold', reason: 'busy' };
  async function observe(): Promise<Inventory> {
    try {
      return await read();
    } catch {
      return { kind: 'unknown' };
    }
  }
  const before = await observe();
  if (before.kind !== 'absent') return decide(before, intent);
  if (reservation.kind === 'previous-attempt') return decide(before, intent);
  try {
    await reservation.recordAttempt(intent.operationId);
  } catch {
    return { kind: 'hold', reason: 'unknown' };
  }
  // Either success or failure may be followed by a stale/failed read. Never replay blindly.
  try {
    await createOnce(intent);
  } catch {
    /* reconcile authoritative readback */
  }
  return decide(await observe(), intent);
}
function decide(inventory: Inventory, intent: Intent): Decision {
  if (inventory.kind === 'unknown') return { kind: 'hold', reason: 'unknown' };
  if (inventory.kind === 'absent') return { kind: 'hold', reason: 'not-observed-after-attempt' };
  if (
    inventory.owner !== intent.owner ||
    inventory.storage !== 'sqlite' ||
    inventory.classExport !== intent.classExport
  )
    return { kind: 'hold', reason: 'incompatible' };
  return { kind: 'ready', reason: 'verified-owner' };
}
