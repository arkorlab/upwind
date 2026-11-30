import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { parse: parseHtml } = require('next/dist/compiled/node-html-parser');
const { parse: parseJs } = require('next/dist/compiled/acorn');
const out = '.arkor';
const bundle = JSON.parse(await readFile(path.join(out, 'bundle.json'), 'utf8'));
const files = new Map(bundle.staticFiles.map(({ pathname, blob }) => [pathname, blob]));
const legacy = await readFile(
  require.resolve('next/dist/build/polyfills/polyfill-nomodule.js'),
  'utf8',
);
const obsolete = new Set([
  'Array.prototype.at',
  'Array.prototype.flat',
  'Array.prototype.flatMap',
  'Object.fromEntries',
  'Object.hasOwn',
  'String.prototype.trimEnd',
  'String.prototype.trimStart',
]);

function readBlob(ref) {
  return readFile(path.join(out, 'blobs', ref.sha256), 'utf8');
}

// The fixture can call any of these methods. Only a write to one installs a polyfill.
function polyfillWrites(source) {
  const writes = [];
  function visit(node) {
    if (node === null || typeof node !== 'object') return;
    if (node.type === 'AssignmentExpression') {
      const target = source.slice(node.left.start, node.left.end);
      if (obsolete.has(target) || target === 'URL.canParse') writes.push(target);
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(parseJs(source, { ecmaVersion: 'latest', sourceType: 'module' }));
  return writes;
}

// Follow the HTML each router shipped. Its standalone nomodule script is for legacy browsers.
for (const route of ['/', '/hello']) {
  const page = bundle.prerenders.find((entry) => entry.pathname === route);
  assert.ok(page?.body, `missing prerendered HTML for ${route}`);
  const html = parseHtml(await readBlob(page.body));
  const scripts = html.querySelectorAll(
    'script[src],link[rel~="modulepreload"][href],link[rel~="preload"][as="script"][href]',
  );
  const modern = new Set();
  let hasNoModule = false;
  for (const script of scripts) {
    const href = script.getAttribute('src') ?? script.getAttribute('href');
    const pathname = new URL(href, 'https://fixture.test').pathname;
    assert.ok(files.has(pathname), `${route} references missing script ${pathname}`);
    if (script.hasAttribute('nomodule')) {
      assert.ok(
        (await readBlob(files.get(pathname))) === legacy,
        `${route} changed the nomodule script`,
      );
      hasNoModule = true;
    } else {
      modern.add(pathname);
    }
  }
  assert.ok(hasNoModule, `${route} lost its nomodule script`);
  assert.ok(modern.size > 0, `${route} references no modern scripts`);
  const writes = [];
  for (const pathname of modern) {
    writes.push(...polyfillWrites(await readBlob(files.get(pathname))));
  }
  assert.deepEqual(writes, ['URL.canParse'], `${route} browser polyfill writes`);
}
