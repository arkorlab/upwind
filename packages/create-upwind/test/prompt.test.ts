// readline's Interface uses EventEmitter, so the double must use the same event API.
/* eslint-disable unicorn/prefer-event-target */
import { EventEmitter } from 'node:events';
import type * as Readline from 'node:readline/promises';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createInterface: vi.fn() }));
vi.mock(import('node:readline/promises'), () => ({ createInterface: mocks.createInterface }));

import { parseCreateRequest } from '../src/args.ts';
import { create } from '../src/create.ts';
import * as git from '../src/git.ts';
import * as packageManager from '../src/package-manager.ts';
import { askDirectory, PromptCancelledError } from '../src/prompt.ts';
import * as template from '../src/template.ts';

const tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');

describe('directory prompt', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    if (tty === undefined) {
      Reflect.deleteProperty(process.stdin, 'isTTY');
    } else {
      Object.defineProperty(process.stdin, 'isTTY', tty);
    }
  });

  it('cancels on SIGINT instead of accepting the fallback', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    const rl = new EventEmitter();
    const close = vi.fn(() => rl.emit('close'));
    const question = vi.fn(() => Promise.withResolvers<string>().promise);
    mocks.createInterface.mockReturnValue(Object.assign(rl, { close, question }));

    const answer = askDirectory('fallback');
    // eslint-disable-next-line vitest/no-conditional-in-test -- readline closes when no SIGINT handler exists
    if (!rl.emit('SIGINT')) {
      rl.emit('close');
    }

    await expect(answer).rejects.toBeInstanceOf(PromptCancelledError);
    expect(close).toHaveBeenCalledWith();
  });

  it.each([
    ['', 'fallback'],
    ['  example  ', 'example'],
  ])('keeps the answer %j', async (input, expected) => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    const rl = new EventEmitter();
    const close = vi.fn(() => rl.emit('close'));
    const question = vi.fn(() => Promise.resolve(input));
    mocks.createInterface.mockReturnValue(Object.assign(rl, { close, question }));

    await expect(askDirectory('fallback')).resolves.toBe(expected);
  });

  it('uses the fallback when the input closes', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    const rl = new EventEmitter();
    const close = vi.fn(() => rl.emit('close'));
    const question = vi.fn(() => Promise.withResolvers<string>().promise);
    mocks.createInterface.mockReturnValue(Object.assign(rl, { close, question }));
    const answer = askDirectory('fallback');
    rl.emit('close');

    await expect(answer).resolves.toBe('fallback');
  });

  it('uses the fallback for non-interactive input without opening readline', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });

    await expect(askDirectory('fallback')).resolves.toBe('fallback');
    expect(mocks.createInterface).not.toHaveBeenCalled();
  });

  it.each(['', 'partial-name'])(
    'interrupts creation after input %j without side effects',
    async (inputText) => {
      Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
      const input = new PassThrough();
      const output = new PassThrough();
      output.resume();
      const readline = await vi.importActual<typeof Readline>('node:readline/promises');
      mocks.createInterface.mockImplementation(() =>
        readline.createInterface({ input, output, terminal: true }),
      );
      const conflicts = vi
        .spyOn(template, 'conflictsIn')
        .mockRejectedValue(new Error('unexpected write path'));
      const copy = vi.spyOn(template, 'copyTemplate');
      const init = vi.spyOn(git, 'initRepository');
      const install = vi.spyOn(packageManager, 'install');

      const result = create(parseCreateRequest([]));
      input.write(`${inputText}\u{3}`);

      await expect(result).rejects.toBeInstanceOf(PromptCancelledError);
      expect(conflicts).not.toHaveBeenCalled();
      expect(copy).not.toHaveBeenCalled();
      expect(init).not.toHaveBeenCalled();
      expect(install).not.toHaveBeenCalled();

      input.destroy();
      output.destroy();
    },
  );
});
