import type { ReactNode } from 'react';

import type { Locale } from '@/i18n/locales.ts';

import { cx } from './cx.ts';
import { Icon } from './icon.tsx';

/**
 * `::diagram{name="…" alt="…"}` — the few pictures the documentation needs, drawn in the page's own
 * type and surfaces rather than as images: they follow the scheme, scale with the text, and wrap on
 * a phone. Each is a figure whose `alt` is said once, as its accessible name; the boxes inside are
 * hidden from assistive technology, which would otherwise read them as a jumble of labels.
 *
 * The lines between boxes are connectors — what the diagram says — not the decorative borders
 * Arkor keeps to 1px and to the edges of surfaces.
 */

const labels = {
  build: {
    en: 'upwind build · on your machine or in CI',
    ja: 'upwind build · 手元の環境または CI',
  },
  app: { en: 'Your Next.js app', ja: '開発中の Next.js アプリ' },
  bundle: {
    en: '.arkor/ · one directory, the deployment bundle',
    ja: '.arkor/ · デプロイ用バンドルを 1 つのディレクトリーに集約',
  },
  hash: { en: 'named by content hash', ja: '内容のハッシュで命名' },
  code: { en: 'your code', ja: 'アプリのコード' },
  proxy: { en: 'when there is a proxy.ts', ja: 'proxy.ts がある場合' },
  upload: {
    en: 'uploaded by upwind deploy, or taken by a host',
    ja: 'upwind deploy でアップロード、またはホストに引き渡し',
  },
  host: { en: 'A host, at request time', ja: 'リクエストを受けたホスト' },
  edge: { en: 'edge', ja: 'エッジ' },
  storage: { en: 'storage', ja: 'ストレージ' },
  staticFiles: {
    en: 'static files · prerendered shells',
    ja: '静的ファイル・プリレンダリング済みのシェル',
  },
  rendering: { en: 'rendering · PPR resume', ja: 'レンダリング・PPR の再開' },
  request: { en: 'A request arrives', ja: 'リクエストの受信' },
  browser: { en: 'Browser', ja: 'ブラウザー' },
  routes: { en: "reads bundle.json's routes", ja: 'bundle.json のルートを読み取る' },
  middleware: { en: '1 · Middleware, if any', ja: '1 · ミドルウェアがある場合' },
  redirect: { en: 'redirect · rewrite · answer', ja: 'リダイレクト・書き換え・応答' },
  file: { en: '2 · A file or a prerender', ja: '2 · ファイルまたはプリレンダリング結果' },
  cachedObject: { en: 'static file, shell, ISR entry', ja: '静的ファイル、シェル、ISR エントリー' },
  dynamic: { en: '3 · Anything dynamic', ja: '3 · 動的な処理' },
  headers: { en: 'x-arkor-* headers', ja: 'x-arkor-* ヘッダー' },
  readWrite: { en: 'the app Function reads and writes', ja: 'app Function が読み書き' },
  bindings: {
    en: 'Bindings, through @stayingupwind/sdk',
    ja: '@stayingupwind/sdk 経由で使うバインディング',
  },
  dev: { en: 'upwind dev · one port', ja: 'upwind dev · 1 つのポート' },
  frontDoor: { en: 'front door', ja: 'フロントドア' },
  health: { en: 'status and health', ja: '実行状況とヘルスチェック' },
  status: { en: 'answered by the front door', ja: 'フロントドアが応答' },
  otherRequests: { en: 'everything else', ja: 'その他のリクエスト' },
  tools: { en: 'Turbopack, HMR, error overlay', ja: 'Turbopack、HMR、エラーオーバーレイ' },
  devServer: { en: 'your Next.js dev server', ja: 'プロジェクトの Next.js 開発サーバー' },
  readStorage: {
    en: 'your code reads storage through @stayingupwind/sdk',
    ja: 'アプリが @stayingupwind/sdk 経由でストレージを読み取る',
  },
  state: {
    en: '.upwind/ · local state, kept between runs',
    ja: '.upwind/ · 再起動後も残るローカルの状態',
  },
} satisfies Record<string, Record<Locale, string>>;

interface DrawingProps {
  readonly locale: Locale;
}

function Node({
  children,
  note,
  strong = false,
}: {
  readonly children: ReactNode;
  readonly note?: string;
  readonly strong?: boolean;
}): ReactNode {
  return (
    <span
      className={cx(
        'inline-flex min-w-0 flex-col rounded-ui border-ui px-ui-related py-2 text-center',
        strong ? 'border-fg bg-inverse-bg text-inverse-fg' : 'border-border bg-bg',
      )}
    >
      <span className="font-mono text-ui-caption font-medium">{children}</span>
      {note === undefined ? null : (
        <span className={cx('text-[0.6875rem]/4', strong ? 'opacity-80' : 'text-muted')}>
          {note}
        </span>
      )}
    </span>
  );
}

function Panel({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="rounded-ui border-ui border-line bg-surface p-ui-stack">
      <p className="mb-ui-related text-ui-caption font-medium text-muted">{title}</p>
      <div className="flex flex-wrap items-center gap-ui-inline">{children}</div>
    </div>
  );
}

