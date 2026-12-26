/**
 * An adapter that builds nothing: `saved.ts save` names it to `next build`, and it writes down what
 * Next.js hands an adapter. What Next.js asks of an adapter before that, the application's own
 * answers, so that the build is the one that adapter gets.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serialize } from 'node:v8';

import { HANDED_FILE } from './generate.ts';

interface Adapter {
  readonly name: string;
  readonly onBuildComplete: (handed: { readonly projectDir: string }) => Promise<void> | void;
}

const require = createRequire(path.join(process.cwd(), 'package.json'));
const own = (await import(pathToFileURL(require.resolve('@stayingupwind/adapter')).href)) as {
  readonly default: Adapter;
};

export default {
  ...own.default,
  onBuildComplete(handed) {
    // Next.js's own objects have methods and cycles in them that no adapter is given the use of.
    const plain: unknown = JSON.parse(JSON.stringify(handed));
    writeFileSync(path.join(handed.projectDir, HANDED_FILE), serialize(plain));
  },
} satisfies Adapter;
