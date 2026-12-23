'use client';

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { Icon } from './icons';

const copy = {
  en: {
    input: 'Seed text',
    hint: 'The same text always produces the same icon.',
    examples: 'Try',
    generate: 'Generate icon',
    generating: 'Generating…',
    preview: 'Preview',
    empty: 'The PNG that Go draws appears here.',
    image: 'Symmetric pixel icon for',
    download: 'Download PNG',
    response: 'Go response',
    version: 'Go version',
    target: 'Build target',
    time: 'Round trip',
    size: 'Size',
    idle: 'Awaiting request',
    pending: 'Waiting for Go…',
    done: 'PNG received',
    failed: 'Request failed',
    invalid: 'Enter 1–64 characters. Spaces at the beginning and end are ignored.',
    errorTitle: 'The PNG could not be loaded',
    error: 'Try generating it again.',
    retry: 'Try again',
  },
  ja: {
    input: '元になる文字列',
    hint: '同じ文字列からは、いつも同じアイコンができます。',
    examples: '例',
    generate: 'アイコンを生成',
    generating: '生成中…',
    preview: 'プレビュー',
    empty: 'Go が描いた PNG がここに表示されます。',
    image: 'この文字列から生成した左右対称のアイコン',
    download: 'PNG を保存',
    response: 'Go の応答',
    version: 'Go バージョン',
    target: '実行対象',
    time: '往復時間',
    size: 'サイズ',
    idle: 'リクエスト前',
    pending: 'Go の応答を待っています…',
    done: 'PNG を受信',
    failed: 'リクエスト失敗',
    invalid: '前後の空白を除いて、1〜64 文字で入力してください。',
    errorTitle: 'PNG を読み込めませんでした',
    error: 'もう一度生成してください。',
    retry: '再試行',
  },
} as const;

/** One click fills the field and draws: Latin and Japanese, as the handler hashes either. */
const examples = [
  { text: 'upwind', lang: 'en' },
  { text: 'Arkor', lang: 'en' },
  { text: '東京', lang: 'ja' },
  { text: '風', lang: 'ja' },
] as const;

/** Where the marks of a 5 × 5 icon fall, drawn faintly until the first PNG arrives. */
const ghostPattern = ['01010', '11011', '10101', '01110', '01010'].join('');

type Status = 'idle' | 'pending' | 'done' | 'failed';
type Result = {
  seed: string;
  url: string;
  version: string;
  target: string;
  bytes: number;
  milliseconds: number;
};

/** The first through the last non-space character, using Go's Unicode White_Space property. */
function trim(value: string) {
  return value.match(/\P{White_Space}(?:.*\P{White_Space})?/su)?.[0] ?? '';
}

function codePointCount(value: string) {
  let count = value.length;
  for (const character of value) {
    if (character.length === 2) count--;
  }
  return count;
}

/** A file name any system accepts: the characters a path or a shell would read are replaced. */
function fileName(seed: string) {
  return `identicon-${seed.replace(/[\\/:*?"<>|\p{Cc}]/gu, '-')}.png`;
}

