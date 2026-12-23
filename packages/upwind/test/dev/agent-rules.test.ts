import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ensureAgentRules } from '../../src/dev/agent-rules.ts';

/** What one of Next.js's functions reports having done to the files, or `null` for nothing. */
type Result = { readonly agentsMd: string } | null;

/**
 * How the project's stand-in Next.js is made and answers. Each release adds to the one before it,
 * as Next.js did: 16.2 has none of these, 16.3 the agent check and the rules pieces, 16.4 the rules
 * sync, 16.5 the upgrade sync.
 */
interface Fake {
  /** 16.3 on: what `getAgentName` answers. */
  readonly agent?: string | null;
  /** 16.3 on: what `hasCurrentAgentRules` answers. */
  readonly rulesCurrent?: boolean;
  /** 16.4 on: what `syncAgentRulesForDev` resolves to. */
  readonly syncRules?: Result;
  /** 16.5 on: what `syncAgentUpgradeForDev` resolves to. */
  readonly syncUpgrade?: Result;
  /** What `loadConfig` resolves to. */
  readonly config?: unknown;
  /** The one function, by name, that throws instead of answering — `loadConfig` included. */
  readonly throwsIn?: string;
}

const projects: string[] = [];

/**
 * A project whose `next` is a stand-in: each module of Next.js's that `agent-rules.ts` reads is a
 * CommonJS file of a few lines, which notes in `calls.log` what it was asked and answers as the test
 * says. What is tested is which of them is asked, with what, in what order and on what conditions;
 * what they write is Next.js's own business.
 *
 * Sealed with an `exports` map, so that a module left out of the stand-in is missing rather than
 * found in another `next` further along the search: a pnpm `.bin` shim puts the store on `NODE_PATH`,
 * and the `next` there is a real one, which would answer every question the test means to leave
 * unanswerable — and, with an agent running the test, write into the project.
 */
function project(fake: Fake): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-agent-rules-'));
  projects.push(dir);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true }));
  const next = path.join(dir, 'node_modules', 'next');
  const module = (file: string, lines: readonly string[]) => {
    mkdirSync(path.dirname(path.join(next, file)), { recursive: true });
    writeFileSync(
      path.join(next, file),
      [
        "'use strict';",
        "const { appendFileSync } = require('node:fs');",
        "const { join } = require('node:path');",
        'function record(dir, name, ...args) {',
        "  const call = args.length > 0 ? name + '(' + args.join(', ') + ')' : name;",
        "  appendFileSync(join(dir, 'calls.log'), call + '\\n');",
        `  if (name === ${JSON.stringify(fake.throwsIn ?? null)}) {`,
        "    throw new Error('EROFS: read-only file system');",
        '  }',
        '}',
        ...lines,
      ].join('\n'),
    );
  };
  const answer = (name: string, value: unknown) =>
    `exports.${name} = (dir) => { record(dir, '${name}'); return ${JSON.stringify(value)}; };`;
  const sync = (name: string, value: unknown) =>
    `exports.${name} = async (dir, enabled) => { record(dir, '${name}', enabled); return ${JSON.stringify(value)}; };`;

  mkdirSync(next, { recursive: true });
  writeFileSync(
    path.join(next, 'package.json'),
    JSON.stringify({ name: 'next', exports: { './*': './*' } }),
  );
  module('constants.js', ["exports.PHASE_DEVELOPMENT_SERVER = 'phase-development-server';"]);
  module('dist/server/config.js', [
    `module.exports = async (phase, dir) => { record(dir, 'loadConfig'); return ${JSON.stringify(fake.config ?? {})}; };`,
  ]);
  if (fake.agent !== undefined) {
    module('dist/telemetry/agent-name.js', [
      `exports.getAgentName = async () => ${JSON.stringify(fake.agent)};`,
    ]);
  }
  if (fake.rulesCurrent !== undefined) {
    module('dist/server/lib/generate-agent-files.js', [
      answer('hasCurrentAgentRules', fake.rulesCurrent),
      answer('writeAgentFiles', { agentsMd: 'created' }),
    ]);
  }
  // 16.2 has the module too, with nothing in it this reads; 16.3 has the function its `startServer`
  // calls, which nothing here should.
  module('dist/server/lib/app-info-log.js', [
    ...(fake.rulesCurrent === undefined ? [] : [answer('ensureAgentRulesForDev', null)]),
    ...(fake.syncRules === undefined ? [] : [sync('syncAgentRulesForDev', fake.syncRules)]),
    ...(fake.syncUpgrade === undefined ? [] : [sync('syncAgentUpgradeForDev', fake.syncUpgrade)]),
  ]);
  return dir;
}

