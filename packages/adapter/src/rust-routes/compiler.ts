import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';

import { compareCodeUnits } from '@stayingupwind/core/util';
import { parseSync } from 'oxc-parser';

import { exists, isUnder } from '../fs.ts';
import { adapterRoot } from '../native/adapter-root.ts';
import { recordCargoConfigInputs } from './cargo-config.ts';
import { writeWasmImports } from './wasm-imports.ts';

const run = promisify(execFile);
const MANIFEST = 'Cargo.toml';
const LOCKFILE = 'Cargo.lock';
const MAX_CARGO_OUTPUT = 67_108_864;
const TARGET = 'wasm32-unknown-unknown';
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'];

interface RustRouteOptions {
  readonly sourcePath: string;
  readonly outputDir: string;
  readonly projectDir: string;
  readonly development?: boolean;
}

interface CompiledRustRoute {
  readonly modulePath: string;
  readonly wasmPath: string;
  readonly methods: string[];
  readonly inputs: string[];
  readonly assetInputs?: string[];
  readonly sourceInputs?: string[];
}

interface CargoMessage {
  readonly reason: string;
  readonly package_id?: string;
  readonly manifest_path?: string;
  readonly target?: { readonly src_path: string; readonly kind?: readonly string[] };
  readonly filenames?: readonly string[];
  readonly message?: {
    readonly rendered: string;
    readonly level: string;
    readonly message: string;
    readonly spans: readonly {
      readonly file_name: string;
      readonly is_primary: boolean;
      readonly expansion?: { readonly def_site_span: { readonly file_name: string } } | null;
      readonly text: readonly {
        readonly text: string;
        readonly highlight_start: number;
        readonly highlight_end: number;
      }[];
    }[];
  };
}

interface CargoMetadata {
  readonly packages: readonly {
    readonly source: string | null;
    readonly manifest_path: string;
    readonly targets: readonly { readonly src_path: string }[];
  }[];
}

/** Cargo reports manifest loading failures on stderr before it starts its JSON message stream.
 * A TOML diagnostic names its source relative to the command's cwd. An I/O or package error
 * instead identifies its manifest in Cargo's cause chain. Keep both as exact file watches. */
function recordManifestErrors(error: unknown, cwd: string, inputs: Set<string>): void {
  if (!(error instanceof Error) || !('stdout' in error) || error.stdout !== '') return;
  if (!('stderr' in error) || typeof error.stderr !== 'string') return;
  for (const line of stripVTControlCharacters(error.stderr).split(/\r?\n/u)) {
    const file =
      /^\s*--> (.+):\d+:\d+$/u.exec(line)?.[1] ??
      /^\s*(?:error: )?(?:failed to read|failed to parse manifest at|invalid potential workspace manifest:) `(.+)`$/u.exec(
        line,
      )?.[1];
    if (file !== undefined && path.basename(file) === MANIFEST) inputs.add(path.resolve(cwd, file));
  }
}

async function ensureBuildDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory())
    throw new Error(`Rust route build path must be a directory: ${directory}`);
}

