import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runMigrate } from '../../src/migrate/command.ts';
import { lineDiff } from '../../src/migrate/line-diff.ts';
import { rewriteScript } from '../../src/migrate/scripts.ts';
import { admitsSupportedNext, admitsSupportedNode } from '../../src/migrate/versions.ts';
import { readWrangler } from '../../src/migrate/wrangler.ts';
import { type Fixture, PLAIN, written } from './fixtures.ts';

/**
 * What `upwind migrate` edits only where it can tell it is the right thing to edit: the object the
 * config exports, a `createRequire` it can reach, a dev script's directory, a Node.js range that
 * lets upwind's Node.js through — and what it leaves to the person where it cannot tell.
 */

const APPLY = { dryRun: false, apply: true, json: false };

/** PLAIN, with this `next.config.ts` instead of its own. */
function withConfig(config: string): Fixture {
  return { ...PLAIN, 'next.config.ts': config };
}

/** PLAIN, with this `next.config.js` in place of its `next.config.ts`. */
function withJs(config: string): Fixture {
  const rest = Object.fromEntries(
    Object.entries(PLAIN).filter(([file]) => file !== 'next.config.ts'),
  );
  return { ...rest, 'next.config.js': config };
}

/** PLAIN, with this `next.config.mjs` in place of its `next.config.ts`. */
function withJsModule(config: string): Fixture {
  const rest = Object.fromEntries(
    Object.entries(PLAIN).filter(([file]) => file !== 'next.config.ts'),
  );
  return { ...rest, 'next.config.mjs': config };
}

function read(dir: string, file: string): string {
  return readFileSync(path.join(dir, file), 'utf8');
}

