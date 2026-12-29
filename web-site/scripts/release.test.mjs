import assert from 'node:assert/strict';
import test from 'node:test';

import {
  caretCeiling,
  compareVersions,
  describe,
  installed,
  named,
  pin,
  plan,
  sources,
} from './release.mjs';

const PAGES = 'web-site/src/content/docs';

/** One English page moved from 0.9.0 to 0.10.0: its text afterwards, and what each mention was. */
function moved(text, file = `${PAGES}/page.md`) {
  const result = plan({ files: new Map([[file, text]]), from: '0.9.0', to: '0.10.0' });
  return {
    text: result.changed.get(file) ?? text,
    kinds: result.entries.map((entry) => entry.kind),
    result,
  };
}

test('orders versions by number, and knows where a caret range before 1.0 ends', () => {
  assert.ok(compareVersions('0.10.0', '0.9.0') > 0);
  assert.ok(compareVersions('0.9.1', '0.9.0') > 0);
  assert.ok(compareVersions('1.0.0', '0.99.9') > 0);
  assert.equal(compareVersions('0.9.0', '0.9.0'), 0);
  assert.equal(caretCeiling('0.9.0'), '0.10.0');
  assert.equal(caretCeiling('0.0.3'), '0.0.4');
  assert.equal(caretCeiling('1.4.2'), '2.0.0');
});

test('moves what the site installs and leaves every other dependency', () => {
  const manifest = JSON.stringify(
    {
      dependencies: { next: '^16.5.3' },
      devDependencies: {
        '@stayingupwind/adapter': '^0.9.0',
        'not-upwind': '0.9.0',
        upwind: '^0.9.0',
      },
    },
    null,
    2,
  );
  assert.equal(installed(manifest), '0.9.0');
  const next = JSON.parse(pin(manifest, '0.9.0', '0.10.0'));
  assert.deepEqual(next.devDependencies, {
    '@stayingupwind/adapter': '^0.10.0',
    'not-upwind': '0.9.0',
    upwind: '^0.10.0',
  });
  assert.equal(next.dependencies.next, '^16.5.3');
  // A range of another release is somebody's decision, not a release behind.
  assert.equal(pin(manifest, '0.8.0', '0.10.0'), manifest);
  assert.throws(() => installed('{"devDependencies":{"upwind":"workspace:*"}}'), /one release/u);
});

test('takes the release the documentation names from the table of Release status', () => {
  const page = [
    '| Package | Version | Published |',
    '| ------- | ------- | --------- |',
    '| `upwind`                 | `0.9.0`        | 2026-12-25 |',
    '| `@stayingupwind/adapter` | `0.9.0`        | 2026-12-25 |',
  ].join('\n');
  assert.equal(named(page), '0.9.0');
  assert.equal(named('no table here'), undefined);
});

test('moves a mention that names the release, in what the CLI prints and in a sentence', () => {
  for (const [before, after] of [
    ['upwind 0.9.0 dev', 'upwind 0.10.0 dev'],
    ['  "upwind": "0.9.0",', '  "upwind": "0.10.0",'],
    ['-    "@stayingupwind/adapter": "^0.9.0",', '-    "@stayingupwind/adapter": "^0.10.0",'],
    [
      'upwind 0.9.0 · Node.js 26.15.1 · linux x64 · command deploy',
      'upwind 0.10.0 · Node.js 26.15.1 · linux x64 · command deploy',
    ],
    [
      'git -c gpg.format=openpgp tag -s v0.9.0 -m v0.9.0',
      'git -c gpg.format=openpgp tag -s v0.10.0 -m v0.10.0',
    ],
    ['git push origin v0.9.0', 'git push origin v0.10.0'],
    [
      'They describe the npm release, 0.9.0; the rest',
      'They describe the npm release, 0.10.0; the rest',
    ],
    ['to the current release (0.9.0). Messages', 'to the current release (0.10.0). Messages'],
    ['Every package is at **0.9.0**. Versions', 'Every package is at **0.10.0**. Versions'],
  ]) {
    const { text, kinds } = moved(before);
    assert.equal(text, after);
    assert.ok(kinds.every((kind) => kind === 'names'));
  }
});

test('moves the range create-upwind writes together with where npm says it ends', () => {
  const { text } = moved(
    'It writes `^0.9.0`. Before 1.0, npm reads `^0.9.0` as `>=0.9.0 <0.10.0`.',
  );
  assert.equal(text, 'It writes `^0.10.0`. Before 1.0, npm reads `^0.10.0` as `>=0.10.0 <0.11.0`.');
});

