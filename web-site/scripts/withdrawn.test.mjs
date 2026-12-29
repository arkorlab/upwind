import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Counts that were published and are withdrawn (`tools/deploy-tests/CORRECTIONS.md`). They stood on
 * some twenty pages, two pictures and npm, and a page brought back from an older branch would bring
 * them with it. A new measurement may come to one of these numbers: take that one off the list then,
 * in the change that publishes it.
 */
const WITHDRAWN = ['4,786', '4,803', '3,715', '1,109', '3,674', '1,147'];
const FIGURE = new RegExp(`(?<!\\d|\\d,)(?:${WITHDRAWN.join('|')})(?!\\d|,\\d)`, 'gu');

/** What a reader or an agent is shown: the site, the READMEs on GitHub and npm, and the Agent Skill. */
const SHOWN = ['web-site/src', 'web-site/public', 'skills', 'README.md', 'README.ja.md'];
const TEXT = /\.(?:css|html|json|md|mdx|mjs|svg|ts|tsx|txt)$/u;

async function filesOf(name) {
  if (TEXT.test(name)) {
    return [name];
  }
  const entries = await readdir(path.join(REPOSITORY, name), {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile() && TEXT.test(entry.name))
    .map((entry) => path.relative(REPOSITORY, path.join(entry.parentPath, entry.name)));
}

async function packageReadmes() {
  const packages = await readdir(path.join(REPOSITORY, 'packages'));
  const readmes = [];
  for (const name of packages) {
    const files = await readdir(path.join(REPOSITORY, 'packages', name)).catch(() => []);
    readmes.push(
      ...files
        .filter((file) => /^README.*\.md$/u.test(file))
        .map((file) => path.join('packages', name, file)),
    );
  }
  return readmes;
}

test('nothing a reader is shown gives a count that was withdrawn', async () => {
  const files = [...(await Promise.all(SHOWN.map(filesOf))).flat(), ...(await packageReadmes())];
  assert.ok(files.includes(path.join('packages', 'upwind', 'README.md')));
  assert.ok(files.some((file) => file.endsWith(path.join('ja', 'resources', 'comparison.md'))));
  const found = [];
  for (const file of files) {
    const text = await readFile(path.join(REPOSITORY, file), 'utf8');
    for (const [figure] of text.matchAll(FIGURE)) {
      found.push(`${file}: ${figure}`);
    }
  }
  assert.deepEqual(found, []);
});
