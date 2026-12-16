import { describe, expect, it } from 'vitest';

import { errorType, exceptionList, framesOf } from '../src/errors.ts';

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

    expect(
      framesOf(stack).map((frame) => [frame.function, frame.filename, frame.lineno, frame.in_app]),
    ).toStrictEqual([
      ['<anonymous>', 'node:internal/process/task_queues', 95, false],
      ['main', 'node_modules/next/dist/build/index.js', 3, false],
      ['runBuild', 'node_modules/upwind/dist/cli.js', 10, true],
    ]);
  });

  it('has nothing to say of no stack', () => {
    expect(framesOf(undefined)).toStrictEqual([]);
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

  it('does not name a class someone else named, or pass on a code that is a sentence', () => {
    class AcmeBillingError extends Error {
      override name = 'AcmeBillingError';
    }
    const error = Object.assign(new AcmeBillingError('x'), { code: 'card declined for Ada' });

    expect(errorType(error)).toBe('OtherError');
    expect(exceptionList(error, true)[0]?.code).toBeUndefined();
  });

  it('describes a thrown value that is not an error by its type alone', () => {
    expect(exceptionList('acme secret', false)).toMatchObject([
      { type: 'string', value: 'string', mechanism: { handled: false, synthetic: true } },
    ]);
  });
});
