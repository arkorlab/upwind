import type { CallExpression, Node } from '@oxc-project/types';
import type { OutputChunk } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';

import { isNode } from './load-visits.ts';
import { mayImportVm } from './package-vm.ts';

const USES_VM = 'a use of node:vm';

/**
 * What must not survive in a bundled app: each is a Function that fails to start or to serve. The
 * audit (`auditFunction`) looks for them in a bundle's source, and refuses one a module of it uses.
 */
export const FORBIDDEN_IN_APP: readonly (readonly [RegExp, string])[] = [
  [/require\(["'`](?:node:)?vm["'`]\)/u, USES_VM],
  [/runInNewContext/u, USES_VM],
  [/require\(["'`](?:require|import)-in-the-middle/u, 'a module-loader hook'],
  [/path\.resolve\(RUNTIME_ROOT,\s*chunkPath\)/u, 'a chunk loader that resolves paths'],
];

/** Whether `node` is `Reflect.get(…)`, which reads the property its second argument names. */
function readsByReflection(node: Node): node is CallExpression {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object.type === 'Identifier' &&
    node.callee.object.name === 'Reflect' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'get'
  );
}

/**
 * The string `node` reads a property by, as `vm['runInNewContext']` and `Reflect.get(vm, '…')` do: a
 * name, however it is spelled. A key worked out from strings is not one of them.
 */
function keyReadBy(node: Node): Node | undefined {
  let key: Node | undefined;
  if (node.type === 'MemberExpression' && node.computed) {
    key = node.property;
  } else if (readsByReflection(node)) {
    key = node.arguments[1];
  }
  const isString =
    key?.type === 'Literal' || (key?.type === 'TemplateLiteral' && key.expressions.length === 0);
  return isString ? key : undefined;
}

/**
 * Whether one of `positions` in the source `program` was parsed from is in a name the code spells,
 * rather than in a string that is only a value, a template's text, a regular expression or a comment.
 * Only what is around a position is walked, which is a path down the tree for each.
 */
function nameAt(program: Node, positions: readonly number[]): boolean {
  const around = ({ start, end }: Node): boolean =>
    positions.some((position) => start <= position && position < end);
  const pending: Node[] = [program];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const key = keyReadBy(node);
    if (node.type === 'Identifier' || (key !== undefined && around(key))) {
      return true;
    }
    for (const [field, value] of Object.entries(node)) {
      // A parent link, when the parser adds one, would lead back up.
      if (field !== 'parent') {
        const values: unknown[] = Array.isArray(value) ? value : [value];
        pending.push(...values.filter((child) => isNode(child)).filter((child) => around(child)));
      }
    }
  }
  return false;
}

/** Where `pattern` matches in `code`: the position each match starts at. */
function matchesOf(pattern: RegExp, code: string): number[] {
  // eslint-disable-next-line security/detect-non-literal-regexp -- one of the literals above, to find every match.
  return [...code.matchAll(new RegExp(pattern, 'gu'))].map((match) => match.index);
}

/**
 * The patterns of `FORBIDDEN_IN_APP` that the code of a module matches, as it was rendered into one
 * of `chunks`. A page is a module too, and what it says is in the bundle as text: a site that
 * documents `node:vm` has `runInNewContext` in its strings and runs none of it. A module is parsed
 * only where a pattern matches in it, which in most applications is nowhere.
 */
export function forbiddenInChunks(chunks: readonly OutputChunk[]): string[] {
  const found = new Set<string>();
  for (const chunk of chunks) {
    for (const [file, { code }] of Object.entries(chunk.modules)) {
      if (code !== null) {
        for (const pattern of forbiddenIn(file, code)) {
          found.add(pattern);
        }
      }
    }
  }
  return [...found];
}

/**
 * The same for one module: the patterns its code matches, as `forbidden` in the record names them. A
 * package's `node:vm` is not among them, which is a module that loads (`package-vm.ts`).
 */
function forbiddenIn(file: string, code: string): string[] {
  const matched = FORBIDDEN_IN_APP.filter(([, what]) => what !== USES_VM || !mayImportVm(file))
    .map(([pattern]) => [String(pattern), matchesOf(pattern, code)] as const)
    .filter(([, positions]) => positions.length > 0);
  if (matched.length === 0) {
    return [];
  }
  const program = parseAst(code, { lang: 'js' }, file);
  return matched.filter(([, positions]) => nameAt(program, positions)).map(([pattern]) => pattern);
}
