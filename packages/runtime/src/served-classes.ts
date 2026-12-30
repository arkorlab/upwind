/**
 * Classes whose instances keep connections, served per request: what an application makes one of
 * stands for one of each request's own (`database-pools.ts`, which says why).
 */

/** An instance, as far as this module touches one. */
export type Instance = Record<PropertyKey, unknown>;

export type InstanceClass = new (...args: unknown[]) => Instance;

/** What each instance an application made is served by, in the request that asks. */
const SERVED_BY = new WeakMap<Instance, () => Instance>();

/** The request's own instance; the application's while its constructor is still running. */
function served(instance: Instance): Instance {
  return SERVED_BY.get(instance)?.() ?? instance;
}

/** Has `current` say which instance `own` is served by, in the request that asks. */
export function serve(own: Instance, current: () => Instance): void {
  SERVED_BY.set(own, current);
}

type Method = (...args: unknown[]) => unknown;

/** A method of a class, or what one of its values is read and set with, as its property has them. */
interface Member {
  readonly get?: Method;
  readonly set?: Method;
  readonly value?: Method;
}

/** A member of a class, wherever up its chain it is declared. */
export function memberOf(Class: InstanceClass, name: PropertyKey): Member | undefined {
  let holder = Reflect.get(Class, 'prototype') as Instance | null;
  while (holder !== null) {
    const member = Reflect.getOwnPropertyDescriptor(holder, name);
    if (member !== undefined) return member as Member;
    holder = Reflect.getPrototypeOf(holder) as Instance | null;
  }
  return undefined;
}

/** The getter `own`, but of the instance that serves the one it is read from. */
function servedGetter(name: PropertyKey, own: Method): Method {
  return function read(this: Instance): unknown {
    const instance = served(this);
    return instance === this ? Reflect.apply(own, this, []) : instance[name];
  };
}

/** The setter `own`, but of the instance that serves the one it is written to. */
function servedSetter(name: PropertyKey, own: Method): Method {
  return function write(this: Instance, value: unknown): void {
    const instance = served(this);
    if (instance === this) Reflect.apply(own, this, [value]);
    else instance[name] = value;
  };
}

/** The method `own`, but of the instance that serves the one it is called on. */
function servedMethod(name: PropertyKey, own: Method): Method {
  return function call(this: Instance, ...args: unknown[]): unknown {
    const instance = served(this);
    const method = instance === this ? own : (instance[name] as Method);
    const answer = Reflect.apply(method, instance, args);
    // To one that answers with itself, to be asked again, the application keeps its own.
    return answer === instance ? this : answer;
  };
}

/**
 * A subclass, so that `instanceof` holds and an application can extend it, whose `names` — methods,
 * and what is read and set by accessors — are those of the instance an instance is served by
 * (`serve`).
 */
export function servedClass(Real: InstanceClass, names: readonly string[]): InstanceClass {
  class Served extends Real {}
  for (const name of names) {
    // Not every release has every one of them.
    const member = memberOf(Real, name);
    if (member === undefined) continue;
    const { get, set, value } = member;
    Object.defineProperty(Served.prototype, name, {
      ...member,
      ...(get !== undefined && { get: servedGetter(name, get) }),
      ...(set !== undefined && { set: servedSetter(name, set) }),
      ...(value !== undefined && { value: servedMethod(name, value) }),
    });
  }
  Object.defineProperty(Served, 'name', { value: Real.name, configurable: true });
  return Served;
}

/** What a field an instance is served is read with, and what is told of each value it is given. */
interface FieldUse {
  readonly read?: (instance: Instance) => unknown;
  readonly written?: (value: unknown) => void;
}

/** Has what `own` keeps as `name` be what the instance it is served by keeps. */
export function serveField(own: Instance, name: string, use: FieldUse = {}): void {
  let value = own[name];
  Object.defineProperty(own, name, {
    get: () => {
      const instance = served(own);
      if (instance === own) return value;
      return use.read === undefined ? instance[name] : use.read(instance);
    },
    set: (changed: unknown) => {
      const instance = served(own);
      if (instance === own) value = changed;
      else instance[name] = changed;
      use.written?.(changed);
    },
    configurable: true,
    enumerable: true,
  });
}