test('gives a row of the release table the day npm published the package', () => {
  const file = `${PAGES}/resources/release-status.md`;
  const table = [
    '| `upwind`                 | `0.9.0`        | 2026-12-25 |',
    '| `@stayingupwind/adapter` | `0.9.0`        | 2026-12-25 |',
  ].join('\n');
  const dated = plan({
    files: new Map([[file, table]]),
    from: '0.9.0',
    to: '0.9.1',
    published: new Map([
      ['upwind', '2027-01-08'],
      ['@stayingupwind/adapter', '2027-01-09'],
    ]),
  });
  assert.equal(
    dated.changed.get(file),
    [
      '| `upwind`                 | `0.9.1`        | 2027-01-08 |',
      '| `@stayingupwind/adapter` | `0.9.1`        | 2027-01-09 |',
    ].join('\n'),
  );
  assert.deepEqual(dated.notes, []);

  // Nobody asked npm: the version moves, the day stays, and the description says so once.
  const undated = plan({ files: new Map([[file, table]]), from: '0.9.0', to: '0.9.1' });
  assert.match(undated.changed.get(file), /`0\.9\.1`\s+\| 2026-12-25 \|/u);
  assert.equal(undated.notes.length, 1);
  assert.match(undated.notes[0], /npm was not asked/u);
});

test('moves what is said to hold in the release, and says it is to be checked', () => {
  for (const before of [
    'In Upwind 0.9.0 that is **16.5.2**, and for canaries',
    'the newest security release it knows of: 16.5.2 in 0.9.0. The warning',
    'Upwind knows of (16.5.2 for the 0.9.0 packages), `upwind dev`',
    '`create-upwind` was released with — `^16.5.3` for `next` in 0.9.0.',
    '**The npm release is 0.9.0**, with twelve commands',
  ]) {
    const { text, kinds } = moved(before);
    assert.equal(text, before.replace('0.9.0', '0.10.0'));
    assert.deepEqual(kinds, ['states']);
  }
});

test('leaves history where it is', () => {
  for (const line of [
    'From 0.9.0, `inspect` exits `1` when an answer is a 5xx.',
    '**Whether each Route Handler loads**, from 0.9.0. `next build` loads',
    'The command is in 0.9.0 and later. It copies the current commit',
    'Use Upwind 0.9.0 or later, which fixes the faults reported on Windows.',
    '### Read this before you upgrade to 0.9.0',
    '### Also in 0.9.0',
    '### Also in 0.8.1 and 0.9.0',
    '| `upwind try` | New in 0.9.0. It tries Upwind on a copy of your app |',
    "0.9.0 keeps 0.8.0's bundle versions and manifest schema versions.",
    '0.9.0 follows 0.8.1, a patch release, and this section covers both.',
    '[Every change since 0.8.0](https://github.com/arkorlab/upwind/compare/v0.8.0...v0.9.0) is on GitHub.',
    '   If it is older than 0.9.0, also search for what 0.8.1 and 0.9.0 added or changed: `upwind try`, which is new in 0.9.0; and checks, which fail in 0.9.0 on answers that passed before.',
    'the change that 0.9.0 released. Upwind 0.8.0 took 12.1 s',
    '0.9.0 fixes the faults reported on Windows so far.',
  ]) {
    const { text, kinds } = moved(line);
    assert.equal(text, line);
    assert.ok(kinds.length > 0 && kinds.every((kind) => kind === 'history'), line);
  }
});

test('leaves what is counted up to the release, and lists it', () => {
  for (const line of [
    'eleven on 0.7.0, 0.8.0 and 0.9.0, eight on 0.5.0 and 0.6.0',
    'whether it needs Upwind 0.5.0, 0.6.0, 0.7.0, 0.8.0 or 0.9.0.',
    'Up to 0.9.0, `inspect` sends it as `cors`.',
    ':::caution[Two suggestions to skip, up to 0.9.0]',
    'In 0.9.0 and earlier it repeats this as every browser it knows.',
    'twelve on 0.9.0, eleven on 0.7.0',
  ]) {
    const { text, kinds } = moved(line);
    assert.equal(text, line);
    assert.deepEqual(kinds, ['upto'], line);
  }
});

test('reads "after" the release as the release that is out now', () => {
  const line = 'Versions after 0.9.0 say so instead.';
  const { text, kinds } = moved(line);
  assert.equal(text, line);
  assert.deepEqual(kinds, ['next']);
  // Unless it is the sentence that says what the mark is for, which names the release.
  assert.deepEqual(moved('What lands on `main` after 0.9.0 is marked that way.').kinds, ['names']);
});

