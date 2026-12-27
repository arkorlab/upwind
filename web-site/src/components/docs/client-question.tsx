'use client';

import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { track } from '@/lib/analytics/client.ts';
import {
  CLIENT_QUESTION_PATH,
  type ClientQuestionCopy,
  EMAIL_LIMIT,
  QUESTION_LIMIT,
  STACK_FIELD,
  STACK_GROUPS,
  TRAP_FIELD,
} from '@/lib/client-questions.ts';

import { buttonClasses } from './button.ts';

const FIELD =
  'mt-2 block w-full border border-control-border bg-bg px-3 text-base tracking-normal lg:text-ui-body';

const subscribe = () => () => {};

/**
 * The form that sends a question about a client's project. Two fields, both required, and a
 * sentence above them on what to leave out, which is read before anything is typed.
 *
 * It says "sent" only when the server says the question was received, and keeps what was typed
 * otherwise. What is typed stays out of every event: the events say that the form was seen and
 * whether a send was accepted, and `ph-no-capture` keeps the SDK's own capture off the fields.
 *
 * Until the page's script runs, the form takes nothing: a browser left to submit it by itself would
 * put both fields in an address, which is the one place they must never be.
 */
export function ClientQuestionForm({
  locale,
  copy,
}: {
  readonly locale: string;
  readonly copy: ClientQuestionCopy;
}): ReactNode {
  const id = useId();
  const interactive = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const form = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [problem, setProblem] = useState<'email' | 'question'>();
  // An edit after FormData was read would be lost when a successful send replaces the form.
  // Keep the same inputs mounted so a failed send leaves the reader's draft ready to edit.
  const disabled = !interactive || state === 'sending';

  useEffect(() => {
    const element = form.current;
    if (element === null) {
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        track('docs:client_question_view', {});
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  async function send(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (disabled) {
      return;
    }
    const fields = new FormData(event.currentTarget);
    setState('sending');
    setProblem(undefined);
    let accepted = false;
    try {
      const response = await fetch(CLIENT_QUESTION_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: fields.get('email'),
          question: fields.get('question'),
          [STACK_FIELD]: fields.getAll(STACK_FIELD),
          [TRAP_FIELD]: fields.get(TRAP_FIELD),
          locale,
        }),
      });
      accepted = response.ok;
      if (!accepted) {
        const answer = (await response.json().catch(() => ({}))) as { problem?: unknown };
        if (answer.problem === 'email' || answer.problem === 'question') {
          setProblem(answer.problem);
        }
      }
    } catch {
      accepted = false;
    }
    setState(accepted ? 'sent' : 'failed');
    track('docs:client_question_send', { is_success: accepted });
  }

  if (state === 'sent') {
    return (
      <p role="status" className="mt-6 border border-frame p-5 text-reading font-medium">
        {copy.sent}
      </p>
    );
  }
  return (
    <form
      ref={form}
      method="post"
      onSubmit={(event) => {
        void send(event);
      }}
      className="ph-no-capture mt-6 max-w-2xl"
    >
      <p id={`${id}caution`} className="border-l-2 border-frame pl-4 text-ui-body font-medium">
        {copy.caution}
      </p>
      {/* Choices in place of typing. None is required, and each is a checkbox drawn as a frame. */}
      <p className="mt-6 text-ui-body text-muted">{copy.optional}</p>
      {STACK_GROUPS.map((group) => (
        <fieldset key={group.id} disabled={disabled} className="mt-4">
          <legend className="text-ui-body font-medium">{copy.groups[group.id]}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {group.options.map((option) => (
              <label
                key={option}
                className="inline-flex min-h-10 cursor-pointer items-center gap-2 border-ui border-line px-3 text-ui-body select-none has-checked:border-frame has-checked:bg-fg has-checked:font-medium has-checked:text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-current"
              >
                <input type="checkbox" name={STACK_FIELD} value={option} className="sr-only" />
                {copy.options[option]}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <label className="mt-6 block text-ui-body font-medium">
        {copy.email}
        <input
          type="email"
          name="email"
          required
          disabled={disabled}
          maxLength={EMAIL_LIMIT}
          autoComplete="email"
          aria-invalid={problem === 'email'}
          className={`${FIELD} h-11`}
        />
      </label>
      <label className="mt-5 block text-ui-body font-medium">
        {copy.question}
        <textarea
          name="question"
          required
          disabled={disabled}
          rows={5}
          maxLength={QUESTION_LIMIT}
          placeholder={copy.example}
          aria-describedby={`${id}caution`}
          aria-invalid={problem === 'question'}
          className={`${FIELD} py-2.5 leading-relaxed`}
        />
      </label>
      {/* Not for a person: out of sight, out of the tab order, and named for a script to fill. */}
      <input
        type="text"
        name={TRAP_FIELD}
        disabled={disabled}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="sr-only"
      />
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button
          type="submit"
          disabled={disabled}
          className={buttonClasses({ variant: 'primary', size: 'md' })}
        >
          {state === 'sending' ? copy.sending : copy.send}
        </button>
        <p aria-live="polite" className="text-ui-body font-medium">
          {state === 'failed' ? (problem === undefined ? copy.failed : copy.problems[problem]) : ''}
        </p>
      </div>
    </form>
  );
}
