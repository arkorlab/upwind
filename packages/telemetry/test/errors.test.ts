import { describe, expect, it } from 'vitest';

import { errorType, exceptionList, type Frame, framesOf } from '../src/errors.ts';

/** An error whose stack is exactly `lines`, below the header V8 would write for it. */
function errorWithStack(message: string, lines: readonly string[]): Error {
  const error = new Error(message);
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
  it('keeps the frames of public code and leaves out every other', () => {
    const stack = [
      'Error: boom',
      '    at runBuild (file:///home/ada/.npm/_npx/1/node_modules/upwind/dist/cli.js:10:5)',
      '    at async main (/home/ada/app/node_modules/next/dist/build/index.js:3:1)',
      '    at charge (/home/ada/acme-billing/app/api/stripe-webhook/route.ts:4:2)',
      '    at load (/home/ada/app/node_modules/@acme/internal-ui/index.js:1:1)',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n');

    expect(framesOf(stack, 'Error: boom').map((frame) => summary(frame))).toStrictEqual([
      ['<anonymous>', 'node:internal/process/task_queues', 95, false],
      ['main', 'node_modules/next/dist/build/index.js', 3, false],
      ['runBuild', 'node_modules/upwind/dist/cli.js', 10, true],
    ]);
  });

  it('names a function by itself, not by the receiver or alias it was called through', () => {
    const stack = [
      'Error: x',
      '    at AcmeBilling.render [as acmeHook] (/a/node_modules/react/index.js:1:1)',
      '    at new AcmeService (/a/node_modules/next/dist/x.js:2:2)',
    ].join('\n');

    expect(framesOf(stack, 'Error: x').map((frame) => frame.function)).toStrictEqual([
      'new',
      'render',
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
    const error = errorWithStack('boom', [
      '    at runStart (/x/node_modules/upwind/dist/command.js:3:4)',
    ]);

    expect(exceptionList(error, true)[0]?.stacktrace.frames).toMatchObject([
      { function: 'runStart', filename: 'node_modules/upwind/dist/command.js', in_app: true },
    ]);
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
