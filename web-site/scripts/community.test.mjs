import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import sharp from 'sharp';

import { wallOf } from '../src/brand/upwind/card.ts';
import { COMMUNITY_COPY, PEOPLE } from '../src/content/community.ts';
import { avatarFile, avatarPath, sentUrl } from '../src/lib/community.ts';
import { identicon } from '../src/lib/identicon.ts';
import { writeAvatars } from './avatars.ts';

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

test('only current contributors have public PNGs, even after an offline rebuild', async (t) => {
  const project = await mkdtemp(path.join(tmpdir(), 'upwind-community-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const [first, second] = PEOPLE;
  const directory = path.join(project, 'public/community');
  const image = path.join(directory, avatarFile(first.login));
  const jpeg = await sharp({
    create: { width: 4, height: 4, channels: 3, background: 'blue' },
  })
    .jpeg()
    .toBuffer();
  const download = t.mock.fn(
    async () => new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } }),
  );
  await writeAvatars(project, download, [first, second]);
  assert.equal(download.mock.callCount(), 2);
  assert.equal(avatarPath(first.login), `/community/${first.login}.png`);
  const original = await readFile(image);
  assert.equal((await sharp(original).metadata()).format, 'png');
  const offline = async () => {
    throw new Error('offline');
  };
  await writeAvatars(project, offline, [first]);
  assert.deepEqual(await readdir(directory), [avatarFile(first.login)]);
  const fallback = await readFile(image);
  assert.notDeepEqual(original, fallback);
  const { format, width, height } = await sharp(fallback).metadata();
  assert.deepEqual([format, width, height], ['png', 400, 400]);
  await writeFile(image, 'old image');
  await writeAvatars(
    project,
    async () => new Response('invalid', { headers: { 'Content-Type': 'image/png' } }),
    [first],
  );
  assert.deepEqual(await readFile(image), fallback);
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
  assert.match(picture, /fill="hsl\(233 64% 65%\)"/u);
});

test('on the card two people meet only at a corner, and nobody stands on a word', () => {
  // The headline's two lines and the name, as far as either language takes them on 1200 × 630.
  const words = [
    { right: 485, top: 59, bottom: 146 },
    { right: 635, top: 144, bottom: 250 },
    { right: 263, top: 536, bottom: 583 },
  ];
  for (let count = 1; count <= 40; count += 1) {
    const places = wallOf(count, 1200, 630);
    assert.equal(places.length, Math.min(count, 29), `${count} pictures`);
    for (const [index, { x, y, side }] of places.entries()) {
      const over = words.some(
        ({ right, top, bottom }) => x < right && y < bottom && y + side > top,
      );
      assert.ok(x + side <= 1200 && !over, `${count} pictures, one at ${x} ${y}`);
      for (const other of places.slice(index + 1)) {
        const across = Math.abs(other.x - x);
        const down = Math.abs(other.y - y);
        assert.ok(
          Math.max(across, down) > side || (across === side && down === side),
          `${count} pictures, those at ${x} ${y} and ${other.x} ${other.y}`,
        );
      }
    }
    const { x, y, side } = places.at(-1);
    assert.deepEqual([x + side, y + side], [1200, 630], 'the empty place is the last');
  }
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
