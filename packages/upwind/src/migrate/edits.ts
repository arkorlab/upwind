import { applyEdits, type FormattingOptions, modify } from 'jsonc-parser';

import type { ProjectFacts, ReadFile } from './project.ts';

/**
 * What `upwind migrate` would change, file by file — and only these files, and only these parts of
 * them: `upwind` and `@stayingupwind/adapter` at this CLI's version, the `dev` and `build` scripts,
 * the adapter in `next.config`, and the build's folders in `.gitignore`. The application's own code,
 * its other scripts and dependencies, its flags, comments and wrappers, and `vercel.json` are left
 * as they are.
 *
 * What cannot be changed safely is not changed: it is a manual step, with the line to write. Every
 * edit is planned from the file as it was read, and running the plan again on its own result plans
 * nothing: an edit that is there already is not made twice.
 */

export interface FileEdit {
  readonly file: string;
  /** The file as it was read; none where it is made. */
  readonly before: string | undefined;
  readonly after: string;
  /** What changes, in a line each. */
  readonly what: readonly string[];
}

export interface EditPlan {
  readonly edits: readonly FileEdit[];
  /** What the person has to do themselves, each with why. */
  readonly manual: readonly string[];
}

/** A dependency installed from somewhere other than the registry, by its specifier. */
const LOCAL_SPECIFIER = /^(?:workspace:|file:|link:|portal:|git[+:]|github:|https?:|npm:)/u;

/** The adapter as `next.config` names it, as `create-upwind` writes it. */
const ADAPTER = '@stayingupwind/adapter';

/** How a JSON file is written: what an edit of it keeps to, so that only the edit is a change. */
function formattingOf(text: string): FormattingOptions {
  const indent = /\n([\t ]+)"/u.exec(text)?.[1] ?? '  ';
  return {
    insertSpaces: !indent.startsWith('\t'),
    tabSize: indent.startsWith('\t') ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };
}

/** A script as `upwind` would run it, or why it cannot be rewritten safely. */
export function rewriteScript(
  kind: 'build' | 'dev',
  script: string,
): { readonly script: string } | { readonly manual: string } {
  const trimmed = script.trim();
  if (/^upwind\s+(?:dev|build)\b/u.test(trimmed)) {
    return { script };
  }
  const tokens = trimmed.split(/\s+/u);
  if (tokens[0] !== 'next' || tokens[1] !== kind) {
    return {
      manual: `the ${kind} script is \`${trimmed}\`, which runs more than \`next ${kind}\`: put \`upwind ${kind}\` where it runs \`next ${kind}\` yourself`,
    };
  }
  const rest = tokens.slice(2);
  const kept: string[] = [];
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index] ?? '';
    const valued = kind === 'dev' && /^(?:-p|--port|-H|--hostname)$/u.test(token);
    const inline = kind === 'dev' && /^(?:--port|--hostname)=\S+$/u.test(token);
    if (valued && rest[index + 1] !== undefined) {
      kept.push(token, rest[index + 1] ?? '');
      index += 1;
    } else if (inline || (!token.startsWith('-') && kept.every((word) => word.startsWith('-')))) {
      kept.push(token);
    } else {
      const turbopack = /^--turbo(?:pack)?$/u.test(token)
        ? '; upwind dev runs Turbopack, Next.js’s default, so leaving it out changes nothing'
        : '';
      return {
        manual: `the ${kind} script passes \`${token}\` to \`next ${kind}\`, which \`upwind ${kind}\` does not take: change \`${trimmed}\` yourself (\`upwind ${kind} --help\` lists what it takes)${turbopack}`,
      };
    }
  }
  return { script: ['upwind', kind, ...kept].join(' ') };
}

/** How the edits of `package.json` are collected: set a key, say what changed, leave a step. */
interface ManifestEditing {
  readonly set: (at: readonly string[], value: string) => void;
  readonly what: string[];
  readonly manual: string[];
}

