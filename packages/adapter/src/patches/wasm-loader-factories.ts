import type { BlockStatement, Expression, Statement } from '@oxc-project/types';

import { parseChunk } from '../chunk-ast.ts';

export interface WasmFactory {
  readonly start: number;
  readonly end: number;
  readonly context: string;
  readonly registration: number;
}

function lastExpression(body: BlockStatement | Expression): Expression | undefined {
  if (body.type !== 'BlockStatement') return body;
  const last = body.body.at(-1);
  if (last?.type === 'ExpressionStatement') return last.expression;
  return last?.type === 'ReturnStatement' ? (last.argument ?? undefined) : undefined;
}

/** A minified loader ends by registering its exports on the context passed to this factory. */
function candidate(factory: Expression): WasmFactory | undefined {
  if (factory.type !== 'ArrowFunctionExpression' && factory.type !== 'FunctionExpression') return;
  const context = factory.params[0];
  if (context?.type !== 'Identifier' || factory.body === null) return;
  let call = lastExpression(factory.body);
  if (call?.type === 'SequenceExpression') call = call.expressions.at(-1);
  if (call?.type !== 'CallExpression') return;
  const callee = call.callee;
  if (
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.object.type !== 'Identifier' ||
    callee.object.name !== context.name ||
    callee.property.name !== 's'
  )
    return;
  return {
    start: factory.start,
    end: factory.end,
    context: context.name,
    registration: callee.object.end,
  };
}

/** Some chunks wrap the assignment in a strict IIFE, or return a strict group inside its table. */
function strictBody(expression: Expression): Statement | undefined {
  if (expression.type !== 'CallExpression' || expression.arguments.length > 0) return;
  const fn = expression.callee;
  if (
    (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') ||
    fn.params.length > 0 ||
    fn.body?.type !== 'BlockStatement'
  )
    return;
  const [first, second] = fn.body.body;
  return fn.body.body.length === 2 &&
    first?.type === 'ExpressionStatement' &&
    first.directive === 'use strict'
    ? second
    : undefined;
}

function tableFactories(table: Expression, into: WasmFactory[]): void {
  if (table.type !== 'ArrayExpression') return;
  for (const [index, item] of table.elements.entries()) {
    if (item === null || item.type === 'SpreadElement') continue;
    if (index === 0) {
      const group = strictBody(item);
      tableFactories(
        group?.type === 'ReturnStatement' && group.argument !== null ? group.argument : item,
        into,
      );
      continue;
    }
    const id = table.elements[index - 1];
    if (id?.type !== 'Literal' || (typeof id.value !== 'number' && typeof id.value !== 'string'))
      continue;
    const factory = candidate(item);
    if (factory !== undefined) into.push(factory);
  }
}

export function wasmFactories(source: string): WasmFactory[] {
  const found: WasmFactory[] = [];
  try {
    const statements = parseChunk(source).body;
    for (const statement of statements) {
      if (statement.type !== 'ExpressionStatement') continue;
      const wrapped = strictBody(statement.expression);
      const expression =
        wrapped?.type === 'ExpressionStatement' ? wrapped.expression : statement.expression;
      if (
        expression.type === 'AssignmentExpression' &&
        expression.operator === '=' &&
        expression.left.type === 'MemberExpression' &&
        !expression.left.computed &&
        expression.left.object.type === 'Identifier' &&
        expression.left.object.name === 'module' &&
        expression.left.property.name === 'exports'
      ) {
        tableFactories(expression.right, found);
      } else if (statements.length === 1) {
        // A single factory can also be passed to the patch on its own.
        const factory = candidate(expression);
        if (factory !== undefined) found.push(factory);
      }
    }
  } catch {
    // Incomplete or unsupported JavaScript cannot establish a factory boundary.
  }
  return found;
}
