/**
 * The search index's shape and the search itself, shared by the localized index builder and
 * the dialog that reads the index.
 *
 * The documentation is small enough — tens of pages — for the whole index to be one file fetched
 * the first time the dialog opens, and for the search to be a scan rather than a library: every
 * word of the query has to appear in a section (its page title, heading or text), and a section
 * ranks by where the words were found.
 *
 * Three things a scan alone gets wrong are said here as data: a word a reader uses that the pages do
 * not (`SYNONYMS`), a question whose answer is one page whatever words it shares with others
 * (`INTENTS`), and a short name that is also the inside of a longer word (`aws` in "draws").
 */

export interface SearchIndexSection {
  readonly id: string;
  readonly heading: string;
  readonly text: string;
}

export interface SearchIndexPage {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly group: string;
  readonly sections: readonly SearchIndexSection[];
}

export interface SearchIndex {
  readonly pages: readonly SearchIndexPage[];
}

export interface SearchResult {
  readonly slug: string;
  readonly id: string;
  readonly title: string;
  readonly heading: string;
  readonly group: string;
  readonly snippet: string;
  readonly score: number;
}

const SNIPPET_RADIUS = 70;
const LIMIT = 30;

/**
 * Words a reader types for a thing the pages call something else, most of them a product's name in
 * katakana. A term matches where it or any of these is found.
 */
const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  キャッシュコンポーネント: ['cache components'],
  オープンネクスト: ['opennext'],
  ヴィネクスト: ['vinext'],
  バーセル: ['vercel'],
  クラウドフレア: ['cloudflare'],
  ワーカーズ: ['workers'],
  ミドルウェア: ['middleware', 'proxy.ts'],
  ロールバック: ['rollback'],
  websocket: ['websockets'],
  '/_upwind': ['/__upwind'],
};

/**
 * A question about logs: 「ログ」, and not the end of 「ブログ」 or the start of 「ログイン」, which
 * 「ライブログ」 and 「ログインジェスト」 only look like.
 */
const LOGS =
  /(?<![a-z0-9])log(?:s|ging)?(?![a-z0-9])|(?:(?<!ブ)|(?<=ライブ))ログ(?!イン(?!ジェ)|アウト)/u;

/** What something costs, and which plan it needs: of Upwind, or of the logs Cloudflare keeps. */
const COST: readonly string[] = [
  'pricing',
  'price',
  'cost',
  'free tier',
  'workers free',
  'free plan',
  '料金',
  '無料枠',
  '費用',
  '価格',
  '無料プラン',
];
const PAID_PLAN: readonly string[] = ['workers paid', 'paid plan', '有料プラン'];

// A reader comparing adapters can name Next.js as the framework or next dev as a command.
const DEV_COMMAND = /\b(?:upwind|next) dev\b/u;
const NEXT_AND_UPWIND = /^(?=.*\bnext\b)(?=.*\bupwind\b)/u;
// “open Next.js” and “open next dev” describe an action, not the OpenNext adapter.
const OPEN_NEXT = /opennext|open next\b(?!\.js\b| dev\b)|オープンネクスト/u;
const OTHER_ADAPTER = new RegExp(`vinext|ヴィネクスト|${OPEN_NEXT.source}`, 'u');
const MIGRATION = /\bmigrat(?:e|ing|ion)\b|移行|乗り換え/u;
const COMPARISON = ['compare', 'comparison', 'versus', '比較', '違い'];
const DIRECT_COMPARISON = [...COMPARISON, 'difference', 'vs'];

/**
 * Questions with one page for an answer. A query that holds any of the phrases puts that page first,
 * found or not: "pricing" is asked of Upwind far more often than the one page that happens to use
 * the word, of a log's price, is wanted. `about` is what else the query has to name, and `unless` is
 * what makes the question another one.
 */
