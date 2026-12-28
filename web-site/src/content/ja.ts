import { INSPECT_PROMPT, TRY_PROMPT } from './check.ts';
import type { Copy } from './copy.ts';

const DOCS = 'https://upwind.surf/docs';
const SKILL = 'https://upwind.surf/SKILL.md';

/* コーディングエージェントに渡すプロンプト。構成は `en.ts` と同じ。 */
const CHECK = `Upwind のリポジトリのクローンではなく、私のアプリで作業してください。このワークスペースに Next.js アプリが複数ある場合は、どれを対象にするか私に確認してください。

1. ${SKILL}（英語）を読み、その手順 1 の読み取り専用の診断（\`upwind migrate --dry-run --json\`）を、そこに書かれたコマンドでアプリに対して実行してください。コマンドはアプリのディレクトリではなく、空のディレクトリから始めます。アプリには何も書き込まず、何もインストールせず、アプリのコードも実行しません。
2. 記憶ではなくその出力をもとに、検出された Next.js と Node.js のバージョンと Upwind の対応状況、各ファイルの変更内容、私に残される手順をすべて報告してください。`;

const LIMITS = `ファイルの編集、Next.js のアップグレード、サインイン、デプロイはしないでください。SKILL.md の一覧から、このアプリにとっての利点を伝え、確認できなかったことも伝えてください。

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
    title: 'Upwind — Next.js を Cloudflare にデプロイするオープンソースのアダプター',
    description:
      'Upwind は、オープンソースの Next.js アダプターです。既存の Next.js アプリを Cloudflare Workers や自分の Node.js サーバーにデプロイでき、next build、Cache Components、Partial Prerendering をそのまま使えます。',
    siteName: 'Upwind',
    ogImageAlt:
      'Upwind — Next.js のデプロイ用バンドルを生成するアダプターと、アプリを配信するランタイム',
  },
  nav: {
    skipToContent: '本文へ',
    docs: 'Docs',
    community: 'コミュニティ',
    repository: 'GitHub',
    star: 'Star',
    stars: 'Star（{count} 件）',
    npm: 'npm',
  },
  hero: {
    title: ['オープンソースの', 'Next.js アダプター。'],
    body: [
      '既存の Next.js アプリを、Cloudflare\u00a0Workers や Node.js にデプロイできます。',
      'Next.js 公式の Adapter API で動き、`next build`、Cache\u00a0Components、ストリーミングをそのまま使えます。',
    ],
    badge: 'Next.js 公式の|デプロイテスト |{passed} 件合格|（失敗 0 件）',
  },
  why: {
    title: 'Upwind を選ぶ理由',
    items: {
      build: {
        term: 'いつもの `next build` で|そのまま動く',
        description:
          'Next.js 公式の Adapter API で、ビルドの出力を受け取ります。フォークや再実装ではないので、アプリのコードを書き換えずに済みます。',
      },
      cache: {
        term: 'Cache Components と |PPR も使える',
        description:
          '`"use cache"`、ストリーミング、タグ単位の再検証が、追加の設定なしで Workers で動きます。',
      },
      price: {
        term: 'Vercel Pro より|安く始められる',
        description:
          'Cloudflare の Workers Paid は月 5 ドルから、Vercel Pro は月 20 ドルからです。Cloudflare ではデータ転送料もかかりません。',
      },
      leave: {
        term: 'ロックインがなく、|いつでも戻せる',
        description:
          'Upwind は数行の差分で外せます。`upwind build --target=node` を使えば、同じアプリを Node.js サーバー向けにもビルドできます。',
      },
    },
    compare: 'OpenNext・vinext との比較を見る',
    fromOpennext: 'OpenNext から移行する',
  },
  proof: {
    title: 'Next.js のテスト |{passed} 件に合格し、|失敗は 0 件です。',
    body: 'Next.js には、デプロイ先で正しく動くかを確かめる公式のテストがあります。同じテストを、OpenNext と vinext でも実行しました。',
    measure: '測ったもの',
    rows: {
      tests: 'Next.js 公式テスト|（失敗数）',
      cache: 'Cache Components |検証（合格数）',
      build: 'クリーンビルド|時間|（同じアプリ）',
    },
    seconds: '{n} 秒',
    report: '測り方と結果を見る',
    daily: {
      title: '毎晩、自動で|テストしています。',
      body: 'Next.js 公式のデプロイテストを、Cloudflare のランタイムと Node.js の両方で実行しています。対応範囲の Next.js は、すべてのリリースを確認しています。',
      runs: '実行結果を見る',
    },
  },
  agent: {
    goals: {
      try_app: {
        label: '既存アプリで動作確認する',
        summary:
          'アプリの一時的なコピーを作り、導入からビルド、動作確認まで進めます。動いたこと、失敗したこと、未確認のことを報告します。元のプロジェクトは変更しません。',
        prompt: TRY_PROMPT.ja,
      },
      check_app: {
        label: 'ビルドせずに確認する',
        summary:
          'アプリを読むだけで、インストールもビルドもしません。必要な変更、移行の妨げになる点、確認できなかった点を報告します。',
        prompt: INSPECT_PROMPT.ja,
      },
      keep_vercel: {
        label: 'Vercel を残したまま試す',
        summary:
          'Vercel へのデプロイを続けながら、Workers 向けにもビルドするには何が必要かを調べます。ファイルを変更する前に報告します。',
        prompt: `私の Next.js アプリは Vercel にデプロイしており、今後も Vercel へのデプロイを続けます。Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って、Cloudflare Workers 向けにもビルドするには何が必要か確認してください。

