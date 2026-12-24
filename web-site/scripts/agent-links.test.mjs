import assert from 'node:assert/strict';
import test from 'node:test';

import { en } from '../src/content/en.ts';
import { ja } from '../src/content/ja.ts';
import { agentLink, LINK_LIMIT, readRepository } from '../src/lib/agent-links.ts';

const PROMPT = 'Read this & that?\n日本語 #1 100% "done" + more';

test('carries a prompt and a repository whole, whatever is in them', () => {
  const claude = new URL(agentLink('claude_code', PROMPT, 'acme/app'));
  assert.equal(claude.searchParams.get('q'), PROMPT);
  assert.equal(claude.searchParams.get('repo'), 'acme/app');
  const codex = new URL(agentLink('codex', PROMPT, 'acme/app'));
  assert.equal(codex.protocol, 'codex:');
  assert.equal(codex.searchParams.get('prompt'), PROMPT);
  assert.equal(codex.searchParams.get('originUrl'), 'https://github.com/acme/app');
  const cursor = new URL(agentLink('cursor', PROMPT, 'acme/app'));
  assert.equal(cursor.searchParams.get('text'), PROMPT);
  assert.deepEqual([...cursor.searchParams.keys()], ['text']);
});

test('names no repository where none is given', () => {
  assert.equal(new URL(agentLink('claude_code', PROMPT)).searchParams.has('repo'), false);
  assert.equal(new URL(agentLink('codex', PROMPT)).searchParams.has('originUrl'), false);
});

test('reads a repository in any of its spellings, and nothing pasted along with it', () => {
  for (const typed of [
    'acme/my.app',
    ' https://github.com/acme/my.app ',
    'https://github.com/acme/my.app.git',
    'https://github.com/acme/my.app/tree/main/apps/store?token=secret#secret',
    'https://user:secret@github.com/acme/my.app',
    'git@github.com:acme/my.app.git',
    'git@www.github.com:acme/my.app.git',
    'ssh://git@github.com/acme/my.app.git',
    'www.github.com/acme/my.app',
    'https://github.com:443/acme/my.app',
    'github.com:443/acme/my.app',
    'ssh://git@github.com:22/acme/my.app.git',
    'ssh://git@ssh.github.com:443/acme/my.app.git',
  ]) {
    assert.deepEqual(readRepository(typed), { repository: 'acme/my.app' }, typed);
  }
});

test('reads an owner that is a number', () => {
  assert.deepEqual(readRepository('git@github.com:443/app.git'), { repository: '443/app' });
  assert.deepEqual(readRepository('git@github.com:443/app/tree'), { repository: '443/app' });
  assert.deepEqual(readRepository('github.com:443/app?from=/a/b'), { repository: '443/app' });
  assert.deepEqual(readRepository('443/app'), { repository: '443/app' });
});

test('takes no other host, no path and no word for a repository', () => {
  for (const typed of [
    'acme',
    '/acme/app',
    'https://gitlab.com/acme/app',
    'https://github.com/acme',
    'acme/..',
    'my secret/app',
    'javascript:alert(1)',
    'https://evil.example/github.com/acme/app',
  ]) {
    assert.equal(readRepository(typed), 'invalid', typed);
  }
  assert.equal(readRepository('  '), 'empty');
});

test("tells Upwind's own repository from the reader's app", () => {
  assert.equal(readRepository('https://github.com/arkorlab/upwind'), 'upwind');
  assert.equal(readRepository('Arkorlab/Upwind.git'), 'upwind');
});

test('keeps every prompt of the landing page short enough for a link', () => {
  for (const { agent } of [en, ja]) {
    for (const { prompt } of Object.values(agent.goals)) {
      assert.ok(
        agentLink('codex', prompt, `${'a'.repeat(39)}/${'b'.repeat(100)}`).length < LINK_LIMIT,
      );
    }
  }
});
