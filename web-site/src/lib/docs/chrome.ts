import type { Locale } from '@/i18n/locales.ts';

/**
 * Every word the documentation's frame puts on a screen: the header, the sidebar, the buttons. The
 * pages themselves are written in English; on the Japanese side the frame is Japanese and the page
 * says, once, that its text is not translated yet.
 */
export interface DocsChrome {
  readonly docs: string;
  readonly skipToContent: string;
  readonly home: string;
  readonly menu: string;
  readonly closeMenu: string;
  readonly navigation: string;
  readonly onThisPage: string;
  readonly backToTop: string;
  readonly search: string;
  readonly searchPlaceholder: string;
  readonly searchLabel: string;
  /** `{query}` stands for what was typed. */
  readonly searchNoResults: string;
  readonly searchLoading: string;
  readonly searchFailed: string;
  readonly searchHint: string;
  readonly closeSearch: string;
  readonly theme: string;
  readonly repository: string;
  readonly previous: string;
  readonly next: string;
  readonly editPage: string;
  readonly reportIssue: string;
  readonly breadcrumbs: string;
  readonly copy: string;
  readonly copied: string;
  readonly copyFailed: string;
  readonly copyCode: string;
  readonly copyPage: string;
  readonly pageActions: string;
  readonly moreActions: string;
  readonly copyPageDescription: string;
  readonly viewMarkdown: string;
  readonly viewMarkdownDescription: string;
  readonly openInClaude: string;
  readonly openInChatGpt: string;
  readonly openInDescription: string;
  readonly llmsTxt: string;
  readonly llmsTxtDescription: string;
  readonly copyPrompt: string;
  readonly promptCopied: string;
  readonly showPrompt: string;
  readonly promptEyebrow: string;
  readonly promptDefaultDescription: string;
  readonly untranslated: string;
  readonly status: Record<string, { readonly label: string; readonly description: string }>;
  readonly callout: Record<'note' | 'tip' | 'caution' | 'danger', string>;
  readonly footer: string;
}

const en: DocsChrome = {
  docs: 'Docs',
  skipToContent: 'Skip to content',
  home: 'Upwind home',
  menu: 'Menu',
  closeMenu: 'Close menu',
  navigation: 'Documentation',
  onThisPage: 'On this page',
  backToTop: 'Back to top',
  search: 'Search',
  searchPlaceholder: 'Search the docs…',
  searchLabel: 'Search the documentation',
  searchNoResults: 'No results for “{query}”.',
  searchLoading: 'Loading the index…',
  searchFailed: 'The search index could not be loaded.',
  searchHint: 'Search titles, headings and text. ↑ ↓ to move, Enter to open.',
  closeSearch: 'Close search',
  theme: 'Switch between dark and light',
  repository: 'GitHub',
  previous: 'Previous',
  next: 'Next',
  editPage: 'Edit this page',
  reportIssue: 'Report an issue',
  breadcrumbs: 'Breadcrumbs',
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'Copy failed',
  copyCode: 'Copy code',
  copyPage: 'Copy page',
  pageActions: 'Page actions',
  moreActions: 'More ways to read this page',
  copyPageDescription: 'Copy this page as Markdown for an LLM',
  viewMarkdown: 'View as Markdown',
  viewMarkdownDescription: 'This page as plain text',
  openInClaude: 'Open in Claude',
  openInChatGpt: 'Open in ChatGPT',
  openInDescription: 'Ask questions about this page',
  llmsTxt: 'llms.txt',
  llmsTxtDescription: 'Every page, indexed for agents',
  copyPrompt: 'Copy prompt',
  promptCopied: 'Prompt copied',
  showPrompt: 'Show the prompt',
  promptEyebrow: 'Hand this to your coding agent',
  promptDefaultDescription:
    'Paste into Claude Code, Codex, Cursor or any coding agent working in your project.',
  untranslated: 'This page has not been translated yet; its text is in English.',
  status: {
    'next-release': {
      label: 'Next release',
      description:
        'In the repository, not yet in the npm release (Upwind 0.4.0). It ships with the next release.',
    },
    experimental: {
      label: 'Experimental',
      description: 'Works, and may change in a minor release.',
    },
    beta: {
      label: 'Beta',
      description: 'Complete, and still settling.',
    },
  },
  callout: { note: 'Note', tip: 'Tip', caution: 'Caution', danger: 'Danger' },
  footer: 'Upwind is open source under the MIT and Apache 2.0 licences.',
};

const ja: DocsChrome = {
  docs: 'ドキュメント',
  skipToContent: '本文へスキップ',
  home: 'Upwind ホーム',
  menu: 'メニュー',
  closeMenu: 'メニューを閉じる',
  navigation: 'ドキュメント',
  onThisPage: 'このページの内容',
  backToTop: 'ページの先頭へ',
  search: '検索',
  searchPlaceholder: 'ドキュメントを検索…',
  searchLabel: 'ドキュメントを検索',
  searchNoResults: '「{query}」に一致する結果はありません。',
  searchLoading: '索引を読み込んでいます…',
  searchFailed: '検索の索引を読み込めませんでした。',
  searchHint: 'タイトル・見出し・本文を検索します。↑ ↓ で移動、Enter で開きます。',
  closeSearch: '検索を閉じる',
  theme: 'ダークとライトを切り替える',
  repository: 'GitHub',
  previous: '前へ',
  next: '次へ',
  editPage: 'このページを編集',
  reportIssue: '問題を報告',
  breadcrumbs: 'パンくずリスト',
  copy: 'コピー',
  copied: 'コピーしました',
  copyFailed: 'コピーできませんでした',
  copyCode: 'コードをコピー',
  copyPage: 'ページをコピー',
  pageActions: 'ページの操作',
  moreActions: 'このページの別の読み方',
  copyPageDescription: 'このページを LLM 向けに Markdown でコピー',
  viewMarkdown: 'Markdown で表示',
  viewMarkdownDescription: 'このページのプレーンテキスト',
  openInClaude: 'Claude で開く',
  openInChatGpt: 'ChatGPT で開く',
  openInDescription: 'このページについて質問する',
  llmsTxt: 'llms.txt',
  llmsTxtDescription: 'エージェント向けの全ページ索引',
  copyPrompt: 'プロンプトをコピー',
  promptCopied: 'コピーしました',
  showPrompt: 'プロンプトを表示',
  promptEyebrow: 'コーディングエージェントに任せる',
  promptDefaultDescription:
    'Claude Code、Codex、Cursor など、プロジェクトで動いているコーディングエージェントに貼り付けてください。',
  untranslated: 'このページはまだ翻訳されていません。本文は英語です。',
  status: {
    'next-release': {
      label: '次のリリース',
      description:
        'リポジトリにはあり、npm のリリース（Upwind 0.4.0）にはまだ含まれていません。次のリリースで入ります。',
    },
    experimental: {
      label: '実験的',
      description: '動作しますが、マイナーリリースで変わることがあります。',
    },
    beta: {
      label: 'ベータ',
      description: '機能は揃っていますが、まだ固まっていません。',
    },
  },
  callout: { note: '注記', tip: 'ヒント', caution: '注意', danger: '危険' },
  footer: 'Upwind は MIT と Apache 2.0 のライセンスで公開されているオープンソースです。',
};

export function docsChrome(locale: Locale): DocsChrome {
  return locale === 'ja' ? ja : en;
}
