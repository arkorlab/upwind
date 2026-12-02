'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';

const copy = {
  en: {
    input: 'Seed text',
    hint: 'The same text always produces the same icon.',
    generate: 'Generate icon',
    generating: 'Generating…',
    preview: 'Example pattern',
    output: 'Generated PNG',
    image: 'Symmetric pixel icon for',
    response: 'Go response',
    version: 'Go version',
    target: 'Build target',
    idle: 'Awaiting request',
    pending: 'Waiting for Go…',
    done: 'PNG received',
    failed: 'Request failed',
    invalid: 'Enter 1–64 characters. Spaces at the beginning and end are ignored.',
    error: 'The PNG could not be loaded. Try generating it again.',
  },
  ja: {
    input: '元になる文字列',
    hint: '同じ文字列からは、いつも同じアイコンができます。',
    generate: 'アイコンを生成',
    generating: '生成中…',
    preview: 'パターンの見本',
    output: '生成した PNG',
    image: 'この文字列から生成した左右対称のアイコン',
    response: 'Go の応答',
    version: 'Go バージョン',
    target: '実行対象',
    idle: 'リクエスト前',
    pending: 'Go の応答を待っています…',
    done: 'PNG を受信',
    failed: 'リクエスト失敗',
    invalid: '前後の空白を除いて、1〜64 文字で入力してください。',
    error: 'PNG を読み込めませんでした。もう一度生成してください。',
  },
} as const;

const examplePattern = ['01010', '11011', '10101', '01110', '01010'].join('');
type Result = { seed: string; url: string; version: string; target: string };

function codePointCount(value: string) {
  let count = value.length;
  for (const character of value) {
    if (character.length === 2) count--;
  }
  return count;
}

export default function Generator({ locale }: { locale: 'en' | 'ja' }) {
  const words = copy[locale];
  const [seed, setSeed] = useState('upwind');
  const [result, setResult] = useState<Result | null>(null);
  const [status, setStatus] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle');
  const [invalid, setInvalid] = useState(false);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Keep the first through the last non-space character, using Go's Unicode White_Space property.
  const trimmed = seed.match(/\P{White_Space}(?:.*\P{White_Space})?/su)?.[0] ?? '';
  const count = codePointCount(trimmed);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    if (count === 0 || count > 64) {
      setInvalid(true);
      input.current?.focus();
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setResult(null);
    setStatus('pending');
    try {
      const query = new URLSearchParams({ seed: trimmed });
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
      if (!controller.signal.aborted) {
        setResult({ seed: trimmed, url: URL.createObjectURL(blob), version, target });
        setStatus('done');
      }
    } catch {
      if (!controller.signal.aborted) setStatus('failed');
    } finally {
      request.current = null;
    }
  }

  return (
    <div className="workbench">
      <figure className="proof">
        <div className="proof-label">
          <span>{result ? words.output : words.preview}</span>
          <span>{result ? '224 × 224 px' : '5 × 5'}</span>
        </div>
        <div className="proof-stage">
          <div className="print">
            {result ? (
              // oxlint-disable-next-line next/no-img-element -- The PNG is already in memory as a blob URL.
              <img
                width={224}
                height={224}
                src={result.url}
                alt={`${words.image} · ${result.seed}`}
              />
            ) : (
              <div className="example-pattern" aria-hidden="true">
                {Array.from(examplePattern, (bit, index) => (
                  <i key={index} className={bit === '1' ? 'ink' : undefined} />
                ))}
              </div>
            )}
          </div>
        </div>
        <figcaption className="proof-caption">
          {result ? <bdi>{result.seed}</bdi> : <code>GET /api/identicon</code>}
        </figcaption>
      </figure>

      <div className="controls">
        <form action="/api/identicon" method="get" onSubmit={generate} noValidate>
          <div className="input-label">
            <label htmlFor="seed">{words.input}</label>
            <span className="counter">{count} / 64</span>
          </div>
          <input
            id="seed"
            name="seed"
            ref={input}
            type="text"
            dir="auto"
            value={seed}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'input-error' : 'input-hint'}
            onChange={(event) => {
              setSeed(event.target.value);
              setInvalid(false);
            }}
          />
          <p className="hint" id="input-hint">
            {words.hint}
          </p>
          {invalid && (
            <p role="alert" className="error" id="input-error">
              {words.invalid}
            </p>
          )}
          <button className="generate" type="submit" disabled={status === 'pending'}>
            {status === 'pending' ? words.generating : words.generate}
            <span aria-hidden="true">→</span>
          </button>
        </form>
        <section className="response">
          <div className="response-title">
            <h2>{words.response}</h2>
            <output className="status" data-state={status}>
              {words[status]}
            </output>
          </div>
          {status === 'failed' && (
            <p className="error" role="alert">
              {words.error}
            </p>
          )}
          <dl>
            <div>
              <dt>{words.version}</dt>
              <dd>{result?.version ?? '—'}</dd>
            </div>
            <div>
              <dt>{words.target}</dt>
              <dd>{result?.target ?? '—'}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