describe('what migrate edits, and what it leaves', () => {
  let said: string[];

  beforeEach(() => {
    said = [];
    const keep = (text: string): void => {
      said.push(text);
    };
    vi.spyOn(console, 'log').mockImplementation(keep);
    vi.spyOn(console, 'error').mockImplementation(keep);
    vi.spyOn(console, 'warn').mockImplementation(keep);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds the adapter to the object the config exports, not to one declared before it', async () => {
    const config = [
      "import type { NextConfig } from 'next';",
      '',
      'const securityHeaders = {',
      "  key: 'X-Frame-Options',",
      '};',
      '',
      'const nextConfig: NextConfig = {',
      '  reactStrictMode: true,',
      '};',
      '',
      'export default nextConfig;',
      '',
    ].join('\n');
    const dir = written(withConfig(config));

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(0);

    const after = read(dir, 'next.config.ts');

    expect(after).toContain(
      "const nextConfig: NextConfig = {\n  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),",
    );
    expect(after).toContain("const securityHeaders = {\n  key: 'X-Frame-Options',");
  });

  it('reads a .js config by its own syntax where the package names no module type', async () => {
    const esmDir = written(withJs('export default {\n  reactStrictMode: true,\n};\n'));
    const cjsDir = written(withJs('module.exports = {\n  reactStrictMode: true,\n};\n'));

    await expect(runMigrate({ projectDir: esmDir, ...APPLY })).resolves.toBe(0);
    await expect(runMigrate({ projectDir: cjsDir, ...APPLY })).resolves.toBe(0);

    // An ES module has no `require`: it is given `createRequire`, as Node.js would load it.
    expect(read(esmDir, 'next.config.js')).toContain(
      "import { createRequire } from 'node:module';",
    );
    expect(read(esmDir, 'next.config.js')).not.toContain('require.resolve(');
    expect(read(cjsDir, 'next.config.js')).toContain(
      "...(process.env.VERCEL ? {} : { adapterPath: require.resolve('@stayingupwind/adapter') }),",
    );
  });

  it('edits the config Next.js loads where there are two', async () => {
    const unread = PLAIN['next.config.ts'];
    const dir = written({
      ...PLAIN,
      'next.config.js': 'module.exports = {\n  reactStrictMode: true,\n};\n',
    });

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(0);
    expect(read(dir, 'next.config.js')).toContain("require.resolve('@stayingupwind/adapter')");
    expect(read(dir, 'next.config.ts')).toBe(unread);
  });

  it('leaves a config whose export it cannot tell to the person', async () => {
    const wrapped = [
      "import { withSentry } from '@sentry/nextjs';",
      '',
      'const options = {',
      '  silent: true,',
      '};',
      '',
      'export default withSentry({ reactStrictMode: true }, options);',
      '',
    ].join('\n');
    const dir = written(withConfig(wrapped));

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(0);
    expect(read(dir, 'next.config.ts')).toBe(wrapped);
    expect(said.join('\n')).toContain('next.config.ts has no one object this can add to safely');
  });

  it('adds the adapter to the config the Workflow SDK’s withWorkflow is given', async () => {
    const named = written(
      withConfig(
        [
          "import type { NextConfig } from 'next';",
          "import { withWorkflow } from 'workflow/next';",
          '',
          'const nextConfig: NextConfig = {};',
          '',
          'export default withWorkflow(nextConfig);',
          '',
        ].join('\n'),
      ),
    );
    const inPlace = written(
      withConfig(
        "import { withWorkflow } from 'workflow/next';\n\nconst config = withWorkflow({\n  reactStrictMode: true,\n});\n\nexport default config;\n",
      ),
    );

    await expect(runMigrate({ projectDir: named, ...APPLY })).resolves.toBe(0);
    await expect(runMigrate({ projectDir: inPlace, ...APPLY })).resolves.toBe(0);
    expect(read(named, 'next.config.ts')).toBe(
      [
        "import { createRequire } from 'node:module';",
        "import type { NextConfig } from 'next';",
        "import { withWorkflow } from 'workflow/next';",
        '',
        'const nextConfig: NextConfig = {',
        "  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),",
        '};',
        '',
        'export default withWorkflow(nextConfig);',
        '',
      ].join('\n'),
    );
    expect(read(inPlace, 'next.config.ts')).toContain(
      'const config = withWorkflow({\n  ...(process.env.VERCEL ? {} : { adapterPath:',
    );
  });

  it('looks into no other withWorkflow, and into none that is given what it cannot tell', async () => {
    const another =
      "import { withWorkflow } from './workflow.ts';\n\nexport default withWorkflow({\n  reactStrictMode: true,\n});\n";
    const made =
      "import { withWorkflow } from 'workflow/next';\n\nexport default withWorkflow(async () => ({\n  reactStrictMode: true,\n}));\n";
    const beneath =
      "import { withWorkflow } from 'workflow/next';\n\nimport { withOther } from './other.ts';\n\nexport default withWorkflow(withOther({\n  reactStrictMode: true,\n}));\n";
    for (const config of [another, made, beneath]) {
      const dir = written(withConfig(config));

      await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(0);
      expect(read(dir, 'next.config.ts')).toBe(config);
    }

    expect(said.join('\n')).toContain('next.config.ts has no one object this can add to safely');
  });

  it('reuses an import of createRequire, and edits nothing where the name is there some other way', async () => {
    const imported = written(
      withConfig(
        "import { createRequire } from 'node:module';\n\nexport default {\n  reactStrictMode: true,\n};\n",
      ),
    );
    const renamed = withConfig(
      "import { createRequire as nodeRequire } from 'node:module';\n\nexport default {\n  reactStrictMode: true,\n};\n",
    );
    const renamedDir = written(renamed);

    await expect(runMigrate({ projectDir: imported, ...APPLY })).resolves.toBe(0);
    await expect(runMigrate({ projectDir: renamedDir, ...APPLY })).resolves.toBe(0);
    expect(read(imported, 'next.config.ts').match(/import \{ createRequire \}/gu)).toHaveLength(1);
    expect(read(renamedDir, 'next.config.ts')).toBe(renamed['next.config.ts']);
  });

  it('takes no import in a comment, a string or of types alone for the createRequire a config runs with', async () => {
    const quoted = withConfig(
      "const example = `\nimport { createRequire } from 'node:module';\n`;\n\nexport default {\n  reactStrictMode: true,\n};\n",
    );
    const commented = withConfig(
      "/*\nimport { createRequire } from 'node:module';\n*/\nexport default {\n  reactStrictMode: true,\n};\n",
    );
    const typeOnly = withConfig(
      "import type { createRequire } from 'node:module';\n\nexport default {\n  reactStrictMode: true,\n};\n",
    );
    const quotedDir = written(quoted);
    const commentedDir = written(commented);
    const typeOnlyDir = written(typeOnly);

    await expect(runMigrate({ projectDir: quotedDir, ...APPLY })).resolves.toBe(0);
    await expect(runMigrate({ projectDir: commentedDir, ...APPLY })).resolves.toBe(0);
    await expect(runMigrate({ projectDir: typeOnlyDir, ...APPLY })).resolves.toBe(0);
    expect(read(quotedDir, 'next.config.ts')).toBe(quoted['next.config.ts']);
    expect(read(commentedDir, 'next.config.ts')).toBe(commented['next.config.ts']);
    expect(read(typeOnlyDir, 'next.config.ts')).toBe(typeOnly['next.config.ts']);
  });

  it('reuses an import that follows a comment, adding no second one', async () => {
    const afterComment = written(
      withConfig(
        "/* The site's settings. */\nimport { createRequire } from 'node:module';\n\nexport default {\n  reactStrictMode: true,\n};\n",
      ),
    );

    await expect(runMigrate({ projectDir: afterComment, ...APPLY })).resolves.toBe(0);
    expect(read(afterComment, 'next.config.ts')).toContain(
      "import { createRequire } from 'node:module';\n\nexport default {\n  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url)",
    );
    expect(read(afterComment, 'next.config.ts').match(/import \{ createRequire \}/gu)).toHaveLength(
      1,
    );
  });

  it('leaves a config that spreads another object into itself, whose adapterPath would win', async () => {
    const spread = withConfig(
      "import { createRequire } from 'node:module';\nimport base from './base.config.ts';\n\nconst nextConfig = {\n  ...base,\n  reactStrictMode: true,\n};\n\nexport default nextConfig;\n",
    );
    const commonJs = withJs(
      "const base = require('./base.config.js');\n\nmodule.exports = {\n  ...base,\n};\n",
    );
    const spreadDir = written(spread);
    const commonJsDir = written(commonJs);

    await expect(runMigrate({ projectDir: spreadDir, ...APPLY })).resolves.toBe(0);
    await expect(runMigrate({ projectDir: commonJsDir, ...APPLY })).resolves.toBe(0);
    expect(read(spreadDir, 'next.config.ts')).toBe(spread['next.config.ts']);
    expect(read(commonJsDir, 'next.config.js')).toBe(commonJs['next.config.js']);
    expect(said.join('\n')).toContain(
      'next.config.ts spreads another object into the config it exports, whose own adapterPath would win over one added first: add `...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url)',
    );
    expect(said.join('\n')).toContain(
      "next.config.js spreads another object into the config it exports, whose own adapterPath would win over one added first: add `...(process.env.VERCEL ? {} : { adapterPath: require.resolve('@stayingupwind/adapter') }),` after the spread",
    );
  });

  it('adds to no object a function scopes, even one a regular expression would read as the config', async () => {
    // The object inside `make` sits at the start of its line; the config is what `make` returns, and
    // `createRequire` there is another binding.
    const scoped = withJsModule(
      "import { createRequire } from 'node:module';\n\nlet nextConfig;\nfunction make() {\nconst nextConfig = {\n  reactStrictMode: true,\n};\nlet createRequire;\nreturn nextConfig;\n}\nnextConfig = make();\nexport default nextConfig;\n",
    );
    const dir = written(scoped);

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(0);
    expect(read(dir, 'next.config.mjs')).toBe(scoped['next.config.mjs']);
    expect(said.join('\n')).toContain('next.config.mjs has no one object this can add to safely');
  });

  it('leaves a config it cannot parse as it is, with the line to add', async () => {
    const broken = withConfig('export default {\n  reactStrictMode: true,\n');
    const dir = written(broken);

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(0);
    expect(read(dir, 'next.config.ts')).toBe(broken['next.config.ts']);
    expect(said.join('\n')).toContain('next.config.ts has no one object this can add to safely');
  });

  it('refuses the root of a workspace that declares no Next.js, whether or not its apps are found', async () => {
    const root: Fixture = {
      ...PLAIN,
      'pnpm-workspace.yaml': "packages:\n  - 'frontend/*'\n",
      'package.json': `${JSON.stringify({ name: 'acme', private: true, scripts: { build: 'turbo build' } })}\n`,
    };
    const dir = written(root);

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(1);
    expect(said.join('\n')).toContain(
      'this is the root of a workspace, which declares no Next.js of its own, and there is no Next.js app below it',
    );
    expect(read(dir, 'package.json')).toBe(root['package.json']);
  });

  it('refuses a project whose Node.js range lets no Node.js upwind runs on through', async () => {
    const bounded = written({
      ...PLAIN,
      'package.json': PLAIN['package.json']?.replace('">=24"', '">=20 <24"') ?? '',
    });

    await expect(runMigrate({ projectDir: bounded, ...APPLY })).resolves.toBe(1);
    expect(said.join('\n')).toContain('asks for Node.js >=20 <24');
  });
});

