import type { Locale } from '@/i18n/locales.ts';

/**
 * The people on the community page, and every word of that page, in both languages.
 *
 * **Who is here:** everybody outside Arkor whose pull request was merged, or whose bug report led to a
 * fix. Those with a pull request come first, the newest merge at the top, and then those who reported.
 * To add somebody, add an entry; to take somebody off, delete theirs. Their picture is fetched when the
 * site is built (`app/community/[file]/route.ts`) and is not in the repository, so deleting the entry
 * deletes all of it.
 *
 * **What is said of them** is one thing they did, taken from the pull request or the issue, and no more
 * than it says there. The rest of what they did is a link away.
 */

export interface Person {
  /** The account on GitHub, spelled as its owner spells it. */
  readonly login: string;
  /** GitHub's number for the account. The picture's address is made from it, so a rename keeps the face. */
  readonly id: number;
  /** What was merged, or what was reported and fixed, by its number. The sentence is about the first. */
  readonly sent: 'pulls' | 'issues';
  readonly numbers: readonly [number, ...number[]];
  readonly did: Readonly<Record<Locale, string>>;
}

export const PEOPLE = [
  {
    login: 'konaito',
    id: 81_353_953,
    sent: 'pulls',
    numbers: [790],
    did: {
      en: 'Fixed the 404 on files with an @ in their name, such as `icon@2x.png`.',
      ja: '`icon@2x.png` のように、名前に @ が入ったファイルが 404 になる不具合を直しました。',
    },
  },
  {
    login: 'FarazGolshahii',
    id: 78_018_888,
    sent: 'pulls',
    numbers: [775],
    did: {
      en: 'Made `upwind migrate` read pnpm settings that hold comments or were saved on Windows.',
      ja: 'コメントや Windows の改行が入った pnpm の設定も、読めるようにしました。',
    },
  },
  {
    login: 'itshussainsprojects',
    id: 129_107_501,
    sent: 'pulls',
    numbers: [713, 714, 743],
    did: {
      en: 'Stopped one Japanese character from doubling the memory an app’s code takes.',
      ja: '日本語が 1 文字あるだけで、コードのメモリが 2 倍になる問題を直しました。',
    },
  },
  {
    login: 'askadityapandey',
    id: 144_938_685,
    sent: 'pulls',
    numbers: [753],
    did: {
      en: 'Made the dev server notice new dependencies in more pnpm workspaces.',
      ja: 'pnpm のワークスペースで、依存関係の更新を見逃す不具合を直しました。',
    },
  },
  {
    login: 'L4Ph',
    id: 70_247_011,
    sent: 'pulls',
    numbers: [768, 767, 769, 770, 771, 772, 777],
    did: {
      en: 'Made Upwind refuse malformed versions, IDs and stored data.',
      ja: '不正な値や壊れたデータをはじく検査を加えました。',
    },
  },
  {
    login: 'qbju',
    id: 299_393_463,
    sent: 'pulls',
    numbers: [759],
    did: {
      en: 'Made packages that import `node:process` build with Turbopack.',
      ja: '`node:process` を使うパッケージで、Turbopack のビルドが止まる不具合を直しました。',
    },
  },
  {
    login: 'joncoronel',
    id: 59_675_970,
    sent: 'pulls',
    numbers: [785],
    did: {
      en: 'Found why builds failed on Windows, and fixed it.',
      ja: 'Windows でビルドが失敗する原因を、見つけて直しました。',
    },
  },
  {
    login: 'sotayamashita',
    id: 1_587_053,
    sent: 'pulls',
    numbers: [761, 765],
    did: {
      en: 'Fixed a test that failed by chance, 13 times in 1,000 runs.',
      ja: '1,000 回に 13 回だけ失敗するテストを直しました。',
    },
  },
  {
    login: 'Aniket-508',
    id: 71_957_423,
    sent: 'pulls',
    numbers: [750, 751],
    did: {
      en: 'Made video caption files (`.vtt`) arrive as captions.',
      ja: '動画の字幕（`.vtt`）が、ただのデータ扱いになる不具合を直しました。',
    },
  },
  {
    login: 'otnc',
    id: 116_952_822,
    sent: 'pulls',
    numbers: [757, 756, 758],
    did: {
      en: 'Gave 33 more kinds of file, from audio to ZIP, their right media type.',
      ja: '音声や ZIP など 33 種類のファイルに、正しいメディアタイプを付けました。',
    },
  },
  {
    login: 'Tips4tripsapp',
    id: 185_671_501,
    sent: 'pulls',
    numbers: [755, 754],
    did: {
      en: 'Removed the second copy the build made of every file in memory.',
      ja: 'ビルドがファイルごとに作っていた、余分なコピーをなくしました。',
    },
  },
  {
    login: 'kundansawant',
    id: 210_154_133,
    sent: 'pulls',
    numbers: [687],
    did: {
      en: 'Made the build read file paths as Windows writes them.',
      ja: 'Windows のファイルパスで、ビルドが止まる不具合を直しました。',
    },
  },
  {
    login: 'yuto-trd',
    id: 66_758_394,
    sent: 'issues',
    numbers: [629, 631, 778, 903],
    did: {
      en: 'Measured a production app, and found the one line that halves the memory of its code.',
      ja: '本番のアプリを測り、コードのメモリを半分にする 1 行を見つけました。',
    },
  },
  {
    login: 'xfendi',
    id: 176_707_644,
    sent: 'issues',
    numbers: [686],
    did: {
      en: 'Traced why builds stopped on Windows, down to the function.',
      ja: 'Windows でビルドが止まる原因を、関数まで突き止めて報告しました。',
    },
  },
] as const satisfies readonly Person[];

