/**
 * `node scripts/skill.mjs` — writes what this site serves of the Agent Skill (`skills/upwind/`, at
 * the repository's root) into `public/`: the Skill itself at `/SKILL.md`, and the index an
 * installer discovers it by, at `/.well-known/agent-skills/index.json`.
 *
 * They are copies, committed, because the site is built from this directory alone. With `--check`,
 * which CI runs, nothing is written; it fails where
 *
 * - a copy is not what the Skill is now;
 * - the Skill links to a documentation page that does not exist, or to none at this site's address;
 * - the Skill names a command or an option that the **published** `upwind`, the one installed here,
 *   does not take. What an agent reads at `/SKILL.md` has to work with the release npm gives it, so
 *   an instruction for a new command lands once a release has the command, not before.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const NAME = 'upwind';
const SOURCE = path.join(ROOT, `../skills/${NAME}/SKILL.md`);
const SITE_URL = 'https://upwind.surf';

/** The index of the Agent Skills discovery draft, v0.2.0: one entry a Skill, pinned by its digest. */
function indexOf(skill) {
  const description = /^description: (.+)$/mu.exec(skill)?.[1];
  if (description === undefined) {
    throw new Error('the Skill has no one-line `description` in its frontmatter');
  }
  const digest = createHash('sha256').update(skill).digest('hex');
  const index = {
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: [
      {
        name: NAME,
        type: 'skill-md',
        description,
        url: '/SKILL.md',
        digest: `sha256:${digest}`,
      },
    ],
  };
  return `${JSON.stringify(index, null, 2)}\n`;
}

/** Every `upwind <command>` the Skill has as code, by its name or its path in `.bin`, with its options. */
function commandsIn(skill) {
  const pieces = skill.split('```');
  const blocks = pieces.filter((_, index) => index % 2 === 1);
  const spans = pieces
    .filter((_, index) => index % 2 === 0)
    .flatMap((prose) => prose.split('`').filter((_, index) => index % 2 === 1));
  return [...blocks, ...spans]
    .flatMap((text) => text.split('\n'))
    .flatMap((line) => {
      const words = line.trim().split(' ');
      const at = words.findLastIndex((word) => /^(?:\S*\/\.bin\/)?upwind(?:@|$)/u.test(word));
      const command = words[at + 1] ?? '';
      // The name alone, `<command>` and `--help` name no command. Anything else is held to be one, so
      // that a misspelt command is reported and not passed over.
      if (at === -1 || words[at - 1] === 'create' || /^(?:$|<|--)/u.test(command)) {
        return [];
      }
      const options = words.slice(at + 2).filter((word) => word.startsWith('--'));
      return [{ command, options: options.map((option) => option.slice('--'.length)) }];
    });
}

function publishedProblems(skill) {
  const cli = path.join(ROOT, 'node_modules/upwind/dist/cli.js');
  const help = (...args) =>
    execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', UPWIND_TELEMETRY_DISABLED: '1' },
    });
  const commands = new Set(
    [...help('--help').matchAll(/^ {2}([a-z]+) {2}/gmu)].map((match) => match[1]),
  );
  const used = commandsIn(skill);
  if (used.length === 0) {
    return ['no `upwind <command>` was found in the Skill, so nothing was checked'];
  }
  return used.flatMap(({ command, options }) => {
    if (!commands.has(command)) {
      return [`the published upwind has no command \`${command}\``];
    }
    // The lines that declare an option, and not the examples and notes that mention one.
    const declared = help(command, '--help-all').matchAll(
      /^ +(?:-\w, )?--(?:\[no-\])?([a-z][\w-]*)/gmu,
    );
    const taken = new Set([...declared].map((match) => match[1]));
    return options
      .filter((option) => !taken.has(option))
      .map((option) => `the published \`upwind ${command}\` does not take --${option}`);
  });
}

function linkProblems(skill) {
  const links = [...skill.matchAll(/https:\/\/upwind\.surf\/docs\/([\w/-]+)\.md/gu)];
  // The pattern names the site's host, as `SITE_URL` does. A Skill whose links name another one —
  // the host the site had before, say — matches nowhere, and a check of no links would pass.
  if (links.length === 0) {
    return [`no link to ${SITE_URL}/docs/….md was found in the Skill, so no link was checked`];
  }
  return links
    .filter((match) => !existsSync(path.join(ROOT, `src/content/docs/${match[1]}.md`)))
    .map((match) => `${SITE_URL}/docs/${match[1]}.md is no page of the documentation`);
}

const skill = await readFile(SOURCE, 'utf8');
const copies = new Map([
  ['public/SKILL.md', skill],
  ['public/.well-known/agent-skills/index.json', indexOf(skill)],
]);

if (process.argv.includes('--check')) {
  const problems = [...linkProblems(skill), ...publishedProblems(skill)];
  for (const [file, text] of copies) {
    const now = await readFile(path.join(ROOT, file), 'utf8').catch(() => '');
    if (now !== text) {
      problems.push(`${file} is not the Skill as it is now: run \`node scripts/skill.mjs\``);
    }
  }
  for (const problem of new Set(problems)) {
    console.error(`✗ ${problem}`);
  }
  if (problems.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      '✓ what the site serves of the Skill is current, and the published upwind takes it.',
    );
  }
} else {
  for (const [file, text] of copies) {
    await mkdir(path.dirname(path.join(ROOT, file)), { recursive: true });
    await writeFile(path.join(ROOT, file), text);
  }
}
