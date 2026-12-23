import path from 'node:path';

import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml';

import { readProjectFile } from './files.ts';
import type { ProjectFacts } from './project.ts';

/**
 * The build scripts an app installed with pnpm has to answer once it depends on upwind. pnpm runs no
 * dependency's install script it was not told it may, and from pnpm 11 it refuses to finish an
 * install while any is left asking (`ERR_PNPM_IGNORED_BUILDS`). upwind brings two that ask: esbuild,
 * whose script puts its platform binary in place for Wrangler, and workerd, whose script only copies
 * a binary Miniflare finds without it. These are create-upwind's answers, and this repository's.
 *
 * migrate does not write YAML: where the answers are missing, it names them as a step of the
 * person's, in the file pnpm reads its settings from.
 */
const ANSWERS: readonly (readonly [string, boolean])[] = [
  ['esbuild', true],
  ['workerd', false],
];

const FILE = 'pnpm-workspace.yaml';
/** Bound YAML alias expansion when converting build-setting nodes from an untrusted checkout. */
const MAX_ALIAS_COUNT = 25;
/** First pnpm major that replaced legacy `*BuiltDependencies` lists with `allowBuilds`. */
const PNPM_ALLOW_BUILDS_ONLY_MAJOR = 11;
const YAML_TAG_PREFIX = 'tag:yaml.org,2002:';
const STANDARD_TAGS = new Set(['bool', 'float', 'int', 'map', 'null', 'seq', 'str']);
type YamlDoc = ReturnType<typeof parseDocument>;
type Ok<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

type LocationMode = 'alias' | 'inherited' | 'replace-allow-builds-null' | 'replace-root-null';
interface BuildAnswers {
  readonly allowAll: boolean;
  readonly answered: Set<string>;
  readonly undecided: Set<string>;
  readonly mode?: LocationMode | undefined;
}
type WorkspaceBuilds = (BuildAnswers & { readonly kind: 'ok' }) | { readonly kind: 'invalid' };

interface BuildState {
  readonly answered: Set<string>;
  readonly undecided: Set<string>;
  readonly includeLegacyLists: boolean;
  readonly hasTagWarnings: boolean;
  mode: LocationMode | undefined;
}

interface StepLocation {
  readonly file: string;
  readonly present: boolean;
  readonly mode: LocationMode | undefined;
  readonly missing: readonly (readonly [string, boolean])[];
  readonly toReplace: readonly (readonly [string, boolean])[];
  readonly toAdd: readonly (readonly [string, boolean])[];
}