describe('a Node.js range', () => {
  it('lets upwind through where any alternative reaches 24.10 or later', () => {
    const through = [
      '>=18',
      '24',
      '24.x',
      '^24',
      '~24',
      '~24.x',
      '~24.10',
      '>=24.10',
      '>=24.10.0-rc.1',
      '^24.10.0-rc.1',
      '>24.10.0',
      '>24.9',
      '>24.10.0-rc.1 <24.11',
      '20 || >=24',
      'lts/*',
      '*',
    ];
    const not = [
      '>=20 <24',
      '>=18 <23',
      '20',
      'v20.11.0',
      '^20',
      '~23',
      '~24.9',
      '<=24.9.9',
      '18 - 22',
      '<=24.10.0-rc.1',
      '<24.10.0-rc.1',
      '24.10.0-rc.1',
      '>24.10.0 <=24.10.0',
      '>24.9 <24.10',
      '>24 <25',
    ];

    expect(through.filter((range) => !admitsSupportedNode(range))).toStrictEqual([]);
    expect(not.filter((range) => admitsSupportedNode(range))).toStrictEqual([]);
  });
});

describe('a Node.js range that lets no release upwind runs on through', () => {
  it.each([
    ['<=24.10.0-rc.1', 'it ends at a prerelease, which comes before its release'],
    ['>24.10.0 <=24.10.0', 'its exclusive lower bound is past its upper one'],
  ])('stops a migration: %s, since %s', async (range) => {
    vi.spyOn(console, 'log').mockImplementation(() => {
      // The report is not what this looks at.
    });
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      said.push(text);
    });
    const pinned = {
      ...PLAIN,
      'package.json':
        PLAIN['package.json']?.replace('"node": ">=24"', () => `"node": "${range}"`) ?? '',
    };
    const dir = written(pinned);

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(1);
    expect(said.join('\n')).toContain(`engines.node asks for Node.js ${range}`);
    expect(read(dir, 'package.json')).toBe(pinned['package.json']);

    vi.restoreAllMocks();
  });
});

