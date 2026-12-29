import type { Locale } from '@/i18n/locales.ts';

/**
 * The first thing the site asks a reader to do: have the coding agent they already use try Upwind on
 * a copy of their own app, and say what came of it.
 *
 * Each text is written once, here. What the page shows, what the button copies and what a prompt
 * elsewhere on the site begins from are this one string, so they cannot drift apart, and nothing is
 * added to it out of the reader's sight. How the trial is run is the Agent Skill's to say; the prompt
 * says that it runs the app's code, when to ask first, what to report and where to stop.
 */
export const TRY_PROMPT: Readonly<Record<Locale, string>> = {
  en: `Read https://upwind.surf/SKILL.md and try Upwind on my existing Next.js app with \`upwind try\`. It installs dependencies, builds the app and tests the build on the local Workers runtime in a temporary copy.

If you cannot tell which app I mean, or this project may not be one I trust, ask me first. Otherwise go ahead.

Read the JSON report and tell me, in my language: whether my app works with Upwind and what it would gain, what failed or was not tested, what I would have to do by hand, and whether my project is unchanged. Then stop.

Do not change my project, deploy, sign in to Cloudflare, add environment files or credentials, or keep the copy.`,
  ja: `https://upwind.surf/SKILL.md（英語）を読み、\`upwind try\` を使って、今の Next.js アプリで Upwind を試してください。一時的なコピーに依存関係をインストールし、ビルドしたアプリを手元の Workers ランタイムで検証します。

対象のアプリが分からない場合や、信頼できるプロジェクトか判断できない場合は、先に私に確認してください。そうでなければ、そのまま進めてください。

JSON の結果を読み、Upwind で動くか、使うと何が良くなるか、失敗したことと未確認のこと、手動で必要な作業、元のプロジェクトに変更がないかを、日本語で報告して止めてください。

元のプロジェクトの変更、デプロイ、Cloudflare へのサインイン、環境変数ファイルや認証情報の追加、コピーの保存はしないでください。`,
};

/** The diagnosis alone, for a reader who wants none of the app's code run. */
export const INSPECT_PROMPT: Readonly<Record<Locale, string>> = {
  en: 'Read https://upwind.surf/SKILL.md and run only the read-only check in step 1 on my Next.js app. Report what the app would gain, the proposed changes, what blocks it and what you could not tell. Then stop.',
  ja: 'https://upwind.surf/SKILL.md（英語）を読み、今の Next.js アプリで手順 1 の読み取り専用の診断だけを実行してください。アプリにとっての利点、変更候補、移行を妨げる条件、分からなかった点を報告して止めてください。',
};

/**
 * The trial by hand, in the app's own directory: it runs the app's code whatever directory it is
 * started from, so it is for an app the reader trusts, as its note says.
 */
export const TRY_COMMAND = 'npx upwind@latest try';

/**
 * The diagnosis by hand, in the app's own directory: it shows what would change, and writes nothing.
 * npx takes a project's settings from `--prefix`. With the home directory there, the app's `.npmrc`
 * does not choose the registry `upwind` comes from: step 1 of the Agent Skill starts from an empty
 * directory for the same reason. npm resolves `~/` itself, so the command works as it is in cmd and
 * PowerShell, which have no `mktemp`.
 */
export const INSPECT_COMMAND = 'npx --prefix ~/ upwind@latest migrate --dry-run';

/** Where the panel is on a page, for the links that lead back to it. */
export const CHECK_ID = 'check';

/** One of the two things the panel's commands do. */
interface CommandCopy {
  /** What the reader gets from it. */
  readonly heading: string;
  /** Under the button until it is pressed. */
  readonly promise: string;
  /** What it needs, what it runs, and what it sends. */
  readonly note: string;
}

