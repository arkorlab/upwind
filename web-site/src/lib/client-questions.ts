import type { Locale } from '@/i18n/locales.ts';

/**
 * A question about a client's project, sent from the page for agencies to the people who make
 * Upwind. It is two fields and no more: where to answer, and the question. Nothing else is asked
 * for, kept or measured, and the words of neither field go into an analytics event.
 *
 * Where a question goes is the host's to say, in `CLIENT_QUESTIONS_URL`: an address that takes a
 * JSON `POST` of `{ email, question, locale }` and answers 2xx once it has it. Without it there is
 * nowhere for a question to go, so the page shows no form and the route refuses.
 */

/** The address the form posts to. Dotted, so that the proxy's locale rewrite leaves it alone. */
export const CLIENT_QUESTION_PATH = '/ask.json';

export const EMAIL_LIMIT = 254;
export const QUESTION_LIMIT = 2000;

/** The field no person fills: it is hidden from them, and a script that fills every field is not one. */
export const TRAP_FIELD = 'website';

/**
 * What a reader can pick instead of typing it: where the app runs, what it uses and how far the
 * decision is. All of it is optional. Only these ids are ever sent on, so a choice carries no text
 * of the reader's.
 */
export const STACK_GROUPS = [
  {
    id: 'hosting',
    options: ['vercel', 'cloudflare_opennext', 'aws', 'google_cloud', 'azure', 'own_server'],
  },
  {
    id: 'app',
    options: [
      'app_router',
      'pages_router',
      'cache_components',
      'd1_kv_r2',
      'other_database',
      'auth',
    ],
  },
  { id: 'stage', options: ['looking', 'proposing', 'in_production'] },
] as const;
export type StackGroup = (typeof STACK_GROUPS)[number]['id'];
export type StackOption = (typeof STACK_GROUPS)[number]['options'][number];

const STACK_OPTIONS: ReadonlySet<string> = new Set(
  STACK_GROUPS.flatMap((group) => [...group.options]),
);

/** The field every choice is sent under. */
export const STACK_FIELD = 'stack';

export interface ClientQuestion {
  readonly email: string;
  readonly question: string;
  readonly locale: Locale;
  /** The choices made, in the order of `STACK_GROUPS`; empty when none was. */
  readonly stack: readonly StackOption[];
}

/** Where questions are sent, if this build was told. */
export function clientQuestionsUrl(): string | undefined {
  const value = process.env['CLIENT_QUESTIONS_URL']?.trim();
  return value === undefined || value === '' ? undefined : value;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/**
 * What was posted, as a question, or why it is not one. `'trap'` is a submission to answer as if it
 * were taken and send nowhere.
 */
export function readClientQuestion(
  body: unknown,
): ClientQuestion | 'trap' | 'email' | 'question' | 'invalid' {
  if (typeof body !== 'object' || body === null) {
    return 'invalid';
  }
  const fields = body as Record<string, unknown>;
  if (typeof fields[TRAP_FIELD] === 'string' && fields[TRAP_FIELD] !== '') {
    return 'trap';
  }
  const { email, question, locale } = fields;
  if (typeof email !== 'string' || typeof question !== 'string') {
    return 'invalid';
  }
  const address = email.trim();
  if (address.length > EMAIL_LIMIT || !EMAIL.test(address)) {
    return 'email';
  }
  const text = question.trim();
  if (text === '' || text.length > QUESTION_LIMIT) {
    return 'question';
  }
  // Anything that is not one of the choices is dropped, and not a reason to refuse the question.
  const picked = Array.isArray(fields[STACK_FIELD]) ? (fields[STACK_FIELD] as unknown[]) : [];
  const stack = [...STACK_OPTIONS].filter((option) => picked.includes(option)) as StackOption[];
  return { email: address, question: text, locale: locale === 'ja' ? 'ja' : 'en', stack };
}

/** How long the place that keeps questions has to answer. */
const FORWARD_DEADLINE_MS = 10_000;

/**
 * Hands a question to the place that keeps them, and says whether that place took it: it answered
 * 2xx itself, in time.
 *
 * A redirect is not followed. `fetch` follows one by default, as a `GET` without the body, so an
 * address that sends its visitors to a sign-in page answered 200 for that page, the form said
 * "sent", and the question was nowhere.
 */
export async function forwardClientQuestion(
  destination: string,
  question: ClientQuestion,
  deadlineMs: number = FORWARD_DEADLINE_MS,
): Promise<boolean> {
  try {
    const forwarded = await fetch(destination, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(question),
      redirect: 'manual',
      signal: AbortSignal.timeout(deadlineMs),
    });
    // Read to its end, so that the connection is not left open on an answer nobody reads.
    await forwarded.body?.cancel();
    return forwarded.status >= 200 && forwarded.status < 300;
  } catch {
    return false;
  }
}

