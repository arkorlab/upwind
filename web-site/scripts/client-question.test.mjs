import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import {
  forwardClientQuestion,
  QUESTION_LIMIT,
  readClientQuestion,
} from '../src/lib/client-questions.ts';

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

test('a question counts as received only when its destination itself answers 2xx', async () => {
  // A stand-in for the place that keeps questions, on this machine: nothing is sent anywhere else.
  const seen = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    request.resume();
    if (request.url === '/receive') {
      response.writeHead(204).end();
    } else if (request.url === '/moved') {
      response.writeHead(302, { location: '/signin' }).end();
    } else if (request.url === '/signin') {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Sign in</h1>');
    } else if (request.url === '/slow') {
      // Never answered: the deadline is what ends it.
    } else {
      response.writeHead(Number(request.url.slice(1))).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${server.address().port}`;
  const question = {
    email: 'someone@example.com',
    question: 'A question.',
    locale: 'en',
    stack: [],
  };
  try {
    assert.equal(await forwardClientQuestion(`${at}/receive`, question), true);
    // The sign-in page behind the redirect answers 200, and is not where the question went.
    assert.equal(await forwardClientQuestion(`${at}/moved`, question), false);
    assert.ok(!seen.includes('GET /signin'), 'the redirect is not followed');
    assert.equal(await forwardClientQuestion(`${at}/404`, question), false);
    assert.equal(await forwardClientQuestion(`${at}/500`, question), false);
    assert.equal(await forwardClientQuestion(`${at}/slow`, question, 200), false);
    assert.equal(await forwardClientQuestion('http://127.0.0.1:1/', question), false);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
