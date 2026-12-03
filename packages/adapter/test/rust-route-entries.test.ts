import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watchRustRoutes } from '../src/rust-routes/development.ts';
import {
  prepareRustRoutes,
  readRustSourcePages,
  RUST_ROUTE_ENTRY,
  RUST_ROUTES_DIR,
} from '../src/rust-routes/entries.ts';
import type { FixtureCompiler } from './fixtures/rust-compiler-output.ts';

const compiler = vi.hoisted(() => vi.fn<FixtureCompiler>());
vi.mock(import('../src/rust-routes/compiler.ts'), async () => {
  const { withCompilerOutput } = await import('./fixtures/rust-compiler-output.ts');
  return { compileRustRoute: withCompilerOutput(compiler) };
});
// Longer than two watcher debounce periods, to catch a self-triggered rebuild.
const SETTLE_MS = 200;
const extensions = ['tsx', 'ts', 'page.mdx'];

describe('rust App Router entries', () => {
  let project: string;
  let app: string;
  let directory: string;
  let entry: string;
  let source: string;

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-rust-entry-'));
    app = path.join(project, 'src/app');
    directory = path.join(app, '(shop)', '.well-known', '%5Fapi', '[id]');
    await mkdir(directory, { recursive: true });
    entry = path.join(directory, RUST_ROUTE_ENTRY);
    source = path.join(directory, 'route.rs');
    compiler.mockReset().mockImplementation(async ({ sourcePath, outputDir }) => {
      const methods = (await readFile(sourcePath, 'utf8')).split(' ');
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods,
        inputs: [sourcePath],
      };
    });
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('keeps the Next route and methods and reads params after routing', async () => {
    await writeFile(source, 'GET POST');
    const scan = await prepareRustRoutes(project, extensions, false);

    expect(scan.sourcePages).toStrictEqual(['/(shop)/.well-known/_api/[id]/route']);
    await expect(readRustSourcePages(project)).resolves.toStrictEqual(new Set(scan.sourcePages));

    const content = await readFile(entry, 'utf8');

    expect(content).toContain('export async function GET(');
    expect(content).toContain('export async function POST(');
    expect(content).toContain('await connection()');
    expect(content).toContain('return rust.GET(request, (await context.params) ?? {})');
    expect(content).not.toMatch(/function (?:HEAD|OPTIONS|DELETE)\(/u);
  });

  it('keeps unchanged entries stable and cleans up the last route', async () => {
    await writeFile(source, 'GET');
    await prepareRustRoutes(project, extensions, false);
    const before = (await stat(entry)).mtimeMs;
    await prepareRustRoutes(project, extensions, false);

    expect((await stat(entry)).mtimeMs).toBe(before);

    await rm(source);
    await prepareRustRoutes(project, extensions, false);

    await expect(stat(entry)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readRustSourcePages(project)).resolves.toStrictEqual(new Set());
  });

  it('does not resurrect a route removed while another build is compiling its wrapper', async () => {
    await writeFile(source, 'GET');
    compiler.mockImplementationOnce(async ({ outputDir }) => {
      await rm(source);
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: ['GET'],
        inputs: [],
      };
    });
    const scan = await prepareRustRoutes(project, extensions, false);

    expect(scan.sourcePages).toStrictEqual([]);
    await expect(stat(entry)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('uses no Cargo or generated files for ordinary apps, private segments and shadowed src/app', async () => {
    await writeFile(source, 'GET');
    await mkdir(path.join(project, 'app/_tools'), { recursive: true });
    await writeFile(path.join(project, 'app/_tools/route.rs'), 'GET');
    await writeFile(path.join(project, 'app/page.rs'), 'Rust helper');
    await writeFile(path.join(project, 'app/page.tsx'), '');
    const scan = await prepareRustRoutes(project, extensions, false);

    expect(scan.sourcePages).toStrictEqual([]);
    expect(compiler).not.toHaveBeenCalled();
    await expect(stat(path.join(project, RUST_ROUTES_DIR))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it.each(['route.go', 'route.ts', 'route.page.mdx', 'page.tsx'])(
    'reports the conflicting %s before running Cargo',
    async (name) => {
      await writeFile(source, 'GET');
      await writeFile(path.join(directory, name), '');

      await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow(
        `conflicts with ${name}`,
      );
      expect(compiler).not.toHaveBeenCalled();
    },
  );

  it('discovers ordinary URL segments named like route source files or generated entries', async () => {
    for (const name of ['route.rs', RUST_ROUTE_ENTRY]) {
      await mkdir(path.join(app, name));
      await writeFile(path.join(app, name, 'page.tsx'), 'export default () => null');
    }
    const ordinary = await prepareRustRoutes(project, extensions, true);

    expect(ordinary.sourcePages).toStrictEqual([]);
    expect(compiler).not.toHaveBeenCalled();

    const nested = path.join(app, 'route.rs', 'nested');
    for (const segment of ['page.tsx', 'route.ts', 'route.go']) {
      await mkdir(path.join(nested, segment), { recursive: true });
    }
    await writeFile(path.join(nested, 'route.rs'), 'POST');
    const rust = await prepareRustRoutes(project, extensions, true);

    expect(rust.sourcePages).toStrictEqual(['/route.rs/nested/route']);
    await expect(readFile(path.join(nested, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
      'function POST(',
    );
  });

  it('preserves an occupied wrapper destination and its children', async () => {
    await writeFile(source, 'GET');
    await mkdir(entry);
    const page = path.join(entry, 'page.tsx');
    await writeFile(page, 'user page');

    await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow(
      `conflicts with ${RUST_ROUTE_ENTRY}`,
    );
    await expect(readFile(page, 'utf8')).resolves.toBe('user page');
    expect(compiler).not.toHaveBeenCalled();

    await rename(entry, `${entry}.moved`);
    await symlink(`${entry}.moved`, entry, 'dir');

    await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow('regular file');
    await expect(readFile(page, 'utf8')).resolves.toBe('user page');
    expect(compiler).not.toHaveBeenCalled();
  });

  it('preserves an edited generated entry on rebuild and after removing its Rust source', async () => {
    await writeFile(source, 'GET');
    await prepareRustRoutes(project, extensions, false);
    const changed = `${await readFile(entry, 'utf8')}// user edit\n`;
    await writeFile(entry, changed);

    await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow('reserved');

    await rm(source);

    await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow('reserved');
    await expect(readFile(entry, 'utf8')).resolves.toBe(changed);
  });

  it('leaves an unrelated file reached through a cache symlink alone', async () => {
    const elsewhere = path.join(project, 'elsewhere');
    await mkdir(elsewhere);
    await mkdir(path.join(project, '.upwind'));
    await symlink(elsewhere, path.join(project, RUST_ROUTES_DIR), 'dir');
    const unrelated = path.join(elsewhere, 'entries.json');
    await writeFile(unrelated, 'keep me');
    await prepareRustRoutes(project, extensions, false);

    await expect(readFile(unrelated, 'utf8')).resolves.toBe('keep me');

    await writeFile(source, 'GET');

    await expect(prepareRustRoutes(project, extensions, false)).rejects.toThrow('real directory');
    expect(compiler).not.toHaveBeenCalled();
  });

  it.each(['target', '.next', '.upwind-message.tmp', RUST_ROUTE_ENTRY])(
    'recovers and watches an external Cargo input named %s across edits and renames',
    async (name) => {
      await writeFile(source, 'GET');
      const crate = path.join(project, 'local-crate', 'src');
      const lib = path.join(crate, 'lib.rs');
      const dependency = path.join(crate, name);
      await mkdir(crate, { recursive: true });
      await writeFile(lib, `include_str!(${JSON.stringify(name)})`);
      compiler.mockImplementation(async ({ outputDir }) => {
        let method: string;
        try {
          method = await readFile(dependency, 'utf8');
        } catch {
          throw Object.assign(new Error('missing dependency'), { inputs: [lib] });
        }
        if (method === 'GET') {
          // Hold the first successful build while the dev watcher still has the incomplete trace.
          await writeFile(dependency, 'PATCH');
          await delay(SETTLE_MS);
        }
        return {
          modulePath: path.join(outputDir, 'route.mjs'),
          wasmPath: path.join(outputDir, 'route.wasm'),
          methods: [method],
          inputs: [lib, dependency],
        };
      });
      const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
      let close: ReturnType<typeof watchRustRoutes> | undefined;
      try {
        const scan = await prepareRustRoutes(project, extensions, true);
        close = watchRustRoutes(project, extensions, scan);

        await expect(readFile(entry, 'utf8')).resolves.toContain('missing dependency');

        await writeFile(dependency, 'GET');
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('function PATCH(');
        });
        await writeFile(dependency, 'POST');
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
        });
        await rename(dependency, `${dependency}.bak`);
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('missing dependency');
        });
        await rename(`${dependency}.bak`, dependency);
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
        });
      } finally {
        await close?.();
        report.mockRestore();
      }
    },
  );

  it('watches dependency inputs reported by an unsuccessful first build', async () => {
    await writeFile(source, 'GET');
    const dependency = path.join(project, 'local-crate', 'src', 'lib.rs');
    await mkdir(path.dirname(dependency), { recursive: true });
    await writeFile(dependency, 'invalid Rust');
    const valid = 'pub const ANSWER: u8 = 42;';
    let failures = 0;
    compiler.mockImplementation(async ({ outputDir }) => {
      if ((await readFile(dependency, 'utf8')) !== valid) {
        failures += 1;
        throw Object.assign(new Error(`invalid local crate, attempt ${failures}`), {
          inputs: [dependency],
        });
      }
      return {
        methods: ['GET'],
        inputs: [dependency],
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
      };
    });
    const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    try {
      const scan = await prepareRustRoutes(project, extensions, true);
      const close = watchRustRoutes(project, extensions, scan);
      try {
        // Wait until the initial check of the newly attached input has published its error.
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain(
            'invalid local crate, attempt 2',
          );
        });

        await writeFile(dependency, valid);
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain(
            'function GET(request, context)',
          );
        });
      } finally {
        await close();
      }
    } finally {
      report.mockRestore();
    }
  });

  it('keeps other inputs live when a traced directory disappears and follows its replacement', async () => {
    const shared = path.join(project, 'shared');
    const branch = path.join(shared, 'branch');
    const input = path.join(branch, 'data', 'message.txt');
    const independent = path.join(project, 'independent', 'method.txt');
    const otherRoute = path.join(app, 'other', 'route.rs');
    const otherEntry = path.join(path.dirname(otherRoute), RUST_ROUTE_ENTRY);
    for (const file of [source, otherRoute, input, independent]) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, 'GET');
    }
    let editDuringRecovery: string | undefined;
    compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
      const file = sourcePath === source ? input : independent;
      const method = await readFile(file, 'utf8');
      if (file === input && editDuringRecovery !== undefined) {
        await writeFile(file, editDuringRecovery);
        editDuringRecovery = undefined;
      }
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [method],
        inputs: [file],
      };
    });
    const initial = await prepareRustRoutes(project, extensions, true);
    // Simulate an editor moving two levels of the dependency tree after Cargo traced them.
    await rename(branch, `${branch}.bak`);
    const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    let close: ReturnType<typeof watchRustRoutes> | undefined;
    try {
      close = watchRustRoutes(project, extensions, initial);
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('ENOENT');
      });
      const calls = compiler.mock.calls.length;
      await writeFile(path.join(shared, 'unrelated'), '');
      await delay(SETTLE_MS);

      expect(compiler).toHaveBeenCalledTimes(calls);

      await writeFile(independent, 'PUT');
      await vi.waitFor(async () => {
        await expect(readFile(otherEntry, 'utf8')).resolves.toContain('function PUT(');
      });
      editDuringRecovery = 'POST';
      await rename(`${branch}.bak`, branch);
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
      });
      // A watch on a renamed directory may still refer to its old inode.
      editDuringRecovery = 'PATCH';
      await rename(path.dirname(input), path.join(branch, 'backup'));
      await mkdir(path.dirname(input));
      await writeFile(input, 'PUT');
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function PATCH(');
      });
      await writeFile(input, 'DELETE');
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function DELETE(');
      });
    } finally {
      await close?.();
      report.mockRestore();
    }
  });

  it('watches a previously missing external module directory until its Rust source appears', async () => {
    await writeFile(source, 'GET');
    const crate = path.join(project, 'local-crate', 'src');
    const lib = path.join(crate, 'lib.rs');
    const nested = path.join(crate, 'nested', 'mod.rs');
    await mkdir(crate, { recursive: true });
    await writeFile(lib, 'mod nested;');
    compiler.mockImplementation(async ({ outputDir }) => {
      try {
        await readFile(nested);
      } catch {
        throw Object.assign(new Error('missing nested module'), { inputs: [lib] });
      }
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: ['POST'],
        inputs: [lib, nested],
      };
    });
    const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    try {
      const scan = await prepareRustRoutes(project, extensions, true);
      const close = watchRustRoutes(project, extensions, scan);
      try {
        await mkdir(path.dirname(nested));
        await vi.waitFor(() => {
          expect(compiler.mock.calls.length).toBeGreaterThanOrEqual(2);
        });
        await writeFile(nested, 'pub fn message() {}');
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
        });
      } finally {
        await close();
      }
    } finally {
      report.mockRestore();
    }
  });

  it('repairs untraced include_str! inputs on creation and in-place edits while reusing healthy routes', async () => {
    await writeFile(source, 'include_str!("message.txt")');
    const asset = path.join(directory, 'message.txt');
    const healthy = path.join(app, 'route.rs');
    await writeFile(healthy, 'GET');
    compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
      const method = sourcePath === source ? await readFile(asset, 'utf8') : 'GET';
      if (method === 'invalid') throw new Error('include invalid');
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [method],
        inputs: sourcePath === source ? [source, asset] : [healthy],
      };
    });
    const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    try {
      const scan = await prepareRustRoutes(project, extensions, true);
      const close = watchRustRoutes(project, extensions, scan);
      try {
        const temporary = path.join(directory, '.upwind-00000000-0000-4000-8000-000000000001.tmp');
        await writeFile(temporary, '');
        await rm(temporary);
        await writeFile(entry, await readFile(entry, 'utf8'));
        await delay(SETTLE_MS);

        expect(compiler).toHaveBeenCalledTimes(2);

        await writeFile(asset, 'invalid');
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('include invalid');
        });
        await writeFile(asset, 'POST');
        await vi.waitFor(async () => {
          await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
        });

        expect(
          compiler.mock.calls.filter(([options]) => options.sourcePath === healthy),
        ).toHaveLength(1);
      } finally {
        await close();
      }
    } finally {
      report.mockRestore();
    }
  });

  it('tracks descendants of a Cargo directory input without observing generated directories or symlinks', async () => {
    const data = path.join(project, 'crate', 'target');
    const nested = path.join(data, 'existing', 'added');
    const childFile = path.join(nested, 'target');
    await mkdir(path.dirname(nested), { recursive: true });
    const ignored = ['.git', '.next', '.upwind', 'node_modules', 'target', 'next-output'];
    await Promise.all(ignored.map((name) => mkdir(path.join(data, name))));
    await symlink(project, path.join(data, 'linked'), 'dir');
    await writeFile(source, 'GET');
    compiler.mockImplementation(async ({ outputDir }) => {
      let method = 'GET';
      try {
        method = await readFile(childFile, 'utf8');
      } catch {
        /* not created yet */
      }
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [method],
        inputs: [source, data, path.join(data, 'next-output'), path.join(project, RUST_ROUTES_DIR)],
      };
    });
    const scan = await prepareRustRoutes(project, extensions, true, {
      distDir: path.join(data, 'next-output'),
    });

    expect(scan.inputDirectories).toStrictEqual(new Set([data, path.dirname(nested)]));

    const close = watchRustRoutes(project, extensions, scan);
    try {
      await Promise.all(
        ignored.map((name) => writeFile(path.join(data, name, 'output.txt'), 'ignore')),
      );
      await delay(SETTLE_MS);

      expect(compiler).toHaveBeenCalledTimes(1);

      await mkdir(nested);
      await vi.waitFor(() => {
        expect(compiler.mock.calls.length).toBeGreaterThanOrEqual(2);
      });
      await writeFile(childFile, 'POST');
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
      });
      await writeFile(childFile, 'DELETE');
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function DELETE(');
      });
    } finally {
      await close();
    }
  });

  it('rebuilds only consumers of an edited input and retains their individual dependency traces', async () => {
    const otherDir = path.join(app, 'other');
    const thirdDir = path.join(app, 'unrelated');
    await mkdir(otherDir);
    await mkdir(thirdDir);
    const other = path.join(otherDir, 'route.rs');
    const third = path.join(thirdDir, 'route.rs');
    const shared = path.join(project, 'message.rs');
    await Promise.all([source, other, third, shared].map((file) => writeFile(file, 'GET')));
    compiler.mockImplementation(async ({ sourcePath, outputDir }) => {
      return {
        modulePath: path.join(outputDir, 'route.mjs'),
        wasmPath: path.join(outputDir, 'route.wasm'),
        methods: [await readFile(sourcePath, 'utf8')],
        inputs: sourcePath === third ? [third] : [sourcePath, shared],
      };
    });
    let previous = await prepareRustRoutes(project, extensions, true);
    async function rebuild(changed: string | undefined): Promise<Set<string>> {
      compiler.mockClear();
      previous = await prepareRustRoutes(project, extensions, true, {
        refresh: { previous, changedPaths: changed === undefined ? undefined : new Set([changed]) },
      });
      return new Set(compiler.mock.calls.map(([options]) => options.sourcePath));
    }

    await writeFile(source, 'POST');

    await expect(rebuild(source)).resolves.toStrictEqual(new Set([source]));
    await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
    await expect(rebuild(shared)).resolves.toStrictEqual(new Set([other, source]));

    // The wrapper can survive deletion of only its compiled generation.
    const module = previous.entries.get(third)!.modulePath!;
    await rm(path.dirname(module), { recursive: true });

    await expect(rebuild(source)).resolves.toStrictEqual(new Set([source, third]));
    await expect(stat(module)).resolves.toBeDefined();

    // A concurrent cleanup removed the unrelated wrapper. A cached result cannot stand in for it.
    await rm(path.join(thirdDir, RUST_ROUTE_ENTRY));

    await expect(rebuild(source)).resolves.toStrictEqual(new Set([source, third]));

    await mkdir(path.join(app, 'new-directory'));

    await expect(rebuild(source)).resolves.toStrictEqual(new Set([other, source, third]));
    await expect(rebuild(undefined)).resolves.toStrictEqual(new Set([other, source, third]));
  });

  it('watches the first route appearing, method edits and removal in a live dev session', async () => {
    const scan = await prepareRustRoutes(project, extensions, true);
    const close = watchRustRoutes(project, extensions, scan);
    try {
      await writeFile(source, 'GET');
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function GET(');
      });
      await writeFile(source, 'POST');
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function POST(');
      });
      await rm(source);
      await vi.waitFor(async () => {
        await expect(stat(entry)).rejects.toMatchObject({ code: 'ENOENT' });
      });
    } finally {
      await close();
    }
  });

  it('registers and removes a live route inside a directory named like a generated entry', async () => {
    const staged = path.join(project, 'staged');
    const segment = path.join(app, RUST_ROUTE_ENTRY);
    await mkdir(staged);
    await writeFile(path.join(staged, 'route.rs'), 'POST');
    const initial = await prepareRustRoutes(project, extensions, true);
    const close = watchRustRoutes(project, extensions, initial);
    try {
      // Moving an entire subtree delivers only the directory event to the existing app watcher.
      await rename(staged, segment);
      await vi.waitFor(async () => {
        await expect(readRustSourcePages(project)).resolves.toStrictEqual(
          new Set([`/${RUST_ROUTE_ENTRY}/route`]),
        );
      });

      await expect(readFile(path.join(segment, RUST_ROUTE_ENTRY), 'utf8')).resolves.toContain(
        'function POST(',
      );

      await rename(segment, staged);
      await vi.waitFor(async () => {
        await expect(readRustSourcePages(project)).resolves.toStrictEqual(new Set());
      });
    } finally {
      await close();
    }
  });

  it('recovers when a temporary directory occupying a live wrapper destination is moved away', async () => {
    await writeFile(source, 'GET');
    const initial = await prepareRustRoutes(project, extensions, true);
    const close = watchRustRoutes(project, extensions, initial);
    const report = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    try {
      await rename(entry, path.join(project, 'old-wrapper'));
      await mkdir(entry);
      await vi.waitFor(() => {
        const conflict = report.mock.calls.find(([, error]) => error instanceof Error);

        expect(String(conflict?.[1])).toContain(`conflicts with ${RUST_ROUTE_ENTRY}`);
      });
      await rename(entry, path.join(project, 'moved-directory'));
      await vi.waitFor(async () => {
        await expect(readFile(entry, 'utf8')).resolves.toContain('function GET(request, context)');
      });
      await delay(SETTLE_MS);

      expect(compiler).toHaveBeenCalledTimes(2);
    } finally {
      await close();
      report.mockRestore();
    }
  });
});
