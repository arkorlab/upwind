/**
 * Web streams that `node:stream` can be asked about, as it can be about every one of Node.js's own.
 *
 * `isReadable`, `isErrored`, `isDisturbed` and `finished` read what a web stream says of itself under
 * the symbols below, and a stream of Workers says nothing there. The `fetch` of the npm package
 * `undici` asks all four about the body of each answer, and failed for it: "finished() is not
 * supported for web streams by the streams implementation in use" ended every request whose answer did
 * not come in one piece, and a body that broke off half way was waited for without an end.
 */

const READABLE = Symbol.for('nodejs.stream.readable');
const ERRORED = Symbol.for('nodejs.stream.errored');
const DISTURBED = Symbol.for('nodejs.stream.disturbed');
const CLOSED = Symbol.for('nodejs.webstream.isClosedPromise');

/** What a source of bytes is given in every release of undici, as far as one uses it. */
interface Controller {
  readonly byobRequest?: ReadableStreamBYOBRequest | null;
  readonly desiredSize: number | null;
  enqueue(chunk: Uint8Array): void;
  close(): void;
  error(reason?: unknown): void;
}

interface Source {
  readonly type?: 'bytes';
  start?(controller: Controller): unknown;
  pull?(controller: Controller): unknown;
  cancel?(reason: unknown): unknown;
}

/** What a stream is ended through, which knows from that how the stream is. */
class ObservedController implements Controller {
  readonly #controller: Controller;
  readonly closed = Promise.withResolvers<undefined>();
  isDisturbed = false;
  isErrored = false;
  isReadable = true;

  constructor(controller: Controller) {
    this.#controller = controller;
  }

  get byobRequest(): ReadableStreamBYOBRequest | null {
    return this.#controller.byobRequest ?? null;
  }

  get desiredSize(): number | null {
    return this.#controller.desiredSize;
  }

  enqueue(chunk: Uint8Array): void {
    this.#controller.enqueue(chunk);
  }

  close(): void {
    // In Node.js's words, by which undici tells a stream that has been given up from a failure.
    if (!this.isReadable) throw new TypeError('Invalid state: Controller is already closed');
    this.#controller.close();
    this.end();
  }

  error(reason?: unknown): void {
    this.#controller.error(reason);
    if (!this.isReadable) return;
    this.isReadable = false;
    this.isErrored = true;
    this.closed.reject(reason);
  }

  end(): void {
    this.isReadable = false;
    this.closed.resolve(undefined);
  }
}

/** `new ReadableStream(source, strategy)`, of which `node:stream` can be asked how it is. */
export function observedStream(source: Source, strategy?: QueuingStrategy): ReadableStream {
  // Made as soon as there is a controller, which is before the constructor returns.
  let observed!: ObservedController;
  const stream = new ReadableStream(
    {
      ...(source.type !== undefined && { type: source.type }),
      start: (controller: Controller) => {
        observed = new ObservedController(controller);
        return source.start?.(observed);
      },
      pull: () => {
        observed.isDisturbed = true;
        return source.pull?.(observed);
      },
      cancel: (reason: unknown) => {
        observed.isDisturbed = true;
        observed.end();
        return source.cancel?.(reason);
      },
    } as UnderlyingSource,
    strategy,
  );
  void observed.closed.promise.catch(() => {
    // Whoever asked for the stream's end was told. It may be that nobody did.
  });
  return Object.defineProperties(stream, {
    [READABLE]: { get: () => observed.isReadable },
    [ERRORED]: { get: () => observed.isErrored },
    [DISTURBED]: { get: () => observed.isDisturbed },
    [CLOSED]: { value: observed.closed },
  });
}
