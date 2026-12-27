import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { changedSinceBuild } from '../../src/preview/staleness.ts';

/** When the build was written, in the tests' own terms: files are set to either side of it. */
const BUILT = new Date('2026-10-25T00:00:00.000Z');
const BEFORE = new Date(BUILT.getTime() - 60_000);
const AFTER = new Date(BUILT.getTime() + 60_000);

/** A project of the files given, each written at the time given. */
function projectOf(files: Readonly<Record<string, Date>>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-preview-staleness-'));
  for (const [file, at] of Object.entries(files)) {
    const target = path.join(dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, '');
    utimesSync(target, at, at);
  }
  return dir;
}

/**
 * Whether the volume the tests run on tells `Public` from `public`. Linux's do; by default macOS's
 * and Windows's do not, and there the path `public` opens a directory written `Public`.
 */
const TELLS_CASES_APART = !existsSync(
  path.join(projectOf({ 'Public/robots.txt': BEFORE }), 'public'),
);

/**
 * Makes `Public` the directory that the path `public` opens, as Next.js and the adapter open it: a
 * volume that does not tell cases apart does that by itself, and on one that does a link stands in.
 */
function openAsPublic(dir: string): void {
  if (TELLS_CASES_APART) {
    symlinkSync('Public', path.join(dir, 'public'));
  }
}

describe('what of a project changed after its build', () => {
  it('is nothing where every file is as old as the build or older', async () => {
    const dir = projectOf({ 'app/page.tsx': BEFORE, 'next.config.ts': BUILT });

    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 0,
      named: [],
    });
  });

  it('names the files newer than the build, the nearest the root first, three at most', async () => {
    const dir = projectOf({
      '.env.local': AFTER,
      'app/blog/[slug]/page.tsx': AFTER,
      'app/page.tsx': AFTER,
      'package.json': AFTER,
      'public/.well-known/security.txt': AFTER,
      'tsconfig.json': BEFORE,
    });

    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 5,
      named: ['.env.local', 'package.json', 'app/page.tsx'],
    });
  });

  it('skips what a build, an install or a tool writes for itself', async () => {
    const dir = projectOf({
      '.arkor/bundle.json': AFTER,
      '.git/index': AFTER,
      '.next/BUILD_ID': AFTER,
      '.upwind/deploy/cache-host.mjs': AFTER,
      'node_modules/next/package.json': AFTER,
      'out/index.html': AFTER,
      'packages/ui/node_modules/react/index.js': AFTER,
      'next-env.d.ts': AFTER,
      'tsconfig.tsbuildinfo': AFTER,
      // Of the project's own, though named as a written directory is beneath the root.
      'app/out/page.tsx': AFTER,
    });

    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 1,
      named: ['app/out/page.tsx'],
    });
  });

  it('looks at no more entries than its limit, a large directory among them', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [`public/${String(index)}.png`, AFTER]),
    );
    const dir = projectOf({ 'next.config.ts': AFTER, ...files });

    // The root's two entries, then four of the directory's ten.
    await expect(changedSinceBuild(dir, BUILT.getTime(), 6)).resolves.toMatchObject({ count: 5 });
  });

  it('follows no link', async () => {
    const elsewhere = projectOf({ 'lib/shared.ts': AFTER });
    const dir = projectOf({ 'app/page.tsx': BEFORE });
    symlinkSync(path.join(elsewhere, 'lib'), path.join(dir, 'lib'));

    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 0,
      named: [],
    });
  });

  it('skips a log, the one the build printed to among them', async () => {
    const dir = projectOf({
      // `upwind build > build.log`: Next.js prints its routes once the bundle is written.
      'build.log': AFTER,
      'logs/preview.log': AFTER,
      // Of the project's own, whatever its name says.
      'lib/log.ts': AFTER,
      // Served as it is: a file there is the application's.
      'public/releases/changes.log': AFTER,
    });

    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 2,
      named: ['lib/log.ts', 'public/releases/changes.log'],
    });
  });

  it('counts a log in the directory `public` opens, whatever that directory is called', async () => {
    const dir = projectOf({ 'build.log': AFTER, 'Public/releases/changes.log': AFTER });
    openAsPublic(dir);

    // Served at /releases/changes.log, so an edit of it is one the preview would not show.
    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 1,
      named: ['Public/releases/changes.log'],
    });
  });

  it.skipIf(!TELLS_CASES_APART)(
    'takes `Public` for no served directory where `public` opens another, or none',
    async () => {
      const beside = projectOf({
        'Public/releases/changes.log': AFTER,
        'public/releases/changes.log': AFTER,
      });
      const alone = projectOf({ 'Public/releases/changes.log': AFTER });

      await expect(changedSinceBuild(beside, BUILT.getTime())).resolves.toStrictEqual({
        count: 1,
        named: ['public/releases/changes.log'],
      });
      await expect(changedSinceBuild(alone, BUILT.getTime())).resolves.toStrictEqual({
        count: 0,
        named: [],
      });
    },
  );

  it('skips the rules for agents `next dev` writes at the top of the project', async () => {
    const dir = projectOf({
      // Written when the development server first starts, which may be after the build.
      'AGENTS.md': AFTER,
      // Beneath the top no tool writes one: it is the project's own.
      'packages/ui/AGENTS.md': AFTER,
    });

    await expect(changedSinceBuild(dir, BUILT.getTime())).resolves.toStrictEqual({
      count: 1,
      named: ['packages/ui/AGENTS.md'],
    });
  });
});
