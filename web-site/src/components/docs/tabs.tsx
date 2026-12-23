'use client';

import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  use,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { track } from '@/lib/analytics/client.ts';

import { cx } from './cx.ts';

/**
 * Tabs, and the one thing that makes them worth having in documentation: a choice made once holds
 * everywhere. Tabs with the same `sync` key — the package-manager tabs above every install command
 * — show the same tab on every page, from the moment it is chosen, and on the next visit.
 *
 * The panels are the server's: each says which label it belongs to, and reads the chosen label from
 * this component's context, so the content inside a panel is never sent to the browser twice.
 */

interface TabsContextValue {
  readonly active: string;
  readonly idBase: string;
  readonly labels: readonly string[];
}

const TabsContext = createContext<TabsContextValue | null>(null);

const SYNC_EVENT = 'upwind:docs-tabs';
const storageKey = (sync: string): string => `docs-tabs:${sync}`;

function readSynced(sync: string): string | null {
  try {
    return localStorage.getItem(storageKey(sync));
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  addEventListener(SYNC_EVENT, onChange);
  addEventListener('storage', onChange);
  return () => {
    removeEventListener(SYNC_EVENT, onChange);
    removeEventListener('storage', onChange);
  };
}

function slug(label: string): string {
  return label.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, '-');
}

export function DocsTabs({
  labels: encodedLabels,
  sync,
  children,
}: {
  /** The labels in order, JSON-encoded by the build (`scripts/docs/compile.mjs`). */
  readonly labels: string;
  readonly sync?: string;
  readonly children?: ReactNode;
}): ReactNode {
  const labels = JSON.parse(encodedLabels) as string[];
  const first = labels[0] ?? '';
  const idBase = useId();
  const [local, setLocal] = useState(first);
  const synced = useSyncExternalStore(
    subscribe,
    () => (sync === undefined || sync === '' ? null : readSynced(sync)),
    () => null,
  );
  const active = synced !== null && labels.includes(synced) ? synced : local;
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const packageManager = sync === 'package-manager';

  function choose(label: string): void {
    if (label !== active) {
      track('docs:tab_click', {
        tab_label: label,
        tab_group: packageManager ? 'package-manager' : 'content',
      });
    }
    setLocal(label);
    if (sync !== undefined && sync !== '') {
      try {
        localStorage.setItem(storageKey(sync), label);
      } catch {
        // This group follows the click; the others on the page keep theirs.
      }
      dispatchEvent(new Event(SYNC_EVENT));
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const last = labels.length - 1;
    const target = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined) {
      return;
    }
    event.preventDefault();
    const label = labels[target];
    if (label !== undefined) {
      choose(label);
      buttons.current[target]?.focus();
    }
  }

  return (
    <div
      data-docs-tabs={packageManager ? 'package-manager' : 'content'}
      className={cx(
        'my-6 min-w-0',
        packageManager &&
          'overflow-hidden rounded-ui border-ui border-line [&_[data-code-bar]]:hidden [&_[data-code-block]]:my-0 [&_[data-code-block]]:rounded-none [&_[data-code-block]]:border-0',
      )}
    >
      <div
        role="tablist"
        className={cx(
          'flex gap-1 overflow-x-auto border-b-ui border-line',
          packageManager ? 'bg-surface px-2' : '',
        )}
      >
        {labels.map((label, index) => {
          const selected = label === active;
          return (
            <button
              key={label}
              ref={(element) => {
                buttons.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`${idBase}-tab-${slug(label)}`}
              aria-controls={`${idBase}-panel-${slug(label)}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                choose(label);
              }}
              onKeyDown={(event) => {
                onKeyDown(event, index);
              }}
              className={cx(
                '-mb-px border-b-2 px-3 py-2 whitespace-nowrap transition-colors',
                packageManager ? 'font-mono text-ui-caption' : 'text-ui-label font-medium',
                selected ? 'border-fg text-fg' : 'border-transparent text-muted hover:text-fg',
              )}
            >
              {label}
            </button>
          );
        })}
      </div>
      <TabsContext value={{ active, idBase, labels }}>{children}</TabsContext>
    </div>
  );
}

export function DocsTabPanel({
  label,
  children,
}: {
  readonly label: string;
  readonly children?: ReactNode;
}): ReactNode {
  const context = use(TabsContext);
  if (context === null) {
    return children;
  }
  const selected = context.active === label;
  return (
    <div
      role="tabpanel"
      id={`${context.idBase}-panel-${slug(label)}`}
      aria-labelledby={`${context.idBase}-tab-${slug(label)}`}
      hidden={!selected}
      className="min-w-0 [&>:first-child]:mt-4 [[data-docs-tabs=package-manager]_&>:first-child]:mt-0"
    >
      {children}
    </div>
  );
}
