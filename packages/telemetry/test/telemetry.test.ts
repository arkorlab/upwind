import { writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { batchBodies, type CapturedEvent, MAX_BODY } from '../src/posthog.ts';
import { createTelemetry, type TelemetryOptions } from '../src/telemetry.ts';

/** Each test's own configuration directory. */
const temp = { directory: '' };

describe('telemetry', () => {
  beforeEach(async () => {
    temp.directory = await mkdtemp(path.join(os.tmpdir(), 'upwind-telemetry-'));
  });

  afterEach(async () => {
    await rm(temp.directory, { recursive: true, force: true });
  });

  interface Harness {
    readonly delivered: CapturedEvent[][];
    readonly printed: string[];
    readonly exit: (code: number) => void;
    readonly options: TelemetryOptions;
  }

  function harness(overrides: Partial<TelemetryOptions> = {}): Harness {
    const delivered: CapturedEvent[][] = [];
    const printed: string[] = [];
    let listener: ((code: number) => void) | undefined;
    let clock = 1000;
    return {
      delivered,
      printed,
      exit: (code) => listener?.(code),
      options: {
        tool: 'upwind',
        version: '0.6.0',
        key: 'phc_test',
        env: { UPWIND_TELEMETRY_CONFIG_DIR: temp.directory },
        fromSources: false,
        deliver: (events) => {
          delivered.push([...events]);
        },
        print: (text) => {
          printed.push(text);
        },
        now: () => (clock += 250),
        onExit: (registered) => {
          listener = registered;
        },
        ...overrides,
      },
    };
  }

  describe('a run', () => {
    it('hashes a project with a secret no event carries', async () => {
      await writeFile(path.join(temp.directory, 'package.json'), JSON.stringify({}));
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('build');
      telemetry.project(temp.directory);
      run.exit(0);
      const saved = JSON.parse(
        await readFile(path.join(temp.directory, 'telemetry.json'), 'utf8'),
      ) as { readonly projectSalt: string; readonly anonymousId: string };
      const sent = JSON.stringify(run.delivered);

      expect(saved.projectSalt).not.toBe(saved.anonymousId);
      expect(sent).toContain(saved.anonymousId);
      expect(sent).not.toContain(saved.projectSalt);
    });

    it('names a release by its version, and a build of anyone’s own only as other', () => {
      const versions = ['0.6.0', '0.7.0-canary.2', '0.6.0-acme-private-release'].map((version) => {
        const run = harness({ version });
        createTelemetry(run.options).start('build');
        run.exit(0);
        const [started] = run.delivered[0] ?? [];
        return [started?.properties['tool_version'], started?.properties['$lib_version']];
      });

      expect(versions).toStrictEqual([
        ['0.6.0', '0.6.0'],
        ['0.7.0-canary.2', '0.7.0-canary.2'],
        ['other', 'other'],
      ]);
    });

    it('records the command when it starts and when it ends, and delivers once at exit', () => {
      const run = harness();
      const telemetry = createTelemetry(run.options);

      expect(telemetry.delivery).toBe('posthog');

      telemetry.start('build', { flags: ['--target'] });
      telemetry.note({ target: 'node' });

      expect(run.delivered).toStrictEqual([]);

      run.exit(0);
      const [batch = []] = run.delivered;

      expect(batch.map((event) => event.event)).toStrictEqual([
        'command started',
        'command completed',
      ]);

      const completed = batch[1]?.properties;

      expect(completed).toMatchObject({
        command: 'build',
        tool: 'upwind',
        tool_version: '0.6.0',
        flags: ['--target'],
        target: 'node',
        exit_code: 0,
        success: true,
        is_first_run: true,
        $process_person_profile: false,
        $geoip_disable: true,
      });
      expect(completed?.['duration_ms']).toBeGreaterThan(0);
      expect(batch[0]?.distinctId).toBe(telemetry.anonymousId);
    });

    it('keeps the same anonymous ID on the next run, and prints the notice only once', () => {
      const first = harness();
      const one = createTelemetry(first.options);
      one.start('dev');

      expect(first.printed.join('')).toContain('upwind telemetry disable');

      const second = harness();
      const two = createTelemetry(second.options);
      two.start('dev');

      expect(two.anonymousId).toBe(one.anonymousId);
      expect(second.printed).toStrictEqual([]);

      second.exit(0);

      expect(second.delivered[0]?.[0]?.properties['is_first_run']).toBe(false);
    });

    it('reports an error it was given, and the run as a failure', () => {
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('deploy');
      // Use a name that cannot occur in the event's random UUIDs.
      telemetry.captureException(new Error('could not read /home/alice/acme/upwind.config.ts'));
      run.exit(1);
      const [batch = []] = run.delivered;
      const exception = batch.find((event) => event.event === '$exception');

      expect(JSON.stringify(exception)).not.toContain('could not read');
      expect(JSON.stringify(exception)).not.toContain('acme');
      expect(JSON.stringify(exception)).not.toContain('alice');
      expect(batch.at(-1)?.properties).toMatchObject({
        exit_code: 1,
        success: false,
        error_type: 'Error',
      });
    });

    it('delivers what was captured so far when asked, and the rest at exit', () => {
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('dev');
      telemetry.flush();
      run.exit(0);

      expect(run.delivered.map((batch) => batch.map((event) => event.event))).toStrictEqual([
        ['command started'],
        ['command completed'],
      ]);
    });

    it('describes the project on the events after it is named', async () => {
      await writeFile(
        path.join(temp.directory, 'package.json'),
        JSON.stringify({ dependencies: {} }),
      );
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('build');
      telemetry.project(temp.directory);
      run.exit(0);
      const [started, completed] = run.delivered[0] ?? [];

      expect(started?.properties['project_id']).toBeUndefined();
      expect(completed?.properties['project_id']).toMatch(/^[\da-f]{32}$/u);
    });
  });

  describe('opting out', () => {
    it('stops a run under way when telemetry is turned off before it ends', async () => {
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('dev');
      // `upwind telemetry disable`, in another terminal, while the server runs.
      await writeFile(path.join(temp.directory, 'choice.json'), JSON.stringify({ enabled: false }));
      run.exit(0);

      expect(run.delivered).toStrictEqual([]);
    });

    it('starts no sender once telemetry is turned off, not even for the rest of one batch', () => {
      const choice = path.join(temp.directory, 'choice.json');
      const sent: string[] = [];
      const run = harness({
        deliver: undefined,
        send: (_url, body) => {
          sent.push(body);
          // `upwind telemetry disable` finishing while the first part of the batch is handed over.
          writeFileSync(choice, JSON.stringify({ enabled: false }));
        },
      });
      const telemetry = createTelemetry(run.options);
      telemetry.start('dev');
      for (const part of ['a', 'b', 'c']) {
        telemetry.capture('page served', { padding: part.repeat(MAX_BODY / 2) });
      }
      run.exit(0);

      expect(sent).toHaveLength(1);
    });

    it('records nothing after telemetry is turned off, even if it is turned on again', async () => {
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('create');
      const choice = path.join(temp.directory, 'choice.json');
      await writeFile(choice, JSON.stringify({ enabled: false }));
      telemetry.note({ noted_while_off: true });
      telemetry.capture('captured while off');
      await writeFile(choice, JSON.stringify({ enabled: true }));
      run.exit(0);

      expect(JSON.stringify(run.delivered)).not.toMatch(/noted_while_off|captured while off/u);
      expect(run.delivered).toStrictEqual([]);
    });

    it('never touches an error when nothing is recorded, and never throws when something is', () => {
      const awkward = new Error('x');
      Object.defineProperty(awkward, 'stack', {
        get: () => {
          throw new Error('a formatter that throws');
        },
      });
      const off = createTelemetry(
        harness({ env: { UPWIND_TELEMETRY_CONFIG_DIR: temp.directory, DO_NOT_TRACK: '1' } })
          .options,
      );
      const on = harness();
      const recording = createTelemetry(on.options);
      recording.start('deploy');

      expect(() => {
        off.captureException(awkward);
      }).not.toThrow();
      expect(() => {
        recording.captureException(awkward);
      }).not.toThrow();
    });

    it('records nothing, writes nothing and says nothing once telemetry is turned off', async () => {
      for (const env of [{ DO_NOT_TRACK: '1' }, { UPWIND_TELEMETRY_DISABLED: '1' }]) {
        const run = harness({ env: { UPWIND_TELEMETRY_CONFIG_DIR: temp.directory, ...env } });
        const telemetry = createTelemetry(run.options);
        telemetry.start('build');
        telemetry.captureException(new Error('x'));
        run.exit(0);

        expect(telemetry.delivery).toBe('off');
        expect(telemetry.anonymousId).toBeUndefined();
        expect(run.delivered).toStrictEqual([]);
        expect(run.printed).toStrictEqual([]);
      }

      await expect(readFile(path.join(temp.directory, 'telemetry.json'), 'utf8')).rejects.toThrow(
        /ENOENT/u,
      );
    });

    it('honours the choice saved by `upwind telemetry disable`', async () => {
      await writeFile(path.join(temp.directory, 'choice.json'), JSON.stringify({ enabled: false }));
      const run = harness();
      const telemetry = createTelemetry(run.options);
      telemetry.start('dev');
      run.exit(0);

      expect(telemetry.consent).toStrictEqual({ enabled: false, by: 'config' });
      expect(run.delivered).toStrictEqual([]);
    });

    it('honours a flag of the run', () => {
      const run = harness({ refusedByFlag: true });

      expect(createTelemetry(run.options).delivery).toBe('off');
    });

    it('sends nothing from this repository’s own sources', () => {
      const run = harness({ fromSources: true });

      expect(createTelemetry(run.options).delivery).toBe('off');
    });

    it('sends nothing from a build with no project key, unless asked to show what it would send', () => {
      expect(createTelemetry(harness({ key: '' }).options).delivery).toBe('off');

      const debug = harness({
        key: '',
        env: { UPWIND_TELEMETRY_CONFIG_DIR: temp.directory, UPWIND_TELEMETRY_DEBUG: '1' },
      });

      expect(createTelemetry(debug.options).delivery).toBe('debug');
    });
  });

  describe('debug mode', () => {
    it('prints the events instead of sending them, with no notice', () => {
      const run = harness({
        deliver: undefined,
        env: { UPWIND_TELEMETRY_CONFIG_DIR: temp.directory, UPWIND_TELEMETRY_DEBUG: '1' },
      });
      const telemetry = createTelemetry(run.options);
      telemetry.start('preview');
      run.exit(0);
      const printed = run.printed.join('');

      expect(printed).toContain('[upwind telemetry] command started');
      expect(printed).toContain('[upwind telemetry] command completed');
      expect(printed).not.toContain('Attention');
    });
  });

  /** An event of about `size` characters. */
  function eventOf(size: number): CapturedEvent {
    return {
      event: 'x',
      distinctId: 'id',
      timestamp: '2026-01-01T00:00:00.000Z',
      properties: { padding: 'a'.repeat(size) },
    };
  }

  describe('batchBodies', () => {
    it('puts events in as few bodies as fit, each under the limit', () => {
      const bodies = batchBodies('key', [
        eventOf(10),
        eventOf(MAX_BODY / 2),
        eventOf(MAX_BODY / 2),
      ]);

      expect(bodies).toHaveLength(2);

      for (const body of bodies) {
        expect(body.length).toBeLessThanOrEqual(MAX_BODY);
        expect(JSON.parse(body)).toMatchObject({ api_key: 'key' });
      }
    });

    it('leaves out an event that cannot fit even on its own', () => {
      expect(batchBodies('key', [eventOf(MAX_BODY)])).toStrictEqual([]);
    });
  });
});
