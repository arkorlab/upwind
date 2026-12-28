import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { answerOf } from '../src/workers/function-answer.ts';

const HUNG = 'The Workers runtime canceled this request because it detected that it had hung.';

describe('what the preview has of the application', () => {
  const said = vi.spyOn(console, 'error');

  beforeEach(() => {
    said.mockReset();
  });

  afterAll(() => {
    said.mockRestore();
  });

  it('is its answer, about which nothing is said', async () => {
    const answer = new Response('its answer', { status: 500 });
    const service = { fetch: vi.fn(() => Promise.resolve(answer)) };
    const request = new Request('http://localhost:3000/orders');

    await expect(answerOf(service, request)).resolves.toBe(answer);
    expect(service.fetch).toHaveBeenCalledExactlyOnceWith(request);
    expect(said).not.toHaveBeenCalled();
  });

  it('says which request had none, and why', async () => {
    const service = { fetch: () => Promise.reject(new Error(HUNG)) };
    const request = new Request('http://localhost:3000/orders?of=somebody', { method: 'POST' });

    await expect(answerOf(service, request)).rejects.toThrow(HUNG);
    // The path alone: what a query says may be of somebody.
    expect(said).toHaveBeenCalledExactlyOnceWith(
      `POST /orders got no answer from the application: ${HUNG}`,
    );
  });

  it('says nothing of a visitor who has left', async () => {
    const service = { fetch: () => Promise.reject(new Error('the visitor has left')) };
    const request = new Request('http://localhost:3000/orders', { signal: AbortSignal.abort() });

    await expect(answerOf(service, request)).rejects.toThrow('the visitor has left');
    expect(said).not.toHaveBeenCalled();
  });
});
