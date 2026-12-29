import type { FunctionsContext } from './app-functions.ts';
import { MAX_FUNCTION_BYTES } from './dependencies.ts';
import type { AdapterOptions } from './index.ts';
import type { PlanBudget } from './plan.ts';
import type { ProjectConfig, ProjectSplit } from './project-config.ts';

/**
 * What a host says about the app Functions it runs (`AdapterOptions.functions`), and what a build
 * makes of it together with the project's own word (`functions.split`): when an application's routes
 * are split across several, and on what budgets.
 *
 * A host has to be able to send each request to the Function its route is in, and to follow a
 * Function that answers that the route is another's (`MISDIRECTED_STATUS`), so nothing is split
 * unless the host asks for it.
 *
 * What makes a build split and what its Functions then stay within are two questions, and a budget
 * answers both only for a project that asked for one. For the rest of a host's projects the first is
 * the limit (`SplitBudget.onlyOverLimit`), since one Function that can be uploaded is started once
 * for the whole application; the second is well under it, for the start and for what a plan misjudges.
 */

const KIB = 1024;
const MIB = KIB * KIB;

/** What a host that can run an application as several app Functions configures the split with. */
export interface SplitOptions {
  /** The most a Function should weigh, in MiB. At most 64, or `limitBytes`. */
  readonly maxMiB: number;
  /** The most code a Function should carry, in MiB: what its start is spent compiling. */
  readonly maxCodeMiB: number;
  /**
   * Which applications are split past those budgets: every one (`all`, the default), or only those
   * whose own configuration asks for it (`opted-in`) — for a host bringing the split in gradually.
   *
   * `over-limit` asks another question of a project that says nothing: not whether it is past the
   * budgets, but whether it can be deployed in one Function at all, with the page bodies the host
   * lets a build leave out of it (`unshippedPrerenderBodies`) left out. Only one that cannot is
   * split. The budgets are then what the Functions of a split aim for rather than what the host
   * allows, so a project's own take their place, up to the limit, instead of only tightening them.
   */
  readonly projects?: 'all' | 'opted-in' | 'over-limit' | undefined;
  /**
   * The most the host takes a Function at, in bytes, where that is less than the platform's limit
   * (`MAX_FUNCTION_BYTES`): what `unshippedPrerenderBodies.limitBytes` says of the same host, for one
   * that leaves no page body to it. The lesser is the limit where both are named (`hostLimit`).
   */
  readonly limitBytes?: number | undefined;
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

/** Who may be split, as `SplitOptions.projects` says it. */
const PROJECTS: ReadonlySet<unknown> = new Set(['all', 'opted-in', 'over-limit', undefined]);

/**
 * The host's options, refused at configuration rather than at the end of a build. `limitBytes` is the
 * most the host takes a Function at, where it names less than the platform's limit (`hostLimit`): a
 * budget past it would put routes together in a Function of a size the same host says it does not
 * take.
 */
export function checkSplitOptions(
  options: SplitOptions | undefined,
  limitBytes = MAX_FUNCTION_BYTES,
): void {
  if (options === undefined) {
    return;
  }
  const { maxMiB, maxCodeMiB, limitBytes: own } = options;
  // Checked as much as the numbers, since configuration need not be typed: a misspelt `opted-in`
  // would split every application past the budgets, the one thing a host bringing the split in
  // gradually asked not to happen.
  const projects: unknown = options.projects;
  if (!PROJECTS.has(projects)) {
    throw new RangeError(
      `@stayingupwind/adapter: functions.split.projects must be 'all', 'opted-in' or 'over-limit', got ${JSON.stringify(projects)}`,
    );
  }
  if (own !== undefined && (!Number.isSafeInteger(own) || own < 1 || own > MAX_FUNCTION_BYTES)) {
    throw new RangeError(
      `@stayingupwind/adapter: functions.split.limitBytes must be a positive integer of at most ${String(MAX_FUNCTION_BYTES)}, got ${String(own)}`,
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
 * The most the host takes an app Function at, in bytes, where it names a size of its own: the
 * lesser, where it names one for its page bodies and one for the split.
 */
export function hostLimit(
  options: Pick<AdapterOptions, 'functions' | 'unshippedPrerenderBodies'>,
): number | undefined {
  const named = [
    options.unshippedPrerenderBodies?.limitBytes,
    options.functions?.split?.limitBytes,
  ].filter((bytes) => bytes !== undefined);
  return named.length === 0 ? undefined : Math.min(...named);
}

/** The budgets a build's Functions are planned on, and what has to be past them for it to split. */
export interface SplitBudget extends PlanBudget {
  /**
   * For a project that did not ask to be split, on a host that splits what it could not run
   * otherwise (`projects: 'over-limit'`): the routes stay in one Function, past the budgets or not,
   * wherever that Function can be brought within the limit. Otherwise they are split as soon as it
   * is past the budgets.
   */
  readonly onlyOverLimit?: true;
}

/**
 * The budgets this build splits on, or `undefined` when it keeps every route in one Function: the
 * host's, tightened by the project's own where it wrote any, and none at all where the host does
 * not split, the project said `false`, or the host splits only projects that ask and this one did
 * not.
 *
 * On a host that splits only what is over the limit, the budgets are not its to insist on: a
 * project's own are taken as written, up to the limit (`limitBytes`), which nothing raises.
 */
export function splitBudget(
  host: SplitOptions | undefined,
  project: ProjectSplit | undefined,
  limitBytes = MAX_FUNCTION_BYTES,
): SplitBudget | undefined {
  if (host === undefined || project === false) {
    return undefined;
  }
  if (project === undefined && host.projects === 'opted-in') {
    return undefined;
  }
  const asked = typeof project === 'object' ? project : {};
  if (host.projects === 'over-limit') {
    return {
      maxBytes: Math.min((asked.maxMiB ?? host.maxMiB) * MIB, limitBytes),
      maxCodeBytes: (asked.maxCodeMiB ?? host.maxCodeMiB) * MIB,
      ...(project === undefined && { onlyOverLimit: true }),
    };
  }
  return {
    maxBytes: Math.min(host.maxMiB, asked.maxMiB ?? host.maxMiB) * MIB,
    maxCodeBytes: Math.min(host.maxCodeMiB, asked.maxCodeMiB ?? host.maxCodeMiB) * MIB,
  };
}

/** The budgets this build splits on, and a word to a project that asked a host that does not split. */
export function buildSplitBudget(
  options: AdapterOptions,
  project: ProjectConfig,
): SplitBudget | undefined {
  const asked = project.split !== undefined && project.split !== false;
  if (asked && options.functions?.split === undefined) {
    console.warn(
      `@stayingupwind/adapter: ${project.file ?? 'the project'} asks for functions.split, but this host has no size-based split budgets`,
    );
  }
  return splitBudget(options.functions?.split, project.split, hostLimit(options));
}

/**
 * What to say of an application past the limit whose routes are in one Function only because its own
 * configuration says so: of everything that would bring it within the limit, that is the least work.
 */
export function unsplitBy(options: AdapterOptions, project: ProjectConfig): string | undefined {
  return options.functions?.split !== undefined && project.split === false
    ? `functions.split is false in ${project.file ?? 'the project'}, which keeps every route in one Worker. Without it, the routes are split across several.`
    : undefined;
}
