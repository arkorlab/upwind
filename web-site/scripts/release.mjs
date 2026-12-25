/**
 * `node scripts/release.mjs [version]` — moves this site to a release once it is on npm: what the
 * site installs, and every place that names the release, in the documentation and in the READMEs.
 * Without a version it takes the one npm calls `latest`.
 *
 * A version in the documentation is one of several things, and only some follow a release.
 * `upwind 0.9.0 dev` in a banner names the release, and moves with it. "From 0.9.0, …" is
 * history, and never moves. So a number is not replaced wherever it is found: each mention of the
 * release the documentation names now is read by the words around it (`RULES`), and then
 *
 * - what names the release is moved;
 * - what says something holds in the release is moved too, and listed to be checked: moving the
 *   number says it again, of a release nobody has held it against;
 * - what stops at the release is left, and listed for a person: "after 0.9.0", "up to 0.9.0", a
 *   list of releases, a `Next release` mark. Each takes a sentence, not a number;
 * - history is left;
 * - and a mention none of the rules can read is left and listed, never guessed at.
 *
 * The rules read English. A Japanese page is read through its English page instead: the two are
 * kept line for line, so a mention on line 61 of one is what the mention on line 61 of the other
 * is. Where the two do not line up, the Japanese mention is listed.
 *
 * What it prints is the description of a pull request: what moved, and what is left to write.
 * `.github/workflows/after-release.yaml` runs this when a release is published and opens that pull
 * request. `--dry-run` writes nothing, and takes a version npm does not have yet, so that
 * `node scripts/release.mjs 0.10.0 --dry-run` says what the next release would move.
 * `--from 0.8.0` reads for that release instead of the one Release status names: nothing older
 * is read for otherwise, so this is for what an earlier move left behind.
 */

import { execFile } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const SITE = fileURLToPath(new URL('../', import.meta.url));
const REPOSITORY = path.join(SITE, '..');
const MANIFEST = 'web-site/package.json';
const PAGES = 'web-site/src/content/docs';
const JAPANESE_PAGES = `${PAGES}/ja`;
const RELEASE_STATUS = `${PAGES}/resources/release-status.md`;
/** Read for what they still say of the release, and never changed: each has a check of its own. */
const READ_ONLY = /^(?:skills\/|docs\/)/u;

