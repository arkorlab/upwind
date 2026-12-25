import process from 'node:process';
import util from 'node:util';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { debuglogFor, installDebuglog, namesSection } from '../../src/debuglog.ts';

/**
 * `util.debuglog()` inside workerd, whose own says everything: what a package says for whoever debugs
 * it is to stay out of an application's log until `NODE_DEBUG` asks for it.
 */

describe('namesSection', () => {
  it.each([
    ['stream', 'STREAM'],
    ['STREAM', 'stream'],
    ['fetch,stream', 'STREAM'],
    ['und*', 'UNDICI'],
    ['*', 'ANYTHING'],
    ['a.b', 'A.B'],
  ])('finds in %j the section %s', (names, section) => {
    expect(namesSection(names, section)).toBe(true);
  });

  it.each([
    [undefined, 'STREAM'],
    ['', 'STREAM'],
    ['streams', 'STREAM'],
    ['fetch', 'STREAM'],
    // As Node.js reads it: a space is part of the name, and a dot is a dot.
    ['fetch, stream', 'STREAM'],
    ['a.b', 'AXB'],
  ])('does not find in %j the section %s', (names, section) => {
    expect(namesSection(names, section)).toBe(false);
  });
});

describe('debuglogFor', () => {
  it('asks for the names once a section is used, and not as its logger is made', () => {
    const names = vi.fn<() => string | undefined>(() => 'stream');
    const said: unknown[][] = [];
    const say = Object.assign(
      (...parameters: unknown[]): void => {
        said.push(parameters);
      },
      { enabled: true },
    );
    const native = vi.fn<typeof util.debuglog>(() => say);
    const debug = debuglogFor(native, names)('stream');

    expect(names).not.toHaveBeenCalled();

    debug('read %d', 0);
    debug('flow');

    expect(names).toHaveBeenCalledTimes(1);
    expect(native).toHaveBeenCalledTimes(1);
    expect(said).toStrictEqual([['read %d', 0], ['flow']]);
  });

  it('hands a caller the function to call from then on, as Node.js does', () => {
    const native = vi.fn<typeof util.debuglog>();
    let handed: unknown;
    const debug = debuglogFor(native, () => 'fetch')('stream', (direct) => {
      handed = direct;
    });
    debug('read %d', 0);

    expect(handed).toBeTypeOf('function');
    expect(native).not.toHaveBeenCalled();
  });
});

describe('installDebuglog', () => {
  beforeAll(installDebuglog);

  afterEach(() => {
    delete process.env['NODE_DEBUG'];
    vi.restoreAllMocks();
  });

  it('keeps a section quiet that NODE_DEBUG does not name', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {
      // Counted here, and kept out of the suite's own output.
    });
    process.env['NODE_DEBUG'] = 'fetch';
    const debug = util.debuglog('stream');
    debug('readableAddChunk', { message: 'hi' });
    // What a CommonJS module is given, and the other name the function has.
    const required = process.getBuiltinModule('node:util');
    required.debuglog('undici')('connecting to %s', 'example.com');
    util.debug('websocket')('opened');

    expect(debug.enabled).toBe(false);
    expect(required.debuglog).toBe(util.debuglog);
    expect(log).not.toHaveBeenCalled();
  });

  it('lets a section speak that NODE_DEBUG names', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {
      // Counted here, and kept out of the suite's own output.
    });
    process.env['NODE_DEBUG'] = 'fetch,str*';
    const debug = util.debuglog('stream');
    debug('read %d', 0);
    util.debuglog('fetch')('sending request to %s', 'GET /');
    util.debuglog('undici')('connecting');

    expect(debug.enabled).toBe(true);
    expect(log.mock.calls.map(([line]) => String(line).trim())).toStrictEqual([
      'STREAM: read 0',
      'FETCH: sending request to GET /',
    ]);
  });
});
