import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Node } from '@oxc-project/types';
import type { OutputChunk, Plugin, PluginContext } from 'rolldown';

import { parseModule } from './chunk-ast.ts';
import { type CompiledFile, syntaxOf } from './compiled-files.ts';
import { packageOf, packageRootOf } from './dependencies.ts';
import { addonsIn, type NativeAddonEntryTrace } from './native-addons.ts';
import { required, stringOf, walk } from './native-ast.ts';
import { failsToLoad, nativeOperationGuards, uncaughtLoads } from './native-guards.ts';
import {
  holdsMarker,
  type NativeLoad,
  nativeLoadsPlugin,
  nativeMarkersSource,
  type NativeSite,
} from './native-loads.ts';
import { remedyFor } from './native-remedies.ts';
import { addonName, loadFailure, nativeStubsPlugin } from './native-stubs.ts';
import { NONE_PRERENDERED, type PrerenderedEntries } from './prerendered-entries.ts';

/**
 * The packages in a Worker's code that need a native addon, which no Worker loads.
 *
 * Most that have one can do without it: `ws`, `keccak` and `msgpackr` have JavaScript to go on with,
 * and `knex` loads the driver of whichever database it is told to use. Those run, and the load that
 * fails is caught or never made. What cannot run is a package that is nothing without its addon,
 * bcrypt say, in a route that loads it: that build is stopped, with what to use instead, before the
 * route fails for whoever asks for it. Not where every page that has the package was made as the
 * application was built, in Node.js, where the addon loads: a blog that has sharp measure its
 * pictures. And not where another package brings it, which may never come to load it.
 */

export interface NativePackage {
  /** The package's name, or what the addon is, where the application has one of its own. */
  readonly name: string;
  /** Where it is installed. */
  readonly root: string;
  /** The entries whose code it is in, by id. */
  readonly entries: readonly string[];
  /** The packages that load it, where the application does not itself. */
  readonly broughtBy?: readonly string[] | undefined;
  /** Whether it fails as it is loaded: some of its loads have nothing around them to catch it. */
  readonly fails: boolean;
}

/** The packages that find another's addon and load it: a package that calls one has an addon. */
const ADDON_LOADERS: ReadonlySet<string> = new Set([
  '@mapbox/node-pre-gyp',
  '@neon-rs/load',
  'bindings',
  'node-gyp-build',
  'node-gyp-build-optional-packages',
  'node-pre-gyp',
  'pkg-prebuilds',
]);

/**
 * A package that is the addon of another, built for one platform: `@img/sharp-linux-x64`. The other
 * lists one for each as an optional dependency, and has a `try` around the load of every one, though
 * without any it is nothing.
 */
const PLATFORM_BUILD = /(?:^|[/-])(?:android|darwin|freebsd|linux|linuxmusl|win32)-/u;

function isPlatformBuild(file: string): boolean {
  return PLATFORM_BUILD.test(packageOf(file) ?? '');
}

/** What the loader napi-rs writes for a package says once every addon it tried has failed. */
const NAPI_FAILURE = 'Failed to load native binding';

/** Whether `code` has such a loader in it, which is a need of an addon whoever loads it. */
function holdsNapiLoader(code: string): boolean {
  return code.includes(NAPI_FAILURE);
}

/** Whether there is something to find in `code` where no file of the traces is an addon. */
export function speaksOfAddons(code: string): boolean {
  return holdsNapiLoader(code) || holdsMarker(code);
}

/** The modules of a bundle, and what is asked of them. */
interface BundledModules {
  /** Their code as it is in the bundle, by file. */
  readonly rendered: ReadonlyMap<string, string>;
  /** Their code as they were written, but for the plugins' edits. */
  codeOf(file: string): string;
  /** The modules that load it, the application among them (`APPLICATION`) where it is an entry. */
  importersOf(file: string): readonly string[];
}

/** What loads the entries of a bundle of packages: the application's own code, in the bundle beside it. */
const APPLICATION = '';

function bundledModules(
  rendered: ReadonlyMap<string, string>,
  context: Pick<PluginContext, 'getModuleInfo'>,
): BundledModules {
  return {
    rendered,
    codeOf: (file) => context.getModuleInfo(file)?.code ?? '',
    importersOf(file) {
      const info = context.getModuleInfo(file);
      return [
        ...(info?.importers ?? []),
        ...(info?.dynamicImporters ?? []),
        ...(info?.isEntry === true ? [APPLICATION] : []),
      ];
    },
  };
}