const VERSION = /^\d+\.\d+\.\d+$/u;
/** A row of "The current release" in Release status: a package, its version, the day of it. */
const TABLE_ROW = /^\| `([^`]+)`\s*\| `(\d+\.\d+\.\d+)`\s*\| \d{4}-\d{2}-\d{2} \|$/gmu;

function escape(text) {
  return text.replaceAll(/[.*+?^${}()|[\]\\/-]/gu, String.raw`\$&`);
}

/**
 * A version as a whole: `0.9.0`, and `v0.9.0`, `^0.9.0` and `@0.9.0`, but not the `0.9.0` inside
 * `10.9.0`, `0.9.0.1` or `0.9.0-rc.1`.
 */
function whole(version) {
  return String.raw`(?<![\d.])${escape(version)}(?!\d|\.\d|-[0-9A-Za-z])`;
}

export function compareVersions(one, other) {
  const [a, b] = [one, other].map((version) => version.split('.').map(Number));
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The first version a caret range of this one leaves out, as npm reads a range before 1.0. */
export function caretCeiling(version) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (major > 0) {
    return `${major + 1}.0.0`;
  }
  return minor > 0 ? `0.${minor + 1}.0` : `0.0.${patch + 1}`;
}

/**
 * How a mention of the release is read: `[what it is, the language it is written in, where]`, and
 * the first rule that finds a mention decides it. `{v}` is the version, and everything else in a
 * rule is around it — before it or after — so that what a rule finds is the version itself.
 *
 * A rule is a sentence somebody wrote, matched as text, so it stops finding anything when the
 * sentence is reworded. Nothing is lost when it does: the mention is then one no rule reads, and it
 * is listed for a person. The rule to add or mend is here.
 */
const RULES = [
  // What the CLI prints and what `create-upwind` writes, which no language translates.
  ['names', 'any', String.raw`(?<=^\s*upwind ){v}(?= [a-z]+$)`],
  ['names', 'any', String.raw`(?<="upwind": "){v}(?=")`],
  ['names', 'any', String.raw`(?<=\bupwind ){v}(?= · Node\.js )`],
  ['names', 'any', String.raw`(?<="(?:upwind|@stayingupwind/[a-z-]+)": "\^){v}(?=")`],
  ['names', 'any', String.raw`(?<=\btag -s v){v}(?= -m v)`],
  ['names', 'any', String.raw`(?<= -m v){v}$`],
  ['names', 'any', String.raw`(?<=^\s*git push origin v){v}$`],
  // A row of "The current release": the version, and the day npm says it was published.
  [
    'names',
    'any',
    String.raw`(?<=^\| ` +
      '`(?<name>[^`]+)`' +
      String.raw`\s*\| ` +
      '`){v}(?=`' +
      String.raw`\s*\| \d{4}-\d{2}-\d{2} \|$)`,
    'published',
  ],
  // The range `create-upwind` writes, and what npm makes of it.
  ['names', 'any', '(?<=`\\^){v}(?=`)'],
  ['names', 'any', '(?<=`>=){v}(?= <{ceiling}`)', 'ceiling'],

  // Sentences that say which release this is.
  ['names', 'en', String.raw`(?<=\bthe npm release, (?:Upwind )?){v}`],
  ['names', 'en', String.raw`(?<=\bnpm release \(Upwind ){v}(?=\))`],
  ['names', 'en', String.raw`(?<=\bthe current release \(){v}(?=\))`],
  ['names', 'en', String.raw`(?<=\bEvery package is at \*\*){v}(?=\*\*)`],
  ['names', 'en', '(?<=\\bfiles reads `){v}(?=`)'],
  ['names', 'en', '(?<=\\bthe bare version, `){v}(?=`)'],
  ['names', 'en', '(?<=\\blands on `main` after ){v}'],
  ['names', 'en', String.raw`(?<=\bdocumentation describes is in ){v}`],
  ['names', 'en', String.raw`(?<=\bwired to Upwind ){v}`],
  // The two places that are not pages with an English twin to be read through.
  ['names', 'ja', '(?<=npm のリリース（Upwind ){v}(?=）)'],
  ['states', 'ja', String.raw`(?<=\*\*npm で公開中のリリースは ){v}(?=\*\*)`],

  // Sentences that say what holds in this release: which Next.js it knows of, and what it has.
  ['states', 'en', String.raw`(?<=\*\*The npm release is ){v}(?=\*\*)`],
  ['states', 'en', String.raw`(?<=\bIn Upwind ){v}(?= that is\b)`],
  ['states', 'en', String.raw`(?<=\bfor the ){v}(?= packages\b)`],
  ['states', 'en', '(?<=\\bfor `next` in ){v}'],
  ['states', 'en', '(?<=` in ){v}(?=\\))'],
  ['states', 'en', String.raw`(?<=\d in ){v}(?=\.)`],

  // "After 0.9.0" was written while 0.9.0 was the release, and means the one that is out now.
  ['next', 'en', String.raw`(?<=\b[Aa]fter ){v}`],

  // History that reads like a count, so it is read before one: what Release status keeps of each
  // release, in its prompt and under "What changed from …".
  [
    'history',
    'en',
    String.raw`(?<=^\s*If it is older than \d+\.\d+\.\d+, also search for what .*){v}`,
  ],
  ['history', 'en', String.raw`(?<=^#+ Also in (?:\d+\.\d+\.\d+ and )?){v}$`],

  // Counted up to this release: releases told off one by one, or everything until this one. The
  // next release is the same as them or it is what changed them, and only a person knows which.
  ['upto', 'en', String.raw`(?<=(?<![\d.])\d+\.\d+\.\d+(?:,| and| or) ){v}`],
  ['upto', 'en', String.raw`(?<=\b(?:[Uu]p to|[Uu]ntil) (?:Upwind )?){v}`],
  ['upto', 'en', String.raw`{v}(?= (?:and|or) (?:earlier|older)\b)`],
  ['upto', 'en', String.raw`(?<=\bon ){v}(?=,)`],

  // History: since when, and what a release did once. What a release does is not here: "0.9.0
  // refuses …" is history only if the next release stops refusing, so nothing reads it and it is
  // listed.
  [
    'history',
    'en',
    String.raw`(?<=\b(?:[Ff]rom|[Ss]ince|[Bb]efore|older than|[Nn]ew in|upgrade to) (?:Upwind )?){v}`,
  ],
  ['history', 'en', String.raw`{v}(?= (?:and|or) (?:later|newer)\b)`],
  ['history', 'en', String.raw`{v}(?= keeps \d+\.\d+\.\d+'s bundle versions\b)`],
  ['history', 'en', String.raw`{v}(?= follows \d+\.\d+\.\d+, a patch release\b)`],
  ['history', 'en', String.raw`{v}(?= (?:added|fixe[sd]|released)\b)`],
  ['history', 'en', String.raw`(?<=/compare/v[\d.]+\.\.\.v){v}`],
];

/** What marks something as on `main` and not released: in a sentence, on a page, on a card. */
const MARKS = [
  // Not after a backtick: that is a page showing how the mark is written.
  /(?<!`):badge\[[^\]]*\]\{tone="next"\}/u,
  /^status: next-release$/u,
  /(?<!`)\bbadge="(?:Next release|次のリリース)"/u,
];
/** The sentences that say what the mark means, which carry one and mark nothing. */
const EXPLAINS_THE_MARK = /\bmarked :badge\[/u;

function compile(from) {
  const version = whole(from);
  const ceiling = escape(caretCeiling(from));
  return RULES.map(([kind, language, source, also]) => ({
    kind,
    language,
    also,
    pattern: new RegExp(source.replaceAll('{v}', version).replaceAll('{ceiling}', ceiling), 'gu'),
  }));
}

/** How a file is read: its language, its English twin if it has one, and whether it is moved. */
function reading(file) {
  if (file.startsWith(`${JAPANESE_PAGES}/`)) {
    return { language: 'ja', twin: `${PAGES}/${file.slice(JAPANESE_PAGES.length + 1)}` };
  }
  if (/\.tsx?$/u.test(file)) {
    // The words of both languages, side by side in one module.
    return { language: 'both' };
  }
  return { language: file.endsWith('.ja.md') ? 'ja' : 'en', readOnly: READ_ONLY.test(file) };
}

/** A line with the part of it around `index`, short enough to read in a list. */
function excerpt(line, index, length) {
  const reach = 70;
  let start = Math.max(0, index - reach);
  let end = Math.min(line.length, index + length + reach);
  if (start > 0) {
    const space = line.indexOf(' ', start);
    start = space !== -1 && space < index ? space + 1 : start;
  }
  if (end < line.length) {
    const space = line.lastIndexOf(' ', end);
    end = space > index + length ? space : end;
  }
  const text = line.slice(start, end).trim();
  return `${start > 0 ? '… ' : ''}${text}${end < line.length ? ' …' : ''}`;
}

/**
 * Reads every file for the release it names, and says what moving it to `to` changes.
 *
 * `files` maps a path in the repository to the file's text. `published` maps a package to the day
 * npm published `to`, and `carried` says whether a line was already in a file at the release's tag.
 * Both are optional: without the first a date is left as it is, and without the second no mark is
 * said to be in the release.
 */
export function plan({ files, from, to, published = new Map(), carried }) {
  const rules = compile(from);
  const mention = new RegExp(whole(from), 'gu');
  const paths = [...files.keys()].toSorted((one, other) => {
    // English pages first: a Japanese page is read through what its twin's lines turned out to be.
    const rank = (file) => (file.startsWith(`${JAPANESE_PAGES}/`) ? 1 : 0);
    return rank(one) - rank(other) || (one < other ? -1 : 1);
  });

  const changed = new Map();
  const entries = [];
  const marks = [];
  const notes = [];
  /** file → line → the kinds of its mentions, in order. */
  const kindsOf = new Map();
  /** file → the lines that say what the mark means. */
  const explains = new Map();
  /** The files whose table of packages moved to a version nobody gave the day of. */
  const undated = new Set();

  for (const file of paths) {
    const { language, twin, readOnly = false } = reading(file);
    const lines = files.get(file).split('\n');
    const twinLines = twin === undefined ? undefined : files.get(twin)?.split('\n');
    const inStep = twinLines !== undefined && twinLines.length === lines.length;
    if (twin !== undefined && !inStep) {
      notes.push(
        `\`${file}\` does not have the lines of its English page, so nothing in it could be read through that page.`,
      );
    }
    const isPage = file.startsWith(`${PAGES}/`);
    const fileKinds = new Map();
    const fileExplains = new Set();
    let moved = false;

    const next = lines.map((line, number) => {
      if (EXPLAINS_THE_MARK.test(line) || (inStep && explains.get(twin)?.has(number))) {
        fileExplains.add(number);
      } else if (isPage && MARKS.some((mark) => mark.test(line))) {
        marks.push({
          file,
          line: number + 1,
          text: line,
          carried: carried?.(file, line) ?? undefined,
        });
      }

      const found = new Map();
      for (const rule of rules) {
        if (rule.language !== 'any' && language !== 'both' && rule.language !== language) {
          continue;
        }
        for (const match of line.matchAll(rule.pattern)) {
          if (!found.has(match.index)) {
            found.set(match.index, { kind: rule.kind, also: rule.also, groups: match.groups });
          }
        }
      }
      const mentions = [...line.matchAll(mention)].map((match) => match.index);
      if (mentions.length === 0) {
        return line;
      }

      const moves = (kind) => kind === 'names' || kind === 'states';
      const twinKinds = inStep ? (kindsOf.get(twin)?.get(number) ?? []) : [];
      const kinds = mentions.map((index, position) => {
        const own = found.get(index)?.kind;
        if (own !== undefined || twinKinds.length === 0) {
          return own ?? 'unread';
        }
        // The English line has as many, of one kind or in one order: each is what its twin is.
        // Japanese can say two things the other way round, which matters only where one of them
        // moves and the other does not — so there, nothing is moved on a guess.
        const same = twinKinds.every((kind) => kind === twinKinds[0]);
        if (twinKinds.length === mentions.length && (same || !twinKinds.some(moves))) {
          return twinKinds[position];
        }
        if (twinKinds.some(moves)) {
          return 'unread';
        }
        // More or fewer than the English line, where nothing moves: what stands out there.
        return (
          ['next', 'upto', 'unread', 'history'].find((kind) => twinKinds.includes(kind)) ?? 'unread'
        );
      });
      fileKinds.set(number, kinds);

      let written = line;
      // From the end of the line, so that an index found before anything moved still holds.
      for (let position = mentions.length - 1; position >= 0; position -= 1) {
        const index = mentions[position];
        const kind = kinds[position];
        entries.push({
          file,
          line: number + 1,
          kind: readOnly && moves(kind) ? 'unmoved' : kind,
          text: excerpt(line, index, from.length),
        });
        if (!moves(kind) || readOnly) {
          continue;
        }
        written = written.slice(0, index) + to + written.slice(index + from.length);
        const { also, groups } = found.get(index) ?? {};
        if (also === 'ceiling') {
          written = written.replace(
            `\`>=${to} <${caretCeiling(from)}\``,
            `\`>=${to} <${caretCeiling(to)}\``,
          );
        }
        if (also === 'published') {
          const day = published.get(groups.name);
          if (day === undefined) {
            undated.add(file);
          } else {
            written = written.replace(/\d{4}-\d{2}-\d{2}(?= \|$)/u, day);
          }
        }
      }
      moved ||= written !== line;
      return written;
    });

    kindsOf.set(file, fileKinds);
    explains.set(file, fileExplains);
    if (moved) {
      changed.set(file, next.join('\n'));
    }
  }

  if (undated.size > 0) {
    notes.push(
      `${[...undated].map((file) => `\`${file}\``).join(' and ')} still ${undated.size === 1 ? 'has' : 'have'} the day ${from} was published beside ${to}: npm was not asked for the day of ${to}.`,
    );
  }
  entries.sort(
    (one, other) =>
      (one.file < other.file ? -1 : one.file > other.file ? 1 : 0) || one.line - other.line,
  );
  return { changed, entries, marks, notes };
}

/** `web-site/package.json` with every Upwind package it installs at `to`, as it was written. */
export function pin(manifest, from, to) {
  return manifest.replaceAll(
    new RegExp(String.raw`("(?:upwind|@stayingupwind/[a-z-]+)": "[\^~]?)${whole(from)}(?=")`, 'gu'),
    `$1${to}`,
  );
}

/**
 * The release the documentation names: the version beside `upwind` in the table of Release status,
 * the page whose business that is. `undefined` where the page has no such row.
 */
export function named(releaseStatus) {
  for (const [, name, version] of releaseStatus.matchAll(TABLE_ROW)) {
    if (name === 'upwind') {
      return version;
    }
  }
  return undefined;
}

/** The release the site installs, as `web-site/package.json` asks for `upwind`. */
export function installed(manifest) {
  const range = JSON.parse(manifest).devDependencies?.upwind;
  const version = range?.replace(/^[\^~]/u, '');
  if (version === undefined || !VERSION.test(version)) {
    throw new Error(`${MANIFEST} does not ask for one release of \`upwind\` (${range})`);
  }
  return version;
}

