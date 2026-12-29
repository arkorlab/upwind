import { hash } from 'node:crypto';
import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  type Stats,
  statSync,
} from 'node:fs';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';
import {
  type InputOptions,
  type Plugin,
  type PluginContext,
  type PluginContextResolveOptions,
  type ResolvedId,
  rolldown,
} from 'rolldown';

import type { BuildCache, Recalled } from './build-cache.ts';
import { packageRootOf } from './dependencies.ts';
import { isUnder, lastChangedMs } from './fs.ts';
import { type Places, placesIn } from './places.ts';
import { askerOf } from './server-files.ts';

/**
 * A bundle an earlier build made, handed to this one where it would come out the same.
 *
 * Bundling is most of what the adapter does of a build once the application's own files are compiled
 * (`kept-files.ts`), and what it bundles is nearly always what it bundled the time before: Upwind's own
 * runtime, and the part of Next.js and of the packages that the application asks for.
 *
 * What a bundle was made of is known once it has been made, so it is kept with a list of that:
 *
 * - **every file**, by what was in it, with the manifests that say what it is;
 * - **every directory** of a package that it has a file from, or that a file of a package looked in,
 *   by the names there: they answer each request for a file by where it is (`./store`), which nearly
 *   all of a package's own are;
 * - **every other request**, by what it led to: the name of another package, as a rule, which is
 *   looked for in more places than those, and which the plugins may answer.
 *
 * The build after it reads the files and the names, and has the bundler it is about to run answer the
 * same requests, with nothing loaded. A package that was patched, replaced or installed beside
 * another is a file, a name or an answer that is not the one there was, and the bundle is made again.
 *
 * What it is kept under says the rest: all that its caller bundles it with, and what every kept
 * answer is kept under (`build-cache.ts`).
 */

/** A module that a file asked for, and that the resolver had to find. */
interface Request {
  readonly kind: PluginContextResolveOptions['kind'];
  readonly specifier: string;
  /** The file that did; none for a module that the bundle begins with. */
  readonly importer?: string | undefined;
}

/** With the file it led to, what the runtime is left to load by that name, or nothing. */
interface Answered extends Request {
  readonly became: string | null;
}

/** What is kept of a bundle, with every module by its place (`places.ts`). */
interface Kept<T> {
  readonly made: T;
  readonly files: Readonly<Record<string, string>>;
  readonly directories: Readonly<Record<string, string | null>>;
  readonly requests: readonly Answered[];
}

/** The options of a bundle, with its plugins as one list. */
export interface BundleOptions extends Omit<InputOptions, 'plugins'> {
  readonly plugins: Plugin[];
}

/** The files that a bundle holds something else in the place of (`FilesApart`). */
export interface StandIns {
  has(file: string): boolean;
  /** What stands for a file in the bundle of this build, which is asked for modules by `context`. */
  textOf(file: string, context: PluginContext): Promise<string | undefined>;
}

const QUESTION = 'bundle';
/** The one module of a bundle that is made to ask the bundler something. */
const NOTHING = '\0upwind:nothing';
/** Says of a question that it is asked here, and by no file. */
const ASKED_HERE = 'upwind-kept-bundle';
/**
 * Files that become the same wherever they are. What a TypeScript one becomes, a `tsconfig.json` above
 * it decides too, but not of one in an installed package: the bundler looks for none there.
 */
const READ_AS_IS = /\.(?:[cm]?js|json)$/u;
const INSTALLED = /[/\\]node_modules[/\\]/u;
const RELATIVE = /^\.{1,2}(?:\/|$)/u;
const PACKAGE_JSON = 'package.json';

function sha256(text: NodeJS.ArrayBufferView | string): string {
  return hash('sha256', text);
}

/** What is in a file; nothing where it is gone. */
function sha256Of(file: string): string | undefined {
  try {
    return sha256(readFileSync(file));
  } catch {
    return undefined;
  }
}

/** Where a path leads, through the symbolic links on its way; nothing where it leads nowhere. */
function realPathOf(file: string): string | undefined {
  try {
    return realpathSync.native(file);
  } catch {
    return undefined;
  }
}

/** What there is at a path; nothing where there is nothing. */
function found(file: string): Stats | undefined {
  try {
    return statSync(file);
  } catch {
    return undefined;
  }
}

/** What is in a directory; nothing where it may not be listed, or was removed just now. */
function entriesOf(directory: string): Dirent[] | undefined {
  try {
    return readdirSync(directory, { withFileTypes: true });
  } catch {
    return undefined;
  }
}

