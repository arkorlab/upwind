'use client';

import { type SubmitEvent, useCallback, useEffect, useRef, useState } from 'react';

import type { Locale } from '../lib/locale';

// The landing page shows this one precomputed palette without making an HTTP request.
const example = ['#7C3521', '#B95031', '#F76A41', '#F98F71', '#FBB5A0'] as const;
const presets = ['#F76A41', '#458F88', '#7863A7'] as const;
const hex = /^#?(?:[a-f\d]{3}|[a-f\d]{6})$/i;
const copy = {
  en: {
    preview: 'Palette',
    example: 'Sample palette',
    generated: 'Generated palette',
    base: 'Base color',
    picker: 'Open color picker',
    hint: 'Enter 3 or 6 HEX digits, or use the color picker.',
    generate: 'Generate palette',
    generating: 'Generating…',
    invalid: 'Enter a HEX color such as #abc or #F76A41.',
    failed: 'Could not load the SVG. Try generating it again.',
    presets: 'Try a color',
    names: ['Clay', 'Lagoon', 'Iris'],
    download: 'Download SVG',
    runtime: 'Rust target',
  },
  ja: {
    preview: 'パレット',
    example: '配色見本',
    generated: '生成したパレット',
    base: '基準色',
    picker: 'カラーピッカーを開く',
    hint: '3 桁か 6 桁の HEX を入力するか、カラーピッカーから選んでください。',
    generate: 'パレットを生成',
    generating: '生成中…',
    invalid: '#abc や #F76A41 のような HEX カラーを入力してください。',
    failed: 'SVG を読み込めませんでした。もう一度生成してください。',
    presets: '色を試す',
    names: ['テラコッタ', 'ラグーン', 'アイリス'],
    download: 'SVG を保存',
    runtime: 'Rust の実行対象',
  },
} as const;

type PaletteImage = {
  colors: string[];
  url: string;
  arch: string;
  bytes: number;
};

function pickerColor(value: string) {
  if (!hex.test(value)) return example[2];
  const digits = value.replace(/^#/, '');
  return '#' + (digits.length === 3 ? digits.replace(/./g, '$&$&') : digits);
}

export default function Palette({ locale }: { locale: Locale }) {
  const words = copy[locale];
  const [color, setColor] = useState<string>(example[2]);
  const [result, setResult] = useState<PaletteImage | null>(null);
  const [status, setStatus] = useState<'idle' | 'pending' | 'invalid' | 'failed'>('idle');
  const current = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const generate = useCallback(async (value: string) => {
    current.current?.abort();
    if (!hex.test(value)) {
      setStatus('invalid');
      return;
    }
    const request = new AbortController();
    current.current = request;
    setStatus('pending');
    try {
      const query = new URLSearchParams({ color: value });
      const response = await fetch(`/api/palette?${query}`, { signal: request.signal });
      const arch = response.headers.get('X-Rust-Arch');
      if (
        !response.ok ||
        response.headers.get('Content-Type')?.split(';')[0] !== 'image/svg+xml' ||
        !arch
      ) {
        throw new Error('Expected a Rust SVG response');
      }
      const blob = await response.blob();
      // The SVG's labels double as accessible text for the image. Rust is the source of every shade.
      const svg = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
      const colors = Array.from(svg.querySelectorAll('text'), (label) => label.textContent ?? '');
      if (colors.length !== 5 || colors.some((label) => !/^#[A-F\d]{6}$/.test(label))) {
        throw new Error('Expected five HEX labels');
      }
      if (request.signal.aborted) return;
      const page = new URL(location.href);
      page.searchParams.set('color', colors[2].slice(1));
      history.replaceState(history.state, '', page);
      setResult({ url: URL.createObjectURL(blob), arch, bytes: blob.size, colors });
      setStatus('idle');
    } catch {
      if (!request.signal.aborted) setStatus('failed');
    }
  }, []);

  useEffect(() => {
    const shared = new URLSearchParams(location.search).get('color');
    if (shared !== null) {
      // Keep an invalid shared input editable without putting an unbounded URL into the text field.
      setColor(shared.slice(0, 7));
      void generate(shared);
    }
    return () => current.current?.abort();
  }, [generate]);
  useEffect(() => {
    if (result) return () => URL.revokeObjectURL(result.url);
  }, [result]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hex.test(color)) field.current?.focus();
    void generate(color);
  }

  function edit(value: string) {
    current.current?.abort();
    setColor(value);
    setStatus('idle');
  }

  const colors = result?.colors ?? example;
  const invalid = status === 'invalid';
  const pending = status === 'pending';
  const name = result ? words.generated : words.example;

  return (
    <div className="workbench">
      <figure className="proof" aria-busy={pending}>
        <div className="sheet-top">
          <h2>{words.preview}</h2>
          <span className="sheet-base">
            <span className="swatch-dot" style={{ backgroundColor: colors[2] }} />
            {colors[2]}
          </span>
        </div>
        {result ? (
          // oxlint-disable-next-line next/no-img-element -- Display the same SVG blob offered for download.
          <img
            src={result.url}
            className="palette-image"
            width={750}
            height={260}
            alt={`${name} · ${colors.join(', ')}`}
          />
        ) : (
          <ol className="sample-swatches" aria-label={name}>
            {example.map((shade) => (
              <li key={shade}>
                <span className="sample-band" style={{ backgroundColor: shade }} />
                <span className="sample-label">{shade}</span>
              </li>
            ))}
          </ol>
        )}
        <figcaption className="sheet-bottom">
          <output aria-live="polite">
            {pending
              ? words.generating
              : result
                ? `${words.runtime} · ${result.arch} · ${result.bytes.toLocaleString(locale)} B`
                : words.example}
          </output>
          {result && (
            <a
              className="download"
              href={result.url}
              download={`palette-${result.colors[2].slice(1)}.svg`}
            >
              <span aria-hidden="true">↓</span> {words.download}
            </a>
          )}
        </figcaption>
      </figure>

      <form action="/api/palette" method="get" className="controls" onSubmit={submit} noValidate>
        <label className="field-label" htmlFor="color">
          {words.base}
        </label>
        <div className="color-inputs">
          <input
            type="color"
            value={pickerColor(color)}
            aria-label={words.picker}
            onChange={(event) => edit(event.target.value.toUpperCase())}
          />
          <input
            ref={field}
            name="color"
            id="color"
            type="text"
            value={color}
            maxLength={7}
            autoComplete="off"
            autoCapitalize="characters"
            enterKeyHint="go"
            spellCheck={false}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'color-error' : 'color-hint'}
            onChange={(event) => edit(event.target.value)}
          />
        </div>
        <p className="hint" id="color-hint">
          {words.hint}
        </p>
        {invalid && (
          <p className="error" role="alert" id="color-error">
            {words.invalid}
          </p>
        )}
        {status === 'failed' && (
          <p className="error" role="alert">
            {words.failed}
          </p>
        )}
        <button className="primary" type="submit" disabled={pending}>
          {pending ? words.generating : words.generate}
          <span aria-hidden="true">→</span>
        </button>
        <div className="presets" role="group" aria-label={words.presets}>
          {presets.map((preset, index) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setColor(preset);
                void generate(preset);
              }}
            >
              <span className="swatch-dot" style={{ backgroundColor: preset }} />
              {words.names[index]}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}