export interface CheckCopy {
  /** Over the button: what the reader gets. */
  readonly lead: string;
  /** What it does not take: the two things a reader would otherwise expect to have to do first. */
  readonly leadNote: string;
  readonly copy: string;
  /** Said on the button while the copy is fresh. */
  readonly done: string;
  readonly copied: string;
  readonly refused: string;
  readonly cliRefused: string;
  readonly useCli: string;
  readonly usePrompt: string;
  /**
   * Under the button until it is pressed: where the prompt goes, by the names of tools. "An AI agent"
   * left a reader to work out which of theirs was meant.
   */
  readonly note: string;
  /** Opens the prompt where a page keeps it folded. */
  readonly show: string;
  readonly copyCommand: string;
  readonly cliCopied: string;
  readonly try: CommandCopy;
  readonly inspect: CommandCopy;
  /** Turns the commands to the one that only reads, and back. */
  readonly useInspect: string;
  readonly useTry: string;
  /** To the page for the reader whom neither command fits. */
  readonly cliOther: string;
}

export const CHECK_COPY: Readonly<Record<Locale, CheckCopy>> = {
  en: {
    lead: 'Try it on a temporary copy of your app.',
    leadNote: 'No deployment or Cloudflare account needed.',
    copy: 'Copy prompt',
    done: 'Copied',
    copied: 'Copied. Paste it into Claude Code, Cursor or another agent.',
    refused: 'Copy failed. Copy the selected prompt manually.',
    cliRefused: 'Copy failed. Copy the selected command manually.',
    useCli: 'Use the CLI',
    usePrompt: 'Use a prompt',
    note: 'Paste it into Claude Code, Cursor or another agent.',
    show: 'Preview prompt',
    copyCommand: 'Copy command',
    cliCopied: 'Copied. Run it in your app’s directory.',
    try: {
      heading: 'Try it on a copy of your app',
      promise: 'Your project stays as it is. Nothing is deployed.',
      note: 'Needs Node.js 24.10 or later and Git. It copies your current commit, then installs and builds it there, which runs your app’s code, so run it on a project you trust. Uncommitted changes and `.env` files are left out. A project not yet committed is copied as its files are. The CLI sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.',
    },
    inspect: {
      heading: 'See the changes without building',
      promise: 'Reads your app. Installs and builds nothing.',
      note: 'Needs Node.js 24.10 or later. It shows what would change as a diff, edits nothing and runs none of your app’s code. The CLI sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.',
    },
    useInspect: 'Check without building',
    useTry: 'Try it on a copy',
    cliOther: 'What it copies and checks',
  },
  ja: {
    lead: '今のプロジェクトを変更せずに試せます。',
    leadNote: 'デプロイも Cloudflare アカウントも不要です。',
    copy: 'プロンプトをコピー',
    done: 'コピーしました',
    copied: 'コピーしました。Claude Code や Cursor に貼り付けてください。',
    refused: 'コピーできませんでした。選択中のプロンプトを手動でコピーしてください。',
    cliRefused: 'コピーできませんでした。選択中のコマンドを手動でコピーしてください。',
    useCli: 'CLI で試す',
    usePrompt: 'プロンプトで試す',
    note: 'Claude Code や Cursor などに貼り付けます。',
    show: 'プロンプトの中身を見る',
    copyCommand: 'コマンドをコピー',
    cliCopied: 'コピーしました。アプリのディレクトリで実行してください。',
    try: {
      heading: 'アプリのコピーで試す',
      promise: '元のプロジェクトは変更しません。デプロイもしません。',
      note: 'Node.js 24.10 以上と Git が必要です。今のコミットをコピーし、その中でインストールとビルドを行うため、アプリのコードが実行されます。信頼できるプロジェクトで使ってください。未コミットの変更と `.env` ファイルは含まれません。まだ一度もコミットしていないプロジェクトは、今のファイルをコピーします。CLI は、`UPWIND_TELEMETRY_DISABLED=1` を設定しない限り匿名の利用データを送信します。',
    },
    inspect: {
      heading: 'ビルドせずに変更内容を確認する',
      promise: 'アプリを読むだけです。インストールもビルドもしません。',
      note: 'Node.js 24.10 以上が必要です。必要な変更を差分で表示します。アプリは編集せず、アプリのコードも実行しません。CLI は、`UPWIND_TELEMETRY_DISABLED=1` を設定しない限り匿名の利用データを送信します。',
    },
    useInspect: 'ビルドせずに確認する',
    useTry: 'コピーで試す',
    cliOther: 'コピーと確認の対象を見る',
  },
};
