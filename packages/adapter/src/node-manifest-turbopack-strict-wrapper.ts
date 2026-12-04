import { isNode, listOf, type Node } from './lexical-scope.ts';

/** A `"use strict"` directive statement, never a parenthesized, escaped or template lookalike. */
export function turbopackStrictStatement(value: unknown): boolean {
  if (!isNode(value) || value.type !== 'ExpressionStatement') return false;
  const expression = value['expression'];
  return (
    isNode(expression) &&
    expression.type === 'Literal' &&
    expression.start === value.start &&
    (expression['raw'] === '"use strict"' || expression['raw'] === "'use strict'")
  );
}

function plainFunction(value: Node): boolean {
  return (
    ['ArrowFunctionExpression', 'FunctionExpression'].includes(value.type) &&
    value['async'] !== true &&
    value['generator'] !== true &&
    (value['id'] === null || value['id'] === undefined) &&
    isNode(value['body']) &&
    value['body'].type === 'BlockStatement'
  );
}

/**
 * Next29bbe factory_group.rs emits these zero-argument strict wrappers, and no other code: a
 * chunk's leading strict part, `(()=>{"use strict";return[…]})()` (`returned`), or the whole
 * registration of a chunk whose every factory is strict,
 * `(()=>{"use strict";module.exports=[…];})()`. Any other call, callee or body is none of them,
 * so this answers undefined for it; each reader then refuses that call rather than skipping it.
 */
export function turbopackStrictWrapper(value: Node, returned: boolean): Node | undefined {
  if (
    value.type !== 'CallExpression' ||
    value['optional'] === true ||
    listOf(value, 'arguments').length > 0
  )
    return undefined;
  const callee = value['callee'];
  if (!isNode(callee) || !plainFunction(callee) || listOf(callee, 'params').length > 0)
    return undefined;
  const body = callee['body'];
  const statements = isNode(body) ? listOf(body, 'body') : [];
  const last = statements[1];
  if (statements.length !== 2 || !turbopackStrictStatement(statements[0]) || !isNode(last))
    return undefined;
  const key = returned ? 'argument' : 'expression';
  const type = returned ? 'ReturnStatement' : 'ExpressionStatement';
  return last.type === type && isNode(last[key]) ? last[key] : undefined;
}
