import { writeFile } from 'node:fs/promises';

import {
  assumptions,
  competitorCosts,
  grossMargin,
  hoursForBudget,
  laptopBreakEvenHours,
  machineFor,
  monthlyCost,
  POLICIES,
  prices,
  runHours,
  runningHour,
} from './cost-model.mts';

/** Writes results.json for tools and TABLES.md for people, from the two input files alone. */

const usd = (value: number | null): string => (value === null ? 'too small' : value.toFixed(2));
const percent = (value: number): string => `${(value * 100).toFixed(0)}%`;
const table = (head: string[], rows: string[][]): string =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

const { personas, budgets, margins, priceMultiples, builds } = assumptions;

const monthly = personas.flatMap((persona) =>
  ['e2', 'c4d'].flatMap((family) =>
    POLICIES.map((policy) => ({
      persona: persona.id,
      family,
      policy,
      ...monthlyCost(persona, policy, family),
    })),
  ),
);
const costOf = (id: string, policy: string, family = 'e2') => {
  const found = monthly.find(
    (one) => one.persona === id && one.policy === policy && one.family === family,
  );
  if (found === undefined) throw new Error(`no cost for ${id}, ${policy}, ${family}`);
  return found;
};

const units = personas.map((persona) => {
  const machine = machineFor(persona, 'e2');
  const cost = costOf(persona.id, 'auto-suspend');
  const connected = persona.developers * persona.hoursPerDay * assumptions.workdaysPerMonth;
  const busyWorktreeHours = connected * persona.worktrees * persona.busyShare;
  const sessions =
    persona.developers *
    assumptions.workdaysPerMonth *
    (1 + assumptions.breaksPerConnectedHour * persona.hoursPerDay);
  const stoppedGib = persona.worktrees * persona.gibPerWorktree + assumptions.osGib;
  return {
    persona: persona.id,
    machine: machine.name,
    runningHour: runningHour(machine),
    perConnectedHour: cost.total / connected,
    perWorktreeMonth: cost.total / (persona.developers * persona.worktrees),
    per1000Edits: (cost.total / (busyWorktreeHours * assumptions.editsPerBusyWorktreeHour)) * 1000,
    idleHourSuspended:
      stoppedGib * prices.gcp.suspendedMemoryGibHour +
      (assumptions.diskGib * prices.gcp.balancedDiskGibMonth) / assumptions.hoursPerMonth,
    perSession: (cost.runHours / sessions) * runningHour(machine),
    perStart: assumptions.startupHours * runningHour(machine),
  };
});

const marginRows = personas.map((persona) => {
  const cost = costOf(persona.id, 'auto-suspend');
  const hour = machineFor(persona, 'e2').hour;
  return {
    persona: persona.id,
    cost: cost.total,
    byMultiple: priceMultiples.map((multiple) => {
      const revenue = cost.runHours * hour * multiple;
      return { multiple, revenue, margin: grossMargin(revenue, cost.total) };
    }),
    byFlatPrice: budgets.map((price) => ({
      price,
      margin: grossMargin(price * persona.developers, cost.total),
    })),
  };
});

const budgetRows = ['e2-standard-4', 'e2-highmem-4', 'e2-highmem-8', 'c4d-standard-8'].map(
  (name) => {
    const machine = prices.gcp.machines.find((one) => one.name === name);
    if (machine === undefined) throw new Error(`no price for ${name}`);
    return {
      machine: name,
      gib: machine.gib,
      hours: budgets.map((budget) => ({
        budget,
        byMargin: margins.map((margin) => ({
          margin,
          hours: hoursForBudget(budget, machine, margin),
        })),
      })),
    };
  },
);

const competitors = personas.map((persona) => ({
  persona: persona.id,
  upwindCost: costOf(persona.id, 'auto-suspend').total,
  elsewhere: competitorCosts(persona),
}));

// What is left when the hour is sold for what Codespaces asks: the price a buyer can check against.
const atCodespacesPrice = competitors.map((row) => {
  const price = row.elsewhere['codespaces'];
  if (price === null || price === undefined) {
    return { persona: row.persona, revenue: null, marginE2: null, marginC4d: null };
  }
  return {
    persona: row.persona,
    revenue: price,
    marginE2: grossMargin(price, row.upwindCost),
    marginC4d: grossMargin(price, costOf(row.persona, 'auto-suspend', 'c4d').total),
  };
});