test('never moves a mention it cannot read', () => {
  for (const line of [
    // What a release does is history only once a later release does otherwise.
    'A real deploy is still refused. 0.9.0 refuses the dry run too.',
    'so 0.9.0 fails on syntax the older Node.js cannot parse.',
    // A result, of the release it was measured with.
    'With 0.9.0 we ran it under `upwind preview` again, with the same result.',
    '|              | Upwind 0.9.0      | OpenNext          |',
    // A Node.js version and a comma are not a list of releases.
    'On a Node.js older than 24.10, 0.9.0 fails with a syntax error.',
  ]) {
    const { text, kinds } = moved(line);
    assert.equal(text, line);
    assert.deepEqual(kinds, ['unread'], line);
  }
});

test('takes a version as a whole', () => {
  const line = 'Not 10.9.0, 0.9.0.1, 0.9.01 or 0.9.0-rc.1, and v0.9.0 once.';
  const { kinds } = moved(line);
  assert.equal(kinds.length, 1);
});

test('reads a Japanese page through the lines of its English page', () => {
  const english = `${PAGES}/guide.md`;
  const japanese = `${PAGES}/ja/guide.md`;
  const files = new Map([
    [
      english,
      [
        'They describe the npm release, 0.9.0; the rest is history.',
        'From 0.9.0, the check also loads each Route Handler.',
        'Up to 0.9.0, `inspect` sends it as `cors`.',
        'This is the npm release, 0.9.0. From 0.9.0, it also says so.',
        'Nothing about a release here.',
      ].join('\n'),
    ],
    [
      japanese,
      [
        'ここでは npm で公開中の 0.9.0 について説明します。',
        '0.9.0 から、各 Route Handler を読み込めるかも確認します。',
        '0.9.0 までは、`inspect` はこれを `cors` として送信します。',
        '0.9.0 からはその旨も表示します。これは npm のリリース 0.9.0 です。',
        'この行は英語版にない 0.9.0 に触れています。',
      ].join('\n'),
    ],
  ]);
  const result = plan({ files, from: '0.9.0', to: '0.10.0' });
  const lines = result.changed.get(japanese).split('\n');
  assert.equal(lines[0], 'ここでは npm で公開中の 0.10.0 について説明します。');
  assert.equal(lines[1], '0.9.0 から、各 Route Handler を読み込めるかも確認します。');
  assert.equal(lines[2], '0.9.0 までは、`inspect` はこれを `cors` として送信します。');
  // Two mentions, one that moves and one that does not, and Japanese put them the other way round:
  // nothing is moved on a guess.
  assert.equal(lines[3], '0.9.0 からはその旨も表示します。これは npm のリリース 0.9.0 です。');
  assert.equal(lines[4], 'この行は英語版にない 0.9.0 に触れています。');
  const kinds = (line) =>
    result.entries
      .filter((entry) => entry.file === japanese && entry.line === line)
      .map((entry) => entry.kind);
  assert.deepEqual(kinds(1), ['names']);
  assert.deepEqual(kinds(2), ['history']);
  assert.deepEqual(kinds(3), ['upto']);
  assert.deepEqual(kinds(4), ['unread', 'unread']);
  assert.deepEqual(kinds(5), ['unread']);
});

test('reads nothing through an English page whose lines a Japanese page does not keep', () => {
  const files = new Map([
    [`${PAGES}/guide.md`, 'They describe the npm release, 0.9.0; the rest is history.\n'],
    [`${PAGES}/ja/guide.md`, '\nここでは npm で公開中の 0.9.0 について説明します。\n'],
  ]);
  const result = plan({ files, from: '0.9.0', to: '0.10.0' });
  assert.equal(result.changed.has(`${PAGES}/ja/guide.md`), false);
  assert.deepEqual(
    result.entries.filter((entry) => entry.file.includes('/ja/')).map((entry) => entry.kind),
    ['unread'],
  );
  assert.match(result.notes[0], /does not have the lines of its English page/u);
});

test('reads both languages in a module that holds the words of both', () => {
  const file = 'web-site/src/lib/docs/chrome.ts';
  const text = [
    "  next: 'In the repository, not yet in the npm release (Upwind 0.9.0). It ships with the next release.',",
    "  next: 'リポジトリーにはありますが、npm のリリース（Upwind 0.9.0）にはまだ含まれていません。',",
  ].join('\n');
  const result = plan({ files: new Map([[file, text]]), from: '0.9.0', to: '0.10.0' });
  assert.equal(result.changed.get(file), text.replaceAll('0.9.0', '0.10.0'));
});

