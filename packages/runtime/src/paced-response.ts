import { AsyncResource } from 'node:async_hooks';
import { ServerResponse } from 'node:http';
import { isUint8Array } from 'node:util/types';

import { type HeldEnd, withHeldEnd } from './held-end.ts';

/**
 * How much of an answer may wait for its reader before its writer is asked to wait too: as much as
 * Node.js lets wait. The first byte keeps it from being more: workerd sends nothing until the
 * writer lets go of the thread, so that of a page written in one go leaves once the last is
 * written, or once the writer is made to wait. Of a page of 600 KB it left in half the time.
 */
const AHEAD_BYTES = 65_536;

/**
 * The most a read of the body is given. workerd hands a reader in JavaScript 4 KB of a byte stream
 * at a time where the stream names no size, and the rest of a page whose shell has gone out has
 * such a reader (`concatShell`, in `serve.ts`): a chunk of 64 KB took it sixteen turns. Not all of
 * what may wait, since every read is given a buffer of this size, the first byte's too.
 */
const READ_BYTES = 16_384;

/** What a writer asks to be called with once a write has gone out, or no longer can. */
type Written = (error?: Error | null) => void;

/**
 * The response a handler writes its answer to, which asks it to wait where its reader is behind.
 *
 * workerd's own takes all it is given: `write` answers true for as long as the answer is open, and
 * what nobody has read yet is kept in the isolate. A handler that sends a file as fast as storage
 * reads it had all of the file in memory for a client on a slow line. Node.js's `write` answers
 * false once the reader is behind and `drain` follows once it has caught up, and `pipe`,
 * `pipeline` and Next.js's own `pipeToNodeResponse` go by nothing else.
 *
 * So what `write` is given goes to a stream of this response's own, which its reader asks for more,
 * and workerd's stays empty. That is one queue in place of another: to read workerd's and count
 * what has gone would be a second, and one more turn for every chunk. An answer that is whole when
 * it is handed over, as `res.end(html)` makes it, keeps workerd's: nobody is left to ask to wait.
 */
export class PacedResponse extends ServerResponse {
  static {
    // `pipe` and `Writable.toWeb` read it before they write. Defined here because Node.js's types
    // have it as a property, which an accessor may not override.
    Object.defineProperty(PacedResponse.prototype, 'writableNeedDrain', {
      configurable: true,
      get(this: PacedResponse): boolean {
        return this.#resume !== undefined && this.#isOpen();
      },
    });
  }

  /** Who has the body: this response from the first write on, workerd where nothing is to pace. */
  #body: 'unwritten' | 'own' | 'workerd' = 'unwritten';
  /** What was written before the answer was handed over, in order. */
  readonly #early: Uint8Array<ArrayBuffer>[] = [];
  #earlyBytes = 0;
  #controller: ReadableByteStreamController | undefined;
  /** What is left of the length the answer states, if it states one. */
  #left = Infinity;
  /** Whether the reader has asked for more since it was last sent anything. */
  #wanted = false;
  /** What the answer was given up for, if it was before its end. */
  #broken: Error | undefined;
  /** Tells the writer that was asked to wait that it may go on. */
  #resume: (() => void) | undefined;
  /** The callbacks of its writes, which wait with it. */
  readonly #written: Written[] = [];
  /** The end of the body, from when it is handed over until its reader leaves. */
  #end: HeldEnd | undefined;
  /** Whether the body is to end once its reader has come to its end. */
  #ending = false;