function pnpmMajorIn(manifest: Readonly<Record<string, unknown>> | undefined): number | undefined {
  const named = typeof manifest?.['packageManager'] === 'string' ? manifest['packageManager'] : '';
  const match = /^pnpm@v?(\d{1,9})(?:\.\d{1,9}){0,2}(?:[-+]|$)/iu.exec(named.trim());
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

async function pinnedPnpmMajor(
  projectDir: string,
  facts: ProjectFacts,
): Promise<number | undefined> {
  const direct = pnpmMajorIn(facts.packageJson?.value);
  if (facts.workspaceRoot === undefined || facts.workspaceRoot === '.') {
    return direct;
  }
  try {
    const text = await readProjectFile(path.join(projectDir, facts.workspaceRoot, 'package.json'));
    const parsed: unknown = JSON.parse(text);
    const root =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? pnpmMajorIn(parsed as Readonly<Record<string, unknown>>)
        : undefined;
    return root ?? direct;
  } catch {
    return direct;
  }
}

interface RootEntry {
  readonly node: unknown;
  readonly local: boolean;
}

interface AliasBudget {
  count: number;
}
interface RootCollectContext {
  readonly seen: Set<string>;
  readonly entries: Map<string, RootEntry>;
  readonly includeLegacyLists: boolean;
  readonly hasTagWarnings: boolean;
  readonly aliases: AliasBudget;
}
function isMergeKey(k: unknown): boolean {
  return isScalar(k) && typeof k.value === 'symbol' && k.value.description === '<<';
}
function isUnresolvedTag(n: unknown): boolean {
  return (
    isNode(n) &&
    typeof n.tag === 'string' &&
    !(n.tag.startsWith(YAML_TAG_PREFIX) && STANDARD_TAGS.has(n.tag.slice(YAML_TAG_PREFIX.length)))
  );
}
function isBuildSettingKey(key: string, includeLegacyLists: boolean): boolean {
  return (
    key === 'dangerouslyAllowAllBuilds' ||
    key === 'allowBuilds' ||
    (includeLegacyLists && key.endsWith('BuiltDependencies'))
  );
}

function unwrapAlias(doc: YamlDoc, node: unknown, aliases: AliasBudget): Ok<unknown> {
  let current: unknown = node;
  while (isAlias(current)) {
    const target = (aliases.count += 1) > MAX_ALIAS_COUNT ? undefined : current.resolve(doc);
    if (target === undefined) {
      return { ok: false };
    }
    current = target;
  }
  return { ok: true, value: current };
}

function hasUnresolvedTag(doc: YamlDoc, node: unknown, aliases: AliasBudget): boolean {
  const unwrapped = unwrapAlias(doc, node, aliases);
  if (!unwrapped.ok || isUnresolvedTag(unwrapped.value)) {
    return true;
  }
  if (isMap(unwrapped.value)) {
    return unwrapped.value.items.some(
      (p) => hasUnresolvedTag(doc, p.key, aliases) || hasUnresolvedTag(doc, p.value, aliases),
    );
  }
  return (
    isSeq(unwrapped.value) && unwrapped.value.items.some((i) => hasUnresolvedTag(doc, i, aliases))
  );
}

function resolveStringKey(
  doc: YamlDoc,
  key: unknown,
  aliases: AliasBudget,
  checkTags = false,
): Ok<string | undefined> {
  const unwrapped = unwrapAlias(doc, key, aliases);
  if (!unwrapped.ok || (checkTags && isUnresolvedTag(unwrapped.value))) {
    return { ok: false };
  }
  return {
    ok: true,
    value:
      isScalar(unwrapped.value) && typeof unwrapped.value.value === 'string'
        ? unwrapped.value.value
        : undefined,
  };
}

function resolveMergeMaps(
  doc: YamlDoc,
  value: unknown,
  aliases: AliasBudget,
): YAMLMap[] | undefined {
  const unwrapped = unwrapAlias(doc, value, aliases);
  if (!unwrapped.ok) {
    return undefined;
  }
  if (isMap(unwrapped.value)) {
    return [unwrapped.value];
  }
  if (!isSeq(unwrapped.value)) {
    return undefined;
  }
  const maps: YAMLMap[] = [];
  for (const item of unwrapped.value.items) {
    const resolved = unwrapAlias(doc, item, aliases);
    if (!resolved.ok || !isMap(resolved.value)) {
      return undefined;
    }
    maps.push(resolved.value);
  }
  return maps;
}

function readMapEntries(
  doc: YamlDoc,
  map: YAMLMap,
  aliases: AliasBudget,
  checkTags = false,
): Map<string, unknown> | undefined {
  const entries = new Map<string, unknown>();
  for (const pair of map.items) {
    const resolved = resolveStringKey(doc, pair.key, aliases, checkTags);
    if (!resolved.ok) {
      return undefined;
    }
    if (resolved.value === undefined) {
      continue;
    }
    if (entries.has(resolved.value)) {
      return undefined;
    }
    entries.set(resolved.value, pair.value);
  }
  return entries;
}

function mergeSources(
  doc: YamlDoc,
  map: YAMLMap,
  aliases: AliasBudget,
  checkTags: boolean,
): YAMLMap[] | undefined {
  const result: YAMLMap[] = [];
  for (const pair of map.items) {
    if (!isMergeKey(pair.key)) {
      continue;
    }
    if (checkTags && isUnresolvedTag(pair.value)) {
      return undefined;
    }
    const sources = resolveMergeMaps(doc, pair.value, aliases);
    if (sources === undefined || (checkTags && sources.some((s) => isUnresolvedTag(s)))) {
      return undefined;
    }
    result.push(...sources);
  }
  return result;
}

function collectRootEntries(
  doc: YamlDoc,
  map: YAMLMap,
  ctx: RootCollectContext,
  local: boolean,
): 'ok' | 'invalid' {
  const own = readMapEntries(doc, map, ctx.aliases, ctx.hasTagWarnings);
  if (own === undefined) {
    return 'invalid';
  }
  for (const [key, value] of own) {
    if (!ctx.seen.has(key)) {
      ctx.seen.add(key);
      if (isBuildSettingKey(key, ctx.includeLegacyLists)) {
        ctx.entries.set(key, { node: value, local });
      }
    }
  }
  const sources = mergeSources(doc, map, ctx.aliases, ctx.hasTagWarnings);
  if (sources === undefined) {
    return 'invalid';
  }
  return sources.every((source) => collectRootEntries(doc, source, ctx, false) === 'ok')
    ? 'ok'
    : 'invalid';
}

function validateMapKeys(
  doc: YamlDoc,
  map: YAMLMap,
  aliases: AliasBudget,
): Set<string> | undefined {
  const own = readMapEntries(doc, map, aliases);
  const sources = own === undefined ? undefined : mergeSources(doc, map, aliases, false);
  if (
    own === undefined ||
    sources === undefined ||
    sources.some((s) => validateMapKeys(doc, s, aliases) === undefined)
  ) {
    return undefined;
  }
  return new Set(own.keys());
}

function addAllowBuilds(
  allowBuilds: unknown,
  localKeys: ReadonlySet<string>,
  state: BuildState,
): 'ok' | 'invalid' {
  if (!(allowBuilds instanceof Map)) {
    return 'invalid';
  }
  for (const [key, value] of allowBuilds) {
    if (typeof key === 'string') {
      if (typeof value === 'boolean') {
        state.answered.add(key);
      } else if (localKeys.has(key)) {
        state.undecided.add(key);
      }
    }
  }
  return 'ok';
}

function applyAllowBuilds(
  doc: YamlDoc,
  entry: RootEntry,
  value: unknown,
  state: BuildState,
): 'ok' | 'invalid' {
  if (value === null) {
    const emptyEditable =
      isScalar(entry.node) && entry.node.source === '' && entry.node.tag === undefined;
    if (!emptyEditable && entry.local) {
      state.mode = 'replace-allow-builds-null';
    }
    return 'ok';
  }
  if (!(value instanceof Map)) {
    return 'invalid';
  }
  if (!entry.local) {
    state.mode = 'inherited';
  } else if (isAlias(entry.node)) {
    state.mode = 'alias';
  }
  const aliases: AliasBudget = { count: 0 };
  const unwrapped = unwrapAlias(doc, entry.node, aliases);
  const localKeys =
    unwrapped.ok && isMap(unwrapped.value)
      ? validateMapKeys(doc, unwrapped.value, aliases)
      : undefined;
  return localKeys === undefined ? 'invalid' : addAllowBuilds(value, localKeys, state);
}

/** Convert and apply one top-level build-setting entry, returning whether `dangerouslyAllowAllBuilds` is true. */
function applyBuildEntry(
  doc: YamlDoc,
  key: string,
  entry: RootEntry,
  state: BuildState,
): 'ok' | 'allow-all' | 'invalid' {
  if (!isNode(entry.node)) {
    return 'ok';
  }
  if (state.hasTagWarnings && hasUnresolvedTag(doc, entry.node, { count: 0 })) {
    return 'invalid';
  }
  let value: unknown;
  try {
    value = entry.node.toJS(doc, { mapAsMap: true, maxAliasCount: MAX_ALIAS_COUNT });
  } catch {
    return 'invalid';
  }
  if (key === 'dangerouslyAllowAllBuilds') {
    return value === true ? 'allow-all' : 'ok';
  }
  if (key === 'allowBuilds') {
    return applyAllowBuilds(doc, entry, value, state);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') {
        state.answered.add(item);
      }
    }
  }
  return 'ok';
}

