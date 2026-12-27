// Find directly empty callbacks using the tagged upstream source. No title heuristics.
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';

const [, , src, artifacts] = process.argv;
const helper = 'test/lib/e2e-utils/index.ts';
const cache = new Map();
function emptyCalls(file) {
  if (cache.has(file)) return cache.get(file);
  const byName = new Map();
  const text = readFileSync(join(src, file), 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isCallExpression(node) && /^(it|test)(\.only)?$/.test(node.expression.getText(source))) {
      const [title, fn] = node.arguments;
      if (title && ts.isStringLiteralLike(title)) {
        const empty =
          fn &&
          (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
          ts.isBlock(fn.body) &&
          fn.body.statements.length === 0;
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const occurrences = byName.get(title.text) ?? [];
        occurrences.push(empty ? file + ':' + line : null);
        byName.set(title.text, occurrences);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  cache.set(file, byName);
  return byName;
}
const rows = [];
const helperTitle = 'should skip next deploy';
if (!emptyCalls(helper).get(helperTitle)?.[0]) throw new Error('upstream helper changed');
for (const run of ['51968340983', '51734164043', '51748103096']) {
  const root = join(artifacts, run);
  const counts = {};
  const files = globSync('*/results/**/*.json', { cwd: root });
  if (files.length !== 1288)
    throw new Error('Extract all 64 shards for ' + run + ' before scanning');
  for (const file of files) {
    const result = JSON.parse(readFileSync(join(root, file)));
    if (result.cases.length === 0) continue;
    const calls = emptyCalls(result.path);
    for (const test of result.cases) {
      if (!['passed', 'failed'].includes(test.status)) continue;
      const lines =
        calls.get(test.title) ??
        (test.title === helperTitle ? emptyCalls(helper).get(helperTitle) : null);
      if (!lines || !lines.every(Boolean)) continue;
      counts[test.status] = (counts[test.status] ?? 0) + 1;
      rows.push([run, result.path, test.fullName, test.status, lines.join(',')].join('\t'));
    }
  }
  console.error(run, JSON.stringify(counts));
}
console.log(['run\tsuite\tfullName\trawStatus\tsource', ...rows.sort()].join('\n'));
