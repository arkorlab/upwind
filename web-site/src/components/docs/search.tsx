'use client';

import { useRouter } from 'next/navigation';
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import type { Locale } from '@/i18n/locales.ts';
import { track } from '@/lib/analytics/client.ts';
import { docsHref } from '@/lib/docs/paths.ts';
import { FALLBACK_SLUGS, search, type SearchIndex, searchTerms } from '@/lib/docs/search.ts';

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

/** How long a query has to stand before its results count as looked at. */
const SETTLED_MS = 1000;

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
        openDialog('keyboard_shortcut');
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
    let httpStatus: number | undefined;
    fetch(indexPath)
      .then(async (response) => {
        if (!response.ok) {
          httpStatus = response.status;
          throw new Error(`${response.status}`);
        }
        return (await response.json()) as SearchIndex;
      })
      .then(
        (index) => {
          setState({ status: 'ready', index });
        },
        () => {
          track(
            'docs:search_index_fail',
            httpStatus === undefined ? {} : { http_status: httpStatus },
          );
          // A failed fetch is tried again the next time the dialog opens.
          requested.current = false;
          setState({ status: 'failed' });
        },
      );
  }

  // Whether a result was chosen since the dialog last opened: closing without one is a search that
  // did not find what it was for (`docs:search_dialog_cancel`).
  const chose = useRef(false);
  // Whether the dialog is on screen: results looked at are results in an open dialog.
  const [open, setOpen] = useState(false);

  function openDialog(trigger: 'button' | 'keyboard_shortcut'): void {
    if (dialog.current?.open === true) {
      input.current?.select();
      return;
    }
    dialog.current?.showModal();
    setOpen(true);
    chose.current = false;
    track('docs:search_dialog_view', { search_trigger: trigger });
    load();
    input.current?.select();
  }

  const terms = useMemo(() => searchTerms(query), [query]);
  const results = useMemo(
    () => (state.status === 'ready' ? search(state.index, query) : []),
    [state, query],
  );

  // A query the reader stopped typing at with the results in front of them, once each: what was
  // looked for, and whether anything was found for it. Closing the dialog first, or an index that
  // arrives once it is closed, is not looking at the results: the timer goes with the dialog.
  const lastSettled = useRef('');
  const ready = state.status === 'ready';
  useEffect(() => {
    const settled = query.trim();
    if (!open || !ready || settled === '' || settled === lastSettled.current) {
      return undefined;
    }
    const timer = setTimeout(() => {
      lastSettled.current = settled;
      track('docs:search_results_view', {
        search_query_length: settled.length,
        search_result_count: results.length,
      });
    }, SETTLED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [open, query, ready, results.length]);

  function hrefOf(index: number): string | undefined {
    const result = results[index];
    if (result === undefined) {
      return undefined;
    }
    return `${docsHref(locale, result.slug)}${result.id === '' ? '' : `#${result.id}`}`;
  }

  function go(index: number, method: 'pointer' | 'keyboard'): void {
    const href = hrefOf(index);
    const result = results[index];
    if (href !== undefined && result !== undefined) {
      chose.current = true;
      track('docs:search_result_click', {
        search_query_length: query.trim().length,
        search_result_count: results.length,
        search_result_position: index + 1,
        destination_path: docsHref(locale, result.slug),
        ...(result.id === '' ? {} : { destination_hash: result.id }),
        search_input_method: method,
      });
      dialog.current?.close();
      router.push(href);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          openDialog('button');
        }}
        aria-label={labels.label}
        aria-haspopup="dialog"
        className="inline-flex size-11 items-center justify-center gap-ui-inline rounded-ui transition-colors md:h-10 md:w-full md:max-w-72 md:min-w-56 md:justify-start md:border-ui md:border-control-border md:bg-bg md:px-3 md:text-ui-body md:text-muted md:hover:bg-subtle"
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
        // Its results are links, captured as search results rather than as any other link.
        data-track-ignore
        onClose={() => {
          setOpen(false);
          const settled = query.trim();
          if (!chose.current && settled !== '') {
            track('docs:search_dialog_cancel', {
              search_query_length: settled.length,
              search_result_count: results.length,
            });
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }}
        className="mx-auto mt-[10vh] w-[min(40rem,calc(100vw-2rem))] max-w-none rounded-ui border-ui border-frame bg-bg p-0 text-fg backdrop:bg-backdrop"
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
                go(selected, 'keyboard');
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
            <div className="p-ui-stack text-ui-body">
              <p className="text-muted">{labels.noResults.replace('{query}', query.trim())}</p>
              {/* Where the answer most often is, so that nothing found is not the end of the search. */}
              <ul className="mt-3 space-y-2 font-medium">
                {state.index.pages
                  .filter((page) => FALLBACK_SLUGS.includes(page.slug))
                  .map((page) => (
                    <li key={page.slug}>
                      <a
                        href={docsHref(locale, page.slug)}
                        className="underline underline-offset-4 hover:no-underline"
                      >
                        {page.title}
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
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
                    go(index, 'pointer');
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