/** Whether `specifier`, in the module `importer`, is the name of the module `file`. */
function namesModule(specifier: string, importer: string, file: string): boolean {
  if (specifier.startsWith('.') || path.isAbsolute(specifier)) {
    const at = path.resolve(path.dirname(importer), specifier);
    return file === at || file.startsWith(`${at}.`) || file.startsWith(`${at}${path.sep}`);
  }
  const owner = packageOf(file);
  return owner !== undefined && (specifier === owner || specifier.startsWith(`${owner}/`));
}

/** Whether `importer` loads `file` with nothing to catch the failure of the load. */
function loadsUncaught(modules: BundledModules, importer: string, file: string): boolean {
  // The application's own code, as the build wrote it, names its packages in ways of the bundler's.
  if (packageRootOf(importer) === undefined) return true;
  const names = uncaughtLoads(parseModule(modules.codeOf(importer)));
  return names.some((name) => namesModule(name, importer, file));
}

/** What a chain of calls and properties begins with: `require('bindings')`, in what follows it. */
function baseOf(node: Node): Node {
  let at = node;
  for (;;) {
    if (at.type === 'MemberExpression') at = at.object;
    else if (at.type === 'CallExpression' && required(at) === undefined) at = at.callee;
    else return at;
  }
}

/** The names a declaration gives what it takes from a module. */
function namesGiven(pattern: Node): string[] {
  if (pattern.type === 'Identifier') return [pattern.name];
  if (pattern.type !== 'ObjectPattern') return [];
  return pattern.properties.flatMap((property) =>
    property.type === 'Property' ? namesGiven(property.value) : [],
  );
}

/** Whether `code` calls what the package `loader` exports with nothing to catch its failure. */
function callsUncaught(code: string, loader: string): boolean {
  const program = parseModule(code);
  const guards = nativeOperationGuards(program);
  const tree = walk(program);
  const names = new Set(
    tree.flatMap((node) => {
      if (node.type === 'ImportDeclaration' && stringOf(node.source) === loader)
        return node.specifiers.map(({ local }) => local.name);
      return node.type === 'VariableDeclarator' &&
        node.init !== null &&
        required(baseOf(node.init)) === loader
        ? namesGiven(node.id)
        : [];
    }),
  );
  return tree.some((node) => {
    if (node.type !== 'CallExpression' || guards.has(node.start)) return false;
    const base = baseOf(node.callee);
    return required(base) === loader || (base.type === 'Identifier' && names.has(base.name));
  });
}

/** The packages a package lists as ones it does without, among them its addon for each platform. */
function optionalDependencies(root: string): readonly string[] {
  try {
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const { optionalDependencies: names } = manifest as {
      readonly optionalDependencies?: Readonly<Record<string, string>>;
    };
    return Object.keys(names ?? {});
  } catch {
    return [];
  }
}

interface NativePackagesInput {
  readonly modules: BundledModules;
  /** The loads of addons the chunks kept (`native-loads.ts`). */
  readonly sites: readonly NativeSite[];
  readonly traces: readonly NativeAddonEntryTrace[];
}

/** Where the addon of a package is: in the package, or in another, built for one platform. */
type AddonPlace = 'own' | 'platform' | undefined;

/** Says of a package, by where it is installed, whether an addon of its is among the files traced. */
function tracedAddons(traces: readonly NativeAddonEntryTrace[]): (root: string) => AddonPlace {
  const owners = new Set(addonsIn(traces).flatMap((file) => packageRootOf(file) ?? []));
  const builds = new Set([...owners].flatMap((root) => packageOf(`${root}${path.sep}`) ?? []));
  const known = new Map<string, AddonPlace>();
  return (root) => {
    if (!known.has(root)) {
      const listed = builds.size > 0 && optionalDependencies(root).some((name) => builds.has(name));
      const own = owners.has(root) ? 'own' : undefined;
      known.set(root, listed ? 'platform' : own);
    }
    return known.get(root);
  };
}

/** How a module loads an addon it has nothing to go on without. */
interface Loading {
  readonly file: string;
  /** Whether it fails there. */
  readonly fails: boolean;
  /** The addon, where that is known. */
  readonly addon?: string | undefined;
}

