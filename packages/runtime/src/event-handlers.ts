/**
 * The event handlers of a package's own class (`onmessage`), called once for each event.
 *
 * `dispatchEvent` of Workers calls the listeners an object has, and besides them the function it has
 * as `on<type>`. Node.js calls the listeners alone, so a class that extends `EventTarget` adds what
 * is assigned to its `onmessage` as one of them, and on Workers that was called both ways: the
 * `EventSource` of the package `eventsource`, which the clients of MCP listen through, handed on
 * every message twice, and undici's `EventSource` and `WebSocket` did.
 */

type Dispatch = (this: EventTarget, event: Event) => boolean;

const NATIVE = '{ [native code] }';

/** Whether a class of Workers' own made `target`, whose handlers `dispatchEvent` is there to call. */
function isNative(target: EventTarget): boolean {
  return Function.prototype.toString.call(target.constructor).endsWith(NATIVE);
}

/** Has `target` say that it has no `name`, until it was asked once or what is returned is called. */
function hidden(target: EventTarget, name: string): () => void {
  const own = Object.getOwnPropertyDescriptor(target, name);
  let isHidden = true;
  const show = (): void => {
    if (!isHidden) return;
    isHidden = false;
    Reflect.deleteProperty(target, name);
    if (own !== undefined) Object.defineProperty(target, name, own);
  };
  isHidden = Reflect.defineProperty(target, name, { configurable: true, get: show });
  return show;
}

function callingOnce(dispatch: Dispatch): Dispatch {
  function dispatchEvent(this: EventTarget, event: Event): boolean {
    const name = `on${event.type}`;
    if (!Reflect.has(this, name) || isNative(this)) return Reflect.apply(dispatch, this, [event]);
    // It is asked for ahead of the listeners, each of which finds the object as it was.
    const show = hidden(this, name);
    try {
      return Reflect.apply(dispatch, this, [event]);
    } finally {
      show();
    }
  }
  return dispatchEvent;
}

export function installEventHandlers(): void {
  const { prototype } = EventTarget;
  const dispatchEvent: Dispatch = Reflect.get(prototype, 'dispatchEvent');
  Object.assign(prototype, { dispatchEvent: callingOnce(dispatchEvent) });
}