/** Keep Cargo's fingerprints on a no-op rebuild, and publish complete files to parallel builds. */
async function writeChanged(file: string, contents: string): Promise<void> {
  if ((await exists(file)) && (await readFile(file, 'utf8')) === contents) return;
  const temporary = `${file}.${randomUUID()}`;
  try {
    await writeFile(temporary, contents);
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function routeManifest(source: string, output: string): Promise<string> {
  const colocated = path.join(path.dirname(source), MANIFEST);
  if (await exists(colocated)) return colocated;
  const template = path.join(await adapterRoot(), 'src/rust-routes/template');
  const crate = path.join(output, 'crate');
  const manifest = path.join(crate, MANIFEST);
  const relative = path.relative(crate, source).split(path.sep).join('/');
  await ensureBuildDirectory(crate);
  const cargo = await readFile(path.join(template, MANIFEST), 'utf8');
  await writeChanged(
    manifest,
    cargo.replace('"route.rs"', () => JSON.stringify(relative)),
  );
  await writeChanged(
    path.join(crate, LOCKFILE),
    await readFile(path.join(template, LOCKFILE), 'utf8'),
  );
  return manifest;
}

function cargoMessages(stdout: string): CargoMessage[] {
  const messages: CargoMessage[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    // A dependency's tools can write their own lines to stdout alongside Cargo's stream.
    try {
      messages.push(JSON.parse(line) as CargoMessage);
    } catch {
      continue;
    }
  }
  return messages;
}

function buildScriptDirectories(messages: CargoMessage[]): Map<string, string> {
  const packages = new Map<string, string>();
  for (const message of messages) {
    if (
      message.reason !== 'compiler-artifact' ||
      message.package_id?.startsWith('path+') !== true ||
      message.target?.kind?.includes('custom-build') !== true ||
      message.manifest_path === undefined ||
      message.filenames === undefined
    )
      continue;
    for (const file of message.filenames) packages.set(file, path.dirname(message.manifest_path));
  }
  return packages;
}

/** Cargo forwards a failed build script's stdout in its stderr diagnostic. Match the executable
 * to the local package's JSON artifact so relative directives use the script's working directory. */
function recordBuildScriptInputs(
  messages: CargoMessage[],
  error: Error,
  inputs: Set<string>,
): void {
  if (!('stderr' in error) || typeof error.stderr !== 'string') return;
  const packages = buildScriptDirectories(messages);
  const failures = error.stderr.split(/^(?=\S+: failed to run custom build command for )/mu);
  for (const failure of failures) {
    const [header = '', blank, cause, processLine = '', section, ...lines] =
      failure.split(/\r?\n/u);
    if (
      blank !== '' ||
      cause !== 'Caused by:' ||
      section !== '  --- stdout' ||
      !stripVTControlCharacters(header).startsWith('error: failed to run custom build command for ')
    )
      continue;
    const executable = /^ {2}process didn't exit successfully: `(.+)` \([^\r\n]+\)$/u.exec(
      processLine,
    )?.[1];
    const directory = packages.get(executable ?? '');
    if (directory === undefined) continue;
    for (const line of lines) {
      if (line === '  --- stderr' || (line !== '' && !line.startsWith('  '))) break;
      const dependency = /^cargo::?rerun-if-changed=(.+)$/u.exec(line.trim())?.[1];
      if (dependency !== undefined) inputs.add(path.resolve(directory, dependency));
    }
  }
}

/** rustc reports the unresolved path in its diagnostic, and the calling Rust source in its span.
 * A user-authored `compile_error!` can contain the same prose. Only accept include expansions
 * or a highlighted module declaration, and never interpret rendered diagnostics or suggestions. */
function missingRustInput(diagnostic: NonNullable<CargoMessage['message']>): string | undefined {
  const message = diagnostic.message;
  const read = "couldn't read `";
  const missing = "couldn't find file `";
  let end: number;
  let prefix: string;
  if (message.startsWith(read)) {
    prefix = read;
    end = message.lastIndexOf('`: ');
    if (!/\(os error [23]\)$/u.test(message) || end <= read.length) return undefined;
  } else if (message.startsWith(missing) && message.endsWith('`')) {
    prefix = missing;
    end = message.length - 1;
  } else {
    return undefined;
  }
  for (const span of diagnostic.spans) {
    if (!span.is_primary) continue;
    const definition = span.expansion?.def_site_span.file_name;
    // Macro names can be qualified, aliased, or shadowed. rustc identifies a built-in's
    // definition in its own core library, even when the application renamed the macro.
    if (definition?.replaceAll('\\', '/').endsWith('/library/core/src/macros/mod.rs') === true)
      return message.slice(prefix.length, end);
    if (definition !== undefined || prefix !== missing) continue;
    const declaration = span.text
      .map((line) => {
        // eslint-disable-next-line @typescript-eslint/no-misused-spread -- rustc measures source columns in Unicode scalar values.
        const columns = [...line.text];
        return columns.slice(line.highlight_start - 1, line.highlight_end - 1).join('');
      })
      .join(' ');
    if (/^(?:pub(?:\([^)]*\))?\s+)?mod\b/u.test(declaration))
      return message.slice(prefix.length, end);
  }
  return undefined;
}

