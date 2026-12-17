import type { BlockStatement, Expression, Program, Statement } from '@oxc-project/types';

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
function contextCall(factory: Expression, method: 's' | 'q') {
  if (factory.type !== 'ArrowFunctionExpression' && factory.type !== 'FunctionExpression') return;
  const context = factory.params[0];
  if (context?.type !== 'Identifier' || factory.body === null) return;
  if (method === 'q' && factory.body.type === 'BlockStatement' && factory.body.body.length !== 1)
    return;
  let call = lastExpression(factory.body);
  if (method === 's' && call?.type === 'SequenceExpression') call = call.expressions.at(-1);
  if (call?.type !== 'CallExpression') return;
  const callee = call.callee;
  if (
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.object.type !== 'Identifier' ||
    callee.object.name !== context.name ||
    callee.property.name !== method
  )
    return;
  return { call, context: callee.object };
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

function tableFactories(table: Expression, visit: (factory: Expression) => void): void {
  if (table.type !== 'ArrayExpression') return;
  for (const [index, item] of table.elements.entries()) {
    if (item === null || item.type === 'SpreadElement') continue;
    if (index === 0) {
      const group = strictBody(item);
      tableFactories(
        group?.type === 'ReturnStatement' && group.argument !== null ? group.argument : item,
        visit,
      );
      continue;
    }
    const id = table.elements[index - 1];
    if (id?.type !== 'Literal' || (typeof id.value !== 'number' && typeof id.value !== 'string'))
      continue;
    visit(item);
  }
}

function visitFactories(
  program: Program,
  visit: (factory: Expression) => void,
  allowStandalone = false,
): void {
  const statements = program.body;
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
      tableFactories(expression.right, visit);
    } else if (allowStandalone && statements.length === 1) {
      // A single factory can also be passed to the patch on its own.
      visit(expression);
    }
  }
}

export function wasmFactories(source: string): WasmFactory[] {
  const found: WasmFactory[] = [];
  try {
    visitFactories(
      parseChunk(source),
      (factory) => {
        const registration = contextCall(factory, 's');
        if (registration === undefined) return;
        found.push({
          start: factory.start,
          end: factory.end,
          context: registration.context.name,
          registration: registration.context.end,
        });
      },
      true,
    );
  } catch {
    // Incomplete or unsupported JavaScript cannot establish a factory boundary.
  }
  return found;
}

/** A Turbopack `?module` dependency registers its compiled Wasm path on the factory context. */
export function wasmModulePaths(program: Program): Set<string> {
  const paths = new Set<string>();
  visitFactories(program, (factory) => {
    const call = contextCall(factory, 'q')?.call;
    const file = call?.arguments[0];
    if (
      call?.arguments.length === 1 &&
      file?.type === 'Literal' &&
      typeof file.value === 'string' &&
      file.value.startsWith('server/chunks/') &&
      file.value.endsWith('.wasm')
    ) {
      paths.add(file.value);
    }
  });
  return paths;
}
