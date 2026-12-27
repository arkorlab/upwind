import type { FunctionsContext } from './app-functions.ts';
import { MAX_FUNCTION_BYTES } from './dependencies.ts';
import type { AdapterOptions } from './index.ts';
import type { PlanBudget } from './plan.ts';
import type { ProjectConfig, ProjectSplit } from './project-config.ts';

/**
 * What a host says about the app Functions it runs (`AdapterOptions.functions`), and what a build
 * makes of it together with the project's own word.
 */

const KIB = 1024;
const MIB = KIB * KIB;

/** What a host that can run an application as several app Functions configures the split with. */
export interface SplitOptions {
  /** The most a Function should weigh, in MiB: past it, the routes are split. At most 64. */
  readonly maxMiB: number;
  /** The most code a Function should carry, in MiB: what its start is spent compiling. */
  readonly maxCodeMiB: number;
  /**
   * Which applications: every one that is past the budgets (`all`, the default), or only those
   * whose own configuration asks for it (`opted-in`) — for a host bringing the split in gradually.
   */
  readonly projects?: 'all' | 'opted-in' | undefined;
}

/** Routing support for hosts with or without JS size budgets. */
export interface FunctionRoutingOptions {
  readonly splitRouting?: boolean | undefined;
  readonly split?: SplitOptions | undefined;
  /**
   * Whether the host runs a Function in a Node Container, where a route of it loads a native
   * Node.js addon (`docs/native-functions.md`). `true` where left out. With `false` a build that
   * would come to one stops instead, and names each package with what to use in its place.
   */
  readonly nodeContainers?: boolean | undefined;
}

export function isolateWasmRoutes(
  host: FunctionRoutingOptions | undefined,
  project: ProjectSplit | undefined,
): boolean {
  return project !== false && (host?.split !== undefined || host?.splitRouting === true);
}

/** What the build of the app Functions goes by, besides the budgets of a split. */
export function functionsHost(
  host: FunctionRoutingOptions | undefined,
  project: ProjectSplit | undefined,
): Required<Pick<FunctionsContext, 'isolateWasmRoutes' | 'nodeContainers'>> {
  return {
    isolateWasmRoutes: isolateWasmRoutes(host, project),
    nodeContainers: host?.nodeContainers !== false,
  };
}

/**
 * The host's options, refused at configuration rather than at the end of a build. `limitBytes` is the
 * most the host takes a Function at, where it names less than the platform's limit
 * (`UnshippedPrerenderBodies`): a budget past it would put routes together in a Function of a size
 * the same host says it does not take.
 */
export function checkSplitOptions(
  options: SplitOptions | undefined,
  limitBytes = MAX_FUNCTION_BYTES,
): void {
  if (options === undefined) {
    return;
  }
  const { maxMiB, maxCodeMiB } = options;
  // Checked as much as the numbers, since configuration need not be typed: a misspelt `opted-in`
  // would split every application past the budgets, the one thing a host bringing the split in
  // gradually asked not to happen.
  const projects: unknown = options.projects;
  if (projects !== undefined && projects !== 'all' && projects !== 'opted-in') {
    throw new RangeError(
      `@stayingupwind/adapter: functions.split.projects must be 'all' or 'opted-in', got ${JSON.stringify(projects)}`,
    );
  }
  if (!Number.isFinite(maxMiB) || maxMiB <= 0 || maxMiB * MIB > limitBytes) {
    const whose = limitBytes < MAX_FUNCTION_BYTES ? " (the host's limitBytes)" : '';
    throw new RangeError(
      `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most ${String(limitBytes / MIB)}${whose}, got ${String(maxMiB)}`,
    );
  }
  if (!Number.isFinite(maxCodeMiB) || maxCodeMiB <= 0) {
    throw new RangeError(
      `@stayingupwind/adapter: functions.split.maxCodeMiB must be more than 0, got ${String(maxCodeMiB)}`,
    );
  }
}

/**
 * The budgets this build splits on, or `undefined` when it keeps every route in one Function: the
 * host's, tightened by the project's own where it wrote any, and none at all where the host does
 * not split, the project said `false`, or the host splits only projects that ask and this one did
 * not.
 */
export function splitBudget(
  host: SplitOptions | undefined,
  project: ProjectSplit | undefined,
): PlanBudget | undefined {
  if (host === undefined || project === false) {
    return undefined;
  }
  if (project === undefined && host.projects === 'opted-in') {
    return undefined;
  }
  const asked = typeof project === 'object' ? project : {};
  return {
    maxBytes: Math.min(host.maxMiB, asked.maxMiB ?? host.maxMiB) * MIB,
    maxCodeBytes: Math.min(host.maxCodeMiB, asked.maxCodeMiB ?? host.maxCodeMiB) * MIB,
  };
}

/** The budgets this build splits on, and a word to a project that asked a host that does not split. */
export function buildSplitBudget(
  options: AdapterOptions,
  project: ProjectConfig,
): PlanBudget | undefined {
  const asked = project.split !== undefined && project.split !== false;
  if (asked && options.functions?.split === undefined) {
    console.warn(
      `@stayingupwind/adapter: ${project.file ?? 'the project'} asks for functions.split, but this host has no size-based split budgets`,
    );
  }
  return splitBudget(options.functions?.split, project.split);
}
