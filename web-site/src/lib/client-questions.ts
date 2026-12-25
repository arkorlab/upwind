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

export interface ClientQuestion {
  readonly email: string;
  readonly question: string;
  readonly locale: Locale;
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
  return { email: address, question: text, locale: locale === 'ja' ? 'ja' : 'en' };
}

export interface ClientQuestionCopy {
  readonly title: string;
  readonly body: string;
  /** Said before anything is typed: what not to put in. */
  readonly caution: string;
  readonly email: string;
  readonly question: string;
  readonly example: string;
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
