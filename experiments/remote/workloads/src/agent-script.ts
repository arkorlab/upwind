/**
 * What a coding agent does to a generated application, without one: turns of several saves, in
 * which modules are written, imported, moved and removed, and constants of a few files changed. The
 * same seed makes the same turns. No model is asked for anything.
 */
import { pick, randomFrom, seedOf } from './random.ts';
import { fillIn, type Revision, type Route, type Step, tokenOf } from './workload.ts';

export interface Turn {
  /** Each save, and how long after the one before it. */
  readonly saves: readonly { readonly afterMs: number; readonly step: Step }[];
  /** The save that shows the first of `shows`: what comes after it only tidies up. */
  readonly settles: number;
  /** What the page shows once all of it has arrived, by selector. The first is what is waited for. */
  readonly shows: readonly (readonly [selector: string, text: string])[];
  /** Whether a save in the middle leaves the application unable to compile until a later one. */
  readonly breaks: boolean;
}

const PANEL = 'features/{name}/panel.tsx';

/** Constants a turn may change beside its modules, each with where it shows. */
const CONSTANTS = [
  ['client-logic', 'features/{name}/logic.ts', 'LOGIC_REVISION'],
  ['client-text', PANEL, 'CLIENT_TEXT'],
  ['server-text', 'features/{name}/page-body.tsx', 'SERVER_TEXT'],
  ['server-data', 'server/routes/{name}/records.ts', 'DATA_REVISION'],
] as const;

const moduleOf = (revision: number, moved: boolean): string =>
  `features/{name}/agent/${moved ? 'moved-' : ''}t${revision}.ts`;

/** The turn that brings the agent to a revision, from the one before it. */
export function turnOf(seed: number, route: Route, revision: Revision): Turn {
  const turn = revision.revision;
  const random = randomFrom(seedOf(seed, `turn ${turn} of ${revision.agent}`));
  const breaks = random() < 0.3;
  const moves = turn % 3 === 0;
  const write: Step = {
    do: 'write',
    file: moduleOf(turn, false),
    text: "export const extra: string = '{token}';\n",
  };
  const useIt: Step = {
    do: 'splice',
    file: PANEL,
    after: "import { extra } from './",
    before: "'",
    text: `agent/${moves ? 'moved-' : ''}t${turn}`,
  };
  const constants = CONSTANTS.filter(() => random() < 0.5);
  const changed = (constants.length === 0 ? [pick(random, CONSTANTS)] : constants).map(
    ([probe, target, name]) => ({
      probe,
      step: { do: 'splice', file: target, after: `${name} = '`, before: "'", text: '{token}' } as const,
    }),
  );
  const moved: Step[] = moves
    ? [{ do: 'move', file: moduleOf(turn, false), to: moduleOf(turn, true) }]
    : [];
  // A broken turn imports the module before there is one, as an agent that works top down does.
  const steps: Step[] = [
    ...changed.map(({ step }) => step),
    ...(breaks ? [useIt, write, ...moved] : [write, ...moved, useIt]),
  ];
  const settles = steps.length - 1;
  if (turn > 1) steps.push({ do: 'remove', file: moduleOf(turn - 1, (turn - 1) % 3 === 0) });
  return {
    saves: steps.map((step, at) => ({
      afterMs: at === 0 ? 0 : Math.round(20 + random() * 180),
      step: fillIn(step, route, revision),
    })),
    shows: ['extra', ...changed.map(({ probe }) => probe)].map((probe) => [
      `[data-probe=${probe}]`,
      tokenOf(revision),
    ]),
    settles,
    breaks,
  };
}
