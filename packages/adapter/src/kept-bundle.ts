import { hash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

import type { Plugin, PluginContext, PluginContextResolveOptions, ResolvedId } from 'rolldown';

import { type BuildCache, buildCache, COMPILED_FILES, type Recalled } from './build-cache.ts';

/**
 * A bundle an earlier build made, handed to this one where it would come out the same.
 *
 * The runtime of a Function is three hundred files of Upwind's own and of the packages it uses, and
 * none of the application's. Every build bundled it again, for each Function: near half a second, and
 * most of what the adapter did of a build of a small application that had changed one page.
 *
 * What a bundle was made of is known once it has been made, so it is kept with a list of that: every
 * file, by what was in it, and every module that one of them asked for, with where that was found.
 * The build after it reads the files, and has the bundler it is about to run answer the same
 * questions, before anything is loaded. A package that was patched, replaced or installed beside
 * another is a file or an answer that is not the one there was, and the bundle is made again.
 *
 * What it is kept under says the rest: all that its caller bundles it with, and what every kept
 * answer is kept under (`build-cache.ts`).
 */

/** A module that a file asked for, where the resolver had to find it. */
interface Request {
  readonly kind: PluginContextResolveOptions['kind'];
  readonly specifier: string;
  readonly importer: string;
  /** The file it led to, what the runtime is left to load by that name, or nothing. */
  readonly became: string | null;
}

/**
 * What is kept of a bundle. A file is named by its place, which is where it is from the build's
 * directory: the same in every checkout of a repository.
 */
interface Kept {
  readonly code: string;
  readonly files: Readonly<Record<string, string>>;
  readonly requests: readonly Request[];
}

const QUESTION = 'bundle';
/** An id that no file has: a module that the bundle's plugins make up. */
const GENERATED = '\0';
/**
 * Files that become the same wherever they are. What a TypeScript one becomes, a `tsconfig.json` above
 * it decides too, but not of one in an installed package: the bundler looks for none there.
 */
const READ_AS_IS = /\.(?:[cm]?js|json)$/u;
const INSTALLED = /[/\\]node_modules[/\\]/u;
/** Of a file that the bundler handed to no plugin: a `tsconfig.json`, by whatever name. */
const CONFIGURATION = '.json';
const RELATIVE = /^\.{1,2}\//u;
const PACKAGE_JSON = 'package.json';

function sha256(text: string): string {
  return hash('sha256', text);
}

/** What is in a file, as the bundler reads it; nothing where it is gone. */
function sha256Of(file: string): string | undefined {
  try {
    return sha256(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Whether a file is where its name says, through no symbolic link. */
function isWhereItSays(file: string): boolean {
  try {
    return realpathSync.native(file) === file;
  } catch {
    return false;
  }
}

/**
 * The file a request names in full, as nearly all of a package's own do (`./store.js`). It leads
 * there whatever else is installed, so there is nothing to ask: that the file is there still, and is
 * the same, is all of the answer. Nothing where the resolver has to look for what is meant.
 */
function namedInFull(specifier: string, importer: string): string | undefined {
  let file: string;
  if (path.isAbsolute(specifier)) file = path.normalize(specifier);
  else if (RELATIVE.test(specifier) && path.isAbsolute(importer)) {
    file = path.join(path.dirname(importer), specifier);
  } else return undefined;
  return isWhereItSays(file) ? file : undefined;
}

export class KeptBundle {
  readonly #distDir: string;
  readonly #cache: BuildCache;
  readonly #question: string;
  #write: Recalled<Kept>['keep'];
  /** What the bundle being made is made of. */
  readonly #files = new Map<string, string>();
  readonly #requests = new Map<string, Request>();
  /** The files that were asked for by their full names. */
  readonly #named = new Set<string>();
  #isWhole = true;
  /** The manifest above each directory that a file was in. */
  readonly #manifests = new Map<string, string | undefined>();
  #code: string | undefined;

  /**
   * `madeWith` is everything that decides what the bundle is, beside the files it loads: any path in
   * it by its place (`placeOf`), so that another checkout has the same.
   */
  constructor(distDir: string, madeWith: (placeOf: (file: string) => string) => unknown) {
    this.#distDir = distDir;
    this.#cache = buildCache(distDir, COMPILED_FILES);
    this.#question = JSON.stringify(madeWith((file) => this.#placeOf(file)));
  }

  #placeOf(id: string): string {
    if (id.startsWith(GENERATED)) return id;
    return path.relative(this.#distDir, id).split(path.sep).join('/');
  }

  #fileAt(place: string): string {
    return place.startsWith(GENERATED) ? place : path.resolve(this.#distDir, place);
  }

  #whatBecame(resolved: ResolvedId | null): Request['became'] {
    if (resolved === null) return null;
    return resolved.external === false
      ? `file:${this.#placeOf(resolved.id)}`
      : `runtime:${resolved.id}`;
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

  /** Notes a file, with its manifest. */
  #note(file: string, text: string): void {
    this.#files.set(this.#placeOf(file), sha256(text));
    if (!READ_AS_IS.test(file) && !INSTALLED.test(file)) this.#isWhole = false;
    const manifest = this.#manifestOf(path.dirname(file));
    if (manifest === undefined || this.#files.has(this.#placeOf(manifest))) return;
    const found = sha256Of(manifest);
    if (found !== undefined) this.#files.set(this.#placeOf(manifest), found);
  }

  /** Whether the files are the ones there were, each where it was, under the manifest it had. */
  #areTheSame(files: Kept['files']): boolean {
    return Object.entries(files).every(([place, before]) => {
      const file = this.#fileAt(place);
      const manifest = this.#manifestOf(path.dirname(file));
      return (
        (manifest === undefined || Object.hasOwn(files, this.#placeOf(manifest))) &&
        isWhereItSays(file) &&
        sha256Of(file) === before
      );
    });
  }

  async #lookUp(context: PluginContext): Promise<void> {
    const { answer, keep } = this.#cache.recall<Kept>(QUESTION, [this.#question]);
    // Reading the entry again to replace it would parse an outdated bundle a second time.
    this.#write = keep;
    if (answer === undefined || !this.#areTheSame(answer.files)) return;
    const { requests } = answer;
    const answers = await Promise.all(
      requests.map(({ kind, specifier, importer }) =>
        context.resolve(specifier, this.#fileAt(importer), { kind }),
      ),
    );
    const isTheSame = answers.every((each, at) => this.#whatBecame(each) === requests[at]?.became);
    if (isTheSame) this.#code = answer.code;
  }

  /** Notes what a file asks for, and where that is found. */
  async #ask(
    context: PluginContext,
    { kind, specifier, importer }: { [K in 'kind' | 'specifier' | 'importer']: Request[K] },
  ): Promise<void> {
    const named = namedInFull(specifier, importer);
    if (named !== undefined) {
      this.#named.add(this.#placeOf(named));
      return;
    }
    // The files of one directory are all answered alike, but for a `tsconfig.json` that says of which
    // files it speaks: and the bundler looks for none above an installed package.
    const from = INSTALLED.test(importer) ? path.dirname(importer) : importer;
    const question = JSON.stringify([kind, specifier, from]);
    if (this.#requests.has(question)) return;
    const resolved = await context.resolve(specifier, importer, { kind });
    const became = this.#whatBecame(resolved);
    this.#requests.set(question, { kind, specifier, importer: this.#placeOf(importer), became });
  }

  /** What the bundle came to, where an earlier build's is this one's. */
  get code(): string | undefined {
    return this.#code;
  }

  /**
   * First among the plugins of the bundle. Where the kept one is right, nothing of it is loaded; it
   * is `code` then that is to be written, and not what the bundler made.
   */
  get plugin(): Plugin {
    const lookUp = this.#lookUp.bind(this);
    const note = this.#note.bind(this);
    const ask = this.#ask.bind(this);
    return {
      name: 'upwind-kept-bundle',
      async buildStart() {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        await lookUp(this);
      },
      async resolveId(specifier, importer, { kind }) {
        // The bundler resolves it as it would have: what is handed on from here says less of it.
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        if (importer !== undefined) await ask(this, { kind, specifier, importer });
        return null;
      },
      load: () => (this.#code === undefined ? null : { code: '', moduleType: 'js' }),
      transform(text, id) {
        if (path.isAbsolute(id)) note(id, text);
        return null;
      },
    };
  }

  /**
   * Keeps what the bundle came to for the builds after this one, where all it was made of is known:
   * `loaded` are the files the bundler read. A `tsconfig.json` among them said where a module was
   * found, and no more, for those that are kept: that is asked again.
   */
  keep(code: string, loaded: readonly string[]): void {
    const places = loaded
      .filter((file) => !file.endsWith(CONFIGURATION))
      .map((file) => this.#placeOf(file));
    const isWhole = [...places, ...this.#named].every((place) => this.#files.has(place));
    if (!isWhole || !this.#isWhole) return;
    const files = Object.fromEntries(this.#files);
    const requests = [...this.#requests.values()];
    this.#write?.({ code, files, requests });
  }
}
