import type { Locale } from '@/i18n/locales.ts';
import type { DocsSlug } from '@/lib/docs/nav.ts';

/**
 * The short answers the site gives outside the documentation, each under an id that does not change:
 * a page names the ids it shows, in its own order, so adding a question here moves nothing anywhere.
 * `guide` is the page, and the heading of it, that holds the whole answer.
 */
export interface Answer {
  readonly guide: { readonly slug: DocsSlug; readonly hash?: string };
  readonly text: Readonly<
    Record<
      Locale,
      {
        readonly question: string;
        readonly answer: string;
        /** For a reader who decides to wait: how not to lose the project, over a link to it. */
        readonly wait?: string;
      }
    >
  >;
}

export const ANSWERS = {
  'my-app': {
    guide: { slug: 'get-started/existing-app', hash: 'try-it-on-a-copy-first' },
    text: {
      en: {
        question: 'Will my app run on it?',
        answer:
          'One command tells you, on Next.js 16.2 and any later 16.x. `npx upwind@latest try` builds a copy of your app with Upwind, asks for its pages and reports what answered. App Router, Pages Router, Server Actions, `proxy.ts`, `next/image` and Cache Components are all supported.',
      },
      ja: {
        question: '今のアプリは|動きますか？',
        answer:
          'Next.js 16.2 以降の 16 系なら、コマンド 1 つで分かります。`npx upwind@latest try` が、アプリのコピーを Upwind でビルドし、ページにアクセスして、結果を報告します。App Router、Pages Router、Server Actions、`proxy.ts`、`next/image`、Cache Components のどれにも対応しています。',
      },
    },
  },
  compare: {
    guide: { slug: 'resources/comparison' },
    text: {
      en: {
        question: 'How is Upwind different from OpenNext and vinext?',
        answer:
          'Upwind gets the output of your own `next build` straight from Next.js, through its Adapter API. OpenNext runs `next build` too, and converts its standalone output for Workers afterwards. vinext reimplements the Next.js API on Vite.',
      },
      ja: {
        question: 'OpenNext や vinext と、|何が違いますか？',
        answer:
          'Upwind は、いつもの `next build` の出力を、Adapter API を通して Next.js から直接受け取ります。OpenNext も `next build` を実行しますが、standalone 出力を後から Workers 向けに変換します。vinext は Next.js の API を Vite 上で再実装しています。',
      },
    },
  },
  vercel: {
    guide: { slug: 'deploy/vercel' },
    text: {
      en: {
        question: 'Can I try it without touching my live site?',
        answer:
          'Yes. `upwind try` works on a temporary copy, deploys nothing and needs no account. After that, the same commit can deploy to Vercel and to Cloudflare, so your site stays where it is until you switch your domain.',
      },
      ja: {
        question: '公開中のサイトを|そのままにして|試せますか？',
        answer:
          'はい。`upwind try` は一時的なコピーで動きます。デプロイはせず、アカウントも要りません。その後も、同じコミットを Vercel と Cloudflare の両方にデプロイできます。ドメインを切り替えるまで、サイトは今のまま動きます。',
      },
    },
  },
  account: {
    guide: { slug: 'resources/faq', hash: 'what-does-it-cost' },
    text: {
      en: {
        question: 'What does it cost?',
        answer:
          'Upwind is free and open source, and building, previewing and checking need no account. To deploy to your own Cloudflare account you need Workers Paid, from $5 a month with 10 million requests included, and R2, which has a free tier. On your own Node.js server, you pay for the server.',
      },
      ja: {
        question: '費用はかかりますか？',
        answer:
          'Upwind は無料のオープンソースです。ビルド、プレビュー、動作確認にアカウントは要りません。自分の Cloudflare アカウントにデプロイするときは、Workers Paid（月 5 ドルから、1,000 万リクエスト込み）と、無料枠のある R2 を使います。自分の Node.js サーバーで動かすなら、サーバーの費用だけです。',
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
        question: 'Can I keep the data I\u00a0have in KV, R2 or D1?',
        answer:
          'Yes, and there is nothing to copy. Name your KV namespaces, R2 buckets and D1 databases in `upwind.config.ts`, and your app reads and writes them from its first deployment. The site you run today can go on using them until you switch, and Upwind never deletes them.',
      },
      ja: {
        question: 'KV、R2、D1 にある|今のデータを|使えますか？',
        answer:
          '使えます。コピーは要りません。今ある KV 名前空間、R2 バケット、D1 データベースを `upwind.config.ts` に書くと、最初のデプロイからアプリが読み書きします。今のサイトも、切り替えるまで同じデータを使い続けられます。Upwind がこれらを削除することはありません。',
      },
    },
  },
  production: {
    guide: { slug: 'resources/faq', hash: 'is-upwind-ready-for-production' },
    text: {
      en: {
        question: 'Is it ready for production?',
        answer:
          'Yes. This site runs on it. Next.js’s own deployment tests run against Upwind every night, `upwind deploy` switches over only once the new version responds, and every release on npm carries a signed record of the commit it was built from.',
        wait: 'Upwind is still at 0.x. If you are waiting for 1.0, star it on GitHub to find it again, and watch its releases to get notified of new ones.',
      },
      ja: {
        question: '本番で使えますか？',
        answer:
          '使えます。このサイトも Upwind で動いています。Next.js 公式のデプロイテストを毎晩実行し、`upwind deploy` は新しいバージョンの応答を確かめてから切り替えます。npm のリリースにはすべて、ビルド元のコミットを示す署名付きの記録が付いています。',
        wait: 'Upwind はまだ 0.x です。1.0 を待つなら、GitHub でスターをつけておくと見返しやすく、Watch で Releases を選ぶと新しいリリースの通知が届きます。',
      },
    },
  },
  leave: {
    guide: { slug: 'get-started/existing-app', hash: 'remove-upwind' },
    text: {
      en: {
        question: 'What if I change my mind?',
        answer:
          '`upwind rollback` puts the previous deployment back. To leave Upwind, undo one small diff: two dev dependencies, two scripts and one line of `next.config`.',
      },
      ja: {
        question: '合わなかったら、|元に戻せますか？',
        answer:
          '戻せます。前のデプロイには `upwind rollback` で戻ります。Upwind をやめるときは、開発依存関係 2 つ、スクリプト 2 つ、`next.config` の 1 行を元に戻します。',
      },
    },
  },
} as const satisfies Readonly<Record<string, Answer>>;

export type AnswerId = keyof typeof ANSWERS;

/** The questions the landing page answers, in the order a reader deciding whether to try it asks them. */
export const LANDING_ANSWERS = [
  'my-app',
  'compare',
  'vercel',
  'account',
  'existing-storage',
  'production',
  'leave',
] as const satisfies readonly AnswerId[];

export const FAQ_COPY: Readonly<
  Record<Locale, { readonly title: string; readonly detail: string; readonly all: string }>
> = {
  en: {
    title: 'Questions before you try it',
    detail: 'Details',
    all: 'All questions',
  },
  ja: {
    title: '試す前によくある質問',
    detail: '詳細',
    all: 'すべての質問',
  },
};