/** A page and its Japanese twin as one thing to do, since one sentence is written in both. */
function together(items) {
  const byPlace = new Map();
  for (const item of items) {
    const japanese = item.file.startsWith(`${JAPANESE_PAGES}/`);
    const english = japanese ? `${PAGES}/${item.file.slice(JAPANESE_PAGES.length + 1)}` : item.file;
    const place = `${english}:${item.line}`;
    const entry = byPlace.get(place) ?? { file: english, line: item.line, languages: new Set() };
    entry.languages.add(japanese ? 'ja' : 'en');
    // The English words where there are any: they are what the rules read.
    entry.text = japanese ? (entry.text ?? item.text) : item.text;
    if (!japanese || entry.own === undefined) {
      entry.own = item.file;
    }
    byPlace.set(place, entry);
  }
  return [...byPlace.values()].map(({ file, line, languages, text, own }) => ({
    file: languages.has('en') ? file : own,
    line,
    text,
    alsoJapanese: languages.has('en') && languages.has('ja'),
  }));
}

function code(text) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length));
  const fence = '`'.repeat(longest + 1);
  return longest === 0 ? `\`${text}\`` : `${fence} ${text} ${fence}`;
}

function listed(items, blob) {
  return together(items).map(({ file, line, text, alsoJapanese }) => {
    const where = `${file.startsWith(`${PAGES}/`) ? file.slice(PAGES.length + 1) : file}:${line}`;
    const link =
      blob === undefined ? `\`${where}\`` : `[\`${where}\`](${blob}/${file}?plain=1#L${line})`;
    return `- [ ] ${link}${alsoJapanese ? ', and its Japanese page' : ''}: ${code(text)}`;
  });
}

