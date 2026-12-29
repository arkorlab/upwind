import { afterEach, describe, expect, it } from 'vitest';

import { D1 } from '../src/kinds.ts';
import { sole } from '../src/sole.ts';

/**
 * What the stand-in for the one binding of a kind hands on (`sole.ts`), over an object of the kind
 * `upwind dev` publishes. What workerd's own bindings answer is in `workers/sole.test.ts`.
 */

const KEY = Symbol.for('upwind.resources');
const BEFORE = Object.getOwnPropertyDescriptor(globalThis, KEY);

function publish(binding: unknown): void {
  Object.defineProperty(globalThis, KEY, {
    configurable: true,
    value: { version: 1, resources: { DB: { type: 'd1', binding } } },
  });
}

/** Everything here reads a private field, which throws on any receiver but the object itself. */
class Database {
  readonly #name = 'orders';
  readonly limits = { rows: 10 };
  readonly pending = Promise.resolve('row');

  get name(): string {
    return this.#name;
  }

  query(...values: readonly unknown[]): unknown {
    return { name: this.#name, values };
  }

  read(): Promise<string> {
    return this.pending;
  }

  itself(): this {
    return this;
  }
}

describe('the stand-in for the one binding of a kind', () => {
  afterEach(() => {
    if (BEFORE === undefined) Reflect.deleteProperty(globalThis, KEY);
    else Object.defineProperty(globalThis, KEY, BEFORE);
  });

  it('calls a method on the binding, with what it was given', () => {
    const database = new Database();
    publish(database);
    const db = sole(D1) as Database;
    // Taken off the stand-in, as `const { query } = db` does.
    const query = Reflect.get(db, 'query');

    expect(db.query('a', undefined, 1)).toStrictEqual({
      name: 'orders',
      values: ['a', undefined, 1],
    });
    expect(query('b')).toStrictEqual({ name: 'orders', values: ['b'] });
    expect(db.itself()).toBe(database);
  });

  it('hands on what a method returns and what a property holds as they are', () => {
    const database = new Database();
    publish(database);
    const db = sole(D1) as Database;

    expect(db.read()).toBe(database.pending);
    expect(db.pending).toBe(database.pending);
    expect(db.limits).toBe(database.limits);
    expect(db.name).toBe('orders');
    expect('limits' in db).toBe(true);
    expect('missing' in db).toBe(false);
    expect(Reflect.get(db, 'missing')).toBeUndefined();
  });

  it('asks a method for nothing but to be called', () => {
    const asked: PropertyKey[] = [];
    // As the stub another Worker's method is reached through: callable, and any name asked of it
    // is a call to that Worker.
    const stub = new Proxy(() => 'answered', {
      get: (_target, property) => {
        asked.push(property);
        return () => {
          throw new TypeError(`the receiver does not implement ${String(property)}`);
        };
      },
    });
    publish({ query: stub });
    const db = sole(D1) as { readonly query: () => string };

    expect(db.query()).toBe('answered');
    expect(asked).toStrictEqual([]);
  });
});
