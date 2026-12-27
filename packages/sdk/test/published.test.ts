import { RESOURCES_API_VERSION, RESOURCES_SYMBOL_KEY } from '@stayingupwind/core/paas';
import { afterEach, describe, expect, it } from 'vitest';

import { published, read } from '../src/published.ts';

const KEY = Symbol.for(RESOURCES_SYMBOL_KEY);

function put(value: unknown): void {
  Object.defineProperty(globalThis, KEY, {
    value,
    configurable: true,
    writable: true,
  });
}

describe('reading published storage', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, KEY);
  });

  it('reads a valid version-1 resource record', () => {
    put({
      version: RESOURCES_API_VERSION,
      resources: { db: { type: 'd1', binding: { prepare: () => null } } },
    });

    expect(read()).toMatchObject({
      state: 'present',
      published: { version: RESOURCES_API_VERSION, resources: { db: { type: 'd1' } } },
    });
    expect(published()?.resources['db']?.type).toBe('d1');
  });

  it('reads the null-prototype resource record the runtime publishes', () => {
    const resources = Object.create(null) as Record<string, unknown>;
    resources['db'] = { type: 'd1', binding: { prepare: () => null } };
    put({ version: RESOURCES_API_VERSION, resources });

    expect(read()).toMatchObject({
      state: 'present',
      published: { version: RESOURCES_API_VERSION, resources: { db: { type: 'd1' } } },
    });
    expect(published()?.resources['db']?.type).toBe('d1');
  });

  it('accepts a resource record with a prototype while ignoring inherited entries', () => {
    const resources = Object.assign(
      Object.create({ INHERITED: { type: 'service', binding: {} } }) as Record<string, unknown>,
      { db: { type: 'd1', binding: {} } },
    );
    put({ version: RESOURCES_API_VERSION, resources });

    expect(read()).toMatchObject({
      state: 'present',
      published: { version: RESOURCES_API_VERSION, resources: { db: { type: 'd1' } } },
    });
    expect(Object.keys(published()?.resources ?? {})).toStrictEqual(['db']);
    expect(Object.hasOwn(published()?.resources ?? {}, 'INHERITED')).toBe(false);
  });

  it('accepts a resource record more than one prototype deep', () => {
    const resources = Object.assign(
      Object.create(Object.create({ kind: 'published' }) as Record<string, unknown>) as Record<
        string,
        unknown
      >,
      { db: { type: 'd1', binding: {} } },
    );
    put({ version: RESOURCES_API_VERSION, resources });

    expect(read().state).toBe('present');
    expect(Object.keys(published()?.resources ?? {})).toStrictEqual(['db']);
  });

  it.each([
    ['array', []],
    ['date', Reflect.construct(Date, [0])],
    ['map', new Map()],
  ])('refuses %s resources instead of reporting them as a resource record', (_label, resources) => {
    put({ version: RESOURCES_API_VERSION, resources });

    expect(read()).toStrictEqual({
      state: 'unreadable',
      saw: 'a version 1 with no resources',
    });
    expect(() => published()).toThrow('a version 1 with no resources');
  });

  it('refuses malformed resource entries', () => {
    put({ version: RESOURCES_API_VERSION, resources: { db: { type: 'd1' } } });

    expect(read()).toStrictEqual({
      state: 'unreadable',
      saw: 'a version 1 with an entry of another shape',
    });
  });
});