async function recordDiagnostics(
  error: Error,
  workspace: string,
  inputs: Set<string>,
  buildScriptInputs?: Set<string>,
): Promise<void> {
  if (!('stdout' in error) || typeof error.stdout !== 'string') return;
  const messages = cargoMessages(error.stdout);
  if (buildScriptInputs !== undefined) recordBuildScriptInputs(messages, error, buildScriptInputs);
  const diagnostics = [];
  for (const entry of messages) {
    const diagnostic = entry.message;
    if (entry.reason !== 'compiler-message' || diagnostic?.level !== 'error') continue;
    diagnostics.push(diagnostic.rendered);
    if (entry.package_id?.startsWith('path+') !== true) continue;
    const unresolved = missingRustInput(diagnostic);
    if (unresolved !== undefined) inputs.add(path.resolve(path.dirname(workspace), unresolved));
    for (const span of diagnostic.spans) {
      const file = path.resolve(path.dirname(workspace), span.file_name);
      if (await exists(file)) inputs.add(file);
    }
  }
  if (diagnostics.length > 0) error.message += `\n${diagnostics.join('')}`;
}

/** A failed initial build has no final depfile. Cargo's resolved local targets and rustc's source
 * spans still identify directories the dev watcher needs, including nested modules with errors. */
async function recordLocalTargets(
  manifest: string,
  cwd: string,
  inputs: Set<string>,
): Promise<void> {
  // --frozen retains the original lockfile and performs no network access. Metadata is best
  // effort: preserve the build's diagnostics if Cargo cannot resolve the project at all.
  try {
    const { stdout } = await run(
      'cargo',
      [
        'metadata',
        '--format-version',
        '1',
        '--frozen',
        '--filter-platform',
        TARGET,
        '--manifest-path',
        manifest,
      ],
      { cwd, maxBuffer: MAX_CARGO_OUTPUT },
    );
    const metadata = JSON.parse(stdout) as CargoMetadata;
    for (const pkg of metadata.packages) {
      if (pkg.source !== null) continue;
      inputs.add(pkg.manifest_path);
      for (const target of pkg.targets) {
        const file = path.resolve(target.src_path);
        if (await exists(path.dirname(file))) inputs.add(file);
      }
    }
  } catch {
    /* The build error remains authoritative. */
  }
}

function cargoWasm(
  stdout: string,
  source: string,
  sources: Set<string>,
  development: boolean,
): string {
  let wasm: string | undefined;
  for (const message of cargoMessages(stdout)) {
    if (message.reason !== 'compiler-artifact') continue;
    if (message.manifest_path !== undefined && message.package_id?.startsWith('path+') === true) {
      sources.add(message.manifest_path);
      if (development && message.target !== undefined)
        sources.add(path.resolve(message.target.src_path));
    }
    if (message.target && path.resolve(message.target.src_path) === source) {
      wasm = message.filenames?.find((file) => file.endsWith('.wasm'));
    }
  }
  if (wasm === undefined)
    throw new Error(`${source}: Cargo must build route.rs as a [lib] with crate-type = ["cdylib"]`);
  return wasm;
}

/** Cargo writes one Make dependency rule beside the final Wasm, including local path dependencies. */
async function sourceInputs(wasm: string): Promise<string[]> {
  const rule = await readFile(`${wasm.slice(0, -'.wasm'.length)}.d`, 'utf8');
  return [
    ...rule
      .slice(rule.indexOf(': ') + 2)
      .trimEnd()
      .matchAll(/(?:\\ |[^ \n])+/gu),
  ].map(([file]) => file.replaceAll('\\ ', ' '));
}

