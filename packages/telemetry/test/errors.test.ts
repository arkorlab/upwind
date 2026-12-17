import { describe, expect, it } from 'vitest';

import {
  type BundleReader,
  errorType,
  exceptionList,
  type Frame,
  framesOf,
} from '../src/errors.ts';

/** A stand-in for the running bundle: these files, with these lines, and no others. */
function bundle(files: Readonly<Record<string, string>>): BundleReader {
  return (file) => files[file]?.split('\n');
}

/** Twenty lines of a published bundle file that defines `names`. */
function published(...names: readonly string[]): string {
  return Array.from(
    { length: 20 },
    (_, index) => `function ${names[index % names.length] ?? 'f'}() {}`,
  ).join('\n');
}

const CLI = '/a/node_modules/upwind/dist/cli.js';

/** An error whose stack is exactly `lines`, below the header V8 would write for it. */
function errorWithStack(lines: readonly string[]): Error {
  const error = new Error('boom');
  Object.defineProperty(error, 'stack', {
    value: [Error.prototype.toString.call(error), ...lines].join('\n'),
  });
  return error;
}

/** What a test reads of a frame: its function, file, line and whether it is upwind's. */
function summary(frame: Frame): readonly unknown[] {
  return [frame.function, frame.filename, frame.lineno, frame.in_app];
}

