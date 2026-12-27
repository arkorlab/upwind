import nodeStream from 'node:stream';

import { describe, expect, it } from 'vitest';

import { observedStream } from '../../src/observed-streams.ts';

/** What `node:stream` tells of a stream made as undici's `fetch` makes its bodies, on workerd. */

/** As far as `node:stream` is asked about web streams, which its types leave out. */
interface AskedOfWebStreams {
  finished(stream: ReadableStream, ended: (error?: unknown) => void): void;
  isDisturbed(stream: ReadableStream): boolean;
  isErrored(stream: ReadableStream): boolean;
  isReadable(stream: ReadableStream): boolean | null;
}

const asked = nodeStream as unknown as AskedOfWebStreams;

type Source = Parameters<typeof observedStream>[0];
type Controller = Parameters<NonNullable<Source['start']>>[0];

/** A stream of bytes, with what it is filled and ended through. */
function streamed(type?: 'bytes'): { stream: ReadableStream; controller: Controller } {
  let controller: Controller | undefined;
  const stream = observedStream(
    {
      ...(type !== undefined && { type }),
      start: (given) => {
        controller = given;
      },
    },
    { highWaterMark: 0 },
  );
  if (controller === undefined) throw new Error('not started');
  return { stream, controller };
}

/** What `finished` hands its callback, which it does once the stream has ended. */
async function endOf(stream: ReadableStream): Promise<unknown> {
  return new Promise((resolve) => {
    asked.finished(stream, resolve);
  });
}

function stateOf(stream: ReadableStream): Record<string, boolean | null> {
  return {
    readable: asked.isReadable(stream),
    errored: asked.isErrored(stream),
    disturbed: asked.isDisturbed(stream),
  };
}

describe.each(['bytes', undefined] as const)('a stream of the type %s', (type) => {
  it('is what it was made of', async () => {
    const { stream, controller } = streamed(type);
    const reading = new Response(stream).text();
    controller.enqueue(new TextEncoder().encode('whole'));
    controller.close();

    await expect(reading).resolves.toBe('whole');
  });

  it('is readable until it is closed, and disturbed once it is read', async () => {
    const { stream, controller } = streamed(type);
    const ended = endOf(stream);

    expect(stateOf(stream)).toStrictEqual({ readable: true, errored: false, disturbed: false });

    const reading = stream.getReader().read();
    controller.enqueue(new Uint8Array([1]));
    await reading;

    expect(stateOf(stream)).toStrictEqual({ readable: true, errored: false, disturbed: true });

    controller.close();

    await expect(ended).resolves.toBeUndefined();
    expect(stateOf(stream)).toStrictEqual({ readable: false, errored: false, disturbed: true });
  });

  it('says what it failed with', async () => {
    const { stream, controller } = streamed(type);
    const ended = endOf(stream);
    const failure = new Error('broken off');
    controller.error(failure);

    await expect(ended).resolves.toBe(failure);
    await expect(stream.getReader().read()).rejects.toBe(failure);
    expect(stateOf(stream)).toStrictEqual({ readable: false, errored: true, disturbed: false });
  });

  it("is closed once it is given up, and refuses to be closed again in Node.js's words", async () => {
    const { stream, controller } = streamed(type);
    const ended = endOf(stream);
    await stream.cancel();

    await expect(ended).resolves.toBeUndefined();
    expect(stateOf(stream)).toStrictEqual({ readable: false, errored: false, disturbed: true });
    expect(() => {
      controller.close();
    }).toThrow('Controller is already closed');
  });
});