  /** Whether more may be written: the answer was neither ended nor given up. */
  #isOpen(): boolean {
    return !this.writableEnded && this.#broken === undefined;
  }

  /** Whether what is written now is this response's to send, rather than workerd's. */
  #takes(): boolean {
    // A handler that asks for its length to be checked is left to workerd, which checks it.
    if (this.#body === 'unwritten' && this.#isOpen() && !this.strictContentLength) {
      // The headers alone: the answer is handed over on them, and its body is not workerd's.
      this.flushHeaders();
      this.#body = 'own';
    }
    return this.#body === 'own' && this.#isOpen();
  }

  /** Adds `chunk` to the body, and says whether there is room for more, or a reader waiting. */
  #add(chunk: string | Uint8Array, coding: BufferEncoding): boolean {
    // Copied: a writer may use its buffer again, and the stream takes over the one it is given.
    const bytes = new Uint8Array(typeof chunk === 'string' ? Buffer.from(chunk, coding) : chunk);
    const controller = this.#controller;
    if (controller === undefined) {
      this.#early.push(bytes);
      this.#earlyBytes += bytes.byteLength;
      return this.#earlyBytes < AHEAD_BYTES;
    }
    this.#send(controller, bytes);
    return this.#isWanted() || (controller.desiredSize ?? 0) > 0;
  }

  /** Read through a call: `pull` sets it while bytes are added, which the compiler cannot see. */
  #isWanted(): boolean {
    return this.#wanted;
  }

  /** Sends `bytes`, up to the length the answer states, as workerd does. */
  #send(controller: ReadableByteStreamController, bytes: Uint8Array<ArrayBuffer>): void {
    const sent = bytes.byteLength > this.#left ? bytes.subarray(0, this.#left) : bytes;
    this.#left -= sent.byteLength;
    if (sent.byteLength > 0) {
      // Not for a chunk that sends nothing: a reader still waiting has asked, and asks no more.
      this.#wanted = false;
      controller.enqueue(sent);
    }
  }

  /**
   * Ends the body, once what its end waits for has settled. That is called when the reader has come
   * to the end, or may have: with less than the mark unread, `pull` does not tell the two apart. A
   * reader that is further back asks again (`pull`), and one that is not might never.
   */
  #close(controller: ReadableByteStreamController): void {
    const landed = this.#end?.landed;
    this.#ending = landed !== undefined && !this.#isWanted();
    if (landed === undefined) {
      controller.close();
    } else if (!this.#ending) {
      void this.#closeAfter(landed, controller).catch((error: unknown) => {
        controller.error(error);
      });
    }
  }

  async #closeAfter(
    landed: () => Promise<void>,
    controller: ReadableByteStreamController,
  ): Promise<void> {
    await landed();
    // Not of a body whose reader left while its end waited: that one is closed.
    if (this.#end !== undefined) {
      controller.close();
    }
  }

  /** Lets a writer that was asked to wait go on, in a turn of its own. */
  #goOn(): void {
    const resume = this.#resume;
    if (resume !== undefined) {
      this.#resume = undefined;
      queueMicrotask(resume);
    }
  }

  /** Has workerd call the callbacks of writes that have gone out: with an error, once destroyed. */
  #tellWritten(): void {
    for (const written of this.#written.splice(0)) {
      super.write('', 'utf8', written);
    }
  }

  override write(
    chunk: unknown,
    encoding?: BufferEncoding | Written | null,
    callback?: Written,
  ): boolean {
    const coding = typeof encoding === 'string' ? encoding : 'utf8';
    const written = typeof encoding === 'function' ? encoding : callback;
    // Whatever else it is given is workerd's to refuse.
    if ((typeof chunk !== 'string' && !isUint8Array(chunk)) || !this.#takes()) {
      return super.write(chunk, coding, written);
    }
    const room = this.#add(chunk, coding);
    if (written !== undefined) {
      this.#written.push(written);
    }
    if (room) {
      this.#tellWritten();
      return true;
    }
    // In the writer's own context, as in Node.js: what `drain` goes on with is its request's work.
    this.#resume ??= AsyncResource.bind(() => {
      this.#tellWritten();
      if (this.#resume === undefined && this.#isOpen()) {
        this.emit('drain');
      }
    });
    return false;
  }

  override end(
    chunk?: unknown,
    encoding?: BufferEncoding | (() => void) | null,
    callback?: () => void,
  ): this {
    const coding = typeof encoding === 'string' ? encoding : 'utf8';
    const finished = [chunk, encoding, callback].find((given) => typeof given === 'function') as
      | (() => void)
      | undefined;
    let rest = typeof chunk === 'function' ? undefined : chunk;
    if (!this.#isOpen()) {
      return super.end(rest, coding, finished);
    }
    if (this.#body === 'own' && (typeof rest === 'string' || isUint8Array(rest))) {
      this.#add(rest, coding);
      rest = undefined;
    }
    // Nothing waits past the end.
    this.#tellWritten();
    super.end(rest, coding, finished);
    if (this.#controller !== undefined) {
      this.#close(this.#controller);
    }
    return this;
  }

  override destroy(error?: Error): this {
    // An answer that was ended goes out whole, as workerd has it. One that was not is broken off
    // before `error` is emitted: a listener that ends the answer must not make it look whole.
    if (this.#isOpen()) {
      this.#broken = error ?? prematureClose();
      this.#controller?.error(this.#broken);
    }
    super.destroy(error);
    this.#tellWritten();
    return this;
  }

  /**
   * The body `answer`, the `Response` workerd made of this one, is to go out with, or `undefined`
   * where that is the one it has: it is whole, or it has none (`HEAD`, 204, 304).
   */
  handOver(answer: Response): ReadableStream<Uint8Array> | undefined {
    const asItIs = this.#body === 'unwritten' && (this.writableEnded || this.strictContentLength);
    if (asItIs || answer.body === null) {
      this.#body = 'workerd';
      this.#early.length = 0;
      this.#goOn();
      return undefined;
    }
    this.#body = 'own';
    const length = answer.headers.get('content-length');
    if (length !== null) {
      this.#left = Math.max(0, Number.parseInt(length, 10));
    }
    const isOpen = (): boolean => this.#isOpen();
    this.#end = {
      get open() {
        return isOpen();
      },
      landed: undefined,
    };
    const body = new ReadableStream(
      {
        type: 'bytes',
        autoAllocateChunkSize: READ_BYTES,
        start: (controller) => {
          for (const bytes of this.#early.splice(0)) {
            this.#send(controller, bytes);
          }
          if (this.#broken !== undefined) {
            controller.error(this.#broken);
          } else if (this.writableEnded) {
            controller.close();
          }
          // Last, for `pull`: workerd pulls while these are added, before anyone reads.
          this.#controller = controller;
        },
        // Whoever reads the body waits for more, room or none: one that asked for a least amount
        // (`min`), or one half of a body in two (`tee`) with the other left unread. The writer
        // goes on for it, or neither ever would.
        pull: () => {
          const controller = this.#controller;
          if (controller === undefined) {
            return;
          }
          this.#wanted = true;
          this.#goOn();
          if (this.#ending) {
            this.#close(controller);
          }
        },
        cancel: (reason) => {
          this.#end = undefined;
          this.destroy(reason as Error | undefined);
        },
      },
      { highWaterMark: AHEAD_BYTES },
    );
    return withHeldEnd(body, this.#end);
  }
}

/** What workerd breaks off the body of an answer with that was given up for no stated reason. */
function prematureClose(): Error {
  return Object.assign(new Error('Premature close'), { code: 'ERR_STREAM_PREMATURE_CLOSE' });
}