test('reads the Agent Skill and the repository documents, and changes neither', () => {
  const files = new Map([
    [
      'skills/upwind/SKILL.md',
      'upwind 0.9.0 dev\nIt can exit 0 for a 404, and in 0.9.0 a 500 too.\n',
    ],
    ['docs/telemetry.md', 'the stage it names there (after 0.9.0).\n'],
  ]);
  const result = plan({ files, from: '0.9.0', to: '0.10.0' });
  assert.equal(result.changed.size, 0);
  assert.deepEqual(
    result.entries.map((entry) => `${entry.file}:${entry.line} ${entry.kind}`),
    [
      'docs/telemetry.md:1 next',
      'skills/upwind/SKILL.md:1 unmoved',
      'skills/upwind/SKILL.md:2 unread',
    ],
  );
});

test('finds what is still marked as coming next, and whether the release carries it', () => {
  const english = `${PAGES}/guide.md`;
  const japanese = `${PAGES}/ja/guide.md`;
  const files = new Map([
    [
      english,
      [
        '---',
        'status: next-release',
        '---',
        'What is marked :badge[Next release]{tone="next"} is on `main`, which is ahead of it.',
        ':badge[Next release]{tone="next"} `upwind try` answers whether your app works.',
        'Put `:badge[Next release]{tone="next"}` at the end of its heading.',
        '::card{title="Try" badge="Next release" href="/docs/try"}',
        ':badge[Next release]{tone="next"} This one landed after the tag.',
      ].join('\n'),
    ],
    [
      japanese,
      [
        '---',
        'status: next-release',
        '---',
        ':badge[次のリリース]{tone="next"} が付いた箇所は `main` の内容です。',
        ':badge[次のリリース]{tone="next"} `upwind try` は、アプリが動くかどうかを答えます。',
        '見出しの末尾に `:badge[次のリリース]{tone="next"}` を付けます。',
        '::card{title="試す" badge="次のリリース" href="/docs/try"}',
        ':badge[次のリリース]{tone="next"} これはタグのあとに入りました。',
      ].join('\n'),
    ],
    // Not a page: a component that draws the mark does not carry one.
    ['web-site/src/components/docs/blocks.tsx', '// :badge[Next release]{tone="next"}\n'],
  ]);
  const result = plan({
    files,
    from: '0.9.0',
    to: '0.10.0',
    carried: (file, line) => !/landed after|あとに入り/u.test(line),
  });
  const at = (file) =>
    result.marks.filter((mark) => mark.file === file).map((mark) => [mark.line, mark.carried]);
  // The sentence that explains the mark carries one and marks nothing; nor does a page showing how
  // the mark is written. The Japanese page follows its twin line for line.
  const expected = [
    [2, true],
    [5, true],
    [7, true],
    [8, false],
  ];
  assert.deepEqual(at(english), expected);
  assert.deepEqual(at(japanese), expected);
  assert.equal(result.marks.length, 8);
});