/** What the stand-in was asked, in order. */
function calls(dir: string): readonly string[] {
  const log = path.join(dir, 'calls.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : [];
}

/** What `upwind dev` printed while keeping the files. */
async function run(dir: string): Promise<readonly string[]> {
  const log = vi.spyOn(console, 'log').mockImplementation(vi.fn());

  await expect(ensureAgentRules(dir)).resolves.toBeUndefined();

  return log.mock.calls.map(([line]) => String(line));
}

const RULES_WRITTEN =
  '  ✓ AGENTS.md written for AI coding agents (`agentRules: false` in next.config turns it off)';
const RULES_REMOVED =
  '  ✓ Agent rules removed from AGENTS.md (`agentRules` is `false` in next.config)';
const UPGRADE_WRITTEN =
  '  ✓ Upgrade instructions written to AGENTS.md (`experimental.agentUpgrade: false` in next.config turns them off)';
const UPGRADE_REMOVED =
  '  ✓ Upgrade instructions removed from AGENTS.md (`experimental.agentUpgrade` is `false` in next.config)';

describe('the agent files `upwind dev` keeps', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of projects.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("with Next.js's own syncs (16.4 on)", () => {
    it.each<[string, unknown, readonly string[]]>([
      [
        'both on by default',
        {},
        ['loadConfig', 'syncAgentRulesForDev(true)', 'syncAgentUpgradeForDev(true)'],
      ],
      [
        "an upgrade policy other than `false` as on, as Next.js's router does",
        { experimental: { agentUpgrade: 'latest' } },
        ['loadConfig', 'syncAgentRulesForDev(true)', 'syncAgentUpgradeForDev(true)'],
      ],
      [
        'each switch turned off as off',
        { agentRules: false, experimental: { agentUpgrade: false } },
        ['loadConfig', 'syncAgentRulesForDev(false)', 'syncAgentUpgradeForDev(false)'],
      ],
    ])("hands them their switches in `startServer`'s order: %s", async (_, config, asked) => {
      const dir = project({
        rulesCurrent: false,
        syncRules: null,
        syncUpgrade: null,
        config,
      });

      await expect(run(dir)).resolves.toStrictEqual([]);
      expect(calls(dir)).toStrictEqual(asked);
    });

    it('leaves the agent check, and everything else, to them', async () => {
      const dir = project({ agent: null, rulesCurrent: false, syncRules: { agentsMd: 'created' } });

      await expect(run(dir)).resolves.toStrictEqual([RULES_WRITTEN]);
      expect(calls(dir)).toStrictEqual(['loadConfig', 'syncAgentRulesForDev(true)']);
    });

    it.each<[string, Result, Result, readonly string[]]>([
      [
        'written and updated',
        { agentsMd: 'created' },
        { agentsMd: 'updated' },
        [RULES_WRITTEN, UPGRADE_WRITTEN],
      ],
      [
        'removed',
        { agentsMd: 'removed' },
        { agentsMd: 'removed' },
        [RULES_REMOVED, UPGRADE_REMOVED],
      ],
      ['nothing', null, null, []],
      ['left unchanged or skipped', { agentsMd: 'unchanged' }, { agentsMd: 'skipped' }, []],
    ])('says what they report having done to the files: %s', async (_, rules, upgrade, lines) => {
      const dir = project({ rulesCurrent: true, syncRules: rules, syncUpgrade: upgrade });

      await expect(run(dir)).resolves.toStrictEqual(lines);
    });

    it('has no upgrade block to keep before 16.5', async () => {
      const dir = project({ rulesCurrent: true, syncRules: { agentsMd: 'removed' } });

      await expect(run(dir)).resolves.toStrictEqual([RULES_REMOVED]);
      expect(calls(dir)).toStrictEqual(['loadConfig', 'syncAgentRulesForDev(true)']);
    });
  });

  describe('by hand, on 16.3', () => {
    it('writes a missing block for an agent, reading the switch last', async () => {
      const dir = project({ agent: 'agent', rulesCurrent: false });

      await expect(run(dir)).resolves.toStrictEqual([RULES_WRITTEN]);
      expect(calls(dir)).toStrictEqual(['hasCurrentAgentRules', 'loadConfig', 'writeAgentFiles']);
    });

    it.each<[string, Fake, readonly string[]]>([
      ['with no agent running it, and loads no config', { agent: null, rulesCurrent: false }, []],
      [
        'with the block current, and loads no config',
        { agent: 'agent', rulesCurrent: true },
        ['hasCurrentAgentRules'],
      ],
      [
        'with `agentRules: false`',
        { agent: 'agent', rulesCurrent: false, config: { agentRules: false } },
        ['hasCurrentAgentRules', 'loadConfig'],
      ],
    ])('writes nothing %s', async (_, fake, asked) => {
      const dir = project(fake);

      await expect(run(dir)).resolves.toStrictEqual([]);
      expect(calls(dir)).toStrictEqual(asked);
    });
  });

  it('does nothing, and loads no config, on 16.2', async () => {
    const dir = project({});

    await expect(run(dir)).resolves.toStrictEqual([]);
    expect(calls(dir)).toStrictEqual([]);
  });

  describe('is never fatal', () => {
    it('leaves the upgrade block its turn after the rules sync has thrown', async () => {
      const dir = project({
        rulesCurrent: true,
        syncRules: { agentsMd: 'created' },
        syncUpgrade: { agentsMd: 'created' },
        throwsIn: 'syncAgentRulesForDev',
      });

      await expect(run(dir)).resolves.toStrictEqual([UPGRADE_WRITTEN]);
      expect(calls(dir)).toStrictEqual([
        'loadConfig',
        'syncAgentRulesForDev(true)',
        'syncAgentUpgradeForDev(true)',
      ]);
    });

    it('ends in silence when the upgrade sync throws', async () => {
      const dir = project({
        rulesCurrent: true,
        syncRules: { agentsMd: 'created' },
        syncUpgrade: { agentsMd: 'created' },
        throwsIn: 'syncAgentUpgradeForDev',
      });

      await expect(run(dir)).resolves.toStrictEqual([RULES_WRITTEN]);
    });

    it('reads a config that will not load as both switches on', async () => {
      const dir = project({
        rulesCurrent: true,
        syncRules: null,
        syncUpgrade: null,
        throwsIn: 'loadConfig',
      });

      await expect(run(dir)).resolves.toStrictEqual([]);
      expect(calls(dir)).toStrictEqual([
        'loadConfig',
        'syncAgentRulesForDev(true)',
        'syncAgentUpgradeForDev(true)',
      ]);
    });

    it('ends in silence when the write by hand throws', async () => {
      const dir = project({ agent: 'agent', rulesCurrent: false, throwsIn: 'writeAgentFiles' });

      await expect(run(dir)).resolves.toStrictEqual([]);
      expect(calls(dir)).toStrictEqual(['hasCurrentAgentRules', 'loadConfig', 'writeAgentFiles']);
    });
  });
});
