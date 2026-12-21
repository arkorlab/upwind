import path from 'node:path';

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
/** A package name or top-level YAML key, after outer quotes are removed. */
const PACKAGE_NAME = /^[\w@./-]+$/u;
/** A colon followed by horizontal whitespace or end-of-line, separating a YAML key from its value. */
const KEY_VALUE = /:(?:[\t ]|$)/u;
/** A comment marker at the start of a line or after horizontal whitespace, as YAML defines it. */
const COMMENT = /(?:^|[\t ])#/u;
/** A YAML document-start marker (`---`) at column 0. */
const DOC_START = /^---(?:[\t ]|$)/u;
/** A YAML document-end marker (`...`) at column 0. */
const DOC_END = /^\.\.\.(?:[\t ]|$)/u;
/** Explicit YAML tags that still denote a boolean scalar. */
const BOOL_TAGS: ReadonlySet<string> = new Set(['!!bool', '!<tag:yaml.org,2002:bool>']);
/** An item of a block sequence, quoted or not, as pnpm 10's `*BuiltDependencies` lists are written. */
const ITEM = /^[\t ]*-[\t ]+([^\t ].*)$/u;
/** What YAML line endings look like on POSIX and Windows. */
const LINE_END = /\r?\n/u;

type Section = 'allowBuilds' | 'builtList' | 'other';

/** The line without a YAML `#` comment or trailing spaces, preserving leading indentation. */
function withoutComment(line: string): string {
  const at = COMMENT.exec(line)?.index;
  return (at === undefined ? line : line.slice(0, at)).trimEnd();
}

/** Unquote a single- or double-quoted token if it names a package or key. */
function packageNameOf(raw: string): string | undefined {
  const trimmed = raw.trim();
  const quoted =
    trimmed.length >= 2 &&
    ((trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('"') && trimmed.endsWith('"')));
  const unwrapped = quoted ? trimmed.slice(1, -1) : trimmed;
  return PACKAGE_NAME.test(unwrapped) ? unwrapped : undefined;
}

/** The key and trimmed value of a YAML mapping entry, where its key is valid. */
function mappingKey(line: string): { readonly key: string; readonly rest: string } | undefined {
  const colon = KEY_VALUE.exec(line)?.index;
  if (colon === undefined) {
    return undefined;
  }
  const key = packageNameOf(line.slice(0, colon));
  return key === undefined ? undefined : { key, rest: line.slice(colon + 1).trim() };
}

/** Add every package name in a single-line YAML flow sequence (`[esbuild, workerd]`). */
function parseFlowList(rest: string, names: Set<string>): void {
  const parts = rest.slice(1, -1).split(',');
  for (const part of parts) {
    const name = packageNameOf(part);
    if (name !== undefined) {
      names.add(name);
    }
  }
}

/** Count leading horizontal-whitespace characters in a line. */
function indentOf(line: string): number {
  let count = 0;
  while (line[count] === ' ' || line[count] === '\t') {
    count += 1;
  }
  return count;
}

/** Strip leading YAML `&anchor` and `!tag` properties, preserving the last explicit tag. */
function stripNodeProperties(raw: string): {
  readonly value: string;
  readonly tag: string | undefined;
} {
  let rest = raw.trimStart();
  let tag: string | undefined;
  while (rest.startsWith('&') || rest.startsWith('!')) {
    const space = /[\t ]/u.exec(rest)?.index;
    const token = space === undefined ? rest : rest.slice(0, space);
    if (token.startsWith('!')) {
      tag = token;
    }
    if (space === undefined) {
      return { value: '', tag };
    }
    rest = rest.slice(space).trimStart();
  }
  return { value: rest, tag };
}

/** Whether a node tag allows interpreting the scalar `true` as a YAML boolean. */
function allowsBoolTag(tag: string | undefined): boolean {
  return tag === undefined || BOOL_TAGS.has(tag);
}

function bracketDelta(char: string | undefined): number {
  if (char === '{' || char === '[') {
    return 1;
  }
  return char === '}' || char === ']' ? -1 : 0;
}

