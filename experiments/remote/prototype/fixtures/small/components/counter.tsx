'use client';

import { useState } from 'react';

const step = 1;

export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <section>
      <button id="count" onClick={() => setCount(count + 1)}>
        {count}
      </button>
      <p id="client-text">client-0</p>
      <p id="client-logic">{`logic-${step * 0}`}</p>
      <p id="tailwind" className="mt-[0px]">
        tailwind
      </p>
    </section>
  );
}
