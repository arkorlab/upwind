import assert from 'node:assert/strict';
import test from 'node:test';

import { COMMUNITY_COPY, PEOPLE } from '../src/content/community.ts';
import { avatarFile, personOf, sentUrl } from '../src/lib/community.ts';
import { identicon } from '../src/lib/identicon.ts';

test("nobody is on the wall twice, and no work is said to be two people's", () => {
  const once = (values, what) => {
    const again = values.filter((value, index) => values.indexOf(value) !== index);
    assert.deepEqual(again, [], what);
  };
  once(
    PEOPLE.map(({ login }) => login.toLowerCase()),
    'an account',
  );
  once(
    PEOPLE.map(({ id }) => id),
    'an id',
  );
  once(
    PEOPLE.flatMap(({ numbers }) => numbers),
    'a number',
  );
});

test('a picture is found by its file, and only the ones on the wall are', () => {
  for (const person of PEOPLE) {
    assert.equal(personOf(avatarFile(person.login)), person);
  }
  assert.equal(personOf('nobody.png'), undefined);
  assert.equal(personOf(PEOPLE[0].login), undefined);
});

test('the default picture is the one GitHub drew for the account', () => {
  // Compared on 2026-12-27 with the picture of an account that has set none.
  const picture = identicon(59_675_970);
  const squares = new Set(
    [...picture.matchAll(/M(\d+) (\d+)h70v70h-70z/gu)].map(([, x, y]) => `${x} ${y}`),
  );
  const rows = [35, 105, 175, 245, 315].map((y) =>
    [35, 105, 175, 245, 315].map((x) => (squares.has(`${x} ${y}`) ? 'x' : '.')).join(''),
  );
  assert.deepEqual(rows, ['x.x.x', '.xxx.', 'x.x.x', 'x...x', '.x.x.']);
  assert.match(picture, /fill="hsl\(232\.\d 63\.\d% 65\.\d%\)"/u);
});

test("one thing somebody sent is linked itself, and several are GitHub's list of theirs", () => {
  const repository = 'https://github.com/arkorlab/upwind';
  const somebody = { login: 'acme', id: 1, did: { en: '', ja: '' } };
  for (const [sent, numbers, url] of [
    ['pulls', [7], `${repository}/pull/7`],
    ['issues', [8], `${repository}/issues/8`],
    ['pulls', [7, 9], `${repository}/pulls?q=is%3Apr%20is%3Amerged%20author%3Aacme`],
    ['issues', [8, 9], `${repository}/issues?q=is%3Aissue%20is%3Aclosed%20author%3Aacme`],
  ]) {
    assert.equal(sentUrl({ ...somebody, sent, numbers }), url);
  }
});

test('what is said of each person is one whole sentence, in both languages', () => {
  for (const { login, did } of PEOPLE) {
    // Without its code, whose full stops end no sentence: `next.config.ts`.
    assert.match(did.en.replaceAll(/`[^`]*`/gu, ''), /^[A-Z][^.]*\.$/u, login);
    assert.match(did.ja, /^[^。]+。$/u, login);
    for (const text of Object.values(did)) {
      assert.equal(text.split('`').length % 2, 1, `${login}: a backtick is left open`);
    }
  }
});

test('the two languages leave room for the same numbers', () => {
  const holes = (value) =>
    typeof value === 'string'
      ? (value.match(/\{\w+\}/gu) ?? []).toSorted()
      : Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, holes(inner)]));
  assert.deepEqual(holes(COMMUNITY_COPY.ja), holes(COMMUNITY_COPY.en));
});