describe('framesOf', () => {
  it('keeps upwind’s own bundle whole, public packages by name alone, and nothing else', () => {
    const stack = [
      'Error: boom',
      '    at runBuild (file:///home/ada/.npm/_npx/1/node_modules/upwind/dist/cli.js:10:5)',
      '    at async main (/home/ada/app/node_modules/next/dist/build/index.js:3:1)',
      '    at async run (/home/ada/app/node_modules/next/dist/build/worker.js:9:1)',
      '    at charge (/home/ada/acme-billing/app/api/stripe-webhook/route.ts:4:2)',
      '    at load (/home/ada/app/node_modules/@acme/internal-ui/index.js:1:1)',
      '    at merge (/home/ada/app/node_modules/@stayingupwind/acme-private/merge.js:1:1)',
      '    at fork (/home/ada/app/node_modules/@stayingupwind/adapter/private/acme-merger.js:2:2)',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n');

    const read = bundle({
      '/home/ada/.npm/_npx/1/node_modules/upwind/dist/cli.js': published('runBuild'),
    });

    expect(framesOf(stack, 'Error: boom', read).map((frame) => summary(frame))).toStrictEqual([
      ['<node>', 'node:internal', undefined, false],
      ['<package>', 'node_modules/@stayingupwind/adapter', undefined, false],
      ['<package>', 'node_modules/next', undefined, false],
      ['runBuild', 'node_modules/upwind/dist/cli.js', 10, true],
    ]);
    expect(JSON.stringify(framesOf(stack, 'Error: boom', read))).not.toMatch(/acme|stripe|\/home/u);
  });

  it('names a function by itself, not by the receiver or alias it was called through', () => {
    const stack = [
      'Error: x',
      `    at AcmeBilling.render [as acmeHook] (${CLI}:1:1)`,
      `    at new AcmeService (${CLI}:2:2)`,
    ].join('\n');
    const read = bundle({ [CLI]: published('render', 'new') });

    expect(framesOf(stack, 'Error: x', read).map((frame) => frame.function)).toStrictEqual([
      'new',
      'render',
    ]);
  });

  it('believes a frame of upwind’s own only where the running bundle bears it out', () => {
    const stack = [
      'Error: x',
      // Codex's forgery: a file the bundle does not have.
      '    at acmeBillingSecret (/p/node_modules/upwind/dist/acme-private-release.js:7:9)',
      // A file it has, with a function it does not, and a line and a column it does not.
      `    at acmeBillingSecret (${CLI}:3:1)`,
      `    at runBuild (${CLI}:4000:1)`,
      `    at runBuild (${CLI}:5:4000)`,
      `    at runBuild (${CLI}:6:2)`,
    ].join('\n');
    const read = bundle({ [CLI]: published('runBuild') });

    expect(framesOf(stack, 'Error: x', read).map((frame) => summary(frame))).toStrictEqual([
      ['runBuild', 'node_modules/upwind/dist/cli.js', 6, true],
      ['<anonymous>', 'node_modules/upwind/dist/cli.js', 3, true],
    ]);
    // Read from this process's own files, where no such bundle is: nothing at all.
    expect(framesOf(stack, 'Error: x')).toStrictEqual([]);
  });

  it('names a module of Node.js by its public name alone, and any other as internal', () => {
    const stack = [
      'Error: x',
      '    at open (node:fs:10:3)',
      '    at read (node:fs:12:3)',
      '    at acmeSecret (node:internal/acme-private:1:1)',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n');

    expect(framesOf(stack, 'Error: x').map((frame) => summary(frame))).toStrictEqual([
      ['<node>', 'node:internal', undefined, false],
      ['<node>', 'node:fs', undefined, false],
    ]);
  });

  it('reads no frame out of a message, however much it looks like one', () => {
    const error = new Error(
      'first line\n    at secretToken (/tmp/node_modules/next/dist/private-secret.js:1:2)',
    );
    const frames = exceptionList(error, true)[0]?.stacktrace.frames ?? [];

    expect(JSON.stringify(frames)).not.toMatch(/secretToken|private-secret/u);
  });

  it('gives no frames for a stack that is not a string, or that does not begin as V8 begins one', () => {
    expect(framesOf(undefined, 'Error: x')).toStrictEqual([]);
    expect(framesOf([{ getFileName: () => 'x' }], 'Error: x')).toStrictEqual([]);
    expect(
      framesOf('Custom formatter\n    at f (/a/node_modules/next/x.js:1:1)', 'Error: x'),
    ).toStrictEqual([]);
  });
});

describe('exceptionList', () => {
  it('never carries a message, only the kind and a code', () => {
    const cause = Object.assign(new Error('open /home/ada/acme failed'), { code: 'ENOENT' });
    const error = new TypeError('the project `acme-billing` on shop.acme.com failed', { cause });
    const list = exceptionList(error, true);

    expect(list.map((entry) => [entry.type, entry.value, entry.code])).toStrictEqual([
      ['TypeError', 'TypeError', undefined],
      ['Error', 'Error (ENOENT)', 'ENOENT'],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/acme|ada|shop/u);
  });

  it('keeps the public frames below a header it can trust', () => {
    const error = errorWithStack(['    at runStart (/x/node_modules/upwind/dist/command.js:3:4)']);
    const read = bundle({ '/x/node_modules/upwind/dist/command.js': published('runStart') });

    expect(exceptionList(error, true, read)[0]?.stacktrace.frames).toMatchObject([
      { function: 'runStart', filename: 'node_modules/upwind/dist/command.js', in_app: true },
    ]);
  });

  it('gives no frames while the project formats stacks itself', () => {
    const error = errorWithStack(['    at runStart (/x/node_modules/upwind/dist/command.js:3:4)']);
    const saved = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
    Object.defineProperty(Error, 'prepareStackTrace', {
      configurable: true,
      writable: true,
      value: (_error: Error, frames: unknown) => frames,
    });
    const read = bundle({ '/x/node_modules/upwind/dist/command.js': published('runStart') });
    try {
      expect(exceptionList(error, true, read)[0]?.stacktrace.frames).toStrictEqual([]);
    } finally {
      if (saved === undefined) {
        Reflect.deleteProperty(Error, 'prepareStackTrace');
      } else {
        Object.defineProperty(Error, 'prepareStackTrace', saved);
      }
    }
  });

  it('survives a stack a formatter made an array of, and a stack getter that throws', () => {
    const structured = new Error('x');
    Object.defineProperty(structured, 'stack', { value: [{}, {}] });
    const throwing = new Error('x');
    Object.defineProperty(throwing, 'stack', {
      get: () => {
        throw new Error('no stack for you');
      },
    });

    expect(exceptionList(structured, true)[0]?.stacktrace.frames).toStrictEqual([]);
    expect(exceptionList(throwing, true)[0]?.stacktrace.frames).toStrictEqual([]);
  });

  it('does not name a class or a code someone else named', () => {
    class AcmeBillingError extends Error {
      override name = 'AcmeBillingError';
    }
    const sentence = Object.assign(new AcmeBillingError('x'), { code: 'card declined for Ada' });
    const named = Object.assign(new Error('x'), { code: 'ACME_PRIVATE_BILLING' });

    expect(errorType(sentence)).toBe('OtherError');
    expect(exceptionList(sentence, true)[0]?.code).toBe('other');
    expect(exceptionList(named, true)[0]).toMatchObject({ code: 'other', value: 'Error (other)' });
    expect(JSON.stringify(exceptionList(named, true))).not.toContain('ACME');
  });

  it('reports the codes Node.js and its resolver define', () => {
    for (const code of ['ENOENT', 'EACCES', 'ENOTFOUND', 'ERR_MODULE_NOT_FOUND']) {
      const error = Object.assign(new Error('x'), { code });

      expect(exceptionList(error, true)[0]?.code).toBe(code);
    }
  });

  it('describes a thrown value that is not an error by its type alone', () => {
    expect(exceptionList('acme secret', false)).toMatchObject([
      { type: 'string', value: 'string', mechanism: { handled: false, synthetic: true } },
    ]);
  });
});