function routeExports(glue: string, source: string): Map<string, string> {
  const { module } = parseSync('bindings.js', glue);
  const names = new Set(
    module.staticExports.flatMap(({ entries }) => entries.map(({ exportName }) => exportName.name)),
  );
  const methods = new Map<string, string>();
  for (const method of METHODS) {
    // bindgen escapes Rust's delete as _delete because delete is a reserved JS identifier.
    const aliases = [method.toLowerCase(), method];
    if (method === 'DELETE') aliases.push('_delete');
    const matches = aliases.filter((alias) => names.has(alias));
    if (matches.length > 1) throw new Error(`${source}: export only one handler for ${method}`);
    const [name] = matches;
    if (name !== undefined) methods.set(method, name);
  }
  if (methods.size === 0)
    throw new Error(`${source}: export a handler such as #[wasm_bindgen] pub fn get`);
  return methods;
}

/** Include bindgen's optional snippets as well as its JS and Wasm before publishing the directory. */
async function publish(staging: string, output: string): Promise<string> {
  const hash = createHash('sha256');
  const files = (await readdir(staging, { recursive: true, withFileTypes: true }))
    .filter((file) => file.isFile())
    .map((file) => path.join(file.parentPath, file.name))
    .toSorted(compareCodeUnits);
  for (const file of files) {
    hash.update(path.relative(staging, file).split(path.sep).join('/')).update('\0');
    hash.update(
      createHash('sha256')
        .update(await readFile(file))
        .digest(),
    );
  }
  const directory = path.join(output, hash.digest('hex'));
  try {
    await rename(staging, directory);
  } catch (error) {
    // Two build processes can finish the same generation together.
    const code = (error as NodeJS.ErrnoException).code;
    if (
      !['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(code ?? '') ||
      !(await exists(directory)) ||
      !(await lstat(directory)).isDirectory()
    )
      throw error;
  }
  return directory;
}

async function buildRoute(
  options: RustRouteOptions,
  inputs: Set<string>,
  assets: Set<string>,
  sources: Set<string>,
): Promise<Pick<CompiledRustRoute, 'modulePath' | 'wasmPath' | 'methods'>> {
  const source = path.resolve(options.sourcePath);
  const output = path.resolve(options.outputDir);
  await ensureBuildDirectory(output);
  // Cargo keeps intermediate crate artifacts separate from final library outputs. Reuse common
  // dependencies across the project's routes while each route owns its final .wasm and .d files.
  const intermediate = path.join(path.dirname(output), 'cargo-build');
  const target = path.join(output, 'target');
  await Promise.all([ensureBuildDirectory(intermediate), ensureBuildDirectory(target)]);
  const manifest = await routeManifest(source, output);
  sources.add(manifest);
  const manifestArgs = ['--manifest-path', manifest];
  const exec = { cwd: path.resolve(options.projectDir), maxBuffer: MAX_CARGO_OUTPUT };
  async function cargo(args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
    try {
      const { stdout } = await run('cargo', args, { ...exec, env });
      return stdout;
    } catch (error) {
      if (options.development === true) recordManifestErrors(error, exec.cwd, sources);
      throw error;
    }
  }
  const workspace = await cargo([
    'locate-project',
    '--workspace',
    '--message-format',
    'plain',
    ...manifestArgs,
  ]);
  const workspaceManifest = workspace.trimEnd();
  const lock = path.join(path.dirname(workspaceManifest), LOCKFILE);
  sources.add(workspaceManifest);
  sources.add(lock);
  if (!(await exists(lock))) throw new Error(`${source}: commit the Cargo lockfile at ${lock}`);
  await cargo(['fetch', '--locked', '--target', TARGET, ...manifestArgs]);
  let stdout: string;
  try {
    stdout = await cargo(
      [
        'build',
        '--release',
        '--lib',
        '--frozen',
        '--target',
        TARGET,
        '--target-dir',
        target,
        '--message-format=json',
        ...manifestArgs,
      ],
      {
        ...process.env,
        // Cargo's auto/never modes also strip ANSI from the script's own stdout, which can
        // make a styled log line look like a rerun directive in the failed-build diagnostic.
        ...(options.development === true && { CARGO_TERM_COLOR: 'always' }),
        CARGO_BUILD_BUILD_DIR: intermediate,
        CARGO_BUILD_DEP_INFO_BASEDIR: target,
      },
    );
  } catch (error) {
    if (error instanceof Error) {
      await recordDiagnostics(
        error,
        workspaceManifest,
        assets,
        options.development === true ? inputs : undefined,
      );
      if (options.development === true) error.message = stripVTControlCharacters(error.message);
      await recordLocalTargets(manifest, exec.cwd, sources);
    }
    throw error;
  }
  const wasm = cargoWasm(stdout, source, sources, options.development === true);
  // Cargo's final depfile already omits registry sources. Included files and build-script inputs
  // can live outside every package, especially in a monorepo.
  const dependencies = await sourceInputs(wasm);
  for (const file of dependencies) assets.add(path.resolve(target, file));
  const staging = await mkdtemp(path.join(output, 'bindgen-'));
  try {
    await run(
      'wasm-bindgen',
      [
        wasm,
        '--target',
        'web',
        '--omit-default-module-path',
        '--no-typescript',
        '--out-dir',
        staging,
        '--out-name',
        'bindings',
      ],
      exec,
    );
    const methods = routeExports(await readFile(path.join(staging, 'bindings.js'), 'utf8'), source);
    const exports = [...methods].map(([method, name]) => `${name} as ${method}`).join(', ');
    await writeWasmImports(staging);
    await writeFile(
      path.join(staging, 'route.mjs'),
      [
        'import wasm from "#upwind-rust-wasm";',
        'import { initSync } from "./bindings.js";',
        'initSync({ module: wasm });',
        `export { ${exports} } from "./bindings.js";`,
        '',
      ].join('\n'),
    );
    const directory = await publish(staging, output);
    return {
      modulePath: path.join(directory, 'route.mjs'),
      wasmPath: path.join(directory, 'bindings_bg.wasm'),
      methods: [...methods.keys()],
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function compileRustRoute(options: RustRouteOptions): Promise<CompiledRustRoute> {
  const assets = new Set([path.resolve(options.sourcePath)]);
  const inputs = new Set<string>();
  const sources = options.development === true ? new Set(assets) : inputs;
  const output = path.resolve(options.outputDir);
  const intermediate = path.join(path.dirname(output), 'cargo-build');
  async function watchFiles(): Promise<
    Pick<CompiledRustRoute, 'inputs' | 'assetInputs' | 'sourceInputs'>
  > {
    if (sources !== inputs) for (const file of sources) inputs.add(file);
    for (const file of assets) inputs.add(file);
    const files = [...inputs].filter((file) => {
      return (
        file !== output &&
        file !== intermediate &&
        !isUnder(output, file) &&
        !isUnder(intermediate, file)
      );
    });
    if (options.development !== true) return { inputs: files };
    // A build script may fail before Cargo can report a new asset beside a previously read file.
    // Configuration, manifests and absent diagnostic paths remain exact watches.
    const assetInputs: string[] = [];
    for (const file of files) {
      if (!assets.has(file) || [LOCKFILE, MANIFEST].includes(path.basename(file))) continue;
      try {
        if ((await stat(file)).isFile()) assetInputs.push(file);
      } catch {
        // A missing or inaccessible input still has an exact watch for repair.
      }
    }
    // Cargo identifies package targets and manifests independently of a build script's
    // rerun directives. Only those declarations qualify for repeated source-edit retries.
    return { inputs: files, assetInputs, sourceInputs: files.filter((file) => sources.has(file)) };
  }
  try {
    if (options.development === true) await recordCargoConfigInputs(options.projectDir, inputs);
    const built = await buildRoute(options, inputs, assets, sources);
    return { ...built, ...(await watchFiles()) };
  } catch (error) {
    if (error instanceof Error) Object.assign(error, await watchFiles());
    throw error;
  }
}