/** What a request names by where it is, which is a file but for its extension, or a directory. */
function namedBy({ specifier, importer = '' }: Request): string | undefined {
  if (path.isAbsolute(specifier)) return path.normalize(specifier);
  return RELATIVE.test(specifier) && path.isAbsolute(importer)
    ? path.join(path.dirname(importer), specifier)
    : undefined;
}

/** The same, of a file that is called what `named` calls it. */
function askedBy({ kind, specifier, importer }: Request, named: (id: string) => string): Request {
  return { kind, specifier, importer: importer === undefined ? undefined : named(importer) };
}

/** The directories that files of packages are in, each with those above it in the package. */
function directoriesOf(files: readonly string[]): Set<string> {
  const directories = new Set<string>();
  for (const file of files) {
    const root = packageRootOf(file) ?? file;
    let at = path.dirname(file);
    while (!directories.has(at) && (at === root || isUnder(root, at))) {
      directories.add(at);
      at = path.dirname(at);
    }
  }
  return directories;
}

/**
 * Has the bundler of `options` make a bundle of nothing, for `ask` to find out how it would answer.
 * Of its plugins, it has what they answer a request for a module with.
 */
async function askingBundler(
  { plugins, ...options }: BundleOptions,
  ask: (context: PluginContext) => Promise<boolean>,
): Promise<boolean> {
  let answer = false;
  const asking: Plugin = {
    name: 'upwind-asking',
    async buildStart() {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
      answer = await ask(this);
    },
    resolveId: (specifier) => (specifier === NOTHING ? specifier : null),
    load: (id) => (id === NOTHING ? '' : null),
  };
  const answering = plugins.map(({ name, resolveId }) => ({ name, resolveId }));
  await using bundle = await rolldown({
    ...options,
    input: NOTHING,
    plugins: [asking, ...answering],
    logLevel: 'silent',
  });
  // As an ES module it would have the bundler's own runtime in it, and that asks for `node:module`.
  await bundle.generate({ format: 'cjs' });
  return answer;
}

export class KeptBundle<T> {
  readonly #distDir: string;
  readonly #cache: BuildCache;
  readonly #question: string;
  /** When what the bundle is made of began to be read. */
  readonly #begunMs = performance.timeOrigin + performance.now();
  #write: Recalled<Kept<T>>['keep'];
  /** The bundler that makes the bundle, to ask it as `recall` asks its own. */
  #bundler: PluginContext | undefined;
  /** What the bundle being made is made of: its files, by the text the bundler has of each. */
  readonly #texts = new Map<string, string>();
  /** The files that a plugin read, for the bundler to have another text of, by what was in them. */
  readonly #read = new Map<string, string>();
  /** The files that were asked for by their full names. */
  readonly #named = new Set<string>();
  /** What the files of packages asked for by where it is, whether anything is there or not. */
  readonly #looked = new Set<string>();
  readonly #requests = new Map<string, Answered>();
  /** What was found of a directory: the nearest manifest above what is in it. */
  readonly #manifests = new Map<string, string | undefined>();
  /** And whose files' requests for a package are answered as those of its own. */
  readonly #scopes = new Map<string, string>();
  /** Whether the text of every file in the bundle is known. */
  #isWhole = false;
  /** What the modules of the bundle are called where it is kept. */
  readonly places: Places;

  /**
   * `madeWith` is everything that decides what the bundle is, beside the files it loads: any path in
   * it by its place, so that another checkout has the same.
   */
  constructor(cache: BuildCache, distDir: string, madeWith: (places: Places) => unknown) {
    this.#cache = cache;
    this.#distDir = realPathOf(distDir) ?? distDir;
    this.places = placesIn(this.#distDir);
    this.#question = JSON.stringify(madeWith(this.places));
  }

  /**
   * The names in a directory, with what each is: all that decides which file there a request leads
   * to. Null where there is no such directory, and nothing where that cannot be told.
   */
  #namesIn(directory: string): string | null | undefined {
    const real = realPathOf(directory);
    if (real === undefined || found(real)?.isDirectory() !== true) return null;
    const names = entriesOf(real)?.map((entry) => {
      if (entry.isDirectory()) return `${entry.name}/`;
      if (!entry.isSymbolicLink()) return entry.name;
      const target = realPathOf(path.join(real, entry.name));
      return `${entry.name}>${target === undefined ? '' : this.places.of(target)}`;
    });
    return names && sha256([this.places.of(real), ...names.toSorted(compareCodeUnits)].join('\0'));
  }

