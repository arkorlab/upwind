import util, { type DebugLoggerFunction } from 'node:util';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { installDebugLines } from '../../src/debug-lines.ts';

/** What a package writes for whoever debugs it, on workerd, which prints every such line. */

describe("a package's debug lines", () => {
  type Hand = (write: DebugLoggerFunction) => void;

  beforeAll(() => {
    installDebugLines();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([
    ['is not set', undefined],
    ['is empty', ''],
    ['names others', 'needles,http*,n.edle'],
  ])('stay out of the logs where NODE_DEBUG %s', (_name, names) => {
    vi.stubEnv('NODE_DEBUG', names);
    const log = vi.spyOn(console, 'log').mockReturnValue();
    const hand = vi.fn<Hand>();
    const debug = util.debuglog('needle', hand);
    debug('asking %s', 'https://api.test');
    debug('asked');

    expect(debug.enabled).toBe(false);
    expect(log).not.toHaveBeenCalled();
    expect(hand).toHaveBeenCalledTimes(1);
  });

  it.each(['needle', 'http,NEEDLE', 'need*'])('are printed where NODE_DEBUG is %s', (names) => {
    vi.stubEnv('NODE_DEBUG', names);
    const log = vi.spyOn(console, 'log').mockReturnValue();
    const hand = vi.fn<Hand>();
    // As a CommonJS package takes it.
    const debug = process.getBuiltinModule('node:util').debug('needle', hand);
    debug('asking %s', 'https://api.test');
    debug('asked');

    expect(debug.enabled).toBe(true);
    expect(log.mock.calls).toStrictEqual([
      ['NEEDLE: asking https://api.test\n'],
      ['NEEDLE: asked\n'],
    ]);
    expect(hand).toHaveBeenCalledTimes(1);
  });
});
