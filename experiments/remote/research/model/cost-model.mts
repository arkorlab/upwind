import assumptionsFile from './assumptions.json' with { type: 'json' };
import pricesFile from './prices.json' with { type: 'json' };

/**
 * What a remote development session costs, from published prices and replaceable assumptions.
 *
 * One machine per developer holds all of that developer's worktrees. Sharing a machine between
 * customers is not modelled: nothing has yet shown that it can be isolated at this price.
 */

export type Prices = typeof pricesFile;
export type Assumptions = typeof assumptionsFile;
export type Persona = Assumptions['personas'][number];
export type Machine = Prices['gcp']['machines'][number];

export const POLICIES = ['always-on', 'auto-suspend', 'on-demand', 'hybrid'] as const;
export type Policy = (typeof POLICIES)[number];

export const prices: Prices = pricesFile;
export const assumptions: Assumptions = assumptionsFile;

export interface MonthlyCost {
  machine: string;
  runHours: number;
  compute: number;
  spare: number;
  disk: number;
  suspended: number;
  network: number;
  orchestration: number;
  total: number;
}

export function neededGib(persona: Persona, a: Assumptions): number {
  return (persona.worktrees * persona.gibPerWorktree + a.osGib) * a.memoryHeadroom;
}

export function neededVcpu(persona: Persona, a: Assumptions): number {
  const busyWorktrees = Math.ceil(persona.worktrees * persona.busyShare);
  return Math.max(a.minimumVcpu, busyWorktrees * a.vcpuPerBusyWorktree);
}

/** The cheapest machine of a family with room for every worktree of one developer. */
export function machineFor(
  persona: Persona,
  family: string,
  a: Assumptions = assumptions,
  p: Prices = prices,
): Machine {
  const gib = neededGib(persona, a);
  const vcpu = neededVcpu(persona, a);
  const fits = p.gcp.machines
    .filter((one) => one.family === family && one.gib >= gib && one.vcpu >= vcpu)
    .toSorted((left, right) => left.hour - right.hour);
  const [cheapest] = fits;
  if (cheapest === undefined) {
    throw new Error(`no ${family} machine has ${gib.toFixed(1)} GiB and ${vcpu} vCPU`);
  }
  return cheapest;
}

/** Hours one developer's machine runs in a month. */
export function runHours(persona: Persona, policy: Policy, a: Assumptions = assumptions): number {
  const connected = persona.hoursPerDay * a.workdaysPerMonth;
  // Every break and the end of the day leaves the machine running until the timeout.
  const stops = (1 + a.breaksPerConnectedHour * persona.hoursPerDay) * a.workdaysPerMonth;
  const suspending = Math.min(
    a.hoursPerMonth,
    connected + stops * (a.idleTimeoutHours + a.startupHours),
  );
  switch (policy) {
    case 'always-on': {
      return a.hoursPerMonth;
    }
    case 'auto-suspend': {
      return suspending;
    }
    case 'on-demand': {
      // The floor: billed only while something compiles, which no measured resume time supports yet.
      const oneBusy = 1 - (1 - persona.busyShare) ** persona.worktrees;
      return connected * oneBusy + stops * a.startupHours;
    }
    case 'hybrid': {
      return suspending * a.hybridRemoteShare;
    }
  }
}

export function monthlyCost(
  persona: Persona,
  policy: Policy,
  family = 'e2',
  a: Assumptions = assumptions,
  p: Prices = prices,
): MonthlyCost {
  const machine = machineFor(persona, family, a, p);
  const hours = runHours(persona, policy, a);
  const n = persona.developers;
  const compute = n * hours * (machine.hour + p.gcp.externalIpv4Hour);
  const spare = compute * a.spareCapacity;
  const disk = n * a.diskGib * p.gcp.balancedDiskGibMonth;
  // Suspended between uses rather than stopped, so that the dev server's state comes back.
  const usedGib = persona.worktrees * persona.gibPerWorktree + a.osGib;
  const suspended = n * (a.hoursPerMonth - hours) * usedGib * p.gcp.suspendedMemoryGibHour;
  const network = n * hours * a.egressGibPerHour * p.gcp.egressGib;
  const orchestration = n * hours * a.orchestrationPerHour;
  return {
    machine: machine.name,
    runHours: n * hours,
    compute,
    spare,
    disk,
    suspended,
    network,
    orchestration,
    total: compute + spare + disk + suspended + network + orchestration,
  };
}

