import assert from 'node:assert/strict';
import test from 'node:test';

import { QUESTION_LIMIT, readClientQuestion } from '../src/lib/client-questions.ts';

/* What the form for agencies may send on: two fields, read strictly, and nothing a script filled in. */

test('a question is an address to answer and the question, trimmed', () => {
  assert.deepEqual(
    readClientQuestion({
      email: ' a@example.com ',
      question: ' Does it run on AWS? ',
      locale: 'ja',
    }),
    { email: 'a@example.com', question: 'Does it run on AWS?', locale: 'ja', stack: [] },
  );
  assert.equal(readClientQuestion({ email: 'a@example.com', question: 'x' }).locale, 'en');
});

test('what is not a question says which field is wrong', () => {
  assert.equal(readClientQuestion({ email: 'nobody', question: 'x' }), 'email');
  assert.equal(readClientQuestion({ email: 'a@example.com', question: '  ' }), 'question');
  assert.equal(
    readClientQuestion({ email: 'a@example.com', question: 'x'.repeat(QUESTION_LIMIT + 1) }),
    'question',
  );
  for (const body of [null, 'text', [], { email: 1, question: 'x' }, { email: 'a@example.com' }]) {
    assert.equal(readClientQuestion(body), 'invalid');
  }
});

test('a submission that fills the hidden field is sent nowhere', () => {
  assert.equal(
    readClientQuestion({ email: 'a@example.com', question: 'x', website: 'https://spam.example' }),
    'trap',
  );
});

test('choices are optional, and only the ones on offer are kept', () => {
  const question = readClientQuestion({
    email: 'a@example.com',
    question: 'x',
    stack: ['aws', 'Acme Corp', 'app_router', 7],
  });
  assert.deepEqual(question.stack, ['aws', 'app_router']);
  assert.deepEqual(
    readClientQuestion({ email: 'a@example.com', question: 'x', stack: 'aws' }).stack,
    [],
  );
});
