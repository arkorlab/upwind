// Source-only screen. No case status, adapter or diagnostic is an input to selection.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';

const root = process.argv[2];
const files = JSON.parse(readFileSync(0, 'utf8'));
const output = [];
const direct = new Set(['render$', 'render', 'browser', 'fetch']);
const permitted = new Set([
  'next',
  'expect',
  'JSON',
  'URL',
  'undefined',
  'String',
  'Number',
  'Array',
  'Object',
  'parseInt',
]);
const mixed =
  /__next|\.next\b|_next\/|vercel|\.cliOutput|turbo(pack)?|webpack|_rsc|\bRSC\b|x-nextjs|next-router|\.__|\bprocess\b|\brequire\b|\.eval\b|\.evaluate\b|server-reference|sourceMap|\.readFile|next\.config|\.snapshot|data-next|next-head-count|script\[|\.manifest|self\.|inlineSnapshot|window\.|https?:\/\//i;

function enroll(node, file, source) {
  if (
    !ts.isCallExpression(node) ||
    !ts.isIdentifier(node.expression) ||
    !['it', 'test'].includes(node.expression.text)
  )
    return;
  const [title, fn] = node.arguments;
  if (
    !title ||
    !ts.isStringLiteralLike(title) ||
    !fn ||
    !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) ||
    fn.parameters.length
  )
    return;
  const body = fn.body;
  if (
    !ts.isBlock(body) ||
    mixed.test(body.getText(source)) ||
    /@(force-)?gate|@skip/.test(node.getFullText(source))
  )
    return;
  const keys = new Set(permitted);
  const probes = new Set();
  let valid = true;
  let checks = 0;
  function examine(n) {
    if (!valid) return;
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) keys.add(n.name.text);
    if (ts.isIdentifier(n) && !keys.has(n.text)) {
      const parent = n.parent;
      if (
        !(
          (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) &&
          parent.name === n
        )
      )
        valid = false;
    }
    if (
      ts.isIfStatement(n) ||
      ts.isConditionalExpression(n) ||
      ts.isTryStatement(n) ||
      ts.isReturnStatement(n) ||
      ts.isFunctionLike(n) ||
      ts.isIterationStatement(n, false) ||
      ts.isThrowStatement(n)
    )
      valid = false;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'expect')
      checks++;
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'next'
    ) {
      if (!direct.has(n.name.text) || !ts.isCallExpression(n.parent)) valid = false;
      else {
        const first = n.parent.arguments[0];
        if (!first || !ts.isStringLiteralLike(first) || !/^\/(?!\/)/.test(first.text))
          valid = false;
        probes.add(n.name.text);
      }
    }
    ts.forEachChild(n, examine);
  }
  examine(body);
  if (valid && checks && probes.size) {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    output.push({
      suite: file,
      title: title.text,
      line,
      operations: [...probes].sort().join('|'),
      checks,
      body: body.getText(source),
    });
  }
}

for (const file of files) {
  const text = readFileSync(join(root, file), 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(n) {
    enroll(n, file, source);
    ts.forEachChild(n, visit);
  }
  visit(source);
}
process.stdout.write(JSON.stringify(output));
