import type { Locale } from '@/i18n/locales.ts';
import type { ExampleName } from '@/lib/analytics/events.ts';
import type {
  DescribedFile,
  ManualStep,
  Outcome,
  Reason,
  Unverified,
} from '@/lib/example-report.ts';

/**
 * The words around the example results. The facts are the CLI's (`lib/example-report.ts`); what is
 * here says them to a person, and says no more of an app than the run saw: a run that ended well
 * shows that what was asked was answered, on the machine it ran on.
 */
export interface ReportCopy {
  readonly open: string;
  readonly title: string;
  readonly close: string;
  readonly choose: string;
  readonly examples: Readonly<Record<ExampleName, string>>;
  /** Large, over everything: what the run came to. */
  readonly outcome: Readonly<Record<Outcome, string>>;
  /** What that does and does not say of the app, where it could be misread. */
  readonly meaning: Readonly<Partial<Record<Outcome, string>>>;
  readonly unchanged: string;
  readonly notDeployed: string;
  readonly results: string;
  readonly passed: string;
  readonly failed: string;
  /** Said of a step by whether it ended well. */
  readonly step: Readonly<
    Record<'install' | 'build' | 'check', readonly [ok: string, not: string]>
  >;
  readonly page: string;
  readonly checkNote: string;
  readonly nothingRan: string;
  readonly why: Readonly<Record<'fails' | 'stopped', string>>;
  readonly reason: Readonly<Record<Reason, string>>;
  readonly manual: string;
  readonly manualStep: Readonly<Record<ManualStep, string>>;
  readonly showUnverified: string;
  readonly unverified: Readonly<Record<Unverified, string>>;
  /** What no run looks at unless it is told to, whatever the app. */
  readonly limits: readonly string[];
  readonly limitsLink: string;
  readonly showChanges: string;
  readonly changesNote: string;
  readonly file: Readonly<Record<DescribedFile, string>>;
  readonly showOutput: string;
  /** Over the CLI's answer: which release said it, and what was left out. */
  readonly outputNote: string;
  readonly source: string;
  readonly copy: string;
  readonly copyNote: string;
}

