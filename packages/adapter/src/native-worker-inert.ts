import type { Node } from '@oxc-project/types';

import { stringOf } from './native-ast.ts';
import { WORKER_MODULES } from './native-worker.ts';

/** The names a destructuring may take from the module without taking a way to start a Worker. */
function selectsOnlyData(pattern: Node): boolean {
  return (
    pattern.type === 'ObjectPattern' &&
    pattern.properties.every((property) => {
      return (
        property.type === 'Property' &&
        !property.computed &&
        property.key.type === 'Identifier' &&
        property.key.name !== 'Worker' &&
        property.key.name !== 'default'
      );
    })
  );
}

/** The calls that could be a `require` of the module: one argument, which names it. */
function possibleWorkerModuleCalls(tree: readonly Node[], names: ReadonlySet<Node>): Set<Node> {
  const calls = new Set<Node>();
  for (const node of tree) {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier') continue;
    const [argument] = node.arguments;
    if (argument !== undefined && node.arguments.length === 1 && names.has(argument))
      calls.add(node);
  }
  return calls;
}

/** Whether a module is named as the source of an import, a re-export or a dynamic import. */
function importsWorkerModule(tree: readonly Node[], names: ReadonlySet<Node>): boolean {
  return tree.some((node) => {
    if (
      node.type === 'ImportExpression' ||
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportAllDeclaration'
    )
      return names.has(node.source);
    return node.type === 'ExportNamedDeclaration' && node.source !== null && names.has(node.source);
  });
}

/**
 * Whether every place a tree names `worker_threads` can be seen, from where it stands, to hand
 * nothing on. If so the tree holds no capability to classify, and the scopes of a whole chunk need
 * not be resolved to learn that.
 *
 * Every capability `native-worker.ts` classifies starts at the module named by a string: the source of
 * an import, a re-export or a dynamic import, or the one argument of a call to an identifier,
 * which is what a `require` of it is. Everything else is derived from one of those — a binding its
 * value initializes, a member read off it, a container it is put in. So a string that is none of
 * those is only a string, and a call that is the whole initializer of a declaration which takes
 * plain named properties other than `Worker` gives no binding an origin and is itself nowhere
 * else: nothing can be derived from it.
 *
 * That last shape is not a curiosity. Turbopack's runtime opens with
 * `var { workerData } = require("worker_threads")`, so every Function built from its output names
 * the module, and a chunk that otherwise starts no Worker would be analysed whole for that line.
 * Anything this does not recognise — the namespace kept, a rest element, a computed key, an
 * import — is left to that analysis, which is what decides.
 */
export function workerModuleIsInert(tree: readonly Node[]): boolean {
  const names = new Set(tree.filter((node) => WORKER_MODULES.has(stringOf(node) ?? '')));
  if (names.size === 0) return true;
  if (importsWorkerModule(tree, names)) return false;
  const calls = possibleWorkerModuleCalls(tree, names);
  let destructured = 0;
  for (const node of tree) {
    if (node.type !== 'VariableDeclarator' || node.init === null || !calls.has(node.init)) continue;
    if (!selectsOnlyData(node.id)) return false;
    destructured += 1;
  }
  return destructured === calls.size;
}
