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
/** A leading horizontal-whitespace character, marking an indented YAML line. */
const INDENTED = /^[\t ]/u;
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

/** Add every key in a single-line YAML flow mapping (`{ esbuild: true, workerd: false }`). */
function parseFlowMap(rest: string, names: Set<string>): void {
  const parts = rest.slice(1, -1).split(',');
  for (const part of parts) {
    const entry = mappingKey(part.trim());
    if (entry !== undefined) {
      names.add(entry.key);
    }
  }
}

/** Update the active section for a column-0 line, recording inline flow entries at once. */
function topLevelSection(line: string, names: Set<string>): Section {
  const entry = mappingKey(line);
  if (entry === undefined) {
    return 'other';
  }
  if (entry.key === 'allowBuilds') {
    if (entry.rest === '') {
      return 'allowBuilds';
    }
    if (entry.rest.startsWith('{') && entry.rest.endsWith('}')) {
      parseFlowMap(entry.rest, names);
    }
    return 'other';
  }
  if (entry.key.endsWith('BuiltDependencies')) {
    if (entry.rest === '') {
      return 'builtList';
    }
    if (entry.rest.startsWith('[') && entry.rest.endsWith(']')) {
      parseFlowList(entry.rest, names);
    }
    return 'other';
  }
  return 'other';
}

/** Whether a `pnpm-workspace.yaml` sets `dangerouslyAllowAllBuilds: true` at top level. */
function allowsAllBuilds(yaml: string): boolean {
  for (const rawLine of yaml.split(LINE_END)) {
    const line = withoutComment(rawLine);
    if (line === '' || INDENTED.test(line)) {
      continue;
    }
    const entry = mappingKey(line);
    if (entry?.key === 'dangerouslyAllowAllBuilds' && entry.rest === 'true') {
      return true;
    }
  }
  return false;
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

/** The packages a `pnpm-workspace.yaml` answers: `allowBuilds` keys and `*BuiltDependencies` items. */
function answeredIn(yaml: string): Set<string> {
  const names = new Set<string>();
  let section: Section = 'other';
  for (const rawLine of yaml.split(LINE_END)) {
    const line = withoutComment(rawLine);
    if (line === '' || (section === 'builtList' && readListItem(line, names))) {
      continue;
    }
    if (!INDENTED.test(line)) {
      section = topLevelSection(line, names);
      continue;
    }
    if (section === 'allowBuilds') {
      const key = mappingKey(line)?.key;
      if (key !== undefined) {
        names.add(key);
      }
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
