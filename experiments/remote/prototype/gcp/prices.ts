/**
 * USD per hour on demand in asia-northeast1, read from cloud.google.com/products/compute/pricing on
 * 2026-12-27. A machine that is not here cannot be created: its cost could not be reserved.
 */
export const MACHINES: Record<
  string,
  { hour: number; disk: 'pd-balanced' | 'hyperdisk-balanced'; vcpu: number; gib: number }
> = {
  'e2-standard-2': { hour: 0.08596572, disk: 'pd-balanced', vcpu: 2, gib: 8 },
  'e2-standard-4': { hour: 0.17193144, disk: 'pd-balanced', vcpu: 4, gib: 16 },
  'e2-highmem-4': { hour: 0.2317572, disk: 'pd-balanced', vcpu: 4, gib: 32 },
  'e2-standard-8': { hour: 0.34386288, disk: 'pd-balanced', vcpu: 8, gib: 32 },
  'e2-standard-16': { hour: 0.68772576, disk: 'pd-balanced', vcpu: 16, gib: 64 },
  'c4d-standard-2': { hour: 0.117735947, disk: 'hyperdisk-balanced', vcpu: 2, gib: 7 },
  'c4d-standard-4': { hour: 0.240291944, disk: 'hyperdisk-balanced', vcpu: 4, gib: 15 },
  'c4d-standard-8': { hour: 0.485403937, disk: 'hyperdisk-balanced', vcpu: 8, gib: 31 },
  'c4d-standard-16': { hour: 0.970807875, disk: 'hyperdisk-balanced', vcpu: 16, gib: 62 },
};
const ADDRESS_HOUR = 0.005;
/** Per GiB and month. Twice the balanced disk's price, to cover what Hyperdisk charges for I/O too. */
const DISK_GIB_MONTH = 0.26;
const EGRESS_GIB = 0.12;
export const DISK_GIB = 30;

/** The most a machine can cost if it runs to its limit and sends `egressGib` out. */
export function cost(machine: string, hours: number, egressGib: number): number {
  const known = MACHINES[machine];
  if (!known)
    throw new Error(`no price for ${machine}; known: ${Object.keys(MACHINES).join(', ')}`);
  return (
    hours * (known.hour + ADDRESS_HOUR + (DISK_GIB * DISK_GIB_MONTH) / 730) + egressGib * EGRESS_GIB
  );
}