/**
 * The modules outside the package of `file` that load it through the package's own, over the loads
 * `counts` says to follow.
 */
function outsideOf(
  modules: BundledModules,
  file: string,
  counts: (importer: string, loaded: string) => boolean,
): string[] {
  const root = packageRootOf(file);
  const outside: string[] = [];
  const seen = new Set([file]);
  const pending = [file];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    for (const importer of modules.importersOf(at)) {
      if (seen.has(importer) || !counts(importer, at)) continue;
      if (root !== undefined && packageRootOf(importer) === root) {
        seen.add(importer);
        pending.push(importer);
      } else {
        outside.push(importer);
      }
    }
  }
  return outside;
}

/**
 * Who meets the failure of `file` outside its package: the modules that load the package, but for
 * those that catch it. `keccak` catches its own, on the way out, and answers with its JavaScript.
 */
function metBy(modules: BundledModules, file: string): string[] {
  return outsideOf(modules, file, (importer, loaded) => loadsUncaught(modules, importer, loaded));
}

/** The modules that load the addon `file` by its name. */
function loadersOf(modules: BundledModules, file: string): Loading[] {
  return modules.importersOf(file).flatMap((importer) => {
    const fails = loadsUncaught(modules, importer, file);
    return fails || isPlatformBuild(file) ? [{ file: importer, fails, addon: file }] : [];
  });
}

/** The modules that have `file`, of the package `loader`, find their addon, and catch nothing. */
function callersOf(modules: BundledModules, file: string, loader: string): Loading[] {
  return modules
    .importersOf(file)
    .filter((importer) => packageOf(importer) !== loader)
    .filter((importer) => callsUncaught(modules.codeOf(importer), loader))
    .map((importer) => ({ file: importer, fails: true }));
}

/** Whether `file` loads its package's addon by a name it puts together: node-pre-gyp's, sharp's. */
function loadsByName(file: string, code: string, addonOf: (root: string) => AddonPlace): Loading[] {
  const root = packageOf(file) === 'next' ? undefined : packageRootOf(file);
  const addon = root === undefined ? undefined : addonOf(root);
  const fails = addon === undefined ? undefined : failsToLoad(file, code);
  return fails === true || (fails === false && addon === 'platform') ? [{ file, fails }] : [];
}

/** The modules that load an addon and have nothing else to go on with, each once. */
function loadingModules({ modules, sites, traces }: NativePackagesInput): Iterable<Loading> {
  const addonOf = tracedAddons(traces);
  const found = sites.map(({ importer, load }): Loading => {
    return {
      file: importer,
      fails: true,
      addon: load instanceof Error ? undefined : load.binary,
    };
  });
  for (const [file, code] of modules.rendered) {
    const name = packageOf(file) ?? '';
    if (file.endsWith('.node')) found.push(...loadersOf(modules, file));
    else if (ADDON_LOADERS.has(name)) found.push(...callersOf(modules, file, name));
    else if (holdsNapiLoader(code)) found.push({ file, fails: true });
    found.push(...loadsByName(file, code, addonOf));
  }
  const loading = new Map<string, Loading>();
  for (const each of found) {
    // What the build for a platform fails to do, the package it is built for does.
    const platform = isPlatformBuild(each.file);
    const uncaught = new Set(platform && each.fails ? metBy(modules, each.file) : []);
    const loaders = platform
      ? outsideOf(modules, each.file, () => true).map((file) => {
          return {
            ...each,
            file,
            fails: uncaught.has(file),
          };
        })
      : [each];
    for (const { file, fails, addon } of loaders) {
      const known = loading.get(file);
      loading.set(file, {
        file,
        fails: fails || known?.fails === true,
        addon: known?.addon ?? addon,
      });
    }
  }
  return loading.values();
}

/** The entries that have what loads the package installed at `root`: the application's own code, or packages. */
function entriesWith(
  traces: readonly NativeAddonEntryTrace[],
  root: string,
  loaders: readonly string[],
): string[] {
  const wanted = new Set(loaders.map((file) => packageRootOf(file) ?? root));
  return traces.flatMap(({ id, assets }) => {
    const has = Object.values(assets).some((file) => wanted.has(packageRootOf(file) ?? file));
    return has ? [id] : [];
  });
}

