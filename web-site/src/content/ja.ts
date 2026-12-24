import type { Copy } from './copy.ts';

/**
 * The site in Japanese, served under `/ja`.
 *
 * A translation of what the English says, not a gloss of it: the sentences are Japanese sentences,
 * and the names — `next build`, `upwind dev`, `.arkor/` — are the same names, because they are what
 * a reader types.
 */
export const ja = {
  meta: {
    title: 'Upwind — Next.js を Cloudflare Workers にデプロイするアダプター',
    description:
      'Upwind は、Arkor が開発するオープンソースの Next.js デプロイアダプターです。プロジェクトの next build を Next.js の Adapter API を通じて実行し、その成果物を Cloudflare Workers または Node.js で動かします。Next.js 16.2 以降の 16 系に対応しています。',
    siteName: 'Upwind',
    ogImageAlt:
      'Upwind — Cloudflare Workers と Node.js 向けの、オープンソースの Next.js デプロイアダプター',
  },
  nav: {
    skipToContent: '本文へ',
    docs: 'ドキュメント',
    repository: 'GitHub',
    npm: 'npm',
  },
  hero: {
    tagline: 'Cloudflare Workers と Node.js 向けの、オープンソースの Next.js デプロイアダプター。',
    body: 'Upwind は Next.js の Adapter API を通じてプロジェクトの `next build` の中で動作し、すべてのルート情報、プリレンダー済みの出力と静的ファイル、アプリのコードを実行する Function をデプロイ用のバンドルにまとめます。プリレンダー済みの出力と静的ファイルは、内容のハッシュで識別します。バンドルの生成に外部サービスとの通信や認証情報は不要です。成果物は 1 つのディレクトリーにまとまります。`upwind deploy` で自分の Cloudflare アカウントにデプロイすることも、ほかのホストに渡すこともできます。',
    commandCaption: 'アプリを作る',
    commandNote:
      'Tailwind 4 と Upwind を設定済みの Next.js 16 アプリを作成し、依存パッケージをインストールします。',
    primary: 'GitHub で読む',
    secondary: 'npm のパッケージ',
  },
  bundle: {
    title: 'ビルドが書き出すもの',
    body: 'Next.js は Adapter API を通じて、ビルド前に `modifyConfig`、ビルド後に `onBuildComplete` を呼び出します。デプロイに必要な成果物はすべて `.arkor/` ディレクトリーに書き出されます。',
    items: [
      {
        term: '`bundle.json`',
        description:
          'エントリーポイント、プリレンダー済みの出力、ルーティングテーブル、ヘッダーのルール、キャッシュの有効期間に関する設定を記録します。配信する内容や、Function を経由せずにストレージから配信できるものが分かります。',
      },
      {
        term: '内容のハッシュで識別する blob',
        description:
          'プリレンダー済みのシェルと静的ファイルは、内容のハッシュで識別します。変更が 1 ページだけなら、デプロイ時に転送するのはその blob だけです。',
      },
      {
        term: '`app` Function',
        description:
          'アプリのコードを、ページ、Route Handler、キャッシュとともにバンドルした Function です。',
      },
      {
        term: '`middleware` Function',
        description:
          'プロジェクトの `proxy.ts` は独立した Function としてビルドされます。rewrite だけで処理できるリクエストでは、アプリを起動しません。',
      },
    ],
    note: 'アダプターは外部サービスと通信しないため、バンドルの生成にアカウントは不要です。',
  },
  dev: {
    title: 'ローカル開発時のリクエスト処理',
    body: '本番環境では、プラットフォーム用のパスへのリクエストはエッジが処理します。`next dev` ではエッジを使わないため、ローカルでは `upwind dev` がこの役割を担います。ポートでリクエストを受け付け、Upwind 用のパスには直接応答し、それ以外はプロジェクトの Next.js に渡します。開発用バンドラー、HMR、エラーオーバーレイは Next.js のものをそのまま使います。',
    endpoints: [
      {
        term: '`/__upwind`',
        description:
          '実行中の各バージョン、待ち受けアドレス、プロジェクトのディレクトリー、使用するアダプターを確認できます。',
      },
      {
        term: '`/__upwind/health`',
        description: 'Next.js の準備ができると `200`、起動中は `503` を返します。',
      },
    ],
    note: 'これらのパスにはアプリではなく Upwind が直接応答するため、アプリのコンパイル中やコンパイルに失敗した場合でも応答します。',
  },
  serves: {
    title: '配信できるもの',
    body: 'アプリで使っている機能にかかわらず、1 回のビルドで 1 つのバンドルを生成します。',
    items: [
      {
        term: 'App Router',
        description:
          'Server Components とストリーミングに対応しています。プリレンダー済みのシェルをストレージから配信し、Function が残りのレンダリングを引き継ぎます。',
      },
      {
        term: 'Pages Router',
        description:
          'クライアント側のルーターが要求する `_next/data` の出力も、ビルド ID を含むパスから配信します。',
      },
      {
        term: '画像',
        description:
          '`/_next/image` では、アプリで設定した形式とサイズに合わせてエッジで画像を最適化します。',
      },
      {
        term: '`proxy.ts`',
        description:
          'プロジェクトの proxy は独立した Function として、リクエストがアプリに届く前に実行されます。',
      },
      {
        term: '定期実行',
        description:
          '`next.config` と同じディレクトリーで宣言した cron ジョブをビルド時に検証し、検証に通ったものをバンドルに含めます。',
      },
      {
        term: '静的エクスポート',
        description:
          '`output: export` でも同じ形式のバンドルを生成します。サーバー側の成果物は含まれず、すべてのページをストレージから配信します。',
      },
      {
        term: 'WebAssembly',
        description:
          'コンパイル済みのモジュールは、それを読み込むコードを含む Function と一緒にデプロイされます。',
      },
      {
        term: '`next/og`',
        description:
          'Open Graph 画像は、静的ルートではビルド時に、動的ルートでは Function で生成します。このページを共有したときに表示されるカードもその一例です。',
      },
    ],
    rangeLabel: 'Next.js',
    rangeNote:
      'アダプターが Next.js の出力を正しく書き換えられるか、対応範囲のすべてのリリースと canary 版で検証しています。',
  },
  packages: {
    title: '全パッケージを同じバージョンで公開',
    body: 'すべてのパッケージを 1 つの署名付きタグから、同じバージョンで公開します。プロジェクトの作成に使うツールと、作成したプロジェクトを動かすツールは、同じリリースを基準に揃います。',
    summaries: {
      upwind:
        'Upwind の CLI です。`upwind dev` はリクエストを受け付け、Upwind 用のパス以外はプロジェクトの Next.js に渡します。`upwind build` はアダプターを明示してプロジェクトの `next build` を実行します。',
      adapter:
        '`next build` で動作し、バンドルを生成して、アプリの配信に使う Function を組み立てます。',
      runtime:
        'デプロイ先の Function に組み込まれるランタイムです。アプリの配信に必要なルーティングテーブル、middleware、プリレンダー済みの出力、キャッシュを扱います。',
      core: '各パッケージが共有する仕様です。バンドルの形式、キャッシュに関する用語、エッジと Function 間のプロトコルを定義します。',
      sdk: 'アプリに割り当てられた D1、KV、R2 に、ローカルでもデプロイ先でも追加設定なしで同じコードからアクセスできます。',
      auth: 'Better Auth を追加設定なしで利用できます。アプリと同じ場所に置いた設定を読み込み、プロジェクトのデータベースを渡します。開発時に OAuth の認証情報も署名鍵も設定していない場合は、Upwind がプロバイダーとして応答するため、リクエストがローカル環境の外に出ることはありません。',
      create: '`pnpm create upwind` コマンドと、アプリのひな形を提供します。',
    },
    npmLabel: 'npm',
    readmeLabel: 'Readme',
  },
  status: {
    title: '1.0 リリース前',
    body: 'Upwind は開発の初期段階にあります。利用前に以下の点をご確認ください。',
    points: [
      'デプロイ用バンドルには独自のバージョンがあり、形式が安定するまでは変更されることがあります。',
      'どのリリースにも、直前のマイナーバージョンとの互換レイヤーは含まれません。',
      '開発チームが把握していないビルドの事例が、特に参考になります。アプリで使っている機能のうち、Upwind ではまだ配信できないものがあれば教えてください。',
    ],
    licence: { label: 'ライセンス', conjunction: 'または', note: '（利用者が選べます）' },
    contributing: 'コントリビューションガイド',
    issues: '不具合を報告する',
  },
  footer: {
    builtWith:
      'Upwind は Arkor が開発しています。このサイトは Next.js アプリです。`upwind build` でビルドし、Arkor でホストしています。',
    docs: 'ドキュメント',
    repository: 'GitHub',
    npm: 'npm',
    licence: 'ライセンス',
  },
  notFound: {
    title: 'ページが見つかりません',
    body: '指定されたアドレスにはページがありません。',
    home: 'トップへ戻る',
  },
} satisfies Copy;
