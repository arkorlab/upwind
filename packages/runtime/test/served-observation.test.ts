import { SERVED_GENERATION_HEADER } from '@stayingupwind/core/paas';
import { describe, expect, it } from 'vitest';

import { observationOf } from '../src/incoming.ts';

function requestWith(value: string): Request {
  return new Request('https://example.com/', {
    headers: { [SERVED_GENERATION_HEADER]: value },
  });
}

describe('the edge observation of a served generation', () => {
  it('reads the generation id, optional colo and integer epoch milliseconds', () => {
    expect(observationOf(requestWith('gen;colo=iad;at=12'))).toStrictEqual({
      generationId: 'gen',
      at: 12,
      colo: 'iad',
    });
    expect(observationOf(requestWith('gen;at=0'))).toStrictEqual({
      generationId: 'gen',
      at: 0,
    });
    expect(observationOf(requestWith('gen;colo=;at=12'))).toStrictEqual({
      generationId: 'gen',
      at: 12,
    });
    expect(observationOf(new Request('https://example.com/'))).toBeUndefined();
  });

  it.each([
    'gen;at=',
    'gen;at= ',
    'gen;at=0x10',
    'gen;at=1e3',
    'gen;at=-1',
    'gen;at=1.5',
    'gen;at=9007199254740993',
    'gen;colo=iad',
    ';at=12',
  ])('refuses malformed observation %j', (header) => {
    expect(observationOf(requestWith(header))).toBeUndefined();
  });
});
