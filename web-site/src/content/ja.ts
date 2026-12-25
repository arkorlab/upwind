import type { Copy } from './copy.ts';

const DOCS = 'https://www.stayingupwind.com/docs';
const SKILL = 'https://www.stayingupwind.com/SKILL.md';

/* コーディングエージェントに渡すプロンプト。構成は `en.ts` と同じ。 */
const CHECK = `Upwind のリポジトリーのクローンではなく、私のアプリで作業してください。このワークスペースに Next.js アプリが複数ある場合は、どれを対象にするか私に確認してください。

1. ${SKILL}（英語）を読み、その手順 1 の読み取り専用の診断（\`upwind migrate --dry-run --json\`）を、そこに書かれたコマンドでアプリに対して実行してください。コマンドはアプリのディレクトリーではなく、空のディレクトリーから始めます。アプリには何も書き込まず、何もインストールせず、アプリのコードも実行しません。
2. 記憶ではなくその出力をもとに、検出された Next.js と Node.js のバージョンと Upwind の対応状況、各ファイルの変更内容、私に残される手順をすべて報告してください。`;

const LIMITS = `ファイルの編集、Next.js のアップグレード、サインイン、デプロイはしないでください。確認できなかったことも伝えてください。コマンドが 1 つ成功しただけで、アプリが動くと判断しないでください。

報告のあと、SKILL.md の手順 2 から 4 に沿って、アプリの使い捨てのコピーで試すことを提案してください。始める前に私の返事を待ってください。`;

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
  agent: {
    title: 'あなたの Next.js アプリは Cloudflare Workers で動きますか？',
    body: 'アプリも `next build` もそのまま使えます。何が変わるのかをコーディングエージェントに調べさせ、使い捨てのコピーで試せます。その間、あなたのファイルは変更されません。',
    goalsLabel: '何をしますか？',
    goals: {
      try_app: {
        label: '既存のアプリで試す',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を私の既存の Next.js アプリで試し、Cloudflare Workers で動かせるかを報告してください。

${SKILL}（英語）の手順 1 から 4 に従ってください。Upwind のリポジトリーのクローンではなく、私のアプリで作業してください。このワークスペースに Next.js アプリが複数ある場合は、どれを対象にするか私に確認してください。

1. 最初に、そこに書かれたコマンドでアプリを診断してください。コマンドは空のディレクトリーから始めます。診断（\`upwind migrate --dry-run --json\`）はアプリに何も書き込みません。アプリが対応していない場合は、作業を止めて理由を伝えてください。
2. 対応している場合は、使い捨てのコピーでビルドと確認を行い、実際のページを開いてください。
3. 応答したページとその内容、失敗したこと、私に残される手順、試していないことを報告してください。コマンドが 1 つ成功しただけで、アプリが動くと判断しないでください。

私のプロジェクトのファイルの編集、Next.js のアップグレード、サインイン、デプロイはしないでください。`,
      },
      keep_vercel: {
        label: 'Vercel を残したまま試す',
        prompt: `私の Next.js アプリは Vercel にデプロイしており、今後も Vercel へのデプロイを続けます。Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って、Cloudflare Workers 向けにもビルドするには何が必要か確認してください。

${CHECK}
3. ${DOCS}/deploy/vercel.ja.md を読み、Vercel 以外でだけ Upwind のアダプターを指定する \`next.config\` の変更を見せてください。
4. ストレージ、Cron Jobs、\`vercel.json\` の設定など、アプリが使っている Vercel の機能と、それぞれ Cloudflare で何が必要になるかを挙げてください。

\`vercel.json\`、\`.vercel/\`、Vercel のプロジェクト設定は変更しないでください。${LIMITS}`,
      },
      opennext: {
        label: 'OpenNext から移行する',
        prompt: `私の Next.js アプリは OpenNext を使って Cloudflare で動いています。Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）に移行できるか確認してください。

${CHECK}
3. アプリ内の \`getCloudflareContext\` の呼び出しをすべて挙げ、それぞれの置き換え先を示してください。Wrangler の設定にあるバインディングもすべて挙げ、出力での分類（ready、manual、not supported、not needed）を示してください。
4. OpenNext の設定のうち、不要になるものを教えてください。削除はしないでください。

現在動いているデプロイには触れないでください。${LIMITS}`,
      },
      cache_components: {
        label: 'Cache Components を使う',
        prompt: `私のアプリで Next.js の Cache Components を使い、Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って Cloudflare Workers で動かしたいと考えています。

${CHECK}
3. ${DOCS}/concepts/caching.ja.md を読んでください。アプリの \`next.config\` で \`cacheComponents\` が有効か、\`"use cache"\`、\`cacheLife\`、\`cacheTag\` をどこで使っているか、各エントリーが何によって無効化されるかを教えてください。
4. 無効化をどうテストするかを示してください。ページが 200 を返しても、\`revalidateTag\` や \`updateTag\` のあとに内容が変わる証拠にはなりません。

${LIMITS}`,
      },
      debug: {
        label: 'エラーを調べる',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使っている私の Next.js アプリで問題が起きています。原因を調べてください。どのコマンドまたはページが、どのように失敗するのかを私が伝えていない場合は、先に確認してください。

1. Upwind のリポジトリーのクローンではなく、私のアプリで作業してください。問題を一度再現し、出力をすべて残してください。
2. ${DOCS}/resources/troubleshooting.ja.md で、出たメッセージを探してください。
3. インストールされている Node.js、\`next\`、\`upwind\`、\`@stayingupwind/adapter\` のバージョンを確認してください。最後の 2 つは同じバージョンである必要があります。
4. 原因とその根拠、次に最小限の修正を教えてください。確信がない場合はそう伝え、何を調べれば分かるかを示してください。

結果が変わると考える理由がないまま、同じコマンドを繰り返さないでください。私が同意するまで、ファイルの編集、パッケージのアップグレード、サインイン、デプロイはしないでください。私に見せる内容にシークレットを含めないでください。`,
      },
      new_app: {
        label: '新しいアプリを作る',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って、新しい Next.js アプリを作成してください。先にアプリの名前を私に確認してください。

1. ${DOCS}/get-started/quick-start.ja.md を読んでください。Node.js は 24.10 以降が必要です。満たしていない場合は、作業を止めて伝えてください。
2. \`npm create upwind@latest <名前>\` を実行してください。私が別のパッケージマネージャーを使っている場合は、それに合わせてください。既存のアプリの中や、ファイルのあるディレクトリーには作成しないでください。
3. \`dev\` スクリプトを起動し、そのポートの \`/__upwind/health\` が 200 を返すまで待ってからページを開き、最後にサーバーを止めてください。
4. \`build\` スクリプトを実行し、続けて \`upwind preview --check\` を実行してください。
5. 作成されたもの、インストールされたバージョン、各手順の出力のうち私が知っておくべきことを報告してください。

サインインやデプロイはしないでください。`,
      },
    },
    repositoryLabel: 'あなたのアプリの GitHub リポジトリー（任意）',
    repositoryHint:
      'Upwind のリポジトリーではありません。下のプロンプトと、エージェントを開くリンクに追加されます。このページがリポジトリーの内容を取得することも、入力をほかに送ることもありません。',
    repositoryInvalid:
      '`owner/name` の形で入力するか、GitHub のアドレスを貼り付けてください。それまではプロンプトに追加されません。',
    repositoryUpwind:
      'これは Upwind 自身のリポジトリーです。あなたのアプリのリポジトリーを入力するか、空欄にしてください。プロンプトには追加されません。',
    repositoryLine:
      '私のアプリは GitHub リポジトリー {repository} です。このワークスペースのコードがそのリポジトリーでない場合は、何かを始める前に伝えてください。',
    promptLabel: 'プロンプト',
    copyPrompt: 'プロンプトをコピー',
    copied: 'コピーしました',
    copyFailed: 'コピーできません。選択された文をコピーしてください',
    openIn: 'アプリで開く',
    openInNote:
      'リンクを開くと、エージェントのサイトまたはアプリにこのプロンプトが入力されます。送信するまで何も実行されません。Codex で開くにはデスクトップアプリが必要です。何も開かないときは、プロンプトをコピーしてください。',
    commandLabel: '自分で実行する',
    commandNote:
      'アプリのディレクトリーで、Node.js 24.10 以降を使って実行してください。何が変わるかを表示するだけで、何も書き込みません。`UPWIND_TELEMETRY_DISABLED=1` を設定しない限り、匿名の利用データを送信します。',
    newAppCommandNote:
      'Node.js 24.10 以降で実行してください。`UPWIND_TELEMETRY_DISABLED=1` を設定しない限り、匿名の利用データを送信します。',
    copyCommand: 'コマンドをコピー',
    skill: 'エージェントが従う手順: SKILL.md（英語）',
    more: 'コーディングエージェントで Upwind を使う',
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