const memorySensitivity = [2, 4, 8, 16].map((gibPerWorktree) => {
  const base = personas.find((one) => one.id === 'C');
  if (base === undefined) throw new Error('persona C is gone');
  const cost = monthlyCost({ ...base, gibPerWorktree }, 'auto-suspend');
  return { gibPerWorktree, devServersGib: base.worktrees * gibPerWorktree, ...cost };
});

const laptops = prices.laptops.machines.map((laptop) => {
  const machine = prices.gcp.machines
    .filter((one) => one.family === 'e2' && one.gib >= laptop.gib)
    .toSorted((left, right) => left.hour - right.hour)[0];
  if (machine === undefined) throw new Error(`no machine for ${laptop.name}`);
  return {
    laptop: laptop.name,
    perMonth: laptop.price / assumptions.laptopMonths,
    machine: machine.name,
    breakEvenAtCost: laptopBreakEvenHours(laptop, machine, 1),
    breakEvenAtTwiceCost: laptopBreakEvenHours(laptop, machine, 2),
  };
});

const buildRows = builds.map((build) => {
  const machine = prices.gcp.machines
    .filter((one) => one.family === 'e2' && one.gib >= build.gib && one.vcpu >= 8)
    .toSorted((left, right) => left.hour - right.hour)[0];
  if (machine === undefined) throw new Error(`no machine for ${build.name}`);
  const hours = build.minutes / 60 + assumptions.startupHours;
  return {
    build: build.name,
    machine: machine.name,
    onDemand: hours * runningHour(machine),
    spotN4dHighmem8: hours * prices.gcp.spotHour['n4d-highmem-8'],
    githubActions16Core: build.minutes * prices.githubActionsLinuxMinute['16-core'],
  };
});

const results = {
  generatedFrom: { prices: prices.retrieved, assumptions: assumptions.status },
  kind: 'model',
  monthly,
  units,
  margins: marginRows,
  budgets: budgetRows,
  competitors,
  atCodespacesPrice,
  memorySensitivity,
  laptops,
  builds: buildRows,
};