export const REPORT_COPY: Readonly<Record<Locale, ReportCopy>> = {
  en: {
    open: 'See example results',
    title: 'Example results',
    close: 'Close the example results',
    choose: 'Example app',
    examples: { success: 'Next.js 16', failure: 'OpenNext', stopped: 'Next.js 15' },
    outcome: {
      works: 'The app passed the local checks.',
      fails: 'One route returned 500.',
      stopped: 'Stopped before the build.',
    },
    meaning: {
      fails: 'The build passed. We also tested the visits counter with --path /api/visits.',
      stopped: 'This does not say whether the app would work.',
    },
    unchanged: 'Original project unchanged.',
    notDeployed: 'Nothing deployed.',
    results: 'What ran in the copy',
    passed: 'Passed',
    failed: 'Failed',
    step: {
      install: ['Dependencies installed', 'Dependencies not installed'],
      build: ['Build successful', 'Build failed'],
      check: [
        '{passed} of {judged} preview checks passed',
        '{passed} of {judged} preview checks passed',
      ],
    },
    page: 'GET {path} returned {status}',
    checkNote: 'Routes, files and Functions of the build, asked in the local Workers runtime.',
    nothingRan: 'Nothing was installed or built.',
    why: { fails: 'Where to look', stopped: 'Why it stopped' },
    reason: {
      'checks-failed':
        'The handler in `app/api/visits/route.ts` still calls OpenNext’s `getCloudflareContext()`. Upwind provides no OpenNext context for that call.',
      'next-unsupported':
        'The app asks for Next.js 15.5.0, and Upwind builds 16.2 to 16.x. Upgrading Next.js is a change of its own, so the run leaves it to you.',
    },
    manual: 'Left for you',
    manualStep: {
      opennext_scripts: 'Replace the `preview` and `deploy` scripts, which still run OpenNext.',
      kv_binding:
        'Bind the existing KV namespace `VISITS` under `deploy.bindings` in `upwind.config.ts`. Use its ID from `wrangler.jsonc`.',
      opennext_context: 'Replace `getCloudflareContext()` with `@stayingupwind/sdk/kv`.',
      opennext_dev:
        'Remove `initOpenNextCloudflareForDev()` once you no longer develop with OpenNext.',
    },
    showUnverified: 'What remains unverified',
    unverified: {
      deployment: 'A deployment. Nothing was deployed, and no Cloudflare account was used.',
      manual: 'The app with the steps above done. None was done in the copy.',
      visits: 'A successful response from /api/visits. The request returned 500.',
    },
    limits: [
      'Only your current commit is copied, without uncommitted changes.',
      'Your `.env` files are left out. An app that needs their values can fail without them.',
      'Dynamic pages and route handlers are asked for only when you name them.',
    ],
    limitsLink: 'What `upwind try` copies and checks',
    showChanges: 'View proposed changes',
    changesNote: 'Made in the copy only. `upwind migrate` makes the same ones in your project.',
    file: {
      'package.json': 'Adds Upwind, and points the `dev` and `build` scripts at it.',
      'next.config.ts': 'Names the adapter, except on Vercel, where builds stay as they are.',
      '.gitignore': 'Ignores the build output and the local storage.',
    },
    showOutput: 'View CLI output',
    outputNote:
      'What `upwind try --json` printed, version {version}, on Node.js {node}. The summary of the machine is left out.',
    source:
      'Example based on actual Upwind CLI output (version {version}), for an app made for this. Your agent’s response may vary.',
    copy: 'Copy prompt to try my app',
    copyNote: 'Paste it into Claude Code, Cursor or another agent.',
  },
  ja: {
    open: '実行結果の例を見る',
    title: '実行結果の例',
    close: '実行結果の例を閉じる',
    choose: '例にするアプリ',
    examples: { success: 'Next.js 16', failure: 'OpenNext', stopped: 'Next.js 15' },
    outcome: {
      works: 'ローカルでの動作確認に成功しました。',
      fails: '1 つのルートが 500 を返しました。',
      stopped: 'ビルドの前に停止しました。',
    },
    meaning: {
      fails:
        'ビルドは成功しました。追加で --path /api/visits を指定し、訪問回数を数える処理も試しました。',
      stopped: 'アプリが動かないという結果ではありません。',
    },
    unchanged: '元のプロジェクトに変更はありません。',
    notDeployed: 'デプロイは行っていません。',
    results: 'コピーで実行したこと',
    passed: '成功',
    failed: '失敗',
    step: {
      install: ['依存関係のインストールに成功', '依存関係のインストールに失敗'],
      build: ['ビルドに成功', 'ビルドに失敗'],
      check: [
        'プレビュー検査 {judged} 件すべてに合格',
        'プレビュー検査 {judged} 件中 {passed} 件に合格',
      ],
    },
    page: 'GET {path} が {status} を返しました',
    checkNote:
      'ビルドに含まれるルート、ファイル、Function を、ローカルの Workers ランタイムで確認しています。',
    nothingRan: 'インストールとビルドは行っていません。',
    why: { fails: '確認する箇所', stopped: '停止した理由' },
    reason: {
      'checks-failed':
        '`app/api/visits/route.ts` が OpenNext の `getCloudflareContext()` を呼び出しています。Upwind では、この関数で OpenNext のコンテキストを取得できません。',
      'next-unsupported':
        'アプリが使っているのは Next.js 15.5.0 で、Upwind がビルドできるのは 16.2 から 16.x です。Next.js のアップグレードは別の作業になるため、自動では行いません。',
    },
    manual: '手動で必要な作業',
    manualStep: {
      opennext_scripts: 'OpenNext を実行する `preview` と `deploy` のスクリプトを置き換えます。',
      kv_binding:
        '`wrangler.jsonc` にある ID を使い、既存の KV 名前空間 `VISITS` を `upwind.config.ts` の `deploy.bindings` に設定します。',
      opennext_context: '`getCloudflareContext()` を `@stayingupwind/sdk/kv` に置き換えます。',
      opennext_dev: 'OpenNext での開発をやめたら、`initOpenNextCloudflareForDev()` を削除します。',
    },
    showUnverified: '未確認の項目を見る',
    unverified: {
      deployment: '実際のデプロイ。デプロイは行わず、Cloudflare アカウントも使っていません。',
      manual: '上の作業を終えたあとのアプリ。コピーでは、どの作業も行っていません。',
      visits: '/api/visits が正常に応答するかどうか。今回のリクエストには 500 が返りました。',
    },
    limits: [
      'コピーするのは今のコミットだけで、未コミットの変更は含まれません。',
      '`.env` ファイルは含まれません。その値が必要なアプリは、失敗することがあります。',
      '動的なページと Route Handler は、指定したものだけを確認します。',
    ],
    limitsLink: '`upwind try` のコピーと確認の対象',
    showChanges: '変更内容を見る',
    changesNote:
      'コピーの中だけの変更です。同じ変更をプロジェクトに加えるときは `upwind migrate` を使います。',
    file: {
      'package.json': 'Upwind を追加し、`dev` と `build` のコマンドを切り替えます。',
      'next.config.ts': 'アダプターを指定します。Vercel でのビルドは今のまま変わりません。',
      '.gitignore': 'ビルド成果物とローカルストレージを除外します。',
    },
    showOutput: 'CLI の出力を見る',
    outputNote:
      '`upwind try --json`（バージョン {version}、Node.js {node}）の出力です。実行環境の要約は省いています。',
    source:
      '例として用意したアプリでの、実際の CLI 出力（Upwind {version}）をもとにしています。AI エージェントによって回答の表現は異なります。',
    copy: '自分のアプリで試す',
    copyNote: 'プロンプトをコピーして、Claude Code や Cursor などに貼り付けます。',
  },
};