/** Everything that is paid only while the machine runs, for an hour of it. */
export function runningHour(
  machine: Machine,
  a: Assumptions = assumptions,
  p: Prices = prices,
): number {
  return (
    (machine.hour + p.gcp.externalIpv4Hour) * (1 + a.spareCapacity) +
    a.egressGibPerHour * p.gcp.egressGib +
    a.orchestrationPerHour
  );
}

export function grossMargin(revenue: number, cost: number, p: Prices = prices): number {
  return (revenue * (1 - p.paymentFee.rate) - cost) / revenue;
}

/** The running hours a month that cost `spendable`, with the disk and the suspended memory paid. */
function hoursWithin(
  spendable: number,
  machine: Machine,
  suspendedGib: number,
  a: Assumptions,
  p: Prices,
): number {
  const suspendedHour = suspendedGib * p.gcp.suspendedMemoryGibHour;
  const standing = a.diskGib * p.gcp.balancedDiskGibMonth + a.hoursPerMonth * suspendedHour;
  return Math.max(0, spendable - standing) / (runningHour(machine, a, p) - suspendedHour);
}

/**
 * Hours of a machine a monthly payment buys once the margin, the card fee, the disk and the memory
 * suspended for the rest of the month are paid. The machine is taken to be as full as it is sized to be.
 */
export function hoursForBudget(
  budget: number,
  machine: Machine,
  margin: number,
  a: Assumptions = assumptions,
  p: Prices = prices,
): number {
  const spendable = budget * (1 - p.paymentFee.rate - margin);
  return hoursWithin(spendable, machine, machine.gib / a.memoryHeadroom, a, p);
}

/** The price a month of the same work has elsewhere, or null where nothing is large enough. */
export function competitorCosts(
  persona: Persona,
  a: Assumptions = assumptions,
  p: Prices = prices,
): Record<string, number | null> {
  const gib = neededGib(persona, a);
  const vcpu = neededVcpu(persona, a);
  const n = persona.developers;
  const hours = runHours(persona, 'auto-suspend', a);
  // What bills CPU only while it works does not bill it through the idle timeout.
  const activeVcpuHours =
    persona.hoursPerDay *
    a.workdaysPerMonth *
    persona.worktrees *
    persona.busyShare *
    a.vcpuPerBusyWorktree *
    a.activeCpuShareWhenBusy;
  const result: Record<string, number | null> = {};
  for (const [name, offer] of Object.entries(p.competitors)) {
    const size = offer.sizes.find((one) => one.gib >= gib && one.vcpu >= vcpu);
    result[name] =
      size === undefined ? null : n * (hours * size.hour + a.diskGib * offer.storageGibMonth);
  }
  for (const [name, offer] of Object.entries(p.metered)) {
    const cpuHours = offer.activeCpuOnly ? activeVcpuHours : hours * vcpu;
    result[name] =
      (offer.maxGib !== null && offer.maxGib < gib) ||
      (offer.maxVcpu !== null && offer.maxVcpu < vcpu)
        ? null
        : n * (hours * gib * offer.gibHour + cpuHours * offer.vcpuHour);
  }
  const hetzner = p.hetznerSingapore.machines.find((one) => one.gib >= gib && one.vcpu >= vcpu);
  // Hetzner bills a stopped server, so it is kept for the month.
  result['hetznerSingapore'] = hetzner === undefined ? null : n * hetzner.monthCap;
  return result;
}

/**
 * Running hours a month above which a laptop is cheaper than the remote machine, whose dev servers
 * are taken to fill the laptop's memory. The disk and the suspended memory are paid either way.
 */
export function laptopBreakEvenHours(
  laptop: { price: number; gib: number },
  machine: Machine,
  priceMultiple: number,
  a: Assumptions = assumptions,
  p: Prices = prices,
): number {
  const affordable = laptop.price / a.laptopMonths / priceMultiple;
  return hoursWithin(affordable, machine, laptop.gib, a, p);
}
