import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseBuildRequest } from '../../src/build/args.ts';
import { parseStartRequest } from '../../src/start/args.ts';

describe('native commands', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('selects the native target without changing an unspecified build target', () => {
    expect(parseBuildRequest(['--target=node']).answer).toBeUndefined();
    expect(parseBuildRequest(['--target=node'])).toStrictEqual({
      answer: undefined,
      options: { projectDir: process.cwd(), target: 'node' },
    });
    expect(parseBuildRequest([])).toStrictEqual({
      answer: undefined,
      options: { projectDir: process.cwd() },
    });
    expect(() => parseBuildRequest(['--target=bun'])).toThrow('--target');
  });

  it('leaves unspecified listen settings for the merged runtime environment', () => {
    vi.stubEnv('PORT', '');
    vi.stubEnv('UPWIND_NODE_CACHE_DIR', undefined);
    vi.stubEnv('UPWIND_NODE_HOSTNAME', undefined);
    vi.stubEnv('UPWIND_NODE_ORIGIN', undefined);

    expect(parseStartRequest(['site'])).toStrictEqual({
      answer: undefined,
      options: {
        projectDir: path.resolve('site'),
        envFiles: [],
      },
    });
  });

  it('takes explicit listen settings and normalizes IPv6', () => {
    vi.stubEnv('PORT', '3500');
    const parsed = parseStartRequest([
      '-p',
      '0',
      '-H',
      '[::1]',
      '--origin',
      'https://app.example',
      '--env-file',
      'secrets.env',
    ]);

    expect(parsed.answer).toBeUndefined();

    // eslint-disable-next-line vitest/no-conditional-in-test -- narrow the parsed command union
    if (parsed.answer !== undefined) throw new Error('expected start');

    expect(parsed.options.port).toBe(0);
    expect(parsed.options.hostname).toBe('::1');
    expect(parsed.options.origin).toBe('https://app.example');
    expect(parsed.options.envFiles).toStrictEqual([path.resolve('secrets.env')]);
  });

  /** Spelled, and taken, as `next start --keepAliveTimeout` is. */
  it('takes a keep-alive timeout in milliseconds', () => {
    const parsed = parseStartRequest(['--keepAliveTimeout', '65000']);

    // eslint-disable-next-line vitest/no-conditional-in-test -- narrow the parsed command union
    if (parsed.answer !== undefined) throw new Error('expected start');

    expect(parsed.options.keepAliveTimeout).toBe(65_000);
  });

  it.each(['0', '-1', '1.5', '1e3', '2147482648'])('rejects keep-alive timeout %s', (timeout) => {
    // `-1` is refused as the option it looks like, by name.
    expect(() => parseStartRequest(['--keepAliveTimeout', timeout])).toThrow(
      /keep-alive timeout|keepAliveTimeout/u,
    );
  });

  it.each(['-1', '65536', '1e3', ' 3000', 'NaN'])('rejects invalid port %s', (port) => {
    expect(() => parseStartRequest(['--port', port])).toThrow(/port|origin|URL/u);
  });

  it.each([
    'https://app.example/path',
    'https://user@app.example',
    'file:///tmp',
    'https://app.example/?q=x',
  ])('rejects origin %s', (origin) => {
    expect(() => parseStartRequest(['--origin', origin])).toThrow(/port|origin|URL/u);
  });

  it.each(['example.com', 'localhost:3000', '//app.example'])(
    'names --origin and the value when %s is not an HTTP(S) origin',
    (origin) => {
      expect(() => parseStartRequest(['--origin', origin])).toThrow(
        `--origin must be an HTTP(S) origin without a path or credentials, like https://app.example; got ${JSON.stringify(origin)}`,
      );
    },
  );

  it.each([
    'https://user:secret@app.example',
    'https://user:secret@app.example:bad',
    'user:secret@app.example',
  ])('keeps a value that may carry credentials out of the --origin error: %s', (origin) => {
    expect(() => parseStartRequest(['--origin', origin])).toThrow(
      /^--origin must be an HTTP\(S\) origin without a path or credentials, like https:\/\/app\.example$/u,
    );
  });

  it('answers help without reading an invalid runtime environment', () => {
    vi.stubEnv('PORT', 'invalid');

    expect(parseStartRequest(['--help'])).toStrictEqual({ answer: 'help' });
  });
});
