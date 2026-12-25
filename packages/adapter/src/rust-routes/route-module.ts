import { copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { parseSync } from 'oxc-parser';

import { adapterRoot } from '../native/adapter-root.ts';

const INSTANCE = 'instance.mjs';

type Statement = ReturnType<typeof parseSync>['program']['body'][number];

/** The variables that start as `null`: the views of the memory, which the bindings make on demand. */
function views(statement: Statement): string[] {
  if (statement.type !== 'VariableDeclaration' || statement.kind !== 'let') return [];
  return statement.declarations.flatMap(({ id, init }) =>
    id.type === 'Identifier' && init?.type === 'Literal' && init.value === null ? [id.name] : [],
  );
}

/** `wasm-bindgen` keeps the one instance of a module in variables of the bindings. As the body of a
 * function they can be made again, for the instance that follows a panic, while the requests that
 * wait in the old one go on with theirs. The parameters stand in for the globals the bindings make
 * an instance and run its futures with, which `instance.mjs` watches. */
export function repeatableBindings(bindings: string, methods: ReadonlyMap<string, string>): string {
  const { program } = parseSync('bindings.js', bindings);
  const imports: string[] = [];
  const body: string[] = [];
  const locals = new Map<string, string>();
  const text = ({ start, end }: { start: number; end: number }): string =>
    bindings.slice(start, end);
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      imports.push(text(statement));
    } else if (statement.type === 'ExportNamedDeclaration') {
      if (statement.declaration !== null) body.push(text(statement.declaration));
      for (const { exported, local } of statement.specifiers)
        locals.set(text(exported), text(local));
    } else if (statement.type !== 'ExportDefaultDeclaration') {
      body.push(text(statement));
    }
  }
  const forgotten = program.body.flatMap((statement) => views(statement));
  const forget = forgotten.map((name) => `${name} = null;`).join(' ');
  const made = [...methods].map(([method, name]) => `${method}: ${locals.get(name) ?? name}`);
  return [
    ...imports,
    'export default function (WebAssembly, queueMicrotask) {',
    ...body,
    `return { forget() { ${forget} }, initSync, ${made.join(', ')} };`,
    '}',
    '',
  ].join('\n');
}

/** The module a route's wrapper imports, over the bindings `wasm-bindgen` wrote. */
export async function writeRouteModule(
  staging: string,
  bindings: string,
  methods: ReadonlyMap<string, string>,
): Promise<void> {
  const source = path.join(await adapterRoot(), 'src/rust-routes', INSTANCE);
  await Promise.all([
    copyFile(source, path.join(staging, INSTANCE)),
    writeFile(path.join(staging, 'bindings.js'), repeatableBindings(bindings, methods)),
    writeFile(
      path.join(staging, 'route.mjs'),
      [
        'import wasm from "#upwind-rust-wasm";',
        'import bindings from "./bindings.js";',
        `import { handlers } from "./${INSTANCE}";`,
        `export const { ${[...methods.keys()].join(', ')} } = handlers(wasm, bindings);`,
        '',
      ].join('\n'),
    ),
  ]);
}
