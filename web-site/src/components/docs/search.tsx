'use client';

import { useRouter } from 'next/navigation';
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import type { Locale } from '@/i18n/locales.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { search, type SearchIndex, searchTerms } from '@/lib/docs/search.ts';

import { cx } from './cx.ts';
import { Icon } from './icon.tsx';

export interface SearchLabels {
  readonly search: string;
  readonly placeholder: string;
  readonly label: string;
  readonly noResults: string;
  readonly loading: string;
  readonly failed: string;
  readonly hint: string;
  readonly close: string;
}

type IndexState =
  | { readonly status: 'idle' | 'loading' | 'failed' }
  | { readonly status: 'ready'; readonly index: SearchIndex };

/** The words of the query, marked where they occur in a line of a result. */
function Highlighted({
  text,
  terms,
}: {
  readonly text: string;
  readonly terms: readonly string[];
}): ReactNode {
  if (terms.length === 0) {
    return text;
  }
  const pattern = new RegExp(
    `(${terms.map((term) => term.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)).join('|')})`,
    'giu',
  );
  return text.split(pattern).map((part, index) =>
    index % 2 === 1 ? (
      // eslint-disable-next-line react/no-array-index-key -- the parts of one fixed string
      <mark key={index} className="rounded-inset bg-accent px-px text-fg">
        {part}
      </mark>
    ) : (
      // eslint-disable-next-line react/no-array-index-key -- the parts of one fixed string
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}

/**
 * Search, Cloudflare's way: a wide field in the header that opens a dialog, ⌘K or Ctrl+K or `/`
 * from anywhere, results as the reader types, the arrow keys and Enter to choose one.
 *
 * The dialog fetches one index on first open. Switching locales remounts it with a new index path.
 */
export function DocsSearch({
  locale,
  indexPath,
  labels,
}: {
  readonly locale: Locale;
  readonly indexPath: string;
  readonly labels: SearchLabels;
}): ReactNode {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [state, setState] = useState<IndexState>({ status: 'idle' });
  const [modifier, setModifier] = useState('Ctrl');

  useEffect(() => {
    if (/Mac|iPhone|iPad/u.test(navigator.platform)) {
      setModifier('⌘');
    }
    function onKey(event: KeyboardEvent): void {
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName));
      if (
        (event.key === 'k' && (event.metaKey || event.ctrlKey)) ||
        (event.key === '/' && !typing)
      ) {
        event.preventDefault();
        openDialog();
      }
    }
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openDialog reads refs and the index path fixed for this locale
  }, []);

  // Whether the index is loading or loaded, as a ref: the shortcut's listener is the first render's,
  // and a `state` it read would be `idle` forever — every ⌘K would fetch the index again.
  const requested = useRef(false);

  function load(): void {
    if (requested.current) {
      return;
    }
    requested.current = true;
    setState({ status: 'loading' });
    fetch(indexPath)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`${response.status}`);
        }
        return (await response.json()) as SearchIndex;
      })
      .then(
        (index) => {
          setState({ status: 'ready', index });
        },
        () => {
          // A failed fetch is tried again the next time the dialog opens.
          requested.current = false;
          setState({ status: 'failed' });
        },
      );
  }

  function openDialog(): void {
    if (dialog.current?.open === true) {
      input.current?.select();
      return;
    }
    dialog.current?.showModal();
    load();
    input.current?.select();
  }

  const terms = useMemo(() => searchTerms(query), [query]);
  const results = useMemo(
    () => (state.status === 'ready' ? search(state.index, query) : []),
    [state, query],
  );

  function hrefOf(index: number): string | undefined {
    const result = results[index];
    if (result === undefined) {
      return undefined;
    }
    return `${docsHref(locale, result.slug)}${result.id === '' ? '' : `#${result.id}`}`;
  }

  function go(index: number): void {
    const href = hrefOf(index);
    if (href !== undefined) {
      dialog.current?.close();
      router.push(href);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        aria-label={labels.label}
        aria-haspopup="dialog"
        className="inline-flex size-9 items-center justify-center gap-ui-inline rounded-ui text-muted transition-colors hover:bg-subtle md:h-9 md:w-full md:max-w-72 md:min-w-56 md:justify-start md:border-ui md:border-control-border md:bg-bg md:px-3 md:text-ui-body"
      >
        <Icon name="search" className="size-4.5 md:size-4" />
        <span className="hidden flex-1 truncate text-left md:inline">{labels.placeholder}</span>
        <kbd className="hidden rounded-inset border-ui border-line px-1.5 font-sans text-ui-caption md:inline">
          {modifier} K
        </kbd>
      </button>
      <dialog
        ref={dialog}
        aria-label={labels.label}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }}
        className="mx-auto mt-[10vh] w-[min(40rem,calc(100vw-2rem))] max-w-none rounded-ui border-ui border-line bg-bg p-0 text-fg shadow-2xl backdrop:bg-black/40"
      >
        <div className="flex items-center gap-ui-inline border-b-ui border-line px-ui-stack">
          <Icon name="search" className="size-4 text-muted" />
          <input
            ref={input}
            type="search"
            value={query}
            placeholder={labels.placeholder}
            aria-label={labels.label}
            role="combobox"
            aria-expanded={results.length > 0}
            aria-autocomplete="list"
            aria-controls="docs-search-results"
            aria-activedescendant={
              results.length === 0 ? undefined : `docs-search-result-${selected}`
            }
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={(event) => {
              // Let the IME use the arrows and Enter to select and confirm a Japanese candidate.
              // Safari can clear isComposing before delivering the confirmation key (229).
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                return;
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSelected((value) => Math.min(value + 1, Math.max(results.length - 1, 0)));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSelected((value) => Math.max(value - 1, 0));
              } else if (event.key === 'Escape') {
                // A search field's own Escape clears it; here Escape closes, as it does everywhere else.
                event.preventDefault();
                dialog.current?.close();
              } else if (event.key === 'Enter') {
                event.preventDefault();
                go(selected);
              }
            }}
            className="h-12 min-w-0 flex-1 bg-transparent text-ui-title outline-none placeholder:text-muted"
          />
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="rounded-inset border-ui border-line px-1.5 text-ui-caption text-muted hover:text-fg"
          >
            <span className="sr-only">{labels.close}</span>
            <span aria-hidden="true">Esc</span>
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {state.status === 'loading' ? (
            <p className="p-ui-stack text-ui-body text-muted">{labels.loading}</p>
          ) : null}
          {state.status === 'failed' ? (
            <p className="p-ui-stack text-ui-body text-danger">{labels.failed}</p>
          ) : null}
          {state.status === 'ready' && terms.length > 0 && results.length === 0 ? (
            <p className="p-ui-stack text-ui-body text-muted">
              {labels.noResults.replace('{query}', query.trim())}
            </p>
          ) : null}
          {terms.length === 0 ? (
            <p className="p-ui-stack text-ui-caption text-muted">{labels.hint}</p>
          ) : null}
          <ul id="docs-search-results" role="listbox" aria-label={labels.label}>
            {results.map((result, index) => (
              <li
                key={`${result.slug}#${result.id}`}
                id={`docs-search-result-${index}`}
                role="option"
                aria-selected={index === selected}
              >
                <a
                  href={hrefOf(index)}
                  onClick={(event) => {
                    event.preventDefault();
                    go(index);
                  }}
                  onMouseMove={() => {
                    setSelected(index);
                  }}
                  className={cx(
                    'block rounded-inset px-ui-related py-2',
                    index === selected ? 'bg-subtle' : '',
                  )}
                >
                  <span className="flex items-center gap-ui-inline text-ui-caption text-muted">
                    {result.group}
                    <Icon name="chevron-right" className="size-3" />
                    <span className="truncate">{result.title}</span>
                  </span>
                  <span className="mt-0.5 block text-ui-label font-medium">
                    <Highlighted
                      text={result.heading === '' ? result.title : result.heading}
                      terms={terms}
                    />
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-ui-caption text-muted">
                    <Highlighted text={result.snippet} terms={terms} />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </dialog>
    </>
  );
}