/** A marked line as an item of a list: the part of it that says what is marked. */
function marked({ file, line, text }) {
  const at = Math.max(0, text.search(/:badge\[|badge="|status:/u));
  return { file, line, text: excerpt(text, at, 0) };
}

function count(number, one, many = `${one}s`) {
  return `${number} ${number === 1 ? one : many}`;
}

/**
 * The pull request's description: what moved, then what is left for a person, most of it first.
 *
 * `pinned` says the site's install moved, and `moves` that the documentation did: the two can be
 * behind by different releases. `between` are the releases the documentation never named, `facts`
 * what npm says that no line of a page shows, and `blob` where the files can be read, so that each
 * place is a link to its line.
 */
export function describe({
  from,
  to,
  result,
  pinned,
  moves = true,
  between = [],
  facts = [],
  blob,
}) {
  const { changed, entries, marks, notes } = result;
  const of = (kind) => entries.filter((entry) => entry.kind === kind);
  const moved = [...of('names'), ...of('states')];
  const pending = [...marks.filter((mark) => mark.carried !== false).map(marked), ...of('next')];
  const afterTag = marks.filter((mark) => mark.carried === false).map(marked);
  // A line is one thing to do, under the first heading it belongs to: the sentence that carries a
  // mark and counts releases too is rewritten once.
  const taken = new Set(pending.map(({ file, line }) => `${file}:${line}`));
  const once = (items) => {
    const fresh = items.filter(({ file, line }) => !taken.has(`${file}:${line}`));
    for (const { file, line } of fresh) {
      taken.add(`${file}:${line}`);
    }
    return fresh;
  };
  const counted = once(of('upto'));
  const unread = once([...of('unread'), ...of('unmoved')]);
  const states = of('states');
  const left =
    together(pending).length + together(counted).length + together(unread).length + facts.length;

  const out = [];
  if (!moves) {
    out.push(
      `\`upwind@${to}\` is on npm, and the documentation names it already. This moves what the site installs to it.`,
    );
  } else if (pinned) {
    out.push(
      `\`upwind@${to}\` is on npm. This moves the site and its documentation to it, from ${from}.`,
    );
  } else {
    out.push(
      `\`upwind@${to}\` is on npm, and the site installs it already. This moves its documentation to it, from ${from}.`,
    );
  }
  out.push('', '## What moved', '');
  if (pinned) {
    out.push(
      `- \`${MANIFEST}\` and its lockfile install \`upwind\` and \`@stayingupwind/adapter\` ${to}.`,
    );
  }
  if (!moves) {
    return { body: `${out.join('\n')}\n`, left: 0, moved: 0 };
  }
  out.push(
    moved.length === 0
      ? `- Nothing names ${from} as the release, so no page changed.`
      : `- ${count(moved.length, 'mention')} of ${from} that ${moved.length === 1 ? 'names' : 'name'} the release ${moved.length === 1 ? 'says' : 'say'} ${to}, in ${count(changed.size, 'file')}. The dates in Release status are the days npm published each package.`,
    `- ${count(of('history').length, 'mention')} of ${from} ${of('history').length === 1 ? 'is' : 'are'} history ("From ${from}, …") and ${of('history').length === 1 ? 'stays' : 'stay'}.`,
    '',
    '## Left for a person',
    '',
    left === 0
      ? `Nothing: ${to} carries no \`Next release\` mark, and every mention of ${from} was read.`
      : 'A number moves by rule. These take a sentence, in English and in Japanese, so they are still as they were.',
    '',
  );
  if (pending.length > 0) {
    out.push(
      `### Still marked as coming next (${together(pending).length})`,
      '',
      `${to} carries these. Say which release each is from, as "From ${to}, …" does, and take the mark off.`,
      '',
      ...listed(pending, blob),
      '',
    );
  }
  if (afterTag.length > 0) {
    const one = together(afterTag).length === 1;
    out.push(
      `${one ? '1 more mark is' : `${together(afterTag).length} more marks are`} not on a line \`v${to}\` has, so what ${one ? 'it marks' : 'they mark'} landed after the tag, or the line changed since. Keep the mark on what ${to} does not carry:`,
      '',
      ...listed(afterTag, blob),
      '',
    );
  }
  if (counted.length > 0) {
    out.push(
      `### Counted up to ${from} (${together(counted).length})`,
      '',
      `Each stops at ${from}: releases named one by one, or everything "up to ${from}". Where ${to} is the same, it belongs with them. Where ${to} is what changed it, the sentence is history now, and stays.`,
      '',
      ...listed(counted, blob),
      '',
    );
  }
  if (unread.length > 0) {
    out.push(
      `### Mentions of ${from} that were not read (${together(unread).length})`,
      '',
      `None of the rules in \`web-site/scripts/release.mjs\` knows these words, so each is as it was. Move the ones that say what is still so in ${to}. A result measured with ${from} stays until it is measured again.`,
      '',
      ...listed(unread, blob),
      '',
    );
  }
  if (facts.length > 0) {
    out.push(
      `### Not on any line yet (${facts.length})`,
      '',
      ...facts.map((fact) => `- [ ] ${fact}`),
      '',
    );
  }

  if (states.length > 0) {
    out.push(
      `## Moved, and worth a check (${together(states).length})`,
      '',
      `Each says what holds in the release, and was written of ${from}. It now says it of ${to}.`,
      '',
      ...listed(states, blob).map((item) => item.replace('- [ ] ', '- ')),
      '',
    );
  }
  if (between.length > 0 || notes.length > 0) {
    const one = between.length === 1;
    out.push(
      '## Notes',
      '',
      ...(between.length > 0
        ? [
            `- ${between.join(', ')} came out between ${from} and ${to}, and the site never named ${one ? 'it' : 'them'}. A mark can be for what ${one ? 'it' : 'one of them'} carried: say that release, not ${to}.`,
          ]
        : []),
      ...notes.map((note) => `- ${note}`),
      '',
    );
  }
  return { body: `${out.join('\n').trimEnd()}\n`, left, moved: moved.length };
}

const run = promisify(execFile);

async function walk(directory, keep) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(full, keep) : keep.test(entry.name) ? [full] : [];
    }),
  );
  return files.flat();
}