const tables = `# Cost model: generated tables

Written by \`report.mts\`; do not edit. **These are estimates**: published prices (read ${prices.retrieved})
times the assumptions in \`assumptions.json\`. Nothing here was measured. USD, Tokyo, before tax and credits.

## Provider cost a month, E2

${table(
  ['Customer', 'Machine per developer', 'Run hours, auto-suspend', ...POLICIES],
  personas.map((persona) => {
    const cost = costOf(persona.id, 'auto-suspend');
    return [
      `${persona.id}. ${persona.name}`,
      cost.machine,
      (persona.developers * runHours(persona, 'auto-suspend')).toFixed(0),
      ...POLICIES.map((policy) => usd(costOf(persona.id, policy).total)),
    ];
  }),
)}

## The same on C4D, auto-suspend

${table(
  ['Customer', 'Machine', 'E2', 'C4D', 'Difference'],
  personas.map((persona) => {
    const e2 = costOf(persona.id, 'auto-suspend');
    const c4d = costOf(persona.id, 'auto-suspend', 'c4d');
    return [
      persona.id,
      c4d.machine,
      usd(e2.total),
      usd(c4d.total),
      `+${percent(c4d.total / e2.total - 1)}`,
    ];
  }),
)}

## Where the money goes, E2, auto-suspend

${table(
  ['Customer', 'Compute', 'Spare capacity', 'Disk', 'Suspended memory', 'Network', 'Orchestration'],
  personas.map(({ id }) => {
    const cost = costOf(id, 'auto-suspend');
    return [
      id,
      usd(cost.compute),
      usd(cost.spare),
      usd(cost.disk),
      usd(cost.suspended),
      usd(cost.network),
      usd(cost.orchestration),
    ];
  }),
)}

## Unit costs, E2, auto-suspend

${table(
  [
    'Customer',
    'Running hour',
    'Connected hour, all costs',
    'Worktree a month',
    '1,000 edits',
    'Session between two stops',
    'Suspended hour',
    'Start',
  ],
  units.map((one) => [
    one.persona,
    one.runningHour.toFixed(3),
    one.perConnectedHour.toFixed(3),
    usd(one.perWorktreeMonth),
    usd(one.per1000Edits),
    usd(one.perSession),
    one.idleHourSuspended.toFixed(4),
    one.perStart.toFixed(4),
  ]),
)}

## Gross margin when the hour is sold at a multiple of the machine's list price

${table(
  ['Customer', 'Cost', ...priceMultiples.map((multiple) => `${multiple}×: revenue, margin`)],
  marginRows.map((row) => [
    row.persona,
    usd(row.cost),
    ...row.byMultiple.map((one) => `${usd(one.revenue)}, ${percent(one.margin)}`),
  ]),
)}

## Gross margin of a flat monthly price per developer

${table(
  ['Customer', ...budgets.map((price) => `$${price}`)],
  marginRows.map((row) => [row.persona, ...row.byFlatPrice.map((one) => percent(one.margin))]),
)}

## Hours a month a budget buys, at a gross margin of ${margins.map(percent).join(' / ')}

After the card fee, a ${assumptions.diskGib} GiB disk, and a full machine's memory suspended for the rest of the month.

${table(
  ['Machine', 'Memory', ...budgets.map((budget) => `$${budget}`)],
  budgetRows.map((row) => [
    row.machine,
    `${row.gib} GiB`,
    ...row.hours.map((one) =>
      one.byMargin.map(({ hours }) => String(Math.floor(hours))).join(' / '),
    ),
  ]),
)}

## What the customer would pay elsewhere a month, same hours

"Upwind cost" is a cost, without margin; every other column is a selling price.

${table(
  [
    'Customer',
    'Upwind cost',
    'Codespaces',
    'Docker cloud',
    'Cloud Workstations',
    'Daytona',
    'E2B',
    'Vercel Sandbox',
    'Cloudflare',
    'Hetzner, whole month',
  ],
  competitors.map((row) => [
    row.persona,
    usd(row.upwindCost),
    ...[
      'codespaces',
      'dockerCloud',
      'cloudWorkstations',
      'daytona',
      'e2b',
      'vercelSandboxTokyo',
      'cloudflareContainers',
      'hetznerSingapore',
    ].map((name) => usd(row.elsewhere[name] ?? null)),
  ]),
)}

## Gross margin at the price of Codespaces

${table(
  ['Customer', 'Revenue', 'Margin on E2', 'Margin on C4D'],
  atCodespacesPrice.map((row) => [
    row.persona,
    usd(row.revenue),
    row.marginE2 === null ? '—' : percent(row.marginE2),
    row.marginC4d === null ? '—' : percent(row.marginC4d),
  ]),
)}

## Five worktrees, by the memory of one dev server

${table(
  ['GiB per dev server', 'GiB for five', 'Machine', 'Cost a month'],
  memorySensitivity.map((row) => [
    String(row.gibPerWorktree),
    String(row.devServersGib),
    row.machine,
    usd(row.total),
  ]),
)}

## Against buying a laptop, over ${assumptions.laptopMonths} months

${table(
  ['Laptop', 'A month', 'Machine', 'Break-even hours at cost', 'At twice the cost'],
  laptops.map((row) => [
    row.laptop,
    usd(row.perMonth),
    row.machine,
    row.breakEvenAtCost.toFixed(0),
    row.breakEvenAtTwiceCost.toFixed(0),
  ]),
)}

## One build

${table(
  ['Build', 'Machine', 'On demand', 'Spot, n4d-highmem-8', 'GitHub Actions, 16-core'],
  buildRows.map((row) => [
    row.build,
    row.machine,
    row.onDemand.toFixed(3),
    row.spotN4dHighmem8.toFixed(3),
    row.githubActions16Core.toFixed(3),
  ]),
)}
`;

await writeFile(new URL('results.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
await writeFile(new URL('TABLES.md', import.meta.url), tables);