/** The two packages at this version, where each is from the registry; one from elsewhere stays. */
function pinPackages(
  manifest: Readonly<Record<string, unknown>>,
  version: string,
  editing: ManifestEditing,
): void {
  const listed = (list: string): Readonly<Record<string, unknown>> => {
    const value = manifest[list];
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  };
  for (const name of ['upwind', ADAPTER]) {
    // Where it is listed already, it stays in that list; otherwise it is a dev dependency.
    const list = listed('dependencies')[name] === undefined ? 'devDependencies' : 'dependencies';
    const current = listed(list)[name];
    if (current === version) {
      continue;
    }
    // A workspace's own copy, a file, a link or a repository: someone chose it, and it stays.
    if (typeof current === 'string' && LOCAL_SPECIFIER.test(current)) {
      const other = name === ADAPTER ? 'upwind' : ADAPTER;
      editing.manual.push(
        `${name} is installed from \`${current}\`, which is left as it is: keep it at the same version as ${other}`,
      );
      continue;
    }
    editing.set([list, name], version);
    const change = typeof current === 'string' ? `${current} →` : 'added at';
    editing.what.push(`${name} ${change} ${version}`);
  }
}

/** The dev and build scripts, where each runs `next` alone; any other is a step. */
function rewriteScripts(scripts: Readonly<Record<string, string>>, editing: ManifestEditing): void {
  for (const kind of ['dev', 'build'] as const) {
    const current = scripts[kind];
    if (current === undefined) {
      editing.set(['scripts', kind], `upwind ${kind}`);
      editing.what.push(`scripts.${kind} added: upwind ${kind}`);
      continue;
    }
    const rewritten = rewriteScript(kind, current);
    if ('manual' in rewritten) {
      editing.manual.push(rewritten.manual);
    } else if (rewritten.script !== current) {
      editing.set(['scripts', kind], rewritten.script);
      editing.what.push(`scripts.${kind}: ${current} → ${rewritten.script}`);
    }
  }
}

/** `package.json`: the two packages at this version, and the dev and build scripts. */
function manifestEdit(
  facts: ProjectFacts,
  version: string,
  manual: string[],
): FileEdit | undefined {
  const read = facts.packageJson;
  if (read === undefined) {
    return undefined;
  }
  const formatting = formattingOf(read.text);
  let text = read.text;
  const editing: ManifestEditing = {
    set: (at, value) => {
      text = applyEdits(text, modify(text, [...at], value, { formattingOptions: formatting }));
    },
    what: [],
    manual,
  };
  pinPackages(read.value, version, editing);
  rewriteScripts(facts.scripts, editing);
  if (editing.what.length === 0) {
    return undefined;
  }
  return { file: read.file, before: read.text, after: text, what: editing.what };
}

/** Whether `next.config` is read as an ES module. */
function esm(facts: ProjectFacts, file: string): boolean {
  if (file.endsWith('.cjs')) {
    return false;
  }
  if (file.endsWith('.js')) {
    return facts.packageJson?.value['type'] === 'module';
  }
  return true;
}

