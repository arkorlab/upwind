import type { Locale } from '@/i18n/locales.ts';

/**
 * The first thing the site asks a reader to do: hand one sentence to the coding agent they already
 * use, and get a read-only diagnosis of their own app back.
 *
 * Each text is written once, here. What the page shows, what the button copies and what a prompt
 * elsewhere on the site begins from are this one string, so they cannot drift apart, and nothing is
 * added to it out of the reader's sight.
 */
export const CHECK_PROMPT: Readonly<Record<Locale, string>> = {
  en: 'Read https://www.stayingupwind.com/SKILL.md and run only the read-only check in step 1 on my Next.js app. Report proposed changes, blockers and unknowns. Then stop.',
  ja: 'https://www.stayingupwind.com/SKILL.md を読み、今のNext.jsアプリで手順1の読み取り専用の診断だけを実行してください。変更候補、移行を妨げる条件、未確認の点を報告して止めてください。',
};

/**
 * The same diagnosis by hand, as step 1 of the Agent Skill gives it: started from an empty
 * directory, so that the project's own `.npmrc` chooses nothing.
 */
export const CHECK_COMMANDS = `app="$PWD"
(
  empty="$(mktemp -d)" && cd "$empty" || exit 1
  npx --yes upwind@latest migrate "$app" --dry-run --json
)`;

/** Where the panel is on a page, for the links that lead back to it. */
export const CHECK_ID = 'check';

export interface CheckCopy {
  readonly heading: string;
  readonly copy: string;
  /** Said on the button while the copy is fresh. */
  readonly done: string;
  readonly copied: string;
  readonly refused: string;
  readonly cliRefused: string;
  readonly useCli: string;
  readonly usePrompt: string;
  readonly note: string;
  /** What comes back, in a few words. */
  readonly returns: string;
  /** Opens the prompt where a page keeps it folded. */
  readonly show: string;
  readonly cliHeading: string;
  readonly copyCommand: string;
  readonly cliCopied: string;
  /** What the commands need and what they send, with `{variable}` where the variable's name goes. */
  readonly cliNote: string;
  readonly cliOther: string;
  /** The link that leads back to the panel from further down a page. */
  readonly back: string;
}

export const CHECK_COPY: Readonly<Record<Locale, CheckCopy>> = {
  en: {
    heading: 'Paste into your coding agent',
    copy: 'Copy prompt',
    done: 'Copied',
    copied: 'Copied. Paste it into your agent with your app open.',
    refused: 'Copy failed. Copy the selected prompt manually.',
    cliRefused: 'Copy failed. Copy the selected commands manually.',
    useCli: 'Use the CLI',
    usePrompt: 'Use a prompt',
    note: 'Zero code edits. No Cloudflare account required.',
    returns: 'Proposed changes · Blockers · What still needs testing',
    show: 'Show the prompt',
    cliHeading: 'Run in your app’s directory',
    copyCommand: 'Copy commands',
    cliCopied: 'Copied. Run it in your app’s directory.',
    cliNote:
      'Needs Node.js 24.10 or later, in bash or zsh. It edits nothing and runs none of your app’s code. npx may download the CLI to its cache, and the CLI sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set first.',
    cliOther: 'Other shells and older Node.js',
    back: 'Back to the check prompt',
  },
  ja: {
    heading: 'エージェントに貼り付ける',
    copy: '依頼文をコピー',
    done: 'コピーしました',
    copied: 'コピーしました。対象アプリを開いたエージェントに貼り付けてください。',
    refused: 'コピーできませんでした。選択中の依頼文を手動でコピーしてください。',
    cliRefused: 'コピーできませんでした。選択中のコマンドを手動でコピーしてください。',
    useCli: 'CLIで確認',
    usePrompt: '依頼文を使う',
    note: 'コードの編集ゼロ。Cloudflareアカウント不要。',
    returns: '変更候補・移行を妨げる条件・未検証の点',
    show: '依頼文を表示',
    cliHeading: 'アプリのディレクトリーで実行する',
    copyCommand: 'コマンドをコピー',
    cliCopied: 'コピーしました。アプリのディレクトリーで実行してください。',
    cliNote:
      'Node.js 24.10 以上と、bash または zsh が必要です。アプリは編集せず、アプリのコードも実行しません。npx は CLI をキャッシュに取得することがあり、CLI は実行前に `UPWIND_TELEMETRY_DISABLED=1` を設定しない限り匿名の利用情報を送信します。',
    cliOther: 'ほかのシェルや古い Node.js の場合',
    back: '診断の依頼文へ戻る',
  },
};
