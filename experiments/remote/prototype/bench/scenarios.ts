import { readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { Expectation } from './probe.ts';

export interface Edit {
  path: string;
  /** The new content, or undefined to remove the file. */
  content: string | undefined;
}

export interface Scenario {
  name: string;
  /** What native Next.js does with the change. */
  kind: 'fast-refresh' | 'css' | 'server-refresh' | 'request' | 'restart' | 'error';
  page?: string;
  edits: (revision: string, read: (path: string) => string) => Edit[];
  /** What the page must show. Without one, `fetch` says what to ask the server for. */
  expect?: (revision: string) => Expectation;
  /** Asked again and again from the page until it answers with `text`, or `status`. */
  fetch?: (revision: string) => { path: string; status?: number; text?: string };
  /** The element to click until it shows `text`: a Server Action, called by the page that has it. */
  click?: (revision: string) => { selector: string; text: string };
  samples?: number;
  /** Whether React state must survive it. */
  keepsState: boolean;
}

const swap =
  (path: string, from: RegExp, to: string) => (_: string, read: (path: string) => string) => {
    const before = read(path);
    if (!from.test(before)) throw new Error(`${path} has nothing that matches ${from}`);
    return [{ path, content: before.replace(from, to) }];
  };
const number = (revision: string) => Number(/\d+/.exec(revision)![0]);
const text =
  (selector: string, prefix: string) =>
  (revision: string): Expectation => ({
    selector,
    value: `${prefix}-${revision}`,
  });
const PAGE = 'app/page.tsx';
const COUNTER = 'components/counter.tsx';

/** The scenarios of `fixtures/small`. */
export const SMALL: Scenario[] = [
  {
    name: 'css',
    kind: 'css',
    keepsState: true,
    edits: (r, read) =>
      swap('app/globals.css', /outline-offset: \d+px/, `outline-offset: ${number(r)}px`)(r, read),
    expect: (r) => ({ selector: '#css', property: 'outline-offset', value: `${number(r)}px` }),
  },
  {
    name: 'tailwind',
    kind: 'css',
    keepsState: true,
    edits: (r, read) => swap(COUNTER, /mt-\[\d+px\]/, `mt-[${number(r)}px]`)(r, read),
    expect: (r) => ({ selector: '#tailwind', property: 'margin-top', value: `${number(r)}px` }),
  },
  {
    name: 'client-text',
    kind: 'fast-refresh',
    keepsState: true,
    edits: (r, read) => swap(COUNTER, /client-\w+</, `client-${r}<`)(r, read),
    expect: text('#client-text', 'client'),
  },
  {
    name: 'client-logic',
    kind: 'fast-refresh',
    keepsState: true,
    edits: (r, read) => swap(COUNTER, /step \* \d+/, `step * ${number(r)}`)(r, read),
    expect: (r) => ({ selector: '#client-logic', value: `logic-${number(r)}` }),
  },
  {
    name: 'server-text',
    kind: 'server-refresh',
    keepsState: true,
    edits: (r, read) => swap(PAGE, /server-\w+</, `server-${r}<`)(r, read),
    expect: text('#server-text', 'server'),
  },
  {
    name: 'server-data',
    kind: 'server-refresh',
    keepsState: true,
    edits: (r, read) => swap('lib/data.ts', /data-\w+/, `data-${r}`)(r, read),
    expect: text('#server-data', 'data'),
  },
  {
    name: 'layout',
    kind: 'server-refresh',
    keepsState: true,
    edits: (r, read) => swap('app/layout.tsx', /layout-\w+</, `layout-${r}<`)(r, read),
    expect: text('#layout-text', 'layout'),
  },
  {
    name: 'shared-utility',
    kind: 'server-refresh',
    keepsState: true,
    edits: (r, read) => swap('lib/shared.ts', /shared-\w+/, `shared-${r}`)(r, read),
    expect: text('#shared', 'shared'),
  },
  {
    name: 'new-import',
    kind: 'server-refresh',
    keepsState: true,
    edits: (r, read) => [
      { path: `lib/generated/${r}.ts`, content: `export const made = 'data-${r}';\n` },
      {
        path: 'lib/data.ts',
        content: `import { made } from './generated/${r}';\n\nexport async function readData() {\n  await Promise.resolve();\n  return made;\n}\n`,
      },
    ],
    expect: text('#server-data', 'data'),
  },
  {
    name: 'multi-file',
    kind: 'server-refresh',
    keepsState: true,
    edits: (r, read) => [
      ...swap(PAGE, /server-\w+</, `server-${r}<`)(r, read),
      ...swap('app/layout.tsx', /layout-\w+</, `layout-${r}<`)(r, read),
      ...swap('lib/shared.ts', /shared-\w+/, `shared-${r}`)(r, read),
      ...swap(COUNTER, /client-\w+</, `client-${r}<`)(r, read),
    ],
    // The last thing to arrive: the client component's update comes in the socket, the rest is asked for.
    expect: text('#server-text', 'server'),
  },
  {
    name: 'route-handler',
    kind: 'request',
    keepsState: true,
    samples: 30,
    edits: (r, read) => swap('app/api/value/route.ts', /route-\w+/, `route-${r}`)(r, read),
    fetch: (r) => ({ path: '/api/value', text: `route-${r}` }),
  },
  {
    name: 'server-action',
    kind: 'request',
    keepsState: true,
    samples: 30,
    edits: (r, read) => swap('app/actions.ts', /action-\w+/, `action-${r}`)(r, read),
    click: (r) => ({ selector: '#action', text: `action-${r}` }),
  },
  {
    name: 'route-added',
    kind: 'request',
    keepsState: true,
    samples: 15,
    edits: (r) => [
      {
        path: `app/made/${r}/page.tsx`,
        content: `export default function Page() {\n  return <main>made-${r}</main>;\n}\n`,
      },
    ],
    fetch: (r) => ({ path: `/made/${r}`, text: `made-${r}` }),
  },
  {
    name: 'route-removed',
    kind: 'request',
    keepsState: true,
    samples: 15,
    edits: (r) => [{ path: `app/made/${r}/page.tsx`, content: undefined }],
    fetch: (r) => ({ path: `/made/${r}`, status: 404 }),
  },
];

export function apply(root: string, edits: Edit[]) {
  for (const { path, content } of edits) {
    const full = join(root, path);
    if (content === undefined) rmSync(full);
    else {
      try {
        writeFileSync(full, content);
      } catch {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
      }
    }
  }
}

export const reader = (root: string) => (path: string) => readFileSync(join(root, path), 'utf8');
