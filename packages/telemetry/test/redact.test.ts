import { describe, expect, it } from 'vitest';

import { exceptionList, framesOf, redactMessage } from '../src/redact.ts';

describe('redactMessage', () => {
  it('replaces absolute paths, keeping what is in node_modules', () => {
    expect(
      redactMessage(
        "ENOENT: no such file or directory, open '/home/ada/projects/acme/.arkor/bundle.json'",
      ),
    ).toBe("ENOENT: no such file or directory, open '<path>'");
    expect(redactMessage('failed in /srv/app/node_modules/next/dist/server/next.js')).toBe(
      'failed in node_modules/next/dist/server/next.js',
    );
    expect(redactMessage(String.raw`at C:\Users\ada\app\page.tsx`)).toBe('at <path>');
    expect(redactMessage('wrote ~/secret-project/out')).toBe('wrote <path>');
  });

  it('keeps the paths every project has, and scoped package names', () => {
    expect(redactMessage('.arkor/bundle.json is not in <dir>')).toBe(
      '.arkor/bundle.json is not in <dir>',
    );
    expect(redactMessage('@stayingupwind/adapter is not installed')).toBe(
      '@stayingupwind/adapter is not installed',
    );
  });

  it('replaces URLs, addresses, IDs and anything shaped like a credential', () => {
    expect(redactMessage('reached https://acme.example.com/api?token=1 and failed')).toBe(
      'reached <url> and failed',
    );
    expect(redactMessage('ask ada@example.com')).toBe('ask <email>');
    expect(redactMessage('account 0123456789abcdef0123456789abcdef is not yours')).toBe(
      'account <id> is not yours',
    );
    expect(redactMessage('token abcDEF1234567890ghiJKL0987 was refused')).toBe(
      'token <secret> was refused',
    );
  });

  it('keeps ordinary words, and cuts what is too long', () => {
    expect(redactMessage('a port has to be a whole number from 0 to 65535, and `x` is not')).toBe(
      'a port has to be a whole number from 0 to 65535, and `x` is not',
    );
    expect(redactMessage('word '.repeat(200)).length).toBeLessThanOrEqual(501);
  });
});

describe('framesOf', () => {
  it('reads V8 frames, keeps published packages and hides everything else', () => {
    const stack = [
      'Error: boom',
      '    at runBuild (file:///home/ada/.npm/_npx/1/node_modules/upwind/dist/cli.js:10:5)',
      '    at async main (/home/ada/app/node_modules/next/dist/build/index.js:3:1)',
      '    at /home/ada/app/next.config.ts:4:2',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n');
    const frames = framesOf(stack);

    expect(
      frames.map((frame) => [frame.function, frame.filename, frame.lineno, frame.in_app]),
    ).toStrictEqual([
      ['<anonymous>', 'node:internal/process/task_queues', 95, false],
      ['<anonymous>', '<path>/next.config.ts', 4, false],
      ['main', 'node_modules/next/dist/build/index.js', 3, false],
      ['runBuild', 'node_modules/upwind/dist/cli.js', 10, true],
    ]);
  });

  it('has nothing to say of no stack', () => {
    expect(framesOf(undefined)).toStrictEqual([]);
  });
});

describe('exceptionList', () => {
  it('lists an error and its causes, redacted', () => {
    const cause = Object.assign(new Error('open /home/ada/x failed'), { code: 'ENOENT' });
    const error = new TypeError('the preview did not start', { cause });
    const [outer, inner] = exceptionList(error, true);

    expect(outer).toMatchObject({ type: 'TypeError', value: 'the preview did not start' });
    expect(inner).toMatchObject({ type: 'Error', value: 'open <path> failed', code: 'ENOENT' });
  });

  it('describes a thrown value that is not an error', () => {
    expect(exceptionList('nope', false)).toMatchObject([
      { type: 'string', value: 'nope', mechanism: { handled: false, synthetic: true } },
    ]);
  });
});
