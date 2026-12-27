import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { BuildCache, Recalled } from './build-cache.ts';
import type { DependencyInput } from './dependencies.ts';
import type { DynamicLoad } from './dynamic-loads.ts';
import { isLinked, linkedImportsIn } from './linked-externals.ts';
import { holdsOtelApi } from './otel-chunks.ts';

/**
 * The server files an earlier build compiled apart (`compiled-files.ts`), handed to this one where
 * nothing they were compiled from has changed.
 *
 * Compiling those files is most of what the adapter does of a build, and nearly all of them are the
 * same from one build to the next: `next build` writes the chunks of the route that was edited anew,
 * and leaves every other as it was. Compiled again each time, an application of 13 MiB whose one
 * page had changed took the adapter five seconds of CPU, where Next.js, which keeps what it compiled,
 * took one to compile it.
 *
 * What a file compiles to depends on its text and on what the plugins read beside it. Compiled
 * alone, that is a list short enough to give in full, and it is in two parts:
 *
 * - **What is known before the file is compiled**, which is what it is kept under (`keyOf`): the
 *   text; its place in the build; everything all the files of the Function are compiled with, down
 *   to the adapter's own code and the versions of the bundler and of Node.js (`build-cache.ts`);
 *   and, of a file they matter to, the modules that hold the OpenTelemetry API, which of the packages
 *   it imports are linked, and its map.
 * - **What the file asks for**, which only compiling it tells: every module it requires, and
 *   whether the Function's bundle holds that module or leaves it to the runtime. That is kept with
 *   the file, and asked again before the file is handed over. A package installed or removed
 *   since is a request answered otherwise, and the file is compiled again.
 *
 * Whatever is on neither list may not decide what a file compiles to. The patches read the build
 * through a context that says which parts of it they read (`patchesPlugin`), and a file whose
 * patch read a part that is not in the key is not kept. Nor is one that the disk was asked about: for
 * the native addons it loads (`nativeLoadsPlugin`), or for what a package bundled in it loads from
 * beside itself (`bundledLoadsPlugin`).
 */

/** What became of a module a file asked for: the bundle holds it, or it was found nowhere, or it is left to the runtime by this name. */
export type Resolution = 'bundle' | 'nowhere' | `runtime:${string}`;

/** A module a file asked for as it was compiled. */
export interface Asked {
  readonly kind: 'dynamic-import' | 'require-call';
  readonly specifier: string;
  readonly became: Resolution;
}

/** What was reported of a file as it was compiled, for the record and for the audit. */
export interface Reported {
  readonly patches: readonly {
    readonly patch: string;
    readonly edits: number;
    readonly notes: readonly string[];
  }[];
  /** The WebAssembly that was written in it, which the Function carries (`embedded-wasm.ts`). */
  readonly embedded: readonly { readonly sha256: string; readonly base64: string }[];
  /** The packages under `.next/node_modules` it imports. */
  readonly linked: readonly string[];
  /** The modules it asks for that nobody installed, and that it does not catch the failure of. */
  readonly unresolved: readonly string[];
}

/** What a file compiled to, without the file's own path: that is this build's to say. */
export interface KeptFile {
  readonly code: string;
  readonly map: string | undefined;
  readonly requests: readonly { readonly kind: 'import' | 'require'; readonly specifier: string }[];
  readonly bytes: DependencyInput['bytes'];
  readonly dynamicLoads: readonly Omit<DynamicLoad, 'file'>[];
  readonly forbidden: readonly string[];
  readonly namesDeclarations: boolean;
  /** The packages it has a path into (`packagesNamed`). */
  readonly named: readonly string[];
  readonly asked: readonly Asked[];
  readonly reported: Reported;
}

/** What the files of one Function are compiled with, as far as it is the same for all of them. */
export interface CompiledWith {
  readonly distDir: string;
  /** The bundler's options and the parts of the build the patches of a server file may read. */
  readonly options: string;
  /** The modules the build's tracer requires the OpenTelemetry API by (`tracerApiModules`). */
  readonly otelModules: () => Promise<ReadonlySet<number>>;
  /** The map a file is loaded with, where the Function carries maps. */
  readonly mapOf: (file: string, source: string) => Promise<string | undefined>;
}

