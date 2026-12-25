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
    title: 'Upwind — Next.js のデプロイ用アダプター',
    description:
      'Upwind は next build で動作し、すべてのルート情報、内容のハッシュで識別するプリレンダー済みの出力と静的ファイル、それらを配信する Function をデプロイ用のバンドルにまとめます。Next.js 16.2 以降の 16 系に対応しています。',
    siteName: 'Upwind',
    ogImageAlt:
      'Upwind — Next.js のデプロイ用バンドルを生成するアダプターと、アプリを配信するランタイム',
  },
  nav: {
    skipToContent: '本文へ',
    docs: 'ドキュメント',
    repository: 'GitHub',
    npm: 'npm',
  },
  hero: {
    title: ['Next.jsを', 'Cloudflareで', '動かす。'],
    body: 'Upwind は、オープンソースの Next.js アダプターです。アプリの何が変わるかは、いつものコーディングエージェントが調べます。最初の診断はアプリを書き換えません。Cloudflare アカウントも要りません。',
    copyPrompt: 'エージェント用の依頼文をコピー',
    copied: 'コピーしました。アプリを開いたエージェントに貼り付けてください。',
    copyFailed: 'コピーできませんでした。下の依頼文を選択してコピーしてください。',
    readPrompt: '依頼文を読む',
    cli: 'CLI で確認する',
  },
  handoff: {
    ask: {
      title: 'エージェントに頼む。',
      body: '依頼文はひとつです。エージェントがアプリを調べ、何も書き込まない診断だけを実行して止まります。',
      promptLabel: '依頼文',
      openIn: 'アプリで開く',
      openInNote:
        'リンクを開くと、そのエージェントに依頼文が入力されます。送信するまで何も実行されません。Codex にはデスクトップアプリが必要です。',
      repositoryLabel: 'あなたのアプリの GitHub リポジトリー（任意）',
      repositoryHint:
        'Upwind のリポジトリーではありません。依頼文と、エージェントを開くリンクに追加されます。このページがリポジトリーの内容を取得することも、入力をほかに送ることもありません。',
      repositoryInvalid:
        '`owner/name` の形で入力するか、GitHub のアドレスを貼り付けてください。それまでは依頼文に追加されません。',
      repositoryUpwind:
        'これは Upwind 自身のリポジトリーです。あなたのアプリのリポジトリーを入力するか、空欄にしてください。依頼文には追加されません。',
      repositoryLine:
        '私のアプリは GitHub リポジトリー {repository} です。このワークスペースのコードがそのリポジトリーでない場合は、何かを始める前に伝えてください。',
      skill: 'エージェントが従う手順: SKILL.md（英語）',
    },
    reply: {
      title: '返答を読む。',
      body: '結果は、このサイトではなくあなたのエージェントに返ります。分かるのは次の 4 つです。',
      caption: '返答の形の例です。実際の診断結果ではありません',
      rows: [
        {
          term: 'バージョン',
          description: '見つかった Next.js と Node.js、Upwind が対応しているか。',
        },
        { term: '変更候補', description: 'ファイルごとに、何が変わるか。' },
        { term: '手作業', description: 'コマンドでは済まず、あなたに残る作業。' },
        { term: '未確認', description: '確かめられなかったこと。' },
      ],
    },
    decide: {
      title: '次は自分で決める。',
      body: 'ここまで、アプリは何も変わっていません。次に進むか、ここでやめるかを選べます。',
      options: {
        copy: '使い捨てのコピーで試す',
        vercel: 'Vercel を残したまま Workers を試す',
        deploy: '自分の Cloudflare アカウントにデプロイする',
        compare: 'OpenNext、vinext と比べる',
      },
    },
    goals: {
      title: '別の目的から始める。',
      body: '依頼文は目的ごとにあり、どこで止まるかまで書いてあります。',
      guide: 'ガイドを読む',
    },
    why: {
      title: 'フォークも書き換えも要りません。',
      body: 'アプリは、ふつうの Next.js のままです。',
      items: {
        build: {
          term: 'いつもの `next build`',
          description:
            'Upwind は Next.js 公式の Adapter API に接続します。ページから Upwind をインポートする必要はありません。',
        },
        cache: {
          term: 'Cache Components',
          description:
            '`use cache` とタグによる再検証が Workers で動きます。ガイドに、それを確かめられるアプリがあります。',
        },
        account: {
          term: '自分のアカウント',
          description: '自分の Cloudflare アカウントか、Node.js サーバーにデプロイします。',
        },
        leave: {
          term: 'やめるときは差分ひとつ',
          description: 'スクリプト 2 行、devDependencies 2 つ、アダプターの 1 行を戻すだけです。',
        },
      },
    },
  },
  agent: {
    goals: {
      check_app: {
        label: '今のアプリを診断する',
        prompt: `私の Next.js アプリを、オープンソースの Next.js アダプター Upwind（https://github.com/arkorlab/upwind）で Cloudflare Workers に載せると何が変わるか、診断だけしてください。

${CHECK}

${LIMITS}`,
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
    copyPrompt: '依頼文をコピー',
    copied: 'コピーしました',
    copyFailed: 'コピーできません',
    copyCommand: 'コピー',
    commandCopied: 'コピーしました',
  },
  commands: {
    title: '自分の手でも進められます。',
    body: '診断はコマンドひとつです。その先の 4 つは、どれもあなたの Next.js にひとつ足すだけです。',
    checkLabel: '今のアプリを診断する',
    checkNote:
      'アプリのディレクトリーで、Node.js 24.10 以降を使って実行します。何も書き込みません。`UPWIND_TELEMETRY_DISABLED=1` を設定しない限り、匿名の利用データを送信します。',
    items: {
      dev: 'あなたの Next.js の開発サーバーが動き、手元で D1、KV、R2 が使えます。',
      build: 'いつもの `next build` にアダプターを差し込みます。アカウントも認証情報も要りません。',
      preview: 'できたビルドを、デプロイと同じ形で手元で配信します。',
      deploy:
        '自分の Cloudflare アカウントにデプロイします。新しいデプロイが応答してから切り替わり、`upwind rollback` で前に戻せます。',
    },
    reference: 'CLI リファレンス',
  },
  serves: {
    title: 'これだけ配信できます。',
    body: 'アプリが何でできていても、1 回のビルドで 1 つのバンドルになります。',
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
    rangeLabel: 'Next.js',
    more: '対応していることをすべて見る',
  },
  open: {
    title: 'オープンソースで、1.0 の手前です。',
    body: 'バンドルの形式は、リリースごとに変わることがあります。開発チームがまだ見ていないビルドの事例が、いちばん役に立ちます。',
    star: 'GitHub でスターを付ける',
    contributing: 'コントリビュートする',
    issues: '不具合を報告する',
    releases: 'リリース状況',
    packages: 'パッケージ',
    licence: { label: 'ライセンス', conjunction: 'または', note: '（利用者が選べます）' },
  },
  start: {
    title: '何が変わるか、見てみる。',
    body: 'エージェントがアプリを調べます。書き換えはしません。新しく作るなら、コマンドひとつで Upwind 設定済みの Next.js 16 アプリができます。',
    newApp: '新しく作る',
    docs: 'ドキュメントを読む',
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
    existingApp: '今のアプリを診断する',
    troubleshooting: 'トラブルシューティング',
  },
} satisfies Copy;
