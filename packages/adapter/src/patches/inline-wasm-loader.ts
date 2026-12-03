import type { ArrayExpressionElement } from '@oxc-project/types';
import { parseSync } from 'oxc-parser';

interface LoaderExport {
  readonly name: string;
  readonly role: 'compileModule' | 'instantiate';
}

const SPAN = 2048;
const FACTORY = /(?:^|[[,])\d+,(?<context>[\w$]+)=>\{/gu;
const RUNTIME_PATH = /\((?<context>[\w$]+)\.w,\s*[\w$]+\)/u;
const EXPORT_WIDTH = 3;

/** A 16.5 production registration can hold the async functions themselves, under mangled names. */
function inlineExport(
  elements: readonly ArrayExpressionElement[],
  offset: number,
  factory: string,
): LoaderExport | undefined {
  const name = elements[offset];
  const flag = elements[offset + 1];
  const handler = elements[offset + 2];
  if (
    name?.type !== 'Literal' ||
    typeof name.value !== 'string' ||
    !/^[\w$]+$/u.test(name.value) ||
    flag?.type !== 'Literal' ||
    flag.value !== 0 ||
    handler?.type !== 'FunctionExpression' ||
    !handler.async ||
    handler.generator ||
    handler.body === null
  )
    return undefined;
  const body = factory.slice(handler.body.start, handler.body.end);
  if (handler.params.length === 1 && body.includes('return await WebAssembly.compileStreaming('))
    return { name: name.value, role: 'compileModule' };
  if (
    handler.params.length === 2 &&
    body.includes('=await WebAssembly.instantiateStreaming(') &&
    /;return [\w$]+\.exports\}$/u.test(body)
  )
    return { name: name.value, role: 'instantiate' };
  return undefined;
}

function registeredExports(
  elements: readonly ArrayExpressionElement[],
  factory: string,
): LoaderExport[] | undefined {
  if (elements.length !== EXPORT_WIDTH && elements.length !== 2 * EXPORT_WIDTH) return undefined;
  const exports: LoaderExport[] = [];
  for (let offset = 0; offset < elements.length; offset += EXPORT_WIDTH) {
    const item = inlineExport(elements, offset, factory);
    if (item === undefined || exports.some(({ role }) => role === item.role)) return undefined;
    exports.push(item);
  }
  return exports;
}

/** A shared read helper precedes the registration when the application imports both forms. */
function factoryCall(body: string) {
  const parsed = parseSync('wasm-registration.js', body);
  const [first] = parsed.program.body;
  // Turbopack can emit the same factory in multiple chunks. Only a copy that supplies its
  // own strict mode carries the directive inside the factory.
  const statements =
    first?.type === 'ExpressionStatement' && first.directive === 'use strict'
      ? parsed.program.body.slice(1)
      : parsed.program.body;
  if (
    parsed.errors.length > 0 ||
    !(
      statements.length === 1 ||
      (statements.length === 2 && statements[0]?.type === 'FunctionDeclaration')
    )
  )
    return;
  const last = statements.at(-1);
  return last?.type === 'ExpressionStatement' && last.expression.type === 'CallExpression'
    ? last.expression
    : undefined;
}

/** Parse the complete factory body, so a neighboring module cannot contribute the file read,
 * runtime-root lookup or registration. */
function registrationIn(body: string, context: string) {
  if (
    !body.includes('createReadStream') ||
    !body.includes('.toWeb(') ||
    !body.includes(`${context}.r(`) ||
    RUNTIME_PATH.exec(body)?.groups?.['context'] !== context
  )
    return;
  const call = factoryCall(body);
  if (call === undefined) return;
  const array = call.arguments[0];
  if (
    call.arguments.length !== 1 ||
    array?.type !== 'ArrayExpression' ||
    body.slice(call.callee.start, call.callee.end) !== `${context}.s`
  )
    return;
  const exports = registeredExports(array.elements, body);
  if (exports === undefined) return;
  const at = call.start + context.length;
  return { at, text: body.slice(at, call.end), exports };
}

export function inlineWasmRegistration(
  source: string,
  read: number,
): { at: number; text: string; exports: LoaderExport[] } | undefined {
  const before = Math.max(0, read - SPAN);
  const factory = [...source.slice(before, read).matchAll(FACTORY)].at(-1);
  const context = factory?.groups?.['context'];
  if (factory === undefined || context === undefined) return;
  const start = before + factory.index + factory[0].length;
  const window = source.slice(start, start + SPAN);
  const end = window.indexOf('}])}', read - start);
  if (end === -1) return;
  const registration = registrationIn(window.slice(0, end + '}])'.length), context);
  return registration && { ...registration, at: start + registration.at };
}
