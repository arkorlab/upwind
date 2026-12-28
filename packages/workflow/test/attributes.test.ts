import {
  ATTRIBUTE_EVENT_DATA_MAX_BYTES,
  ATTRIBUTE_KEY_MAX_LENGTH,
  ATTRIBUTE_MAX_PER_RUN,
  ATTRIBUTE_VALUE_MAX_BYTES,
  validateAttributeChanges,
  validateAttributeEventDataSize,
} from '@workflow/world';
import { describe, expect, it } from 'vitest';

import {
  type AttributeChange,
  requireAttributeChanges,
  requireAttributeEventSize,
} from '../src/attributes.ts';

/** The bounds of a run's attributes, held to the SDK's own on each side of every one of them. */

function refuses(check: () => void): boolean {
  try {
    check();
    return false;
  } catch {
    return true;
  }
}

function attributes(count: number): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`k${String(index)}`, 'v']),
  );
}

function set(key: string, value: string | null = 'v'): AttributeChange {
  return { key, value };
}

interface Case {
  readonly what: string;
  readonly changes: AttributeChange[];
  readonly existing?: Record<string, string>;
  readonly allowReserved?: boolean;
  readonly refused: boolean;
}

const CASES: readonly Case[] = [
  { what: 'an attribute', changes: [set('team')], refused: false },
  { what: 'an empty key', changes: [set('')], refused: true },
  {
    what: 'the longest key',
    changes: [set('k'.repeat(ATTRIBUTE_KEY_MAX_LENGTH))],
    refused: false,
  },
  { what: 'a longer key', changes: [set('k'.repeat(ATTRIBUTE_KEY_MAX_LENGTH + 1))], refused: true },
  {
    what: 'the longest value',
    changes: [set('team', 'v'.repeat(ATTRIBUTE_VALUE_MAX_BYTES))],
    refused: false,
  },
  {
    what: 'a value longer by its bytes',
    changes: [set('team', 'é'.repeat(ATTRIBUTE_VALUE_MAX_BYTES / 2 + 1))],
    refused: true,
  },
  { what: 'a name the SDK keeps', changes: [set('$mine')], refused: true },
  {
    what: 'a name the SDK keeps, from the SDK',
    changes: [set('$mine')],
    allowReserved: true,
    refused: false,
  },
  { what: 'one changed twice', changes: [set('team'), set('team', null)], refused: true },
  {
    what: 'the last there is room for',
    changes: [set('team')],
    existing: attributes(ATTRIBUTE_MAX_PER_RUN - 1),
    refused: false,
  },
  {
    what: 'one more than there is room for',
    changes: [set('team')],
    existing: attributes(ATTRIBUTE_MAX_PER_RUN),
    refused: true,
  },
  {
    what: 'one more in the place of another',
    changes: [set('team'), set('k0', null)],
    existing: attributes(ATTRIBUTE_MAX_PER_RUN),
    refused: false,
  },
];

describe('a change of a run’s attributes', () => {
  it.each(CASES)(
    'is taken or refused as the SDK would: $what',
    ({ allowReserved = false, changes, existing = {}, refused }) => {
      expect(
        refuses(() => {
          requireAttributeChanges(changes, { existing, allowReserved });
        }),
      ).toBe(refused);
      expect(
        refuses(() => {
          validateAttributeChanges(changes, {
            existingKeys: Object.keys(existing),
            allowReservedAttributes: allowReserved,
          });
        }),
      ).toBe(refused);
    },
  );

  it('is held to a size, in the bytes of its text', () => {
    const empty = JSON.stringify({ changes: [], note: '' }).length;
    const largest = { changes: [], note: 'n'.repeat(ATTRIBUTE_EVENT_DATA_MAX_BYTES - empty) };
    const larger = { ...largest, note: `${largest.note}n` };

    expect(
      [largest, larger].map((eventData) => {
        return [
          refuses(() => {
            requireAttributeEventSize(eventData);
          }),
          refuses(() => {
            validateAttributeEventDataSize(eventData as never);
          }),
        ];
      }),
    ).toStrictEqual([
      [false, false],
      [true, true],
    ]);
  });
});
