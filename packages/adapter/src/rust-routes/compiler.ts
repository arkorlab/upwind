import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { compareCodeUnits } from '@stayingupwind/core/util';
import { parseSync } from 'oxc-parser';

import { exists, isUnder } from '../fs.ts';
import { adapterRoot } from '../native/adapter-root.ts';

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
}

interface CompiledRustRoute {
  readonly modulePath: string;
  readonly wasmPath: string;
  readonly methods: string[];
  readonly inputs: string[];
}

interface CargoMessage {
  readonly reason: string;
  readonly package_id?: string;
  readonly manifest_path?: string;
  readonly target?: { readonly src_path: string };
  readonly filenames?: readonly string[];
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

function cargoOutput(stdout: string, source: string): { wasm: string; manifests: string[] } {
  const manifests = new Set<string>();
  let wasm: string | undefined;
  for (const line of stdout.trimEnd().split('\n')) {
    if (!line.startsWith('{')) continue;
    const message = JSON.parse(line) as CargoMessage;
    if (message.reason !== 'compiler-artifact') continue;
    if (message.manifest_path !== undefined && message.package_id?.startsWith('path+') === true)
      manifests.add(message.manifest_path);
    if (message.target && path.resolve(message.target.src_path) === source) {
      wasm = message.filenames?.find((file) => file.endsWith('.wasm'));
    }
  }
  if (wasm === undefined)
    throw new Error(`${source}: Cargo must build route.rs as a [lib] with crate-type = ["cdylib"]`);
  return { wasm, manifests: [...manifests] };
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

export async function compileRustRoute(options: RustRouteOptions): Promise<CompiledRustRoute> {
  const source = path.resolve(options.sourcePath);
  const output = path.resolve(options.outputDir);
  await ensureBuildDirectory(output);
  // Cargo keeps intermediate crate artifacts separate from final library outputs. Reuse common
  // dependencies across the project's routes while each route owns its final .wasm and .d files.
  const intermediate = path.join(path.dirname(output), 'cargo-build');
  const target = path.join(output, 'target');
  await Promise.all([ensureBuildDirectory(intermediate), ensureBuildDirectory(target)]);
  const manifest = await routeManifest(source, output);
  const manifestArgs = ['--manifest-path', manifest];
  const exec = { cwd: path.resolve(options.projectDir), maxBuffer: MAX_CARGO_OUTPUT };
  const { stdout: workspace } = await run(
    'cargo',
    ['locate-project', '--workspace', '--message-format', 'plain', ...manifestArgs],
    exec,
  );
  const workspaceManifest = workspace.trimEnd();
  const lock = path.join(path.dirname(workspaceManifest), LOCKFILE);
  if (!(await exists(lock))) throw new Error(`${source}: commit the Cargo lockfile at ${lock}`);
  await run('cargo', ['fetch', '--locked', '--target', TARGET, ...manifestArgs], exec);
  const { stdout } = await run(
    'cargo',
    [
      'build',
      '--release',
      '--lib',
      '--frozen',
      '--target',
      TARGET,
      '--target-dir',
      target,
      '--message-format=json-render-diagnostics',
      ...manifestArgs,
    ],
    { ...exec, env: { ...process.env, CARGO_BUILD_BUILD_DIR: intermediate } },
  );
  const { wasm, manifests } = cargoOutput(stdout, source);
  const localRoots = [exec.cwd, ...manifests.map((file) => path.dirname(file))];
  const dependencies = (await sourceInputs(wasm)).map((file) => path.resolve(exec.cwd, file));
  const inputs = new Set([
    lock,
    source,
    workspaceManifest,
    ...manifests,
    ...dependencies.filter((file) => localRoots.some((root) => isUnder(root, file))),
  ]);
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
    // A Next.js project can set "type": "commonjs"; bindgen emits ESM, including optional snippets.
    await writeFile(path.join(staging, 'package.json'), '{"type":"module"}\n');
    await writeFile(
      path.join(staging, 'route.mjs'),
      [
        'import wasm from "./bindings_bg.wasm?module";',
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
      inputs: [...inputs].filter((file) => !isUnder(output, file) && !isUnder(intermediate, file)),
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