const INTENTS: readonly {
  readonly phrases: readonly string[];
  readonly about?: RegExp;
  readonly unless?: RegExp;
  readonly slug: string;
  /** The section that answers, where it is not the whole page. */
  readonly id?: string;
}[] = [
  {
    phrases: COST,
    unless: LOGS,
    slug: 'resources/faq',
    id: 'what-does-it-cost',
  },
  {
    phrases: [...COST, ...PAID_PLAN],
    about: LOGS,
    slug: 'develop/observability',
    id: 'turn-on-workers-logs',
  },
  {
    phrases: PAID_PLAN,
    unless: LOGS,
    slug: 'resources/faq',
    id: 'does-upwind-need-cloudflare-workers-paid',
  },
  {
    phrases: [
      'vercel 併用',
      'vercel を残',
      'vercelを残',
      'vercel 移行',
      'vercel から',
      'vercelから',
      'migration from vercel',
      'migrate from vercel',
      'alongside vercel',
      'keep vercel',
      'leave vercel',
    ],
    slug: 'deploy/vercel',
  },
  {
    phrases: [
      // Not `client` alone: "client-side navigation" is no question about agency work.
      'client project',
      'client work',
      'for a client',
      'for clients',
      'agency',
      'agencies',
      'contractor',
      '受託',
      'クライアント案件',
      'クライアントワーク',
      '発注',
      '制作会社',
    ],
    slug: 'get-started/client-projects',
  },
  {
    phrases: [
      // Not `hosting` alone: "self-hosting" is a question about one's own app.
      'hosting provider',
      'hosting platform',
      'platform builder',
      'multi-tenant',
      'マルチテナント',
      'ホスティング事業者',
      'ホスティング基盤',
    ],
    slug: 'deploy/hosting-providers',
  },
  {
    phrases: [
      'from vinext',
      'vinext migration',
      'migrate vinext',
      'vinext から',
      'vinextから',
      'vinext 移行',
      'ヴィネクスト から',
      'ヴィネクストから',
      'ヴィネクスト 移行',
    ],
    slug: 'get-started/from-vinext',
  },
  {
    phrases: ['opennext', 'オープンネクスト', 'open next'],
    about: OPEN_NEXT,
    unless: new RegExp([...COMPARISON, 'difference', '\\bvs\\b'].join('|'), 'u'),
    slug: 'get-started/from-opennext',
  },
  {
    // A migration question can include “configuration differences”.
    phrases: ['migrate', 'migrating', 'migration', '移行', '乗り換え'],
    about: OPEN_NEXT,
    slug: 'get-started/from-opennext',
  },
  {
    phrases: ['cache components', 'キャッシュコンポーネント', 'use cache'],
    slug: 'deploy/cache-components',
  },
  {
    // Pasted warnings include a local path, so a literal search cannot find the example.
    phrases: ['turbopack.root', 'next.js inferred your workspace root', 'multiple lockfiles'],
    slug: 'resources/troubleshooting',
    id: 'the-turbopackroot-warning',
  },
  {
    phrases: [
      'applying modifyconfig',
      'is upwind running',
      'upwind が動いて',
      'upwindが動いて',
      'upwind 動いて',
    ],
    unless: /turbopack\.root/u,
    slug: 'develop/dev-server',
    id: 'how-to-tell-upwind-is-running',
  },
  {
    phrases: DIRECT_COMPARISON,
    about: DEV_COMMAND,
    unless: OTHER_ADAPTER,
    slug: 'develop/dev-server',
    id: 'how-to-tell-upwind-is-running',
  },
  {
    phrases: DIRECT_COMPARISON,
    about: NEXT_AND_UPWIND,
    unless: new RegExp(`${DEV_COMMAND.source}|${OTHER_ADAPTER.source}`, 'u'),
    slug: 'get-started/what-is-upwind',
    id: 'what-changes-day-to-day',
  },
  {
    phrases: DIRECT_COMPARISON,
    about: OTHER_ADAPTER,
    unless: MIGRATION,
    slug: 'resources/comparison',
  },
  {
    phrases: ['vinext', 'ヴィネクスト'],
    unless: MIGRATION,
    slug: 'resources/comparison',
  },
  {
    phrases: COMPARISON,
    unless: new RegExp(
      `${DEV_COMMAND.source}|${NEXT_AND_UPWIND.source}|${OTHER_ADAPTER.source}`,
      'u',
    ),
    slug: 'resources/comparison',
  },
  {
    phrases: ['aws', 'lambda', 'ec2', 'docker', 'self host', 'self-host', 'セルフホスト'],
    slug: 'deploy/node',
  },
];

