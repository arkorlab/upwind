'use client';

import { useState } from 'react';

import { currentValue } from '@/app/actions';

export function Action() {
  const [{ value, runs }, setResult] = useState({ value: '', runs: 0 });
  return (
    <button
      id="action"
      data-runs={runs}
      onClick={async () => {
        const next = await currentValue();
        setResult((before) => ({ value: next, runs: before.runs + 1 }));
      }}
    >
      {value || 'run'}
    </button>
  );
}