/** Net change in YAML flow nesting (`{`/`[` minus `}`/`]`) outside quoted strings. */
function flowDelta(text: string): number {
  let delta = 0;
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== undefined) {
      if (quote === '"' && char === '\\') {
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
    } else {
      delta += bracketDelta(char);
    }
  }
  return delta;
}

/** Extract a YAML flow-mapping key, including JSON-style quoted keys with no space after `:`. */
function flowMapKey(part: string): string | undefined {
  const trimmed = part.trim();
  const standard = mappingKey(trimmed);
  if (standard !== undefined) {
    return standard.key;
  }
  const colon = trimmed.indexOf(':');
  if (colon < 2) {
    return undefined;
  }
  const rawKey = trimmed.slice(0, colon).trimEnd();
  const quoted =
    (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
    (rawKey.startsWith("'") && rawKey.endsWith("'"));
  return quoted ? packageNameOf(rawKey) : undefined;
}

/** Add every key in a single-line YAML flow mapping (`{ esbuild: true, workerd: false }`). */
function parseFlowMap(rest: string, names: Set<string>): void {
  const parts = rest.slice(1, -1).split(',');
  for (const part of parts) {
    const key = flowMapKey(part);
    if (key !== undefined) {
      names.add(key);
    }
  }
}

/** Update the active section for a root-level line, recording inline flow entries at once. */
function topLevelSection(line: string, names: Set<string>): Section {
  const entry = mappingKey(line);
  if (entry === undefined) {
    return 'other';
  }
  const value = stripNodeProperties(entry.rest).value;
  if (entry.key === 'allowBuilds') {
    if (value === '') {
      return 'allowBuilds';
    }
    if (value.startsWith('{') && value.endsWith('}')) {
      parseFlowMap(value, names);
    }
    return 'other';
  }
  if (entry.key.endsWith('BuiltDependencies')) {
    if (value === '') {
      return 'builtList';
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      parseFlowList(value, names);
    }
    return 'other';
  }
  return 'other';
}

/** Match a leading `---` or `...` marker, returning any trailing content on the same line. */
function docBoundary(line: string): { readonly rest: string } | undefined {
  if (DOC_END.test(line)) {
    return { rest: '' };
  }
  return DOC_START.test(line) ? { rest: line.slice('---'.length).trimStart() } : undefined;
}

function isFlowCollection(line: string): boolean {
  const { value } = stripNodeProperties(line);
  return value.startsWith('{') || value.startsWith('[');
}

/** Yield non-empty, comment-stripped YAML lines with indentation, skipping flow continuations. */
function* yamlLines(
  yaml: string,
): Generator<{ readonly line: string; readonly indent: number } | undefined> {
  let flowDepth = 0;
  for (const rawLine of yaml.split(LINE_END)) {
    let line = withoutComment(rawLine);
    if (line === '') {
      continue;
    }
    const boundary = docBoundary(line);
    if (boundary !== undefined) {
      flowDepth = 0;
      yield;
      line = boundary.rest;
      if (line === '') {
        continue;
      }
    }
    const delta = flowDelta(line);
    if (flowDepth > 0) {
      flowDepth = Math.max(0, flowDepth + delta);
      continue;
    }
    if (delta > 0) {
      flowDepth = delta;
    }
    if (isFlowCollection(line)) {
      continue;
    }
    yield { line, indent: indentOf(line) };
  }
}

interface AllBuildsState {
  readonly mode: 'idle' | 'pending' | 'candidate';
  readonly tag: string | undefined;
}

const IDLE_ALL_BUILDS: AllBuildsState = { mode: 'idle', tag: undefined };

/** Evaluate a scalar (with optional inherited tag) as a boolean-true candidate or pending line. */
function evalAllBuildsValue(raw: string, inheritedTag: string | undefined): AllBuildsState {
  const parsed = stripNodeProperties(raw);
  const tag = parsed.tag ?? inheritedTag;
  if (parsed.value === '') {
    return { mode: 'pending', tag };
  }
  return parsed.value === 'true' && allowsBoolTag(tag)
    ? { mode: 'candidate', tag: undefined }
    : IDLE_ALL_BUILDS;
}

/** Decide whether a root-level mapping line turns `dangerouslyAllowAllBuilds` on or awaits its next line. */
function rootAllBuildsState(text: string): AllBuildsState {
  const entry = mappingKey(text);
  return entry?.key === 'dangerouslyAllowAllBuilds'
    ? evalAllBuildsValue(entry.rest, undefined)
    : IDLE_ALL_BUILDS;
}

/** Whether a `pnpm-workspace.yaml` sets `dangerouslyAllowAllBuilds: true` at root level. */
function allowsAllBuilds(yaml: string): boolean {
  let rootIndent: number | undefined;
  let state: AllBuildsState = IDLE_ALL_BUILDS;
  for (const item of yamlLines(yaml)) {
    if (item === undefined) {
      if (state.mode === 'candidate') {
        return true;
      }
      rootIndent = undefined;
      state = IDLE_ALL_BUILDS;
      continue;
    }
    rootIndent ??= item.indent;
    const text = item.line.slice(item.indent);
    if (item.indent > rootIndent) {
      state = state.mode === 'pending' ? evalAllBuildsValue(text, state.tag) : IDLE_ALL_BUILDS;
      continue;
    }
    if (state.mode === 'candidate') {
      return true;
    }
    state = item.indent === rootIndent ? rootAllBuildsState(text) : IDLE_ALL_BUILDS;
  }
  return state.mode === 'candidate';
}

/** Record a block sequence item if `line` is one, returning whether it matched. */
function readListItem(line: string, names: Set<string>): boolean {
  const item = ITEM.exec(line)?.[1];
  if (item === undefined) {
    return false;
  }
  const name = packageNameOf(item);
  if (name !== undefined) {
    names.add(name);
  }
  return true;
}

/** Record a key from an indented `allowBuilds` entry line. */
function readAllowBuildKey(text: string, names: Set<string>): void {
  const key = mappingKey(text)?.key;
  if (key !== undefined) {
    names.add(key);
  }
}

/** The packages a `pnpm-workspace.yaml` answers: `allowBuilds` keys and `*BuiltDependencies` items. */
function answeredIn(yaml: string): Set<string> {
  const names = new Set<string>();
  let rootIndent: number | undefined;
  let section: Section = 'other';
  for (const item of yamlLines(yaml)) {
    if (item === undefined) {
      rootIndent = undefined;
      section = 'other';
      continue;
    }
    rootIndent ??= item.indent;
    if (section === 'builtList' && item.indent >= rootIndent && readListItem(item.line, names)) {
      continue;
    }
    if (item.indent <= rootIndent) {
      section =
        item.indent === rootIndent ? topLevelSection(item.line.slice(item.indent), names) : 'other';
      continue;
    }
    if (section === 'allowBuilds') {
      readAllowBuildKey(item.line.slice(item.indent), names);
    }
  }
  return names;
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
    // Only a file that is not there is one to create: one there and unread is added to, as it is.
    present = !(error instanceof Error && 'code' in error && error.code === 'ENOENT');
  }
  if (allowsAllBuilds(yaml)) {
    return undefined;
  }
  const answered = answeredIn(yaml);
  for (const name of answeredInManifest(facts)) {
    answered.add(name);
  }
  const missing = ANSWERS.filter(([name]) => !answered.has(name));
  if (missing.length === 0) {
    return undefined;
  }
  const entries = missing.map(([name, runs]) => `\`${name}: ${String(runs)}\``).join(' and ');
  const where = present
    ? `add ${entries} under \`allowBuilds:\` in ${file} (adding \`allowBuilds:\` only if it has none)`
    : `create ${file} with \`packages: []\` and, under \`allowBuilds:\`, ${entries}`;
  return `before you install: pnpm 11 and later stop an install at a build script nobody answered, and upwind brings these — ${where}. esbuild's script puts its binary in place for Wrangler; workerd's only copies one Miniflare finds without it. create-upwind writes the same`;
}