/** What an intent adds: more than any count of words found can. */
const INTENT_SCORE = 100;

/** Pages to offer where nothing was found: where the answer most often is. */
export const FALLBACK_SLUGS: readonly string[] = [
  'resources/comparison',
  'concepts/nextjs-support',
  'resources/faq',
  'resources/troubleshooting',
];

/** The query as it is compared: one case, full-width letters and digits as plain ones, single spaces. */
function normalize(query: string): string {
  return query.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

export function searchTerms(query: string): string[] {
  return normalize(query)
    .split(' ')
    .filter((term) => term !== '');
}

/**
 * Whether a word is in a text. A name of three letters or digits or fewer (`aws`, `kv`, `r2`, `d1`)
 * has to stand as a word: it is otherwise found inside "draws" and "level". Longer words, and
 * Japanese, are found anywhere, which is what finds "deployment" for "deploy".
 */
function matcher(word: string): (text: string) => boolean {
  if (!/^[a-z0-9]{1,3}$/u.test(word)) {
    return (text) => text.includes(word);
  }
  const whole = new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`, 'u');
  return (text) => whole.test(text);
}

/**
 * Whether a term, or a word that means the same, is in a text. `Object.hasOwn`, because a visitor
 * may type any word: `SYNONYMS['constructor']` is the function every object inherits, and spreading
 * it threw while the dialog rendered, which took the whole page down.
 */
function finder(term: string): (text: string) => boolean {
  const same = Object.hasOwn(SYNONYMS, term) ? (SYNONYMS[term] ?? []) : [];
  const tests = [term, ...same].map((word) => matcher(word));
  return (text) => tests.some((test) => test(text));
}

function snippet(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase();
  const at = terms.reduce((found, term) => {
    const index = lower.indexOf(term);
    return index !== -1 && (found === -1 || index < found) ? index : found;
  }, -1);
  if (at === -1) {
    return text.slice(0, SNIPPET_RADIUS * 2);
  }
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(text.length, at + SNIPPET_RADIUS);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export function search(index: SearchIndex, query: string): SearchResult[] {
  const terms = searchTerms(query);
  if (terms.length === 0) {
    return [];
  }
  const phrase = terms.join(' ');
  const finders = terms.map((term) => finder(term));
  const whole = matcher(phrase);
  const intents = INTENTS.filter(
    (intent) =>
      // By the same rule as the text: "draws" asks nothing about AWS.
      intent.phrases.some((item) => matcher(item)(phrase)) &&
      (intent.about?.test(phrase) ?? true) &&
      !intent.unless?.test(phrase),
  );
  const results: SearchResult[] = [];
  for (const page of index.pages) {
    const title = page.title.toLowerCase();
    for (const section of page.sections) {
      const heading = section.heading.toLowerCase();
      const text = section.id === '' ? `${page.description} ${section.text}` : section.text;
      const body = text.toLowerCase();
      const asked = intents.some(
        (intent) => intent.slug === page.slug && (intent.id ?? '') === section.id,
      );
      if (!asked && !finders.every((found) => found(title) || found(heading) || found(body))) {
        continue;
      }
      let score = asked ? INTENT_SCORE : 0;
      for (const found of finders) {
        score += (found(title) ? 10 : 0) + (found(heading) ? 6 : 0) + (found(body) ? 1 : 0);
      }
      if (whole(title)) {
        score += 8;
      }
      if (whole(heading)) {
        score += 5;
      }
      if (section.id === '') {
        score += 2;
      }
      results.push({
        slug: page.slug,
        id: section.id,
        title: page.title,
        heading: section.heading,
        group: page.group,
        snippet: snippet(text, terms),
        score,
      });
    }
  }
  // The best section of each page first, then the rest: one long page does not fill the list.
  const ranked = results.toSorted((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const first: SearchResult[] = [];
  const rest: SearchResult[] = [];
  for (const result of ranked) {
    (seen.has(result.slug) ? rest : first).push(result);
    seen.add(result.slug);
  }
  return [...first, ...rest].slice(0, LIMIT);
}