test('describes what moved and lists what is left, each line once', () => {
  const english = `${PAGES}/guide.md`;
  const japanese = `${PAGES}/ja/guide.md`;
  const files = new Map([
    [
      english,
      [
        'They describe the npm release, 0.9.0; the rest is history.',
        'so 0.8.0 and 0.9.0 fail on syntax. :badge[Next release]{tone="next"} Versions after 0.9.0 say so instead: `upwind <version> runs on Node.js 24.10`.',
        'eleven on 0.8.0 and 0.9.0, eight on 0.5.0',
        'A real deploy is still refused. 0.9.0 refuses the dry run too.',
        'the newest security release it knows of: 16.5.2 in 0.9.0. The warning',
        'From 0.9.0, the check also loads each Route Handler.',
      ].join('\n'),
    ],
    [
      japanese,
      [
        'ここでは npm で公開中の 0.9.0 について説明します。',
        '0.8.0 と 0.9.0 は構文エラーで失敗します。:badge[次のリリース]{tone="next"} 0.9.0 より後のバージョンは `upwind <version> runs on Node.js 24.10` と表示します。',
        '0.8.0 と 0.9.0 なら 11 個、0.5.0 なら 8 個',
        '実際のデプロイは引き続き拒否されます。0.9.0 ではドライランも拒否されます。',
        '把握している最新のセキュリティリリースは 0.9.0 では 16.5.2 です。',
        '0.9.0 から、各 Route Handler を読み込めるかも確認します。',
      ].join('\n'),
    ],
  ]);
  const result = plan({ files, from: '0.9.0', to: '0.10.0', carried: () => true });
  const {
    body,
    left,
    moved: count,
  } = describe({
    from: '0.9.0',
    to: '0.10.0',
    result,
    pinned: true,
    between: ['0.9.1'],
    facts: ['Release status has no `## What changed from 0.9.0` yet.'],
    blob: 'https://github.com/arkorlab/upwind/blob/COMMIT',
  });

  assert.equal(count, 4);
  // The marked line, the count, the sentence nobody read, and the fact: a page and its Japanese
  // twin are one thing to do, and the marked line is not listed again for the releases it counts.
  assert.equal(left, 4);
  assert.match(body, /^`upwind@0\.10\.0` is on npm\. This moves the site and its documentation/u);
  assert.match(body, /install `upwind` and `@stayingupwind\/adapter` 0\.10\.0/u);
  assert.match(body, /- 4 mentions of 0\.9\.0 that name the release say 0\.10\.0, in 2 files\./u);
  assert.match(body, /- 2 mentions of 0\.9\.0 are history/u);
  assert.match(body, /### Still marked as coming next \(1\)/u);
  assert.match(body, /### Counted up to 0\.9\.0 \(1\)/u);
  assert.match(body, /### Mentions of 0\.9\.0 that were not read \(1\)/u);
  assert.match(body, /### Not on any line yet \(1\)/u);
  assert.match(body, /## Moved, and worth a check \(1\)/u);
  assert.match(body, /0\.9\.1 came out between 0\.9\.0 and 0\.10\.0/u);
  assert.equal(body.match(/guide\.md:2`/gu).length, 1);
  assert.ok(
    body.includes(
      '- [ ] [`guide.md:3`](https://github.com/arkorlab/upwind/blob/COMMIT/web-site/src/content/docs/guide.md?plain=1#L3), and its Japanese page: `eleven on 0.8.0 and 0.9.0, eight on 0.5.0`',
    ),
  );
  // An excerpt with a backtick in it is fenced with two, so that it is still one span of code.
  assert.match(body, /`` … .*`upwind <version> runs on Node\.js 24\.10`\. ``/u);
});

test('says so when nothing is left, and when only the install moves', () => {
  const file = `${PAGES}/guide.md`;
  const result = plan({
    files: new Map([[file, 'They describe the npm release, 0.9.0; the rest is history.']]),
    from: '0.9.0',
    to: '0.10.0',
  });
  const docsOnly = describe({ from: '0.9.0', to: '0.10.0', result, pinned: false });
  assert.equal(docsOnly.left, 0);
  assert.match(docsOnly.body, /the site installs it already\. This moves its documentation/u);
  assert.match(docsOnly.body, /Nothing: 0\.10\.0 carries no `Next release` mark/u);
  assert.match(
    docsOnly.body,
    /- 1 mention of 0\.9\.0 that names the release says 0\.10\.0, in 1 file\./u,
  );

  const installedOnly = describe({
    from: '0.10.0',
    to: '0.10.0',
    result: { changed: new Map(), entries: [], marks: [], notes: [] },
    pinned: true,
    moves: false,
  });
  assert.equal(installedOnly.left, 0);
  assert.match(installedOnly.body, /the documentation names it already/u);
  assert.doesNotMatch(installedOnly.body, /Left for a person/u);
});

test('moves the documentation as it is today without adding or losing a line', async () => {
  const files = await sources();
  const from = named(files.get(`${PAGES}/resources/release-status.md`));
  assert.match(from ?? '', /^\d+\.\d+\.\d+$/u);
  const [major, minor, patch] = from.split('.').map(Number);
  for (const to of [
    `${major}.${minor}.${patch + 1}`,
    `${major}.${minor + 1}.0`,
    `${major + 1}.0.0`,
  ]) {
    const result = plan({ files, from, to });
    assert.ok(result.changed.size > 0);
    for (const [file, text] of result.changed) {
      // Neither the Agent Skill nor a repository document is this script's to change.
      assert.doesNotMatch(file, /^(?:skills|docs)\//u);
      const before = files.get(file).split('\n');
      const after = text.split('\n');
      assert.equal(after.length, before.length, file);
      for (const [index, line] of after.entries()) {
        if (line !== before[index]) {
          assert.ok(before[index].includes(from) && line.includes(to), `${file}:${index + 1}`);
        }
      }
    }
  }
});