  /**
   * The manifest that says what a file is: whether it is CommonJS, and whether it may be left out of
   * a bundle that reads nothing of it. The bundler reads the nearest one.
   */
  #manifestOf(directory: string): string | undefined {
    if (this.#manifests.has(directory)) return this.#manifests.get(directory);
    const own = path.join(directory, PACKAGE_JSON);
    const parent = path.dirname(directory);
    const above = parent === directory ? undefined : this.#manifestOf(parent);
    const manifest = existsSync(own) ? own : above;
    this.#manifests.set(directory, manifest);
    return manifest;
  }

  /** The nearest directory where a name may lead elsewhere than from the one above. */
  #scopeOf(directory: string): string {
    const known = this.#scopes.get(directory);
    if (known !== undefined) return known;
    const parent = path.dirname(directory);
    const isOwn = [PACKAGE_JSON, 'node_modules'].some((name) =>
      existsSync(path.join(directory, name)),
    );
    const scope = isOwn || parent === directory ? directory : this.#scopeOf(parent);
    this.#scopes.set(directory, scope);
    return scope;
  }

  /** What tells the files apart whose requests for a package may be answered otherwise. */
  #askerOf(importer: string): string {
    if (INSTALLED.test(importer)) return this.#scopeOf(path.dirname(importer));
    // A `tsconfig.json` says which files it speaks of, and none is a file that the build wrote.
    return path.isAbsolute(importer) && isUnder(this.#distDir, importer)
      ? askerOf(importer)
      : importer;
  }

  #whatBecame(resolved: ResolvedId | null): Answered['became'] {
    if (resolved === null) return null;
    return resolved.external === false
      ? `file:${this.places.of(resolved.id)}`
      : `runtime:${resolved.id}`;
  }

  /**
   * Notes what a file asks for, and where that is found. A plugin on its way to an answer asks for
   * modules too, and is left out of that answer (`skipSelf`): asked from outside of it, the question
   * is one more that the bundler answers as it did.
   */
  async #note(request: Request): Promise<void> {
    const { importer = '' } = request;
    const file = namedBy(request);
    if (file !== undefined && INSTALLED.test(importer)) {
      this.#looked.add(file);
      return;
    }
    // It leads there whatever else there is: that the file is there still, and is the same, is all
    // of the answer.
    if (file !== undefined && found(file)?.isFile() === true && realPathOf(file) === file) {
      this.#named.add(file);
      return;
    }
    const question = JSON.stringify(askedBy(request, (asker) => this.#askerOf(asker)));
    if (this.#requests.has(question)) return;
    const asked = askedBy(request, (asker) => this.places.of(asker));
    this.#requests.set(question, { ...asked, became: null });
    try {
      const resolved = await this.#bundler?.resolve(request.specifier, request.importer, {
        kind: request.kind,
        custom: { [ASKED_HERE]: true },
      });
      this.#requests.set(question, { ...asked, became: this.#whatBecame(resolved ?? null) });
    } catch {
      // Refused by a plugin, which says why to the file that asks, as the bundler comes to it.
      this.#requests.delete(question);
    }
  }

  /** Whether the files are the ones there were, each where it was, and what is around them. */
  #isOnDisk({ files, directories }: Kept<T>, standIns: StandIns | undefined): boolean {
    const names = Object.entries(directories);
    return (
      names.every(([place, before]) => this.#namesIn(this.places.at(place)) === before) &&
      Object.entries(files).every(([place, before]) => {
        const file = this.places.at(place);
        if (standIns?.has(file) === true) return true;
        return this.#isInPlace(file, files) && sha256Of(file) === before;
      })
    );
  }

  /** Whether a file is where it was, through no link, under the manifest it had. */
  #isInPlace(file: string, files: Kept<T>['files']): boolean {
    // The names in the directories of its package have said so.
    if (INSTALLED.test(file)) return true;
    const manifest = this.#manifestOf(path.dirname(file));
    return (
      realPathOf(file) === file &&
      (manifest === undefined || Object.hasOwn(files, this.places.of(manifest)))
    );
  }

  /** Whether the bundler answers as it did, and is given the same for the files with a stand-in. */
  async #isAnswered(
    context: PluginContext,
    { files, requests }: Kept<T>,
    standIns: StandIns | undefined,
  ): Promise<boolean> {
    const answers = await Promise.all(
      requests.map(async ({ became, ...asked }) => {
        const { kind, specifier, importer } = askedBy(asked, (place) => this.places.at(place));
        return this.#whatBecame(await context.resolve(specifier, importer, { kind })) === became;
      }),
    );
    if (answers.includes(false)) return false;
    const held = await Promise.all(
      Object.entries(files).map(async ([place, before]) => {
        const file = this.places.at(place);
        if (standIns?.has(file) !== true) return true;
        const text = await standIns.textOf(file, context);
        return text !== undefined && sha256(text) === before;
      }),
    );
    return !held.includes(false);
  }

  /** Whether a file was written, or something was put into a directory, since the bundle was begun. */
  #hasChanged(file: string): boolean {
    const there = found(file);
    return there !== undefined && lastChangedMs(there) > this.#begunMs;
  }

  /**
   * What the bundle came to, where an earlier build's is this one's. `options` are those it is to be
   * made with: its bundler is asked with them how it would answer, and what the plugins report of
   * that is not of the bundle.
   */
  async recall(options: BundleOptions, standIns?: StandIns): Promise<T | undefined> {
    const { answer, keep } = this.#cache.recall<Kept<T>>(QUESTION, [this.#question]);
    // Reading the entry again to replace it would parse an outdated bundle a second time.
    this.#write = keep;
    if (answer === undefined || !this.#isOnDisk(answer, standIns)) return undefined;
    try {
      const isTheSame = await askingBundler(options, async (context) =>
        this.#isAnswered(context, answer, standIns),
      );
      return isTheSame ? answer.made : undefined;
    } catch {
      // What a plugin refuses to answer it refuses again, and says why, as the bundle is made.
      return undefined;
    }
  }

  /** Has what was in a file that a plugin read, where the bundler is to have another text of it. */
  hasRead(file: string, text: string): void {
    this.#read.set(file, sha256(text));
  }

  /**
   * Notes what the bundle is made of, once it is known that no kept one will do (`recall`). First among
   * its plugins, none of which it answers for. Nothing where no build after this one would find it.
   */
  get plugin(): Plugin | undefined {
    if (this.#write === undefined) return undefined;
    const note = this.#note.bind(this);
    const begin = (bundler: PluginContext): void => {
      this.#bundler = bundler;
    };
    const isWhole = (ids: Iterable<string>): void => {
      this.#isWhole = [...ids].every((id) => !path.isAbsolute(id) || this.#texts.has(id));
    };
    return {
      name: 'upwind-kept-bundle',
      buildStart() {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        begin(this);
      },
      async resolveId(specifier, importer, { kind, custom }) {
        // A file that the bundle begins with is its caller's to say (`madeWith`), and a name is not.
        const isAsked = importer !== undefined || !path.isAbsolute(specifier);
        if (isAsked && custom?.[ASKED_HERE] !== true) {
          // The bundler resolves it as it would have: what is handed on from here says less of it.
          await note({ kind, specifier, importer });
        }
        return null;
      },
      transform: (text, id) => {
        if (path.isAbsolute(id)) this.#texts.set(id, sha256(text));
        return null;
      },
      buildEnd() {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        isWhole(this.getModuleIds());
      },
    };
  }

  /**
   * Keeps what the bundle came to for the builds after this one, where all it was made of is known,
   * and none of it was installed or removed as the bundle was made.
   */
  keep(made: T): void {
    const texts = new Map(this.#texts);
    for (const [file, text] of this.#read) texts.set(file, text);
    const files = [...texts.keys()];
    const others = files.filter((file) => !INSTALLED.test(file));
    const directories = directoriesOf(files.filter((file) => INSTALLED.test(file)));
    for (const file of this.#looked) {
      directories.add(path.dirname(file));
      if (found(file)?.isDirectory() === true) directories.add(file);
    }
    const manifests = new Set(others.flatMap((file) => this.#manifestOf(path.dirname(file)) ?? []));
    for (const directory of directories) {
      const manifest = path.join(directory, PACKAGE_JSON);
      if (existsSync(manifest)) manifests.add(manifest);
    }
    const isWhole =
      this.#isWhole &&
      others.every((file) => READ_AS_IS.test(file)) &&
      [...this.#named].every((file) => texts.has(file)) &&
      [...directories, ...manifests].every((file) => !this.#hasChanged(file));
    if (!isWhole) return;
    const names: Record<string, string | null> = {};
    for (const directory of directories) {
      const own = this.#namesIn(directory);
      if (own === undefined) return;
      names[this.places.of(directory)] = own;
    }
    for (const manifest of manifests) texts.set(manifest, sha256Of(manifest) ?? '');
    this.#write?.({
      made,
      files: Object.fromEntries([...texts].map(([file, text]) => [this.places.of(file), text])),
      directories: names,
      requests: [...this.#requests.values()],
    });
  }
}
