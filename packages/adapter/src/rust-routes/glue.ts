import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { type ParseResult, parseSync } from 'oxc-parser';

import { adapterRoot } from '../native/adapter-root.ts';

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'];
const GLUE = 'bindings.js';
const INSTANCES = 'instances.mjs';

/** The handlers the glue exports: each method, and the function in the glue that answers it. */
function routeExports({ module }: ParseResult, source: string): Map<string, string> {
  const names = new Map(
    module.staticExports.flatMap(({ entries }) =>
      entries.map(({ exportName, localName }) => [exportName.name, localName.name]),
    ),
  );
  const methods = new Map<string, string>();
  for (const method of METHODS) {
    // bindgen escapes Rust's delete as _delete because delete is a reserved JS identifier.
    const aliases = [method.toLowerCase(), method];
    if (method === 'DELETE') aliases.push('_delete');
    const matches = aliases.filter((alias) => names.has(alias));
    if (matches.length > 1) throw new Error(`${source}: export only one handler for ${method}`);
    const name = matches[0] === undefined ? undefined : names.get(matches[0]);
    if (typeof name === 'string') methods.set(method, name);
  }
  if (methods.size === 0)
    throw new Error(`${source}: export a handler such as #[wasm_bindgen] pub fn get`);
  return methods;
}

/**
 * wasm-bindgen's module as a function that makes an instance of the route.
 *
 * The module holds one instance, in its variables: the exports, the views of the memory, what frees
 * the closures it handed out. After a panic a route needs a second instance while the first is still
 * answering (`instances.mjs`), so they have to be the variables of a function. wasm-bindgen's own
 * way to begin again, `--experimental-reset-state-function`, puts the new instance in the place of
 * the old, and every request and body still running on that one fails.
 *
 * `WebAssembly` and `queueMicrotask` are parameters, so that the caller sees every call into the
 * instance and what it leaves for later.
 */
function instantiable(
  glue: string,
  { program }: ParseResult,
  methods: Map<string, string>,
): string {
  const imports: string[] = [];
  const handlers = [...methods].map(([method, name]) => `${method}: ${name}`).join(', ');
  let body = '';
  let position = 0;
  for (const node of program.body) {
    body += glue.slice(position, node.start);
    position = node.end;
    if (node.type === 'ImportDeclaration') imports.push(glue.slice(node.start, node.end));
    else if (node.type !== 'ExportNamedDeclaration') body += glue.slice(node.start, node.end);
    else if (node.declaration !== null) body += glue.slice(node.declaration.start, node.end);
  }
  body += glue.slice(position);
  return [
    ...imports,
    'export function __upwind_instantiate(__upwind_module, WebAssembly, queueMicrotask) {',
    body,
    'initSync({ module: __upwind_module });',
    `return { ${handlers} };`,
    '}',
    '',
  ].join('\n');
}

/** What `route.upwind-rust.js` imports: a handler for each method the crate exports one for. */
export async function writeRouteModule(staging: string, source: string): Promise<string[]> {
  const glue = await readFile(path.join(staging, GLUE), 'utf8');
  const parsed = parseSync(GLUE, glue);
  const methods = routeExports(parsed, source);
  const instances = path.join(await adapterRoot(), 'src/rust-routes', INSTANCES);
  await Promise.all([
    writeFile(path.join(staging, GLUE), instantiable(glue, parsed, methods)),
    copyFile(instances, path.join(staging, INSTANCES)),
    writeFile(
      path.join(staging, 'route.mjs'),
      [
        'import wasm from "#upwind-rust-wasm";',
        `import { __upwind_instantiate } from "./${GLUE}";`,
        `import { handlers } from "./${INSTANCES}";`,
        'const handler = handlers(wasm, __upwind_instantiate);',
        ...[...methods.keys()].map(
          (method) => `export const ${method} = handler((handlers) => handlers.${method});`,
        ),
        '',
      ].join('\n'),
    ),
  ]);
  return [...methods.keys()];
}