/** What an addon the application's own code loads is called, by itself or by the file that loads it. */
function ownAddonName(file: string, addon: string | undefined): string {
  return addon === undefined ? `an addon ${path.basename(file)} loads` : addonName(addon);
}

/** The packages in a bundle that need an addon, each with who loads it. */
function nativePackagesIn(input: NativePackagesInput): NativePackage[] {
  const { modules, traces } = input;
  const packages = new Map<string, { name: string; fails: boolean; loaders: string[] }>();
  for (const { file, fails, addon } of loadingModules(input)) {
    const root = packageRootOf(file) ?? file;
    const loaders = root === file ? [file] : metBy(modules, file);
    // Every load of it is caught, and what loads it goes on without.
    if (loaders.length === 0) continue;
    const name = packageOf(file) ?? ownAddonName(file, addon);
    const known = packages.get(root) ?? { name, fails: false, loaders: [] };
    known.fails ||= fails;
    known.loaders.push(...loaders);
    packages.set(root, known);
  }
  return [...packages]
    .map(([root, { name, fails, loaders }]) => {
      const bringing = loaders.flatMap((file) => packageOf(file) ?? []);
      return {
        name,
        root,
        entries: entriesWith(traces, root, loaders),
        ...(bringing.length === loaders.length && { broughtBy: [...new Set(bringing)] }),
        fails,
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** What a bundle has of native addons. */
export interface NativeUse {
  readonly packages: readonly NativePackage[];
  /** The loads its chunks kept, by the name of the chunk. */
  readonly sites: ReadonlyMap<string, readonly NativeSite[]>;
}

/** What a bundle has that needs none. */
export const NO_ADDONS: NativeUse = { packages: [], sites: new Map() };

export function needsNone({ packages, sites }: NativeUse): boolean {
  return packages.length === 0 && [...sites].every(([, loads]) => loads.length === 0);
}

/** What two bundles of one Function have between them. */
export function bothUses(one: NativeUse, other: NativeUse | undefined): NativeUse {
  if (other === undefined) return one;
  const packages = new Map(one.packages.map((each) => [each.root, each]));
  for (const each of other.packages) {
    const known = packages.get(each.root);
    // Whichever bundle has the application load it says so of both.
    const own = known?.broughtBy === undefined ? known : each;
    packages.set(each.root, {
      ...each,
      ...own,
      fails: each.fails || known?.fails === true,
    });
  }
  return {
    packages: [...packages.values()],
    sites: new Map([one, other].flatMap(({ sites }) => [...sites])),
  };
}

/**
 * The packages that would fail some route for certain: the application loads them itself, they fail
 * as they are loaded, and some entry they are in renders as a request comes in. With those entries.
 */
export function certainFailures(
  { packages }: NativeUse,
  { whole, open }: PrerenderedEntries = NONE_PRERENDERED,
): NativePackage[] {
  return packages.flatMap((each) => {
    if (!each.fails || each.broughtBy !== undefined) return [];
    const entries = each.entries.filter((id) => !whole.has(id) && !open.has(id));
    return entries.length === 0 && each.entries.length > 0 ? [] : [{ ...each, entries }];
  });
}

/** The packages that may fail one, where nothing about them says it does: what a build tells of. */
export function possibleFailures(
  native: NativeUse,
  prerendered: PrerenderedEntries = NONE_PRERENDERED,
): NativePackage[] {
  const certain = new Set(certainFailures(native, prerendered).map(({ root }) => root));
  return native.packages.flatMap((each) => {
    const entries = each.entries.filter((id) => !prerendered.whole.has(id));
    const never = entries.length === 0 && each.entries.length > 0;
    return never || certain.has(each.root) ? [] : [{ ...each, entries }];
  });
}

/**
 * The loads of addons a Node Container can take on, `packages` being those that fail some route on
 * Workers: all there are, or none where one is not known.
 *
 * Also where `packages` is empty. An addon the Function may come to load, for a part of a package that
 * a route seldom uses, loads in a Container, and on Workers fails whoever uses that part.
 */
export function placeableLoads(
  { sites }: NativeUse,
  packages: readonly NativePackage[],
): NativeLoad[] {
  const every = [...sites.values()].flat();
  const loaded = new Set(every.map(({ importer }) => packageRootOf(importer) ?? importer));
  const loads = every.flatMap(({ load }) => (load instanceof Error ? [] : [load]));
  return loads.length === every.length && packages.every(({ root }) => loaded.has(root))
    ? loads
    : [];
}

const MAX_ENTRIES = 3;

/** The entries a package is in, as a person knows them. */
function entriesOf({ entries }: NativePackage): string {
  const named = entries.slice(0, MAX_ENTRIES).join(', ');
  const more = entries.length - MAX_ENTRIES;
  return more > 0 ? `${named} and ${String(more)} more` : named;
}

/** One package in a message: where it is, and what to use instead of it. */
function packageLine(each: NativePackage): string {
  const where = each.entries.length === 0 ? '' : ` (${entriesOf(each)})`;
  const remedy = remedyFor(each.name);
  const instead = remedy === undefined ? '' : `: ${remedy}`;
  return `${each.name}${where}${instead}`;
}

/** Why a build with those packages stops, and what to do about each. */
export function nativeRefusal(kind: string, packages: readonly NativePackage[]): string {
  return [
    `@stayingupwind/adapter: the ${kind} Function loads native Node.js addons, which Workers cannot run:`,
    ...packages.map((each) => `  - ${packageLine(each)}`),
    'A Node.js server runs them: `upwind build --target=node` builds for one.',
  ].join('\n');
}

/** What finds the addons in a Worker's bundle. */
export interface NativeAddons {
  /** The addons among the files of the traces. Without one, no module is analysed. */
  readonly traced: readonly string[];
  /** The modules that are what they are for those, and for what is on disk (`nativeLoadsPlugin`). */
  readonly analysed: ReadonlySet<string>;
  /**
   * What goes first into the bundle, to find the loads in each module and stand in for them, and as
   * much into each that compiles files of it apart (`compiled-files.ts`).
   */
  readonly plugins: readonly Plugin[];
  /**
   * What goes into the bundle itself, to read it once it is made. A chunk lists a file compiled apart
   * by what stands in for it: `apart` answers those a chunk has, as they were compiled.
   */
  reading(apart?: (chunk: OutputChunk) => readonly CompiledFile[]): Plugin;
  /** What the bundle has, once it is made; the last one, where it is made more than once. */
  use(): NativeUse;
}

export function nativeAddons(
  traces: readonly NativeAddonEntryTrace[],
  projectDir: string,
): NativeAddons {
  const analysis = nativeLoadsPlugin(traces, { projectDir });
  let found = NO_ADDONS;
  return {
    traced: addonsIn(traces),
    analysed: analysis.analysed,
    plugins: [analysis.plugin, nativeStubsPlugin()],
    reading: (apart = () => []) => {
      return {
        name: 'upwind-native-packages',
        async generateBundle(_options, output) {
          const rendered = new Map<string, string>();
          const sites = new Map<string, readonly NativeSite[]>();
          for (const chunk of Object.values(output)) {
            if (chunk.type !== 'chunk') continue;
            for (const [file, { code }] of Object.entries(chunk.modules)) {
              rendered.set(file, code ?? '');
            }
            const kept = [...(await analysis.sites(chunk.code))];
            // One at a time, each to be let go: there may be thousands, and their syntax trees
            // together are more than Node.js's heap holds.
            for (const compiled of apart(chunk)) {
              rendered.set(compiled.file, compiled.code);
              kept.push(...(await analysis.sites(compiled.code, () => syntaxOf(compiled))));
            }
            sites.set(chunk.fileName, kept);
          }
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
          const modules = bundledModules(rendered, this);
          // Of the loads the chunks kept, not of all that were found: one behind a condition the
          // build decides is gone from them, and with it any reason to say that its module fails.
          const kept = [...sites.values()].flat();
          found = { packages: nativePackagesIn({ modules, sites: kept, traces }), sites };
        },
      };
    },
    use: () => found,
  };
}

/** What goes after a chunk's code, for the loads of addons in it to fail and say what to do. */
export function nativeStandIns({ sites }: NativeUse, chunk: string): string {
  return nativeMarkersSource(sites.get(chunk) ?? [], ({ importer, load }) => {
    const owner = packageOf(importer);
    if (!(load instanceof Error)) return loadFailure(addonName(load.binary), owner);
    return loadFailure(owner === undefined ? 'a native addon' : `${owner}'s native addon`, owner);
  });
}
