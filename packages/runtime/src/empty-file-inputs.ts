/**
 * A form's file input left empty, read as the empty `File` it is.
 *
 * A browser sends one as a part with `filename=""`, and `formData()` makes a `File` of every part
 * that names a file, as Node.js's does. workerd's reads an empty name as none, and hands the part
 * over as the empty string of a text field: an application that asks the value for its `size`, or
 * checks it with `instanceof File`, met one it has no case for.
 *
 * So the name is filled in as the body streams into workerd's own parser, which still reads the
 * form, and is taken off the file it makes. Only the headers of a part are looked at, never what
 * the part holds, and no more of the body is held than one read of it leaves unfinished.
 */

/** The room one read of a body is given: workerd's own hands over 4 KiB at a time. */
const READ_BYTES = 65_536;
/** More than the headers of a form's part take. Past it they go on as they are. */
const PART_HEADERS_BYTES = 16_384;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const EMPTY_FILE_NAME = 'filename=""';
const FORM_TYPE = /^multipart\/form-data\s*;/iu;
const FORM_BOUNDARY = /;\s*boundary=(?:"([^"]+)"|([^\s";]+))/iu;

/** The boundary of the form a body is sent as; `undefined` for a body that is no such form. */
function boundaryOf(contentType: string): string | undefined {
  if (!FORM_TYPE.test(contentType)) {
    return undefined;
  }
  const [, quoted, plain] = FORM_BOUNDARY.exec(contentType) ?? [];
  return quoted ?? plain;
}

/**
 * Where a part's headers end in `bytes`: at the first empty line, whichever way its lines end, as
 * workerd reads them. It goes from line to line and stops there: what the part holds is not looked
 * through, nor the parts after it, which a search for either ending by itself would do for each part
 * of a form that has thousands.
 */
function headersEnd(bytes: Buffer, from: number): number | undefined {
  for (let at = bytes.indexOf(LINE_FEED, from); at !== -1; at = bytes.indexOf(LINE_FEED, at)) {
    at += 1;
    const end = bytes[at] === CARRIAGE_RETURN ? at + 1 : at;
    if (bytes[end] === LINE_FEED) return end + 1;
  }
  return undefined;
}

/** Puts `name` where a form names a file with nothing, as the form's bytes pass. */
class FileNames {
  readonly #delimiter: Buffer;
  /** What is not passed on yet. A form's first delimiter begins no line, as the others do. */
  #held = Buffer.from('\n');
  #inHeaders = false;
  readonly name = crypto.randomUUID();
  /** Whether the form had such a file. */
  given = false;

  constructor(boundary: string) {
    this.#delimiter = Buffer.from(`\n--${boundary}`);
  }

  /** Where the headers, or the part's content with the delimiter after it, end in `bytes`. */
  #end(bytes: Buffer, from: number): number | undefined {
    if (!this.#inHeaders) {
      const delimiter = bytes.indexOf(this.#delimiter, from);
      return delimiter === -1 ? undefined : delimiter + this.#delimiter.length;
    }
    const isMore = bytes.length - from < PART_HEADERS_BYTES;
    return headersEnd(bytes, from) ?? (isMore ? undefined : bytes.length);
  }

  /** What can go on now that `chunk` is in: all but what the next one may finish. */
  take(chunk: Uint8Array): readonly Uint8Array[] {
    const bytes = Buffer.concat([this.#held, chunk]);
    const pieces: Uint8Array[] = [];
    let passed = 0;
    let at = 0;
    for (let end = this.#end(bytes, at); end !== undefined; end = this.#end(bytes, at)) {
      const empty = this.#inHeaders ? bytes.subarray(at, end).indexOf(EMPTY_FILE_NAME) : -1;
      if (empty !== -1) {
        this.given = true;
        pieces.push(bytes.subarray(passed, at + empty), Buffer.from(`filename="${this.name}"`));
        passed = at + empty + EMPTY_FILE_NAME.length;
      }
      at = end;
      this.#inHeaders = !this.#inHeaders;
    }
    const held = this.#inHeaders ? at : Math.max(at, bytes.length - this.#delimiter.length + 1);
    if (held > passed) {
      pieces.push(bytes.subarray(passed, held));
    }
    this.#held = Buffer.from(bytes.subarray(held));
    return pieces;
  }

  /** What is left once the body has ended. */
  rest(): Uint8Array {
    return this.#held;
  }
}

interface BodyReads {
  readonly read: () => Promise<ReadableStreamReadResult<Uint8Array>>;
  readonly cancel: (reason: unknown) => Promise<void>;
}

/** The reads of `body`: with `READ_BYTES` of room, or as it comes where only JavaScript makes it. */
function readsOf(body: ReadableStream<Uint8Array>): BodyReads {
  try {
    const bytes = body.getReader({ mode: 'byob' });
    return {
      read: () => bytes.read(new Uint8Array(READ_BYTES)),
      cancel: (reason) => bytes.cancel(reason),
    };
  } catch {
    const reader = body.getReader();
    return { read: () => reader.read(), cancel: (reason) => reader.cancel(reason) };
  }
}

/** `body` as `names` passes it on, read no further ahead than it is asked for. */
function withNames(body: ReadableStream<Uint8Array>, names: FileNames): ReadableStream<Uint8Array> {
  const { read, cancel } = readsOf(body);
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let pieces: readonly Uint8Array[] = [];
        // What was read may all wait for the next read, and a stream given nothing asks for no more.
        while (pieces.length === 0) {
          const { done, value } = await read();
          if (done) {
            controller.enqueue(names.rest());
            controller.close();
            return;
          }
          pieces = names.take(value);
        }
        for (const piece of pieces) {
          controller.enqueue(piece);
        }
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
}

/** The form without the names `FileNames` gave: its files that had none, under the empty name. */
function withoutNames(form: FormData, { name }: FileNames): FormData {
  const read = new FormData();
  for (const [field, value] of form) {
    read.append(
      field,
      value instanceof File && value.name === name
        ? new File([value], '', { type: value.type })
        : value,
    );
  }
  return read;
}

/** Correct the `formData()` of every request and response, before the application is evaluated. */
export function installEmptyFileInputs(): void {
  // Both inherit it from one prototype in workerd, which has no name to reach it by.
  const prototype = Object.getPrototypeOf(Request.prototype) as Body;
  const native = Object.getOwnPropertyDescriptor(prototype, 'formData');
  if (typeof native?.value !== 'function') {
    return;
  }
  const parse = native.value as (this: Body) => Promise<FormData>;
  async function formData(this: Request | Response): Promise<FormData> {
    const contentType = this.headers.get('content-type') ?? '';
    const boundary = boundaryOf(contentType);
    if (boundary === undefined || this.body === null || this.bodyUsed || this.body.locked) {
      return parse.call(this);
    }
    const names = new FileNames(boundary);
    const form = await parse.call(
      new Response(withNames(this.body, names), { headers: { 'content-type': contentType } }),
    );
    return names.given ? withoutNames(form, names) : form;
  }
  Object.defineProperty(prototype, 'formData', { ...native, value: formData });
}