export interface ClientQuestionCopy {
  readonly title: string;
  readonly body: string;
  /** Said before anything is typed: what not to put in. */
  readonly caution: string;
  readonly email: string;
  readonly question: string;
  readonly example: string;
  /** Above the choices: that none of them has to be made. */
  readonly optional: string;
  readonly groups: Readonly<Record<StackGroup, string>>;
  readonly options: Readonly<Record<StackOption, string>>;
  readonly send: string;
  readonly sending: string;
  readonly sent: string;
  readonly failed: string;
  readonly problems: Readonly<Record<'email' | 'question', string>>;
}

export const CLIENT_QUESTION_COPY: Readonly<Record<Locale, ClientQuestionCopy>> = {
  en: {
    title: 'Ask the maintainers about your setup',
    body: 'What would you need to confirm before using Upwind? No client names, code or meeting needed. We reply by email.',
    caution:
      'Leave out client names, people, domains, source code, logs and credentials. Describe the setup in general terms.',
    email: 'Email for the reply',
    question: 'Your question',
    example: 'Our client uses AWS. Can a price update reach every server immediately?',
    optional: 'Optional: pick what fits, to save typing.',
    groups: { hosting: 'Where it runs now', app: 'What the app uses', stage: 'Where you are' },
    options: {
      vercel: 'Vercel',
      cloudflare_opennext: 'Cloudflare with OpenNext',
      aws: 'AWS',
      google_cloud: 'Google Cloud',
      azure: 'Azure',
      own_server: 'Own server',
      app_router: 'App Router',
      pages_router: 'Pages Router',
      cache_components: 'Cache Components',
      d1_kv_r2: 'D1, KV or R2',
      other_database: 'Another database',
      auth: 'Sign-in',
      looking: 'Looking into it',
      proposing: 'Proposing it to a client',
      in_production: 'Already in production',
    },
    send: 'Send question',
    sending: 'Sending',
    sent: 'Sent. We will reply to the address you gave.',
    failed: 'Not sent. Your question is still in the field: try again in a moment.',
    problems: {
      email: 'Enter an email address we can reply to.',
      question: 'Write your question, in 2,000 characters or fewer.',
    },
  },
  ja: {
    title: 'この構成を開発者に相談する',
    body: 'どんな条件が満たせれば採用できますか。顧客名やコードは不要です。打ち合わせなしで、メールで相談できます。',
    caution:
      '顧客名、個人名、ドメイン、ソースコード、ログ、認証情報は書かないでください。構成は一般的な言葉で説明してください。',
    email: '返信先のメールアドレス',
    question: '相談内容',
    example: '顧客の AWS で運用します。商品価格を更新したとき、複数台にすぐ反映できますか？',
    optional: '任意：当てはまるものを選ぶと、入力を減らせます。',
    groups: { hosting: '今の配信先', app: 'アプリで使っているもの', stage: '検討の段階' },
    options: {
      vercel: 'Vercel',
      cloudflare_opennext: 'Cloudflare（OpenNext）',
      aws: 'AWS',
      google_cloud: 'Google Cloud',
      azure: 'Azure',
      own_server: '自前のサーバー',
      app_router: 'App Router',
      pages_router: 'Pages Router',
      cache_components: 'Cache Components',
      d1_kv_r2: 'D1・KV・R2',
      other_database: 'ほかのデータベース',
      auth: 'ログイン機能',
      looking: '情報を集めている',
      proposing: '発注元に提案する',
      in_production: 'すでに本番で運用中',
    },
    send: '質問を送る',
    sending: '送信しています',
    sent: '送信しました。入力されたアドレスに返信します。',
    failed:
      '送信できませんでした。相談内容は入力欄に残っています。少し待ってから、もう一度お試しください。',
    problems: {
      email: '返信できるメールアドレスを入力してください。',
      question: '相談内容を 2,000 文字以内で入力してください。',
    },
  },
};