/**
 * Parse `pnpm-workspace.yaml` as a YAML AST and convert only the build-setting values, so unrelated
 * aliases (for example in `catalog` / `catalogs`) do not exhaust the alias budget while syntax and
 * duplicate-key errors still report the file as unverified.
 */
function emptyBuilds(mode?: LocationMode): WorkspaceBuilds {
  return { kind: 'ok', allowAll: false, answered: new Set(), undecided: new Set(), mode };
}

function readWorkspaceBuilds(yaml: string, includeLegacyLists: boolean): WorkspaceBuilds {
  const doc = parseDocument(yaml, { logLevel: 'silent', merge: true, schema: 'core' });
  const hasTagWarnings = doc.warnings.some((warning) => warning.code === 'TAG_RESOLVE_FAILED');
  if (doc.errors.length > 0 || (hasTagWarnings && isUnresolvedTag(doc.contents))) {
    return { kind: 'invalid' };
  }
  if (doc.contents === null) {
    return emptyBuilds();
  }
  if (isScalar(doc.contents) && doc.contents.value === null) {
    const explicit =
      doc.contents.source !== '' ||
      doc.contents.tag !== undefined ||
      doc.contents.anchor !== undefined;
    return emptyBuilds(explicit ? 'replace-root-null' : undefined);
  }
  if (!isMap(doc.contents)) {
    return { kind: 'invalid' };
  }
  const ctx: RootCollectContext = {
    seen: new Set(),
    entries: new Map(),
    includeLegacyLists,
    hasTagWarnings,
    aliases: { count: 0 },
  };
  if (collectRootEntries(doc, doc.contents, ctx, true) === 'invalid') {
    return { kind: 'invalid' };
  }
  const state: BuildState = {
    answered: new Set(),
    undecided: new Set(),
    includeLegacyLists,
    hasTagWarnings,
    mode: undefined,
  };
  let allowAll = false;
  for (const [key, entry] of ctx.entries) {
    const outcome = applyBuildEntry(doc, key, entry, state);
    if (outcome === 'invalid') {
      return { kind: 'invalid' };
    }
    allowAll ||= outcome === 'allow-all';
  }
  return {
    kind: 'ok',
    allowAll,
    answered: state.answered,
    undecided: state.undecided,
    mode: state.mode,
  };
}