/** Every file that can name the release: the pages, their chrome, the READMEs, and what is only read. */
export async function sources() {
  const found = [
    ...(await walk(path.join(REPOSITORY, PAGES), /\.md$/u)),
    ...(await walk(path.join(SITE, 'src'), /\.tsx?$/u)),
    ...(await walk(path.join(REPOSITORY, 'docs'), /\.md$/u)),
    ...['README.md', 'README.ja.md', 'skills/upwind/SKILL.md'].map((file) =>
      path.join(REPOSITORY, file),
    ),
  ];
  const files = new Map();
  for (const file of found) {
    files.set(
      path.relative(REPOSITORY, file).split(path.sep).join('/'),
      await readFile(file, 'utf8'),
    );
  }
  return files;
}

/**
 * What npm says of a package: its versions, when each was published, and which is `latest`.
 *
 * Three tries and a deadline on each, as the release workflow asks the same registry: one 500 on
 * the way should not be the end of it, and a host that accepts a connection and then says nothing
 * should not hold a job for as long as the job is allowed.
 */
async function packument(name) {
  let failure;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 404) {
        return undefined;
      }
      if (response.ok) {
        return await response.json();
      }
      failure = new Error(`HTTP ${response.status}`);
    } catch (error) {
      failure = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`npm did not say what it has of ${name}: ${failure?.message}`);
}