/**
 * How long the pull requests of the people above waited between being opened and being merged, as GitHub
 * dates both. A count of its own day, said with its month: adding somebody to the page does not change
 * it, and it is counted again as a whole or left as it is.
 */
export const REVIEWS = {
  asOf: { en: 'December 2026', ja: '2026 年 12 月' },
  merged: 25,
  withinTwoDays: 18,
  /** Lines changed in the smallest of them, #756. */
  fewestLines: 3,
} as const satisfies {
  readonly asOf: Readonly<Record<Locale, string>>;
  readonly merged: number;
  readonly withinTwoDays: number;
  readonly fewestLines: number;
};

export interface CommunityCopy {
  readonly meta: {
    readonly title: string;
    readonly description: string;
    /** What the card that a link to the page unfurls into shows. */
    readonly imageAlt: string;
  };
  /** On the vertical label: the page by the name the header calls it. */
  readonly label: string;
  /** Broken where it is meant to break. */
  readonly title: readonly string[];
  /** `{count}` is how many people are on the page. */
  readonly lead: string;
  readonly discord: string;
  readonly star: string;
  /** What leads to the work itself: one by its number, or all of them as a list. */
  readonly sent: Readonly<Record<Person['sent'], { readonly one: string; readonly many: string }>>;
  /** The last place on the wall, which is empty: whose it is, how it is taken, and where to begin. */
  readonly next: { readonly name: string; readonly how: string; readonly start: string };
  readonly github: {
    readonly body: string;
    /** How long a pull request waits, and how small one may be: a line for each. */
    readonly reviews: readonly string[];
    readonly report: string;
    readonly contribute: string;
    readonly star: string;
  };
  readonly chat: { readonly body: string };
  /**
   * Under the people: where their names and pictures are from, and that asking is all it takes to be
   * left out. `{github}` and `{discord}` are links to the two places to ask.
   */
  readonly listed: string;
}

export const COMMUNITY_COPY: Readonly<Record<Locale, CommunityCopy>> = {
  en: {
    meta: {
      title: 'Community · Upwind',
      description:
        'The people who build Upwind with pull requests and bug reports, and how to join them on GitHub and Discord.',
      imageAlt: 'The people behind Upwind, by their pictures on GitHub',
    },
    label: 'Community',
    title: ['The people', 'behind Upwind'],
    lead: '{count} people have sent code, or found a bug that is now fixed.',
    discord: 'Join the Discord',
    star: 'Star on GitHub',
    sent: {
      pulls: { one: 'Pull request #{n}', many: '{n} pull requests' },
      issues: { one: 'Bug report #{n}', many: '{n} bug reports' },
    },
    next: {
      name: 'You',
      how: 'Get a pull request merged, or report a bug that gets fixed, and your picture goes here.',
      start: 'How to contribute',
    },
    github: {
      body: 'Report a bug, or send the fix.',
      reviews: [
        '{merged} pull requests were merged by {asOf}, {quick} of them within two days.',
        'The smallest changed {lines} lines.',
      ],
      report: 'Report a bug',
      contribute: 'Read how to send a fix',
      star: 'Star Upwind',
    },
    chat: {
      body: 'Ask how to do something, or show what you built. The server belongs to Arkor, the company that makes Upwind.',
    },
    listed:
      'Names and pictures are public on GitHub, and shown here as they are there. If you would rather not be listed, feel free to reach out on {github} or {discord}.',
  },
  ja: {
    meta: {
      title: 'コミュニティ · Upwind',
      description:
        'プルリクエストや不具合の報告で Upwind をつくっている人たちを紹介します。GitHub と Discord から、誰でも参加できます。',
      imageAlt: 'Upwind をつくる人たちの、GitHub のアイコン',
    },
    label: 'コミュニティ',
    title: ['Upwind を', 'つくる人たち'],
    lead: '{count} 人が、コードを書いたり不具合を見つけたりしてくれました。',
    discord: 'Discord に参加する',
    star: 'GitHub でスターをつける',
    sent: {
      pulls: { one: 'プルリクエスト #{n}', many: 'プルリクエスト {n} 件' },
      issues: { one: '不具合の報告 #{n}', many: '不具合の報告 {n} 件' },
    },
    next: {
      name: 'あなた',
      how: 'プルリクエストがマージされるか、報告した不具合が直ると、ここに載ります。',
      start: '参加のしかたを読む',
    },
    github: {
      body: '不具合の報告と、コードの修正を受け付けています。',
      reviews: [
        '{asOf}までに {merged} 件のプルリクエストがマージされ、そのうち {quick} 件は 2 日以内でした。',
        'いちばん小さい変更は {lines} 行です。',
      ],
      report: '不具合を報告する',
      contribute: '修正の送り方を読む',
      star: 'スターをつける',
    },
    chat: {
      body: '使い方を質問したり、つくったアプリを見せたりできます。Upwind を開発している Arkor のサーバーです。',
    },
    listed:
      '名前とアイコンは、GitHub で公開されているものをそのまま載せています。載せてほしくない方は、{github} か {discord} で気軽に声をかけてください。',
  },
};
