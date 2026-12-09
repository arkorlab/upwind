import { splitFunctionNameSchema } from '../bundle/carried.ts';
import { compareCodeUnits, encodeUtf8 } from '../util/bytes.ts';
import type { ProjectManifest } from './schema.ts';

type Groups = Record<string, string[]>;
const ROUTING_FIELDS = ['paths', 'pathsWithFunction', 'functionsOnly'] as const;
interface ExactRouting {
  readonly paths: string[];
  readonly pathsWithFunction: Groups;
  readonly functionsOnly: Groups;
}

type ExactMaps = Pick<ProjectManifest, 'exactPathnames' | 'exactFunctions'>;

/** Store a spelling once, keeping membership and placement independent for prerendered members. */
export function packExactRouting(manifest: ExactMaps): ExactRouting | undefined {
  const { exactPathnames, exactFunctions } = manifest;
  if (exactPathnames === undefined || exactFunctions === undefined) return undefined;
  const packed: ExactRouting = {
    paths: [],
    pathsWithFunction: Object.create(null) as Groups,
    functionsOnly: Object.create(null) as Groups,
  };
  let shared = false;
  for (const path of Object.keys(exactFunctions).toSorted(compareCodeUnits)) {
    const owner = exactFunctions[path];
    if (owner === undefined) continue;
    const exact = Object.hasOwn(exactPathnames, path);
    shared ||= exact;
    const groups = exact ? packed.pathsWithFunction : packed.functionsOnly;
    groups[owner] ??= [];
    groups[owner].push(path);
  }
  if (!shared) return undefined;
  for (const path of Object.keys(exactPathnames).toSorted(compareCodeUnits)) {
    if (!Object.hasOwn(exactFunctions, path)) packed.paths.push(path);
  }
  return packed;
}

/** The other fields keep their sizes. Allow for the extra digit of the new schema version. */
export function savesExactRouting(manifest: ExactMaps, packed: ExactRouting): boolean {
  const before = JSON.stringify({
    exactPathnames: manifest.exactPathnames,
    exactFunctions: manifest.exactFunctions,
  });
  const after = JSON.stringify({ exactRouting: packed });
  return encodeUtf8(after).byteLength + 1 < encodeUtf8(before).byteLength;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(): never {
  throw new Error('invalid stored exactRouting');
}

/** Used by both the schema reader and the digest-vouched reader, before either can route. */
export function restoreExactRouting(manifest: Record<string, unknown>): Record<string, unknown> {
  const { exactRouting, ...expanded } = manifest;
  if (
    !record(exactRouting) ||
    !record(manifest['tables']) ||
    Object.hasOwn(manifest, 'exactPathnames') ||
    Object.hasOwn(manifest, 'exactFunctions') ||
    Object.keys(exactRouting).length !== ROUTING_FIELDS.length ||
    ROUTING_FIELDS.some((field) => !Object.hasOwn(exactRouting, field))
  )
    return invalid();
  const app = manifest['app'];
  if (!record(app) || !record(app['functions'])) return invalid();
  const owners = app['functions'];
  const exactPathnames: Record<string, true> = {};
  const exactFunctions: Record<string, string> = {};
  function add(paths: unknown, exact: boolean, owner?: string): void {
    if (!Array.isArray(paths)) return invalid();
    for (const path of paths as unknown[]) {
      if (
        typeof path !== 'string' ||
        !path.startsWith('/') ||
        Object.hasOwn(exactPathnames, path) ||
        Object.hasOwn(exactFunctions, path)
      )
        return invalid();
      if (exact) exactPathnames[path] = true;
      if (owner !== undefined) exactFunctions[path] = owner;
    }
  }
  add(exactRouting['paths'], true);
  for (const field of ['pathsWithFunction', 'functionsOnly'] as const) {
    const groups = exactRouting[field];
    if (!record(groups)) return invalid();
    for (const [owner, paths] of Object.entries(groups)) {
      if (!splitFunctionNameSchema.safeParse(owner).success || !Object.hasOwn(owners, owner)) {
        return invalid();
      }
      add(paths, field === 'pathsWithFunction', owner);
    }
  }
  return { ...expanded, exactPathnames, exactFunctions };
}
