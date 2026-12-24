import type { ProjectFacts } from './project.ts';
import {
  admitsSupportedNext,
  admitsSupportedNode,
  admitsVersion,
  atLeast,
  MAX_NEXT_MAJOR,
  MIN_NEXT,
  MIN_NODE,
  namesVersions,
  versionNumbers,
} from './versions.ts';

/**
 * What the Node.js and Next.js a project asks for come to against what upwind runs on and builds:
 * supported, not, or unknown — which is never taken for supported.
 */

/** Whether the Node.js the project asks for, in each place it does, is one upwind runs on. */
export function nodeFacts(asked: ProjectFacts['node']['asked']): ProjectFacts['node'] {
  const running = process.versions.node;
  const minimum = `${String(MIN_NODE[0])}.${String(MIN_NODE[1])}`;
  for (const { where, range } of asked) {
    if (!admitsSupportedNode(range)) {
      return {
        running,
        asked,
        support: 'unsupported',
        note: `${where} asks for Node.js ${range}, and upwind runs on ${minimum} and later: change it yourself — upwind does not`,
      };
    }
  }
  const named = asked.map(({ where, range }) => [where, range].join(' ')).join(', ');
  return {
    running,
    asked,
    support: 'supported',
    note:
      asked.length === 0
        ? `the project names no Node.js; upwind runs on ${minimum} and later`
        : `${named} — upwind runs on ${minimum} and later`,
  };
}

/** The Next.js upwind builds, in words: `16.2 to 16.x`. */
export const SUPPORTED_NEXT = `${String(MIN_NEXT[0])}.${String(MIN_NEXT[1])} to ${String(MAX_NEXT_MAJOR)}.x`;

/** What of the project says which Next.js it has, the surest first. */
type NextFound = Omit<ProjectFacts['next'], 'note' | 'support'>;

/** A range of `next` as a version is chosen by it, taken out of an alias of the package itself. */
function chosenBy(range: string): string {
  return range.replace(/^npm:next@/u, '').trim();
}

/**
 * Whether the project's Next.js is one upwind builds: by the version installed, else the one the
 * lockfile has an install bring, else by the range, its catalog's where it names one. A range is
 * judged whole — `<16.2.0` has a number upwind builds in it, and lets no such version through — and
 * one that names no version, as `latest` and a catalog nothing defines do, is unknown.
 */
export function nextFacts(read: NextFound): ProjectFacts['next'] {
  const { declared = '', installed, catalog = declared } = read;
  const range = chosenBy(catalog);
  // A lockfile the range was changed after: an install brings what the range asks for, not that.
  const current =
    read.locked === undefined || !namesVersions(range) || admitsVersion(range, read.locked.version);
  const locked = current ? read.locked : undefined;
  const found = { ...read, locked };
  const exact = installed ?? locked?.version;
  if (exact === undefined && found.declared === undefined) {
    return {
      ...found,
      support: 'unsupported',
      note: 'no Next.js is declared or installed here: run upwind migrate in the Next.js app',
    };
  }
  const numbers = exact === undefined ? undefined : versionNumbers(exact);
  if (exact === undefined ? !namesVersions(range) : numbers === undefined) {
    return {
      ...found,
      support: 'unknown',
      note: `next is declared as \`${declared}\`, which no lockfile or catalog here gives a version for: install the project's dependencies, then run this again`,
    };
  }
  const supported =
    numbers === undefined
      ? admitsSupportedNext(range)
      : atLeast(numbers, MIN_NEXT) && numbers[0] <= MAX_NEXT_MAJOR;
  const from = locked === undefined ? 'declared, not installed yet' : locked.from;
  const version = exact ?? range;
  const known = installed === undefined ? `Next.js ${version} (${from})` : `Next.js ${version}`;
  return {
    ...found,
    support: supported ? 'supported' : 'unsupported',
    note: supported
      ? `${known} — upwind builds ${SUPPORTED_NEXT}`
      : `${known} is not one upwind builds (${SUPPORTED_NEXT}): upgrading it is a change of its own, for the app's owner to decide on and test first (https://nextjs.org/docs/app/guides/upgrading) — upwind upgrades nothing`,
  };
}
