/* eslint-disable unicorn/prefer-add-event-listener -- the properties are what is tested here. */
import { beforeAll, describe, expect, it } from 'vitest';

import { installEventHandlers } from '../../src/event-handlers.ts';

/** The event handlers of a class that extends `EventTarget`, on workerd. */

type Handler = (event: Event) => void;

/** A class with an event handler as Node.js has it done, which is how packages do it. */
class Source extends EventTarget {
  #handler: Handler | null = null;
  /** Another way: what the class calls itself, ahead of its listeners. */
  onnotice: Handler | null = null;

  get onmessage(): Handler | null {
    return this.#handler;
  }

  set onmessage(handler: Handler | null) {
    if (this.#handler !== null) this.removeEventListener('message', this.#handler);
    this.#handler = handler;
    if (handler !== null) this.addEventListener('message', handler);
  }
}

describe('an event handler of a class that extends EventTarget', () => {
  beforeAll(() => {
    installEventHandlers();
  });

  it('is called once for each event, among the listeners', () => {
    const source = new Source();
    const heard: string[] = [];
    source.addEventListener('message', () => {
      heard.push('listener');
    });
    source.onmessage = ({ type, target }) => {
      heard.push(`handler of ${type}, on itself: ${String(target === source)}`);
    };

    expect(source.dispatchEvent(new Event('message'))).toBe(true);
    expect(heard).toStrictEqual(['listener', 'handler of message, on itself: true']);

    source.dispatchEvent(new Event('message'));

    expect(heard).toHaveLength(4);
  });

  it('is there while it is called, and is what the call makes of it', () => {
    const source = new Source();
    const heard: string[] = [];
    const first = (): void => {
      heard.push(source.onmessage === first ? 'first' : 'hidden');
      source.onmessage = () => {
        heard.push('second');
      };
    };
    source.onmessage = first;
    source.dispatchEvent(new Event('message'));
    source.dispatchEvent(new Event('message'));

    expect(heard).toStrictEqual(['first', 'second']);
  });

  it('is left to a class that calls it itself', () => {
    const source = new Source();
    let calls = 0;
    const handler = (): void => {
      calls += 1;
    };
    source.onnotice = handler;
    source.dispatchEvent(new Event('notice'));

    expect(calls).toBe(0);
    expect(Object.getOwnPropertyDescriptor(source, 'onnotice')).toStrictEqual({
      configurable: true,
      enumerable: true,
      value: handler,
      writable: true,
    });
  });

  it('is still there after an event that could not be dispatched', () => {
    const source = new Source();
    const refused: unknown[] = [];
    const handler = (event: Event): void => {
      // An event is dispatched by one call at a time.
      try {
        source.dispatchEvent(event);
      } catch (error) {
        refused.push(error);
      }
    };
    source.onmessage = handler;
    source.dispatchEvent(new Event('message'));

    expect(refused).toHaveLength(1);
    expect(source.onmessage).toBe(handler);
  });

  it('is called for an object of one of Workers’ own classes, as before', () => {
    const { signal } = new AbortController();
    let calls = 0;
    signal.addEventListener('abort', () => {
      calls += 1;
    });
    signal.onabort = () => {
      calls += 1;
    };
    signal.dispatchEvent(new Event('abort'));

    expect(calls).toBe(2);
  });
});