/** The mark at the start of the status pill: a dot for none, a clock for a wait, a disc for a verdict. */
function StatusGlyph({ status }: { status: Status }): ReactNode {
  if (status === 'idle') return <span className="dot" aria-hidden="true" />;
  if (status === 'pending') {
    return (
      <svg
        className="glyph-muted"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  }
  const ok = status === 'done';
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" className={ok ? 'disc-ok' : 'disc-failed'} />
      <path
        className="mark"
        d={ok ? 'm8 12.5 2.5 2.5L16 9.5' : 'm9 9 6 6m0-6-6 6'}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function Generator({ locale }: { locale: 'en' | 'ja' }) {
  const words = copy[locale];
  const [seed, setSeed] = useState('upwind');
  const [requested, setRequested] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [invalid, setInvalid] = useState(false);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const count = codePointCount(trim(seed));
  const pending = status === 'pending';

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  async function generate(text: string) {
    if (request.current) return;
    const value = trim(text);
    const length = codePointCount(value);
    if (length === 0 || length > 64) {
      setInvalid(true);
      input.current?.focus();
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setInvalid(false);
    setRequested(value);
    setStatus('pending');
    const started = performance.now();
    try {
      const query = new URLSearchParams({ seed: value });
      const response = await fetch(`/api/identicon?${query}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const version = response.headers.get('X-Go-Version');
      const target = response.headers.get('X-Go-Target');
      if (
        !response.ok ||
        response.headers.get('content-type') !== 'image/png' ||
        !version ||
        !target
      ) {
        throw new Error('Invalid PNG response');
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      // The previous PNG stays on screen, dimmed, until this one replaces it.
      setResult({
        seed: value,
        url: URL.createObjectURL(blob),
        version,
        target,
        bytes: blob.size,
        milliseconds: Math.round(performance.now() - started),
      });
      setStatus('done');
      // The address names the icon, so it can be shared; the language switch keeps it.
      const address = new URL(location.href);
      address.searchParams.set('seed', value);
      history.replaceState(history.state, '', address);
    } catch {
      if (!controller.signal.aborted) {
        setResult(null);
        setStatus('failed');
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  // A shared link opens on its icon.
  useEffect(() => {
    const shared = new URLSearchParams(location.search).get('seed');
    if (shared === null) return;
    setSeed(shared);
    void generate(shared);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Read the address once, on arrival.
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void generate(seed);
  }

  const number = (value: number, unit: 'millisecond' | 'byte') =>
    new Intl.NumberFormat(locale, {
      style: 'unit',
      unit,
      unitDisplay: unit === 'byte' ? 'long' : 'short',
    }).format(value);
  // The two header values are code; the measurements are words and numbers in the page's language.
  const details = [
    { term: words.version, detail: result?.version, code: true },
    { term: words.target, detail: result?.target, code: true },
    { term: words.time, detail: result && number(result.milliseconds, 'millisecond') },
    { term: words.size, detail: result && number(result.bytes, 'byte') },
  ];

  return (
    <div className="workbench">
      <figure className="preview" aria-busy={pending}>
        <div className="pane-heading">
          <span className="pane-title">{words.preview}</span>
          <span className="badge mono">{result ? '224 × 224 · PNG' : '5 × 5'}</span>
        </div>
        <div className="stage">
          <div
            className="tile"
            data-pending={pending ? '' : undefined}
            data-empty={result ? undefined : ''}
          >
            {result ? (
              // oxlint-disable-next-line next/no-img-element -- The PNG is already in memory as a blob URL.
              <img
                width={224}
                height={224}
                src={result.url}
                alt={`${words.image} · ${result.seed}`}
              />
            ) : (
              <div className="ghost" aria-hidden="true">
                {Array.from(ghostPattern, (bit, index) => (
                  <i key={index} className={bit === '1' ? 'on' : undefined} />
                ))}
              </div>
            )}
          </div>
        </div>
        <figcaption className="preview-caption">
          {pending || result ? (
            <bdi>{pending ? requested : result?.seed}</bdi>
          ) : (
            <p>{words.empty}</p>
          )}
          {result && !pending && (
            <a
              className="button button-secondary button-small"
              href={result.url}
              download={fileName(result.seed)}
            >
              <Icon name="download" />
              {words.download}
            </a>
          )}
        </figcaption>
      </figure>

      <div className="controls">
        <form action="/api/identicon" method="get" onSubmit={submit} noValidate>
          <div className="field">
            <div className="field-label">
              <label htmlFor="seed">{words.input}</label>
              <span className="counter mono" data-over={count > 64 ? '' : undefined}>
                {count} / 64
              </span>
            </div>
            <div className="seed-row">
              <input
                id="seed"
                name="seed"
                ref={input}
                type="text"
                dir="auto"
                value={seed}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="go"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'input-error' : 'input-hint'}
                onChange={(event) => {
                  setSeed(event.target.value);
                  setInvalid(false);
                }}
              />
              {invalid ? (
                <p role="alert" className="field-error" id="input-error">
                  <Icon name="circle-alert" />
                  {words.invalid}
                </p>
              ) : (
                <p className="hint" id="input-hint">
                  {words.hint}
                </p>
              )}
              <button
                className="button button-primary button-large"
                type="submit"
                disabled={pending}
              >
                {pending ? words.generating : words.generate}
                <Icon name="arrow-right" />
              </button>
            </div>
          </div>
          <div className="examples" role="group" aria-labelledby="examples-label">
            <span className="examples-label" id="examples-label">
              {words.examples}
            </span>
            {examples.map((example) => (
              <button
                key={example.text}
                type="button"
                lang={example.lang}
                className="button button-secondary button-small"
                disabled={pending}
                onClick={() => {
                  setSeed(example.text);
                  void generate(example.text);
                }}
              >
                {example.text}
              </button>
            ))}
          </div>
        </form>

        <section className="response" aria-labelledby="response-title">
          <div className="response-heading">
            <h2 id="response-title">{words.response}</h2>
            <output className="status-badge">
              <StatusGlyph status={status} />
              {words[status]}
            </output>
          </div>
          <p className="request-line mono" lang="en">
            <b>GET</b> /api/identicon
            {requested && (
              <>
                ?seed=<bdi>{requested}</bdi>
              </>
            )}
          </p>
          {status === 'failed' && (
            <div className="alert" role="alert">
              <Icon name="circle-alert" />
              <div className="alert-body">
                <div>
                  <p className="alert-title">{words.errorTitle}</p>
                  <p className="alert-description">{words.error}</p>
                </div>
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() => void generate(requested ?? seed)}
                >
                  <Icon name="rotate-cw" />
                  {words.retry}
                </button>
              </div>
            </div>
          )}
          <dl className="details">
            {details.map(({ term, detail, code }) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd
                  className={code && detail ? 'mono' : undefined}
                  data-empty={detail ? undefined : ''}
                >
                  {detail ?? '—'}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}