/** Where the config's object begins, where there is exactly one place it does. */
const OBJECT_OPENINGS = [
  /^(?:const|let|var)\s+\w+(?:\s*:\s*NextConfig)?\s*=\s*\{[\t ]*$/mu,
  /^export\s+default\s+\{[\t ]*$/mu,
  /^module\.exports\s*=\s*\{[\t ]*$/mu,
];

/** `next.config`: the adapter named, where the config's object can be found and Vercel does not build it. */
function nextConfigEdit(facts: ProjectFacts, manual: string[]): FileEdit | undefined {
  const read: ReadFile | undefined = facts.nextConfig;
  const line = (module: boolean): string => {
    return module
      ? `adapterPath: createRequire(import.meta.url).resolve('${ADAPTER}'),`
      : `adapterPath: require.resolve('${ADAPTER}'),`;
  };
  if (read === undefined) {
    manual.push(
      `there is no next.config: \`upwind build\` names the adapter itself; for a plain \`next build\` to write the same bundle, add a next.config.ts with \`${line(true)}\` (create-upwind's template has one)`,
    );
    return undefined;
  }
  if (read.text.includes('adapterPath')) {
    if (!read.text.includes(ADAPTER)) {
      manual.push(
        `${read.file} names an adapter already, and not upwind's: \`upwind build\` names its own; leave it if another host builds with it`,
      );
    }
    return undefined;
  }
  if (facts.vercel.config || facts.vercel.linked) {
    manual.push(
      `${read.file} is left without the adapter: Vercel builds with a plain \`next build\`, which would then write upwind's bundle — \`upwind build\` names the adapter itself, and names none on Vercel`,
    );
    return undefined;
  }
  const module = esm(facts, read.file);
  const openings = OBJECT_OPENINGS.flatMap((pattern) => {
    const match = pattern.exec(read.text);
    return match === null ? [] : [match];
  });
  const [opening] = openings;
  if (opening === undefined || openings.length > 1) {
    manual.push(
      `${read.file} has no one object this can add to safely: add \`${line(module)}\` to the config it exports${module ? ", with `import { createRequire } from 'node:module';`" : ''}`,
    );
    return undefined;
  }
  const end = opening.index + opening[0].length;
  const indent = /\n([\t ]+)\S/u.exec(read.text.slice(end))?.[1] ?? '  ';
  let after = `${read.text.slice(0, end)}\n${indent}${line(module)}${read.text.slice(end)}`;
  if (module && !/\bcreateRequire\b/u.test(read.text)) {
    after = `import { createRequire } from 'node:module';\n${after.startsWith('import') ? '' : '\n'}${after}`;
  }
  return {
    file: read.file,
    before: read.text,
    after,
    what: [`adapterPath names ${ADAPTER}, so a plain \`next build\` writes the same bundle`],
  };
}

/** What a build writes that a repository does not keep, as create-upwind's `.gitignore` ignores it. */
const IGNORED: readonly { readonly entry: string; readonly comment: string }[] = [
  { entry: '/.arkor/', comment: '# the deployment bundle a build writes' },
  { entry: '/.upwind/', comment: "# this machine's own copy of the project's storage" },
];

/** `.gitignore`: the deployment bundle and the local storage a build writes, where not ignored. */
function gitignoreEdit(facts: ProjectFacts): FileEdit | undefined {
  const text = facts.gitignore?.text ?? '';
  const lines = new Set(text.split(/\r?\n/u).map((at) => at.trim().replaceAll('/', '')));
  const missing = IGNORED.filter(({ entry }) => !lines.has(entry.replaceAll('/', '')));
  if (missing.length === 0) {
    return undefined;
  }
  const added = missing.map(({ entry, comment }) => `${comment}\n${entry}`).join('\n');
  // A blank line between what was there and what is added; a newline first where it had none.
  let lead = '';
  if (text !== '') {
    lead = text.endsWith('\n') ? '\n' : '\n\n';
  }
  return {
    file: '.gitignore',
    before: facts.gitignore?.text,
    after: `${text}${lead}${added}\n`,
    what: missing.map(({ entry }) => `${entry} ignored`),
  };
}

/** Every edit `upwind migrate` would make, and what it leaves to the person. */
export function planEdits(facts: ProjectFacts, version: string): EditPlan {
  const manual: string[] = [];
  const edits = [
    manifestEdit(facts, version, manual),
    nextConfigEdit(facts, manual),
    gitignoreEdit(facts),
  ].filter((edit): edit is FileEdit => edit !== undefined);
  return { edits, manual };
}

/** How long a common run of lines is from each pair of places on: a longest common subsequence. */
function commonLengths(
  a: readonly string[],
  b: readonly string[],
): (i: number, j: number) => number {
  const columns = b.length + 1;
  const lengths = new Int32Array((a.length + 1) * columns);
  const at = (i: number, j: number): number => lengths[i * columns + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * columns + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  return at;
}

interface DiffLine {
  readonly mark: ' ' | '+' | '-';
  readonly text: string;
}

/** Every line of both texts, marked kept, taken out or put in; what goes said before what comes. */
function marked(a: readonly string[], b: readonly string[]): DiffLine[] {
  const length = commonLengths(a, b);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left !== undefined && left === right) {
      out.push({ mark: ' ', text: left });
      i += 1;
      j += 1;
    } else if (
      left !== undefined &&
      (right === undefined || length(i + 1, j) >= length(i, j + 1))
    ) {
      out.push({ mark: '-', text: left });
      i += 1;
    } else {
      out.push({ mark: '+', text: right ?? '' });
      j += 1;
    }
  }
  return out;
}

/**
 * The lines that differ between two texts, with a line of context either side and `…` where lines
 * are left out: `-` taken out, `+` put in.
 */
export function lineDiff(before: string | undefined, after: string): string[] {
  const a = before === undefined ? [] : before.replace(/\n$/u, '').split('\n');
  const out = marked(a, after.replace(/\n$/u, '').split('\n'));
  const near = (index: number): boolean =>
    out.slice(Math.max(0, index - 1), index + 2).some((line) => line.mark !== ' ');
  const shown: string[] = [];
  let last = -1;
  for (const [index, line] of out.entries()) {
    if (!near(index)) {
      continue;
    }
    if (last !== -1 && index > last + 1) {
      shown.push('  …');
    }
    shown.push(`${line.mark} ${line.text}`);
    last = index;
  }
  return shown;
}
