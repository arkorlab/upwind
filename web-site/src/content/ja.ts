import { INSPECT_PROMPT, TRY_PROMPT } from './check.ts';
import type { Copy } from './copy.ts';

const DOCS = 'https://upwind.surf/docs';
const SKILL = 'https://upwind.surf/SKILL.md';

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
    title: 'Upwind — The open-source Next.js adapter',
    description:
      'Upwind は、オープンソースの Next.js アダプターです。既存の Next.js アプリを Cloudflare Workers や自分の Node.js サーバーにデプロイでき、next build、Cache Components、Partial Prerendering をそのまま使えます。',
    siteName: 'Upwind',
    ogImageAlt:
      'Upwind — Next.js のデプロイ用バンドルを生成するアダプターと、アプリを配信するランタイム',
  },
  nav: {
    skipToContent: '本文へ',
    docs: 'Docs',
    repository: 'GitHub',
    stars: 'スター {count} 件',
    npm: 'npm',
  },
  hero: {
    title: ['オープンソースの', 'Next.jsアダプター。'],
    body: [
      '既存のNext.jsアプリを、Cloudflare WorkersやNode.jsにデプロイできます。',
      '`next build`、Cache Components、ストリーミングはそのまま使えます。',
    ],
    builtOn: 'Next.js公式のAdapter APIで動きます。',
    badge: 'Next.js公式のテストで毎日互換性を確認しています',
  },
  why: {
    title: 'なぜ Upwind か',
    items: {
      build: {
        term: 'いつもの `next build`',
        description:
          'Upwind は Next.js 公式の Adapter API からビルド結果を受け取ります。フォークも再実装もしていません。',
      },
      plain: {
        term: '素の Next.js をそのままデプロイ',
        description: 'コードを書き換えません。Upwind を削除するときの差分もわずかです。',
      },
      cache: {
        term: 'Cache Components と PPR',
        description: '`"use cache"`、ストリーミング、タグによる再検証が Workers で動きます。',
      },
      hosts: {
        term: 'ベンダーロックインなし',
        description:
          '同じ Next.js アプリを、Cloudflare Workers 向けにも、`upwind build --target=node` で Node.js サーバー向けにもビルドできます。',
      },
    },
    compare: '3 つの違いを表で見る',
    fromOpennext: 'OpenNext から移行する場合',
  },
  proof: {
    title: 'OpenNext、vinextと同条件で比較',
    body: 'Cache Components を使うアプリを各ツールでビルドし、ローカルで配信して確かめました（{date}）。',
    check: '確認項目',
    checks: {
      shell: '静的シェルが先に届く',
      stream: '動的な内容がストリーミングされる',
      cache: '`"use cache"` が保持される',
      revalidate: 'タグによる再検証',
    },
    pass: '合格',
    fail: '不合格',
    legend:
      '「不合格」は、この条件では通らなかったという意味で、その機能がないという意味ではありません。静的ページ、Cookie に依存するページ、Open Graph 画像だけの基本的なアプリでは、3 つとも全項目に合格しました。',
    notedPass: 'OpenNext のセットアップガイドにない設定を加えた場合だけ合格しました。',
    notedFail: 'vinext は、シェルをビルド時ではなくリクエスト時に描画します。',
    report: '詳細を見る',
    daily: {
      title: '互換性テストは毎日実行',
      body: 'Next.js 自身のデプロイテストを、Cloudflare のランタイムと Node.js の両方で毎晩実行しています。対応範囲の Next.js リリースも、毎日ビルドして確かめています。',
      runs: '実行結果を見る',
    },
  },
  agent: {
    goals: {
      try_app: {
        label: '今のアプリで試す',
        summary:
          'アプリの一時的なコピーで、インストール、ビルド、動作確認を行います。動いたこと、失敗したこと、未確認のことが返ります。元のプロジェクトは変わりません。',
        prompt: TRY_PROMPT.ja,
      },
      check_app: {
        label: 'ビルドせずに確認する',
        summary: 'アプリを読むだけで止まります。変更候補、移行を妨げる条件、未検証の点が返ります。',
        prompt: INSPECT_PROMPT.ja,
      },
      keep_vercel: {
        label: 'Vercel を残したまま試す',
        summary:
          'Vercel へのデプロイを残したまま、Workers 向けにビルドするには何が必要かを調べます。変更の前に報告が返ります。',
        prompt: `私の Next.js アプリは Vercel にデプロイしており、今後も Vercel へのデプロイを続けます。Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って、Cloudflare Workers 向けにもビルドするには何が必要か確認してください。

${CHECK}
3. ${DOCS}/deploy/vercel.ja.md を読み、Vercel 以外でだけ Upwind のアダプターを指定する \`next.config\` の変更を見せてください。
4. ストレージ、Cron Jobs、\`vercel.json\` の設定など、アプリが使っている Vercel の機能と、それぞれ Cloudflare で何が必要になるかを挙げてください。

\`vercel.json\`、\`.vercel/\`、Vercel のプロジェクト設定は変更しないでください。${LIMITS}`,
      },
      opennext: {
        label: 'OpenNext から移行する',
        summary:
          'OpenNext から移せるかを調べます。`getCloudflareContext` の呼び出しとバインディングごとに、置き換え先が返ります。今のデプロイはそのままです。',
        prompt: `私の Next.js アプリは OpenNext を使って Cloudflare で動いています。Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）に移行できるか確認してください。

${CHECK}
3. アプリ内の \`getCloudflareContext\` の呼び出しをすべて挙げ、それぞれの置き換え先を示してください。Wrangler の設定にあるバインディングもすべて挙げ、出力での分類（ready、manual、not supported、not needed）を示してください。
4. OpenNext の設定のうち、不要になるものを教えてください。削除はしないでください。

現在動いているデプロイには触れないでください。${LIMITS}`,
      },
      cache_components: {
        label: 'Cache Components を使う',
        summary:
          'アプリが Cache Components を使っている場所を読みます。各エントリーを無効化するものと、無効化の試し方が返ります。',
        prompt: `私のアプリで Next.js の Cache Components を使い、Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って Cloudflare Workers で動かしたいと考えています。

${CHECK}
3. ${DOCS}/concepts/caching.ja.md を読んでください。アプリの \`next.config\` で \`cacheComponents\` が有効か、\`"use cache"\`、\`cacheLife\`、\`cacheTag\` をどこで使っているか、各エントリーが何によって無効化されるかを教えてください。
4. 無効化をどうテストするかを示してください。ページが 200 を返しても、\`revalidateTag\` や \`updateTag\` のあとに内容が変わる証拠にはなりません。

${LIMITS}`,
      },
      debug: {
        label: 'エラーを調べる',
        summary: '失敗を一度再現して調べます。原因、その根拠、最小の修正が返ります。',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使っている私の Next.js アプリで問題が起きています。原因を調べてください。どのコマンドまたはページが、どのように失敗するのかを私が伝えていない場合は、先に確認してください。

1. Upwind のリポジトリーのクローンではなく、私のアプリで作業してください。問題を一度再現し、出力をすべて残してください。
2. ${DOCS}/resources/troubleshooting.ja.md で、出たメッセージを探してください。
3. インストールされている Node.js、\`next\`、\`upwind\`、\`@stayingupwind/adapter\` のバージョンを確認してください。最後の 2 つは同じバージョンである必要があります。
4. 原因とその根拠、次に最小限の修正を教えてください。確信がない場合はそう伝え、何を調べれば分かるかを示してください。

結果が変わると考える理由がないまま、同じコマンドを繰り返さないでください。私が同意するまで、ファイルの編集、パッケージのアップグレード、サインイン、デプロイはしないでください。私に見せる内容にシークレットを含めないでください。`,
      },
      new_app: {
        label: '新しいアプリを作る',
        summary: '名前を尋ねてから、Upwind を使う新しい Next.js アプリを作ります。',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って、新しい Next.js アプリを作成してください。先にアプリの名前を私に確認してください。

1. ${DOCS}/get-started/quick-start.ja.md を読んでください。Node.js は 24.10 以降が必要です。満たしていない場合は、作業を止めて伝えてください。
2. \`npm create upwind@latest <名前>\` を実行してください。私が別のパッケージマネージャーを使っている場合は、それに合わせてください。既存のアプリの中や、ファイルのあるディレクトリーには作成しないでください。
3. \`dev\` スクリプトを起動し、そのポートの \`/__upwind/health\` が 200 を返すまで待ってからページを開き、最後にサーバーを止めてください。
4. \`build\` スクリプトを実行し、続けて \`upwind preview --check\` を実行してください。
5. 作成されたもの、インストールされたバージョン、各手順の出力のうち私が知っておくべきことを報告してください。

サインインやデプロイはしないでください。`,
      },
    },
    title: 'エージェントに任せる。',
    choose: 'エージェントに頼む作業',
    copyPrompt: 'プロンプトをコピー',
    promptCopied: 'コピーしました',
    copied: 'アプリを開いた状態で使ってください。',
    copyFailed: 'コピーできませんでした。プロンプトを選択してコピーしてください。',
    showPrompt: 'プロンプトを表示',
    guide: 'ガイドを読む',
    allAgents: 'コーディングエージェントでの使い方を読む',
    copyCommand: 'コピー',
    commandFailed: 'コピーできませんでした。選択されたコマンドをコピーしてください。',
    commandCopied: 'コピーしました',
  },
  supported: {
    title: '手元のアプリに Upwind が対応しているか確かめる',
    note: 'アプリのディレクトリーで、bash または zsh と Node.js 24.10 以降を使って実行します。npx は空のディレクトリーで起動するので、アプリの `.npmrc` がダウンロード元を決めることはありません。アプリには何も書き込みません。`UPWIND_TELEMETRY_DISABLED=1` を設定しない限り、匿名の利用データを送信します。',
    groups: { next: 'Next.js', platform: 'ストレージとサービス', languages: 'ほかの言語' },
    items: {
      app_router: 'App Router',
      pages_router: 'Pages Router',
      cache_components: 'Cache Components',
      images: '`next/image`',
      proxy: '`proxy.ts`',
      og: '`next/og`',
      static_export: '静的エクスポート',
      websockets: 'WebSocket',
      scheduled: '定期実行',
      database: 'D1',
      kv: 'KV',
      blob: 'R2',
      auth: 'Better Auth',
      rust: 'Rust',
      go: 'Go',
    },
    conditions: {
      images: '画像の変換も設定 1 行',
      database: 'プロジェクトごとに新規',
      kv: 'プロジェクトごとに新規',
      blob: 'プロジェクトごとに新規',
    },
    clients: '受託開発でUpwindを検討していますか？',
    more: '対応していることをすべて見る',
  },
  commands: {
    title: '自分の手でも進められます。',
    items: {
      dev: 'あなたの Next.js の開発サーバーが動き、手元で D1、KV、R2 が使えます。',
      build: 'いつもの `next build` にアダプターを差し込みます。アカウントも認証情報も要りません。',
      preview: 'できたビルドを、デプロイと同じ形で手元で配信します。',
      deploy:
        '自分の Cloudflare アカウントにデプロイします。新しいデプロイが応答してから切り替わり、`upwind rollback` で前に戻せます。',
    },
    reference: 'CLI リファレンス',
    hosts: 'ホスティング基盤を開発していますか？',
  },
  open: {
    title: '完全オープンソース',
    body: '他の開発者が Upwind を見つけやすくするため、気に入ったら是非スターで応援してください。',
    star: 'GitHub でスターを付ける',
    contributing: 'コントリビュートする',
    issues: '不具合を報告する',
    releases: 'リリース状況',
    packages: 'パッケージ',
    licence: { label: 'ライセンス', conjunction: 'または' },
  },
  start: {
    title: 'さっそくデプロイを始めましょう',
    newApp: '新しい Next.js アプリを作り、Upwind で Cloudflare Workers にデプロイします。',
    print: '葛飾北斎「冨嶽三十六景 神奈川沖浪裏」1830–32年頃。The Met, Open Access。',
    mascot: 'Upwind を作っている Arkor のマスコット、Oddphin',
  },
  footer: {
    builtWith:
      'このサイトは Next.js アプリです。`upwind build` でビルドし、Arkor でホストしています。',
    groups: {
      start: '始める',
      deploy: 'デプロイ',
      reference: 'リファレンス',
      project: 'プロジェクト',
    },
    docs: 'ドキュメント',
    repository: 'GitHub',
    npm: 'npm',
    licence: 'ライセンス',
  },
  notFound: {
    title: 'ページが見つかりません',
    body: '指定されたアドレスにはページがありません。',
    home: 'トップへ戻る',
    docs: 'ドキュメント',
    existingApp: '今のアプリで試す',
    troubleshooting: 'トラブルシューティング',
  },
} satisfies Copy;