/** Asks the bundle for a module, as the file that is being looked up would. */
export type Ask = (asked: Pick<Asked, 'kind' | 'specifier'>, file: string) => Promise<Resolution>;

interface Lookup {
  readonly file: string;
  readonly name: string;
  readonly ask: Ask;
}

const QUESTION = 'compiled-file';
const NOTHING: Recalled<KeptFile> = { answer: undefined };

export class KeptFiles {
  readonly #cache: BuildCache;
  readonly #with: CompiledWith;
  /** Settled once the lookup asked for last is over. */
  #last: Promise<unknown> = Promise.resolve();
  /** What there is of a file before the bundle has asked for it. */
  readonly #found = new Map<string, Recalled<KeptFile>>();

  constructor(cache: BuildCache, compiledWith: CompiledWith) {
    this.#cache = cache;
    this.#with = compiledWith;
  }

  async #find(file: string, name: string): Promise<Recalled<KeptFile>> {
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch {
      // Not there to be read: the bundle says so, as it always has.
      return NOTHING;
    }
    return this.#cache.recall<KeptFile>(QUESTION, await this.#keyOf(file, name, source));
  }

  async #lookUp(
    before: Promise<unknown>,
    { file, name, ask }: Lookup,
  ): Promise<Recalled<KeptFile>> {
    await before;
    const recalled = this.#found.get(file) ?? (await this.#find(file, name));
    this.#found.delete(file);
    const { answer } = recalled;
    return answer === undefined || (await answersTheSame(answer.asked, file, ask))
      ? recalled
      : { ...recalled, answer: undefined };
  }

  async #keyOf(file: string, name: string, source: string): Promise<string[]> {
    const { distDir, options, otelModules, mapOf } = this.#with;
    const otel = holdsOtelApi(source) ? [...(await otelModules())] : [];
    const linked = await Promise.all(
      linkedImportsIn(source).map(async (id) => [id, await isLinked(distDir, id)]),
    );
    const map = await mapOf(file, source);
    return [
      options,
      name.split(path.sep).join('/'),
      source,
      JSON.stringify([otel.toSorted((a, b) => a - b), linked]),
      ...(map === undefined ? [] : [map]),
    ];
  }

  /**
   * What an earlier build kept of `file`, before the bundle is there to be asked whether it would
   * compile to the same now: `lookUp` still asks.
   */
  async find(file: string, name: string): Promise<Recalled<KeptFile>> {
    const found = await this.#find(file, name);
    this.#found.set(file, found);
    return found;
  }

  /** Has what `file` was compiled to since, for `lookUp` to answer as it does what was kept. */
  have(file: string, answer: KeptFile): void {
    this.#found.set(file, { ...this.#found.get(file), answer });
  }

  /**
   * What an earlier build kept of `file`, which is at `name` in the build, where it would compile to
   * the same now; and how this one keeps what it compiles it to where it would not.
   *
   * One file at a time: the bundle asks for all of them at once, and the text of all of them is the
   * size of the application. Read together, 64 MiB of it took the adapter 200 MiB more, and no less
   * time.
   */
  async lookUp(file: string, name: string, ask: Ask): Promise<Recalled<KeptFile>> {
    const answer = this.#lookUp(this.#last, { file, name, ask });
    this.#last = Promise.allSettled([answer]);
    return await answer;
  }
}

/**
 * Whether the bundle has the answer for each of `asked` that it had as the file was compiled. Being
 * asked is also how it comes to know of those it leaves to the runtime (`externalsPlugin`), which the
 * compiled file has in its text and asks it for no more.
 */
async function answersTheSame(asked: readonly Asked[], file: string, ask: Ask): Promise<boolean> {
  const answers = await Promise.all(asked.map((each) => ask(each, file)));
  return answers.every((became, at) => became === asked[at]?.became);
}