/** The packages a manifest's `pnpm` field answers, in the lists pnpm 10 read from there. */
function answeredInManifest(facts: ProjectFacts): string[] {
  const settings = facts.packageJson?.value['pnpm'];
  if (typeof settings !== 'object' || settings === null) {
    return [];
  }
  return Object.entries(settings).flatMap(([key, value]) => {
    return key.endsWith('BuiltDependencies') && Array.isArray(value)
      ? value.filter((name): name is string => typeof name === 'string')
      : [];
  });
}

function formatEntries(entries: readonly (readonly [string, boolean])[]): string {
  return entries.map(([name, runs]) => `\`${name}: ${String(runs)}\``).join(' and ');
}

function formatScopedEdit(location: StepLocation, target: string, suffix: string): string {
  const { toReplace, toAdd } = location;
  if (toReplace.length === 0) {
    return `add ${formatEntries(toAdd)} to ${target}${suffix}`;
  }
  const noun = toReplace.length === 1 ? 'entry' : 'entries';
  const replaceText = `replace the undecided ${noun} in ${target} with ${formatEntries(toReplace)}`;
  return toAdd.length === 0
    ? `${replaceText}${suffix}`
    : `${replaceText} and add ${formatEntries(toAdd)} there${suffix}`;
}

function describeLocation(location: StepLocation): string {
  const { file, present, mode, missing, toReplace, toAdd } = location;
  if (!present) {
    return `create ${file} with \`packages: []\` and, under \`allowBuilds:\`, ${formatEntries(missing)}`;
  }
  if (mode === 'replace-root-null') {
    return `replace the null value in ${file} with \`packages: []\` and, under \`allowBuilds:\`, ${formatEntries(missing)}`;
  }
  if (mode === 'replace-allow-builds-null') {
    return `replace the null \`allowBuilds:\` value in ${file} with a mapping containing ${formatEntries(missing)}`;
  }
  if (mode === 'alias') {
    return formatScopedEdit(
      location,
      `the anchored mapping referenced by \`allowBuilds:\` in ${file}`,
      ' (or replace the `allowBuilds:` alias with a mapping that keeps its existing entries)',
    );
  }
  if (mode === 'inherited') {
    return formatScopedEdit(
      location,
      `the inherited \`allowBuilds:\` mapping in ${file}`,
      ' (or add a top-level `allowBuilds:` block that includes any inherited entries too)',
    );
  }
  if (toReplace.length === 0) {
    return `add ${formatEntries(toAdd)} under \`allowBuilds:\` in ${file} (adding \`allowBuilds:\` only if it has none)`;
  }
  const noun = toReplace.length === 1 ? 'entry' : 'entries';
  const replace = `replace the undecided ${noun} under \`allowBuilds:\` in ${file} with ${formatEntries(toReplace)}`;
  return toAdd.length === 0 ? replace : `${replace} and add ${formatEntries(toAdd)} there`;
}