function Right(): ReactNode {
  return <Icon name="arrow-right" className="size-4 text-muted" />;
}

function Down({ label }: { readonly label?: string }): ReactNode {
  return (
    <div className="flex items-center justify-center gap-ui-inline py-ui-inline text-ui-caption text-muted">
      <Icon name="arrow-right" className="size-4 rotate-90" />
      {label === undefined ? null : <span>{label}</span>}
    </div>
  );
}

function Branch({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-ui-inline">
      <span className="inline-flex items-center gap-1 text-ui-caption text-muted">
        <Icon name="arrow-right" className="size-3.5" />
        {label}
      </span>
      <Right />
      {children}
    </div>
  );
}

function Architecture({ locale }: DrawingProps): ReactNode {
  return (
    <>
      <Panel title={labels.build[locale]}>
        <Node>{labels.app[locale]}</Node>
        <Right />
        <Node>next build</Node>
        <Right />
        <Node note="Adapter API" strong>
          @stayingupwind/adapter
        </Node>
      </Panel>
      <Down />
      <Panel title={labels.bundle[locale]}>
        <Node>bundle.json</Node>
        <Node note={labels.hash[locale]}>blobs</Node>
        <Node note={labels.code[locale]}>app Function</Node>
        <Node note={labels.proxy[locale]}>middleware Function</Node>
      </Panel>
      <Down label={labels.upload[locale]} />
      <div className="rounded-ui border-ui border-line bg-surface p-ui-stack">
        <p className="mb-ui-related text-ui-caption font-medium text-muted">
          {labels.host[locale]}
        </p>
        <div className="flex flex-wrap items-start gap-ui-stack">
          <Node strong>{labels.edge[locale]}</Node>
          <div className="flex min-w-0 flex-col gap-ui-inline">
            <Branch label={labels.staticFiles[locale]}>
              <Node>{labels.storage[locale]}</Node>
            </Branch>
            <Branch label="proxy.ts">
              <Node>middleware Function</Node>
            </Branch>
            <Branch label={labels.rendering[locale]}>
              <Node>app Function</Node>
            </Branch>
          </div>
        </div>
      </div>
    </>
  );
}

function Request({ locale }: DrawingProps): ReactNode {
  return (
    <>
      <Panel title={labels.request[locale]}>
        <Node>{labels.browser[locale]}</Node>
        <Right />
        <Node strong note={labels.routes[locale]}>
          {labels.edge[locale]}
        </Node>
      </Panel>
      <Down />
      <div className="grid gap-ui-stack sm:grid-cols-3">
        <Panel title={labels.middleware[locale]}>
          <Node note={labels.redirect[locale]}>middleware Function</Node>
        </Panel>
        <Panel title={labels.file[locale]}>
          <Node note={labels.cachedObject[locale]}>{labels.storage[locale]}</Node>
        </Panel>
        <Panel title={labels.dynamic[locale]}>
          <Node note={labels.headers[locale]}>app Function</Node>
        </Panel>
      </div>
      <Down label={labels.readWrite[locale]} />
      <Panel title={labels.bindings[locale]}>
        <Node note="D1">db</Node>
        <Node note="Workers KV">kv</Node>
        <Node note="R2">blob</Node>
        <Node note="Workers AI">ai</Node>
        <Node>Durable Objects</Node>
      </Panel>
    </>
  );
}

function Development({ locale }: DrawingProps): ReactNode {
  return (
    <>
      <Panel title={labels.dev[locale]}>
        <Node>{labels.browser[locale]}</Node>
        <Right />
        <Node strong note="localhost:3000">
          {labels.frontDoor[locale]}
        </Node>
      </Panel>
      <Down />
      <div className="grid gap-ui-stack sm:grid-cols-2">
        <Panel title="/__upwind/*">
          <Node note={labels.health[locale]}>{labels.status[locale]}</Node>
        </Panel>
        <Panel title={labels.otherRequests[locale]}>
          <Node note={labels.tools[locale]}>{labels.devServer[locale]}</Node>
        </Panel>
      </div>
      <Down label={labels.readStorage[locale]} />
      <Panel title={labels.state[locale]}>
        <Node note="D1">db</Node>
        <Node note="KV">kv</Node>
        <Node note="R2">blob</Node>
        <Node>Durable Objects</Node>
      </Panel>
    </>
  );
}

const DIAGRAMS: Record<string, (props: DrawingProps) => ReactNode> = {
  architecture: Architecture,
  request: Request,
  development: Development,
};

export const DIAGRAM_NAMES: readonly string[] = Object.keys(DIAGRAMS);

export function Diagram({
  locale,
  name,
  alt,
}: {
  readonly locale: Locale;
  readonly name: string;
  readonly alt: string;
}): ReactNode {
  const Drawing = DIAGRAMS[name];
  if (Drawing === undefined) {
    return null;
  }
  return (
    <figure role="img" aria-label={alt} className="my-8 min-w-0">
      <div aria-hidden="true">
        <Drawing locale={locale} />
      </div>
      <figcaption className="mt-ui-related text-reading-caption text-muted">{alt}</figcaption>
    </figure>
  );
}
