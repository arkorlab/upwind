/**
 * The edits of a generated application, as data for its `workload.json`. The numbers are those of
 * the scenarios of the HMR benchmark this was written for.
 */
import type { EditTemplate, Expectation, Step } from '../workload.ts';

const PANEL = 'features/{name}/panel.tsx';
const BODY = 'features/{name}/page-body.tsx';

function constant(file: string, name: string): Step {
  return { do: 'splice', file, after: `${name} = '`, before: "'", text: '{token}' };
}

function shows(probe: string, text = '{token}'): Expectation {
  return { type: 'text', selector: `[data-probe=${probe}]`, text };
}

function wide(probe: string): Expectation {
  return {
    type: 'style',
    selector: `[data-probe=${probe}]`,
    property: 'width',
    value: '{number}px',
  };
}

const NEW_ROUTE = 'app/{area}/added-{name}/page.tsx';

export const EDITS: readonly EditTemplate[] = [
  // 1. A property of a stylesheet only this page has, and of the one every page has.
  {
    kind: 'css',
    effect: 'fast-refresh',
    steps: [
      {
        do: 'splice',
        file: 'features/{name}/probe.module.css',
        after: 'width: ',
        before: 'px',
        text: '{number}',
      },
    ],
    expect: wide('css'),
  },
  {
    kind: 'css-global',
    effect: 'fast-refresh',
    steps: [
      {
        do: 'splice',
        file: 'app/globals.css',
        after: '.probe-global {\n  width: ',
        before: 'px',
        text: '{number}',
      },
    ],
    expect: wide('css-global'),
  },
  // 2. A class Tailwind has not made yet.
  {
    kind: 'tailwind',
    effect: 'fast-refresh',
    steps: [{ do: 'splice', file: PANEL, after: 'h-1 w-[', before: 'px]', text: '{number}' }],
    expect: wide('tailwind'),
  },
  // 3 to 5. The page's client component, and a module it calls. Each keeps the component's state.
  {
    kind: 'client-text',
    effect: 'fast-refresh',
    steps: [constant(PANEL, 'CLIENT_TEXT')],
    expect: shows('client-text'),
  },
  {
    kind: 'client-logic',
    effect: 'fast-refresh',
    steps: [constant('features/{name}/logic.ts', 'LOGIC_REVISION')],
    expect: shows('client-logic'),
  },
  // 6 to 9. What the server renders: the page, its data, its layout, and what every page imports.
  {
    kind: 'server-text',
    effect: 'server-refresh',
    steps: [constant(BODY, 'SERVER_TEXT')],
    expect: shows('server-text'),
  },
  {
    kind: 'server-data',
    effect: 'server-refresh',
    steps: [constant('server/routes/{name}/records.ts', 'DATA_REVISION')],
    expect: shows('server-data'),
  },
  {
    kind: 'layout',
    effect: 'server-refresh',
    steps: [constant('app/{area}/layout.tsx', 'LAYOUT_TEXT')],
    expect: shows('layout'),
  },
  {
    kind: 'shared-util',
    effect: 'server-refresh',
    steps: [constant('lib/format.ts', 'FORMAT_REVISION')],
    expect: shows('shared-util', '{name} {token}'),
  },
  // 10. A handler, which no page shows: it is asked until it answers with the revision.
  {
    kind: 'route-handler',
    effect: 'none',
    steps: [constant('app/api/area0000/h0000/route.ts', 'HANDLER_REVISION')],
    expect: { type: 'fetch', path: '/api/area0000/h0000', status: 200, text: '"{token}"' },
  },
  // 11. A Server Action, submitted until it answers with the revision.
  {
    kind: 'server-action',
    effect: 'server-refresh',
    steps: [constant('features/{name}/actions.ts', 'ACTION_REVISION')],
    expect: {
      type: 'text',
      selector: '[data-probe=action]',
      text: '{token}',
      click: '[data-probe=submit]',
    },
  },
  // 12 and 13. A route more, and one less.
  {
    kind: 'add-route',
    effect: 'none',
    steps: [
      {
        do: 'write',
        file: NEW_ROUTE,
        text: "export default function Page() {\n  return <main data-added>{'{token}'}</main>;\n}\n",
      },
    ],
    expect: { type: 'fetch', path: '/{area}/added-{name}', status: 200, text: '{token}' },
  },
  {
    kind: 'remove-route',
    effect: 'none',
    steps: [{ do: 'remove', file: NEW_ROUTE }],
    expect: { type: 'fetch', path: '/{area}/added-{name}', status: 404 },
  },
  // 14. A new module, and the import of it.
  {
    kind: 'new-import',
    effect: 'fast-refresh',
    steps: [
      {
        do: 'write',
        file: 'features/{name}/extra-{rev}.ts',
        text: "export const extra: string = '{token}';\n",
      },
      {
        do: 'splice',
        file: PANEL,
        after: "import { extra } from './",
        before: "'",
        text: 'extra-{rev}',
      },
    ],
    expect: shows('extra'),
  },
  // 15. A save that does not parse, and the one that mends it.
  {
    kind: 'syntax-error',
    effect: 'error',
    steps: [
      { do: 'splice', file: PANEL, after: 'const CLIENT_TEXT ', before: ';', text: "= '{token}' +* 1" },
    ],
    expect: { type: 'overlay' },
  },
  {
    kind: 'syntax-fix',
    effect: 'error',
    steps: [{ do: 'splice', file: PANEL, after: 'const CLIENT_TEXT ', before: ';', text: "= '{token}'" }],
    expect: shows('client-text'),
  },
  // 16. The server restarts itself, and the page comes back with what the configuration says.
  {
    kind: 'config',
    effect: 'restart',
    steps: [
      {
        do: 'splice',
        file: 'next.config.ts',
        after: "CONFIG_REVISION: '",
        before: "'",
        text: '{token}',
      },
    ],
    expect: shows('config'),
  },
  // 18. Four files an agent saves in one go. The last of them is what is waited for.
  {
    kind: 'multi-file',
    effect: 'server-refresh',
    steps: [
      constant('features/{name}/logic.ts', 'LOGIC_REVISION'),
      constant(PANEL, 'CLIENT_TEXT'),
      constant('server/routes/{name}/records.ts', 'DATA_REVISION'),
      constant(BODY, 'SERVER_TEXT'),
    ],
    expect: shows('server-text'),
  },
];
