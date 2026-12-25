import type { Locale } from '@/i18n/locales.ts';
import type { DocsSlug } from '@/lib/docs/nav.ts';

/**
 * The short answers the site gives outside the documentation, each under an id that does not change:
 * a page names the ids it shows, in its own order, so adding a question here moves nothing anywhere.
 * `guide` is the page, and the heading of it, that holds the whole answer.
 */
export interface Answer {
  readonly guide: { readonly slug: DocsSlug; readonly hash?: string };
  readonly text: Readonly<Record<Locale, { readonly question: string; readonly answer: string }>>;
}

export const ANSWERS = {
  compare: {
    guide: { slug: 'resources/comparison' },
    text: {
      en: {
        question: 'How is Upwind different from OpenNext and vinext?',
        answer:
          'Upwind receives build output directly from your app’s `next build` through the Next.js Adapter API. OpenNext also runs `next build` and adapts its standalone output for Workers. vinext implements Next.js APIs on Vite.',
      },
      ja: {
        question: 'OpenNextやvinextと、何が違いますか？',
        answer:
          'Upwindは、あなたのアプリの `next build` からAdapter APIを通して出力を直接受け取ります。OpenNextも `next build` を使い、standalone出力をWorkers向けに変換します。vinextはNext.jsのAPIをVite上で再実装しています。',
      },
    },
  },
  vercel: {
    guide: { slug: 'deploy/vercel' },
    text: {
      en: {
        question: 'Can I try Upwind without changing my live Vercel app?',
        answer:
          'Yes. The initial check leaves your app and production DNS untouched. If you want to test a build, ask your agent to use a separate copy. To keep deploying to both hosts, disable the Upwind adapter for Vercel builds.',
      },
      ja: {
        question: 'Vercelの本番をそのままにして試せますか？',
        answer:
          'はい。手順1の診断では、アプリも本番DNSも変更しません。動作まで試したい場合は、希望に応じて別のコピーでビルドとプレビューを行えます。両方へ配信する場合はVercelのビルドでUpwindアダプターを無効にします。',
      },
    },
  },
  account: {
    guide: { slug: 'resources/faq', hash: 'what-does-it-cost' },
    text: {
      en: {
        question: 'How far can I get for free?',
        answer:
          'Upwind is free and open source. You can check, build and preview locally without a Cloudflare account. Our Cloudflare deployment guide uses Workers Paid, starting at $5 per account per month, plus any usage beyond the included allowance. You’ll also need to enable R2 for deployment files. R2 has its own free tier and pricing.',
      },
      ja: {
        question: 'どこまで無料で試せますか？',
        answer:
          'Upwindは無料のオープンソースです。通常の診断、ビルド、ローカルプレビューにはCloudflareアカウントは不要です。公式手順でCloudflareに公開する場合はWorkers Paidを使います。1アカウント月額5ドルからで、利用枠を超えると追加料金がかかります。配信用ファイルを保存するR2も別途有効化が必要で、独自の無料枠と料金があります。',
      },
    },
  },
  'hold-off': {
    guide: { slug: 'resources/faq', hash: 'when-should-i-hold-off-on-migrating' },
    text: {
      en: {
        question: 'When should I hold off on migrating to Upwind?',
        answer:
          'Wait if you need to stay on Next.js 15, 16.0 or 16.1, or if your host must read older deployment bundles after an upgrade. If you need to keep using a KV namespace, R2 bucket or D1 database created outside this Upwind project, check the storage limitations first. You can keep your current host while you evaluate.',
      },
      ja: {
        question: 'どんな場合は移行を待ったほうがいいですか？',
        answer:
          'Next.js 15、16.0、16.1を使い続ける必要がある場合や、更新後も以前の配信用バンドルとの互換性が必須の場合は、移行を待つのがよいでしょう。別の構成で作ったKV・R2・D1をそのまま使う必要がある場合も、先に接続方法を確認してください。今の配信を続けたまま、必要な変更だけ調べられます。',
      },
    },
  },
  'worker-size': {
    guide: { slug: 'develop/large-apps' },
    text: {
      en: {
        question: 'Does Upwind split my app if it exceeds the Worker size limit?',
        answer:
          'The default CLI does not split JavaScript routes by size. It can move eligible prerendered page bodies out of a Worker to reduce its size. If a Worker still exceeds 64 MiB uncompressed, the build fails. Splitting routes by size requires a host configured for it.',
      },
      ja: {
        question: 'Workerのサイズ上限を超えると自動で分割されますか？',
        answer:
          '標準CLIはJavaScriptのルートをサイズで自動分割しません。上限を超えそうな場合は、対象の事前生成済みページ本文をWorkerの外に移せます。それでも1つのWorkerが非圧縮64 MiBを超えるとビルドは失敗します。ルート分割にはホスト側の設定が必要です。',
      },
    },
  },
  cache: {
    guide: { slug: 'concepts/caching' },
    text: {
      en: {
        question: 'Where does the cache live? Do updates reach every region immediately?',
        answer:
          'The default Workers deployment uses KV and a Durable Object per deployment to coordinate cache state and tags. Updates take time to propagate. An idle instance can still serve the previous value on its first request after an invalidation.',
      },
      ja: {
        question: 'キャッシュはどこに保存されますか？ 更新は全地域にすぐ反映されますか？',
        answer:
          '標準のWorkers配信ではKVも使い、デプロイごとのDurable Objectがタグと更新状態を管理します。全地域への即時反映は保証されません。しばらくアクセスのなかった実行環境では、更新後の最初のリクエストに古い内容が返ることがあります。',
      },
    },
  },
  preview: {
    guide: { slug: 'deploy/preview' },
    text: {
      en: {
        question: 'Can Upwind catch a broken page that returns 200 OK?',
        answer:
          'Sometimes. After `upwind build`, run `upwind preview --check`. It checks how prerendered HTML begins and can catch responses that end early. Test signed-in pages separately to verify that each user sees the right data.',
      },
      ja: {
        question: '200 OKでもページが壊れていたら、検出できますか？',
        answer:
          '一部は検出できます。`upwind build` の後に `upwind preview --check` を実行すると、事前生成ページのHTMLの冒頭や、途中で途切れた応答などを検査します。ログイン後に正しいユーザーの内容が出るかは、別途確認してください。',
      },
    },
  },
  'existing-storage': {
    guide: {
      slug: 'resources/faq',
      hash: 'can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database',
    },
    text: {
      en: {
        question: 'Can I connect my existing KV namespace, R2 bucket or D1 database?',
        answer:
          'The standard `upwind deploy` workflow can’t directly bind a store created outside this Upwind project. On first use, `deploy.storage` creates a new, empty store. Later deployments of the same project with the same configuration reuse it. Upwind doesn’t copy existing data automatically.',
      },
      ja: {
        question: '今使っているKV・R2・D1をそのまま接続できますか？',
        answer:
          '標準の `upwind deploy` では、このプロジェクトの外で作ったKV名前空間、R2バケット、D1データベースを直接指定できません。`deploy.storage` は初回に新しい空の保存先を作り、同じプロジェクト・同じ設定の再デプロイではそれを再利用します。既存データの自動コピーはありません。',
      },
    },
  },
} as const satisfies Readonly<Record<string, Answer>>;

export type AnswerId = keyof typeof ANSWERS;

/** The questions the landing page answers, in the order a reader deciding whether to try it asks them. */
export const LANDING_ANSWERS = [
  'compare',
  'vercel',
  'account',
  'hold-off',
  'worker-size',
  'cache',
  'preview',
] as const satisfies readonly AnswerId[];

export const FAQ_COPY: Readonly<
  Record<
    Locale,
    {
      readonly title: string;
      readonly detail: string;
      readonly storage: string;
      readonly all: string;
    }
  >
> = {
  en: {
    title: 'Questions before you try it',
    detail: 'Details',
    storage: 'Limits on existing storage',
    all: 'All questions',
  },
  ja: {
    title: '試す前によくある質問',
    detail: '詳細',
    storage: '既存ストレージの制約',
    all: 'すべての質問',
  },
};
