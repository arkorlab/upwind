import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { edgeToNode, onNode } from '../src/edge-to-node.ts';

describe('an application whose Edge routes run on Node.js', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const directory of made.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    ["export const runtime = 'edge'", "export const runtime = 'nodejs'"],
    ['export const runtime="edge";', 'export const runtime="nodejs";'],
    [
      "export const config = { runtime: 'experimental-edge' }",
      "export const config = { runtime: 'nodejs' }",
    ],
    // Not a declaration of a runtime.
    ["const label = 'edge'", "const label = 'edge'"],
    ["export const runtime = 'edge-like'", "export const runtime = 'edge-like'"],
    ['process.env.NEXT_RUNTIME === "edge"', 'process.env.NEXT_RUNTIME === "edge"'],
  ])('writes %s as %s', (source, expected) => {
    expect(onNode(source)).toBe(expected);
  });

  it('changes the sources of the application and names them, and no package of its', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'edge-'));
    made.push(directory);
    mkdirSync(path.join(directory, 'app', 'edge'), { recursive: true });
    mkdirSync(path.join(directory, 'node_modules', 'one'), { recursive: true });
    const source = "export const runtime = 'edge'\n";
    const files = ['app/edge/route.ts', 'node_modules/one/index.js', 'notes.txt'].map((name) =>
      path.join(directory, name),
    );
    for (const file of files) {
      writeFileSync(file, source);
    }

    expect(edgeToNode(directory)).toStrictEqual([files[0]]);
    expect(files.map((file) => readFileSync(file, 'utf8') === source)).toStrictEqual([
      false,
      true,
      true,
    ]);
  });
});
