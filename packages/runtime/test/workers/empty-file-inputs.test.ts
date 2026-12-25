import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A form as a browser sends it, read by `formData()` in a Function: workerd's own, with the
 * runtime's correction for a file input left empty, which Node.js reads as an empty `File`.
 */

const BOUNDARY = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
const BINARY = 'application/octet-stream';
/** A file that holds what a part's headers do, and what comes close to a delimiter. */
const LOOKALIKE = `filename=""\r\n\r\n\r\n--${BOUNDARY.slice(0, -1)}\r\nfilename=""\r\n\r\n`;
const FORM = [
  ['name="title"', ''],
  [`name="cover"; filename=""\r\nContent-Type: ${BINARY}`, ''],
  ['name="notes"; filename="notes.txt"\r\nContent-Type: text/plain', LOOKALIKE],
  [`name="cover"; filename=""\r\nContent-Type: ${BINARY}`, ''],
  ['name="last"', 'filename=""'],
] as const;
/** What Node.js's `formData()` makes of it. */
const READ = [
  ['title', ''],
  ['cover', { name: '', type: BINARY, text: '' }],
  ['notes', { name: 'notes.txt', type: 'text/plain', text: LOOKALIKE }],
  ['cover', { name: '', type: BINARY, text: '' }],
  ['last', 'filename=""'],
];

/** workerd's own, before the runtime puts its correction in front of it. */
const native = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Request.prototype), 'formData')
  ?.value as (this: Body) => Promise<FormData>;

function multipart(
  parts: readonly (readonly [headers: string, content: string])[],
): Uint8Array<ArrayBuffer> {
  const body = parts
    .map(
      ([headers, content]) =>
        `--${BOUNDARY}\r\nContent-Disposition: form-data; ${headers}\r\n\r\n${content}\r\n`,
    )
    .join('');
  return new TextEncoder().encode(`${body}--${BOUNDARY}--\r\n`);
}

/** `bytes` as a stream only JavaScript makes, `size` of them at a time. */
function inChunks(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
      if (at >= bytes.length) {
        controller.close();
      }
    },
  });
}

function sent(body: BodyInit, contentType = `multipart/form-data; boundary=${BOUNDARY}`): Request {
  return new Request('https://app.test/upload', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body,
  });
}

/** Every entry of a form, in its order, a file as what an application asks it for. */
async function entriesOf(form: FormData): Promise<unknown[]> {
  return Promise.all(
    [...form].map(async ([field, value]) => {
      return [
        field,
        typeof value === 'string'
          ? value
          : { name: value.name, type: value.type, text: await value.text() },
      ];
    }),
  );
}

describe('a file input left empty', () => {
  beforeAll(async () => {
    // What the Function's entry evaluates ahead of the application.
    vi.stubGlobal('__ARKOR_WORKFLOW_SDK__', false);
    await import('../../src/environment.ts');
  });

  it('is an empty file, and every other part what the form holds', async () => {
    const request = sent(multipart(FORM));

    await expect(entriesOf(await request.formData())).resolves.toStrictEqual(READ);
  });

  it.each([1, 7, 64, 1000])('is one wherever the body is cut, %i bytes at a time', async (size) => {
    const request = sent(inChunks(multipart(FORM), size));

    await expect(entriesOf(await request.formData())).resolves.toStrictEqual(READ);
  });

  it('is one in an answer an application reads', async () => {
    const answer = new Response(multipart(FORM), {
      headers: { 'content-type': `Multipart/Form-Data; charset=utf-8; boundary="${BOUNDARY}"` },
    });

    await expect(entriesOf(await answer.formData())).resolves.toStrictEqual(READ);
  });

  it('keeps what a file without a name holds', async () => {
    const request = sent(
      multipart([[`name="file"; filename=""\r\nContent-Type: ${BINARY}`, 'held']]),
    );

    await expect(entriesOf(await request.formData())).resolves.toStrictEqual([
      ['file', { name: '', type: BINARY, text: 'held' }],
    ]);
  });

  /** As a client other than a browser may write one, and workerd reads it. */
  it.each([1, 7, 1000])('is one in a form of bare newlines, %i bytes at a time', async (size) => {
    const notes = 'filename=""\r\n\r\nfilename=""';
    const lines = [
      `--${BOUNDARY}`,
      'Content-Disposition: form-data; name="notes"',
      '',
      notes,
      `--${BOUNDARY}`,
      'Content-Disposition: form-data; name="cover"; filename=""',
      `Content-Type: ${BINARY}`,
      '',
      '',
      `--${BOUNDARY}--`,
      '',
    ];
    const form = new TextEncoder().encode(lines.join('\n'));
    const request = sent(inChunks(form, size));

    await expect(entriesOf(await request.formData())).resolves.toStrictEqual([
      ['notes', notes],
      ['cover', { name: '', type: BINARY, text: '' }],
    ]);
  });

  /** A boundary is one no part holds, and workerd takes a line that begins with it for the next. */
  it('is refused by workerd as ever in a form whose own boundary a part holds', async () => {
    const body = multipart([
      [`name="cover"; filename=""\r\nContent-Type: ${BINARY}`, ''],
      ['name="notes"; filename="notes.txt"', `before\r\n--${BOUNDARY}0\r\nafter`],
    ]);

    await expect(native.call(sent(body))).rejects.toThrow(TypeError);
    await expect(sent(body).formData()).rejects.toThrow(TypeError);
  });

  it('leaves a form without files to workerd', async () => {
    const request = sent('title=&last=1', 'application/x-www-form-urlencoded');

    await expect(entriesOf(await request.formData())).resolves.toStrictEqual([
      ['title', ''],
      ['last', '1'],
    ]);
  });

  it('fails as the body does, and as a body already read', async () => {
    const tooLarge = Object.assign(new Error('Body exceeded 1 MB limit'), { statusCode: 413 });
    const failing = sent(
      new ReadableStream({
        pull(controller) {
          controller.error(tooLarge);
        },
      }),
    );

    await expect(failing.formData()).rejects.toBe(tooLarge);

    const request = sent(multipart(FORM));
    const reading = request.formData();

    expect(request.bodyUsed).toBe(true);
    await expect(request.formData()).rejects.toThrow('Body has already been used');

    await reading;
  });

  it('is refused where workerd refuses the form', async () => {
    await expect(sent(`--${BOUNDARY}`).formData()).rejects.toThrow(TypeError);
    await expect(sent('no form').formData()).rejects.toThrow('No initial boundary string');
  });
});