${CHECK}
3. ${DOCS}/deploy/vercel.ja.md を読み、Vercel 以外でだけ Upwind のアダプターを指定する \`next.config\` の変更を見せてください。
4. ストレージ、Cron Jobs、\`vercel.json\` の設定など、アプリが使っている Vercel の機能と、それぞれ Cloudflare で何が必要になるかを挙げてください。

\`vercel.json\`、\`.vercel/\`、Vercel のプロジェクト設定は変更しないでください。${LIMITS}`,
      },
      opennext: {
        label: 'OpenNext から移行する',
        summary:
          'OpenNext から移行できるかを調べます。`getCloudflareContext` の呼び出しとバインディングを、それぞれ何に置き換えるかを報告します。今のデプロイには触れません。',
        prompt: `私の Next.js アプリは OpenNext を使って Cloudflare で動いています。Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）に移行できるか確認してください。

${CHECK}
3. アプリ内の \`getCloudflareContext\` の呼び出しをすべて挙げ、それぞれの置き換え先を示してください。Wrangler の設定にあるバインディングもすべて挙げ、出力での分類（ready、manual、not supported、not needed）を示してください。
4. OpenNext の設定のうち、不要になるものを教えてください。削除はしないでください。

現在動いているデプロイには触れないでください。${LIMITS}`,
      },
      cache_components: {
        label: 'Cache Components を使う',
        summary:
          'アプリのどこで Cache Components を使っているかを調べます。それぞれのキャッシュが何で無効になるか、どうテストするかを報告します。',
        prompt: `私のアプリで Next.js の Cache Components を使い、Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って Cloudflare Workers で動かしたいと考えています。

${CHECK}
3. ${DOCS}/concepts/caching.ja.md を読んでください。アプリの \`next.config\` で \`cacheComponents\` が有効か、\`"use cache"\`、\`cacheLife\`、\`cacheTag\` をどこで使っているか、各エントリーが何によって無効化されるかを教えてください。
4. 無効化をどうテストするかを示してください。ページが 200 を返しても、\`revalidateTag\` や \`updateTag\` のあとに内容が変わる証拠にはなりません。

${LIMITS}`,
      },
      debug: {
        label: 'エラーを調べる',
        summary: 'エラーを一度再現して調べます。原因とその根拠、最小限の修正を報告します。',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使っている私の Next.js アプリで問題が起きています。原因を調べてください。どのコマンドまたはページが、どのように失敗するのかを私が伝えていない場合は、先に確認してください。

1. Upwind のリポジトリのクローンではなく、私のアプリで作業してください。問題を一度再現し、出力をすべて残してください。
2. ${DOCS}/resources/troubleshooting.ja.md で、出たメッセージを探してください。
3. インストールされている Node.js、\`next\`、\`upwind\`、\`@stayingupwind/adapter\` のバージョンを確認してください。最後の 2 つは同じバージョンである必要があります。
4. 原因とその根拠、次に最小限の修正を教えてください。確信がない場合はそう伝え、何を調べれば分かるかを示してください。

結果が変わると考える理由がないまま、同じコマンドを繰り返さないでください。私が同意するまで、ファイルの編集、パッケージのアップグレード、サインイン、デプロイはしないでください。私に見せる内容にシークレットを含めないでください。`,
      },
      new_app: {
        label: '新しいアプリを作る',
        summary: 'アプリの名前を確認してから、Upwind を設定した Next.js アプリを作ります。',
        prompt: `Next.js のデプロイ用アダプター Upwind（https://github.com/arkorlab/upwind）を使って、新しい Next.js アプリを作成してください。先にアプリの名前を私に確認してください。

1. ${DOCS}/get-started/quick-start.ja.md を読んでください。Node.js は 24.10 以降が必要です。満たしていない場合は、作業を止めて伝えてください。
2. \`npm create upwind@latest <名前>\` を実行してください。私が別のパッケージマネージャーを使っている場合は、それに合わせてください。既存のアプリの中や、ファイルのあるディレクトリには作成しないでください。
3. \`dev\` スクリプトを起動し、そのポートの \`/__upwind/health\` が 200 を返すまで待ってからページを開き、最後にサーバーを止めてください。
4. \`build\` スクリプトを実行し、続けて \`upwind preview --check\` を実行してください。
5. インストールされたバージョン、開発時と手元の Workers でそれぞれ確認できたこと、未検証の項目、プレビューを開くコマンドを教えてください。

サインインやデプロイはしないでください。`,
      },
    },
    title: 'まずは|エージェントに|試してもらう',
    choose: 'エージェントに頼む作業',
    copyPrompt: 'プロンプトをコピー',
    promptCopied: 'コピーしました',
    copied: 'アプリを開いた Claude Code や Cursor に貼り付けてください。',
    copiedNewApp: 'Claude Code や Cursor に貼り付けてください。',
    copyFailed: 'コピーできませんでした。プロンプトを選択してコピーしてください。',
    showPrompt: 'プロンプトの中身を見る',
    guide: 'ガイドを読む',
    allAgents: 'コーディングエージェントでの使い方',
    copyCommand: 'コピー',
    commandFailed: 'コピーできませんでした。選択されたコマンドをコピーしてください。',
    commandCopied: 'コピーしました',
  },
  supported: {
    title: '手元のアプリが|対応しているかを、|コマンド 1 つで|確かめる',
    note: 'アプリのディレクトリで実行してください（Node.js 24.10 以上）。必要な変更を差分で表示するだけで、ファイルは書き換えません。',
    telemetry: '匿名の利用データを送信します。`UPWIND_TELEMETRY_DISABLED=1` で無効にできます。',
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
      postgres: 'PostgreSQL',
      kv: 'KV',
      blob: 'R2',
      auth: 'Better Auth',
      rust: 'Rust',
      go: 'Go',
    },
    conditions: {
      images: '画像の変換には設定が 1 行必要',
    },
    clients: '受託開発で Upwind を検討していますか？',
    more: '対応している機能をすべて見る',
  },
  commands: {
    title: 'CLI で|直接操作する|こともできます。',
    items: {
      dev: 'いつもの Next.js の開発サーバーから、ローカルの D1、KV、R2 を使えます。',
      build:
        'いつもの `next build` にアダプターを差し込んでビルドします。アカウントも認証情報も不要です。',
      preview: 'ビルドしたアプリを手元で起動します。ランタイムはデプロイ先と同じです。',
      deploy:
        'Cloudflare アカウントにデプロイします。新しいバージョンの応答を確かめてから切り替え、`upwind rollback` で前のデプロイに戻せます。',
    },
    reference: 'CLI リファレンス',
    hosts: 'ホスティング基盤を開発していますか？',
  },
  open: {
    title: '100% |オープンソースです。',
    body: '今すぐ試さなくても、スターをつけておけば、あとで GitHub の一覧から見つけられます。開発の励みにもなります。',
    star: 'GitHub でスターをつける',
    contributing: 'コントリビュートする',
    issues: '不具合を報告する',
    releases: 'リリース状況',
    packages: 'パッケージ',
    licence: { label: 'ライセンス', conjunction: 'または' },
  },
  start: {
    title: '新しいアプリを|作るなら',
    newApp:
      'Upwind を設定した Next.js アプリを作り、そのまま Cloudflare Workers にデプロイできます。',
    print: '葛飾北斎「冨嶽三十六景 神奈川沖浪裏」1830–32 年頃。The Met, Open Access。',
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