/** Whether `line` was a line of `file` at `tag`. `undefined` where this checkout has no such tag. */
async function atTag(tag, files) {
  const lines = new Map();
  try {
    await run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], {
      cwd: REPOSITORY,
    });
  } catch {
    return undefined;
  }
  for (const file of files) {
    try {
      const { stdout } = await run('git', ['show', `refs/tags/${tag}:${file}`], {
        cwd: REPOSITORY,
        maxBuffer: 64 * 1024 * 1024,
      });
      lines.set(file, new Set(stdout.split('\n')));
    } catch {
      // Not a file at the tag: a page written since.
      lines.set(file, new Set());
    }
  }
  return (file, line) => lines.get(file)?.has(line);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      report: { type: 'string' },
      summary: { type: 'string' },
      blob: { type: 'string' },
    },
  });
  const dryRun = values['dry-run'];
  const manifest = await readFile(path.join(REPOSITORY, MANIFEST), 'utf8');
  const files = await sources();
  const releaseStatus = files.get(RELEASE_STATUS) ?? '';

  const upwind = await packument('upwind');
  const to = positionals[0] ?? upwind?.['dist-tags']?.latest;
  if (to === undefined || !VERSION.test(to)) {
    throw new Error(`${to} is not a release: a version is three numbers, as in 0.9.0`);
  }
  const isPublished = upwind?.versions?.[to] !== undefined;
  if (!isPublished && !dryRun) {
    throw new Error(
      `npm has no upwind@${to}, and the site installs what npm has. With --dry-run this says what ${to} would move.`,
    );
  }

  // Two things can be behind, and not by the same release: what the site installs, which Dependabot
  // moves too, and what the documentation names, which only this does.
  const site = installed(manifest);
  const from = values.from ?? named(releaseStatus) ?? site;
  if (!VERSION.test(from)) {
    throw new Error(`${from} is not a release: a version is three numbers, as in 0.9.0`);
  }
  const pinnedManifest = compareVersions(to, site) > 0 ? pin(manifest, site, to) : manifest;
  const pinned = pinnedManifest !== manifest;
  const moves = compareVersions(to, from) > 0;

  const summary = { from, to, changed: false, pinned: false, left: 0, moved: 0, title: '' };
  if (!moves && !pinned) {
    console.error(`release: the site is at ${from} already, and ${to} is not after it.`);
    if (values.summary !== undefined) {
      await writeFile(values.summary, `${JSON.stringify(summary)}\n`);
    }
    return;
  }

  const published = new Map();
  const facts = [];
  if (moves && isPublished) {
    // The day npm published each package of the table, which is the day the table gives.
    for (const [, name] of releaseStatus.matchAll(TABLE_ROW)) {
      const day = (name === 'upwind' ? upwind : await packument(name))?.time?.[to];
      if (day === undefined) {
        throw new Error(
          `npm has upwind@${to} and no ${name}@${to}: the release is not all out yet`,
        );
      }
      published.set(name, day.slice(0, 10));
    }
    // The Next.js the adapter takes is stated on several pages, and in `site.ts` for the rest.
    const adapter = await packument('@stayingupwind/adapter');
    const range = (version) => adapter?.versions?.[version]?.peerDependencies?.next;
    if (range(from) !== undefined && range(to) !== undefined && range(from) !== range(to)) {
      facts.push(
        `\`@stayingupwind/adapter\` ${to} takes Next.js \`${range(to)}\`, and ${from} took \`${range(from)}\`. \`SUPPORTED_NEXT_RANGE\` in \`web-site/src/lib/site.ts\` and the pages that state the range follow it.`,
      );
    }
  }
  if (moves && !releaseStatus.includes(`\n## What changed from ${from}\n`)) {
    facts.push(
      `Release status has no \`## What changed from ${from}\` yet. Its description, and the links to the newest such section, follow it.`,
    );
  }
  const between = Object.keys(upwind?.versions ?? {})
    .filter((version) => VERSION.test(version))
    .filter((version) => compareVersions(version, from) > 0 && compareVersions(version, to) < 0)
    .toSorted(compareVersions);

  const carried = isPublished ? await atTag(`v${to}`, [...files.keys()]) : undefined;
  const result = moves
    ? plan({ files, from, to, published, carried })
    : { changed: new Map(), entries: [], marks: [], notes: [] };
  if (moves && isPublished && carried === undefined) {
    result.notes.push(
      `This checkout has no tag \`v${to}\`, so every mark is listed as one ${to} carries. What landed after the tag keeps its mark.`,
    );
  }
  const { body, left, moved } = describe({
    from,
    to,
    result,
    pinned,
    moves,
    between: moves ? between : [],
    facts,
    blob: values.blob,
  });

  if (!dryRun) {
    if (pinned) {
      await writeFile(path.join(REPOSITORY, MANIFEST), pinnedManifest);
    }
    for (const [file, text] of result.changed) {
      await writeFile(path.join(REPOSITORY, file), text);
    }
  }
  if (values.report === undefined) {
    process.stdout.write(body);
  } else {
    await writeFile(values.report, body);
  }
  if (values.summary !== undefined) {
    // What the pull request is called: as the commits that did this by hand were.
    const title = !moves
      ? `chore(web-site): install ${to}`
      : pinned
        ? `chore(web-site): install ${to}, and name it as the release`
        : `docs(web-site): name ${to} as the release`;
    const changed = pinned || result.changed.size > 0;
    await writeFile(
      values.summary,
      `${JSON.stringify({ ...summary, changed, pinned, left, moved, title })}\n`,
    );
  }

  const count = `${moved} mention${moved === 1 ? '' : 's'} of ${from} in ${result.changed.size} file${result.changed.size === 1 ? '' : 's'}`;
  if (dryRun) {
    console.error(
      `release: ${to} would move ${count}, and leave ${left} for a person. Nothing was written.`,
    );
    return;
  }
  console.error(
    [
      `release: moved ${count} to ${to}${pinned ? `, and ${MANIFEST}` : ''}. ${left === 1 ? '1 is' : `${left} are`} left for a person.`,
      ...(pinned ? ['  next, in web-site: pnpm install --lockfile-only'] : []),
      '  then, at the root: pnpm format:write, since a longer number widens a table',
    ].join('\n'),
  );
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    await main();
  } catch (error) {
    console.error(`release: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
