'use client';

import { useState } from 'react';

// A client component, so each build has a client bundle to emit and the page has something to
// hydrate.
export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button data-bench="counter" type="button" onClick={() => setCount((value) => value + 1)}>
      Clicked {count} times
    </button>
  );
}