describe('a Next.js range not installed yet', () => {
  it('is judged whole, not by the first number in it', () => {
    const through = ['^16.2.0', '16.5.3', '16.x', '>=15', '>=16.2 <17', '^16.0.0'];
    const not = ['<16.2.0', '^17', '15.3.4', '~16.1', '>=17'];

    expect(through.filter((range) => !admitsSupportedNext(range))).toStrictEqual([]);
    expect(not.filter((range) => admitsSupportedNext(range))).toStrictEqual([]);
  });

  it('stops a migration whose declared range lets no Next.js upwind builds through', async () => {
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      said.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      said.push(text);
    });
    const uninstalled = Object.fromEntries(
      Object.entries(PLAIN).filter(([file]) => !file.startsWith('node_modules/')),
    );
    const dir = written({
      ...uninstalled,
      'package.json': PLAIN['package.json']?.replace('"next": "16.5.3"', '"next": "<16.2.0"') ?? '',
    });

    await expect(runMigrate({ projectDir: dir, ...APPLY })).resolves.toBe(1);
    expect(said.join('\n')).toContain(
      'Next.js <16.2.0 (declared, not installed yet) is not one upwind builds',
    );
    expect(read(dir, 'package.json')).toContain('"next": "<16.2.0"');

    vi.restoreAllMocks();
  });
});

describe('a dev script', () => {
  it('keeps its directory after an option that takes a value, as `--port=4000 site` does', () => {
    expect(rewriteScript('dev', 'next dev --port 4000 site')).toStrictEqual({
      script: 'upwind dev --port 4000 site',
    });
    expect(rewriteScript('dev', 'next dev site other')).toMatchObject({
      manual: expect.stringContaining('passes `other`') as unknown,
    });
  });
});

describe('a Wrangler binding deploy.bindings cannot carry whole', () => {
  it('is a step of the person’s own, never ready, and its values are not shown', async () => {
    const config = {
      name: 'shop',
      services: [{ binding: 'AUTH', service: 'auth-worker', props: { tenant: 'secret-tenant' } }],
      durable_objects: {
        bindings: [
          { name: 'ROOMS', class_name: 'Room', script_name: 'rooms', environment: 'staging' },
        ],
      },
    };
    const dir = written({ ...PLAIN, 'wrangler.jsonc': JSON.stringify(config) });

    const wrangler = await readWrangler(dir);
    const items = wrangler !== undefined && 'report' in wrangler ? wrangler.report.items : [];

    expect(items.map(({ name, readiness }) => [name, readiness])).toStrictEqual([
      ['AUTH', 'manual'],
      ['ROOMS', 'manual'],
    ]);
    expect(JSON.stringify(items)).not.toContain('secret-tenant');
  });
});

describe('`lineDiff`', () => {
  it.each([
    ['a\nb\nc\n', 'a\nx\nc\n', ['  a', '- b', '+ x', '  c']],
    ['a\na\n', 'a\na\na\n', ['  a', '+ a']],
    ['a\nb\n', 'a\n', ['  a', '- b']],
    ['a\n', 'a\n', []],
    [undefined, 'a\n', ['+ a']],
  ])('shows what differs between %j and %j', (before, after, lines) => {
    expect(lineDiff(before, after)).toStrictEqual(lines);
  });

  it('shows a line added to a file of very many', () => {
    const many = Array.from({ length: 100_000 }, (_, index) => `line ${String(index)}`);
    const longer = many.with(50_000, 'line 50000\nadded');

    expect(lineDiff(many.join('\n'), longer.join('\n'))).toStrictEqual([
      '  line 50000',
      '+ added',
      '  line 50001',
    ]);
  });
});