function unverifiedYamlMessage(file: string): string {
  return `before you install: ${file} could not be parsed as valid YAML (for example, due to a syntax error or duplicate keys), so upwind migrate could not verify its build-script settings — fix ${file} and run upwind migrate again so pnpm 11 and later have answers for esbuild and workerd`;
}

/**
 * The step that answers the build scripts upwind brings, for an app installed with pnpm whose
 * settings leave any of them unanswered; nothing where they are answered, or pnpm is not the manager.
 * The settings are read where pnpm reads them: the workspace's `pnpm-workspace.yaml` for an app
 * inside one, the app's own otherwise.
 */
export async function pnpmBuildsStep(
  projectDir: string,
  facts: ProjectFacts,
): Promise<string | undefined> {
  if (facts.manager.name !== 'pnpm') {
    return undefined;
  }
  const workspace = facts.workspaceRoot ?? '.';
  const file = path.join(workspace, FILE);
  let yaml = '';
  let present = true;
  try {
    yaml = await readProjectFile(path.join(projectDir, file));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      return `before you install: ${file} could not be read, so upwind migrate could not verify its build-script settings — fix ${file} and run upwind migrate again so pnpm 11 and later have answers for esbuild and workerd`;
    }
    present = false;
  }
  const includeLegacyLists =
    ((await pinnedPnpmMajor(projectDir, facts)) ?? 0) < PNPM_ALLOW_BUILDS_ONLY_MAJOR;
  const workspaceBuilds = readWorkspaceBuilds(yaml, includeLegacyLists);
  if (workspaceBuilds.kind === 'invalid') {
    return unverifiedYamlMessage(file);
  }
  if (workspaceBuilds.allowAll) {
    return undefined;
  }
  const answered = workspaceBuilds.answered;
  if (includeLegacyLists) {
    for (const name of answeredInManifest(facts)) {
      answered.add(name);
    }
  }
  const missing = ANSWERS.filter(([name]) => !answered.has(name));
  if (missing.length === 0) {
    return undefined;
  }
  const toReplace = missing.filter(([name]) => workspaceBuilds.undecided.has(name));
  const toAdd = missing.filter(([name]) => !workspaceBuilds.undecided.has(name));
  const where = describeLocation({
    file,
    present,
    mode: workspaceBuilds.mode,
    missing,
    toReplace,
    toAdd,
  });
  return `before you install: pnpm 11 and later stop an install at a build script nobody answered, and upwind brings these — ${where}. esbuild's script puts its binary in place for Wrangler; workerd's only copies one Miniflare finds without it. create-upwind writes the same`;
}
