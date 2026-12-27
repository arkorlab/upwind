import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { COMMON_OPTIONS } from '../src/command-args.ts';
import { commandOf } from '../src/commands.ts';

/**
 * The Agent Skill (`skills/upwind/SKILL.md`), held to the format its readers load and to the
 * commands this `upwind` takes: it ships in this package, so a command renamed here has to be
 * renamed there in the same change. `web-site/scripts/skill.mjs --check` holds it to the published
 * release as well.
 */

const SKILLS = path.join(import.meta.dirname, '../../../skills');
const DESCRIPTION_LIMIT = 1024;
const COMPATIBILITY_LIMIT = 500;

const skill = readFileSync(path.join(SKILLS, 'upwind/SKILL.md'), 'utf8');

/** A frontmatter field, each of which is one line. */
function field(name: string): string {
  const [frontmatter = ''] = skill.split('\n---\n', 1);
  const line = frontmatter.split('\n').find((each) => each.startsWith(`${name}: `));
  return line?.slice(`${name}: `.length) ?? '';
}

/** Each `upwind <command> …` the Skill has as code, by its name or its path in `.bin`, with its options. */
function commandLines(): { runs: boolean; command: string; options: string[] }[] {
  // The blocks first, then what is left between single backticks: the odd pieces of each split.
  const pieces = skill.split('```');
  const blocks = pieces.filter((_, index) => index % 2 === 1);
  const spans = pieces
    .filter((_, index) => index % 2 === 0)
    .flatMap((prose) => prose.split('`').filter((_, index) => index % 2 === 1));
  return (
    [...blocks, ...spans]
      .flatMap((text) => text.split('\n'))
      .map((line) => {
        const words = line.trim().split(' ');
        const at = words.findLastIndex((word) => /^(?:\S*\/\.bin\/)?upwind(?:@|$)/u.test(word));
        const options = words.slice(at + 2).filter((word) => word.startsWith('--'));
        return {
          // `create upwind` is another package's command.
          runs: at !== -1 && words[at - 1] !== 'create',
          command: words[at + 1] ?? '',
          options: options.map((option) => option.slice('--'.length)),
        };
      })
      // The name alone, `<command>` and `--help` name no command. Anything else is held to be one, so
      // that a misspelt command is reported and not passed over.
      .filter(({ runs, command }) => runs && !/^(?:$|<|--)/u.test(command))
  );
}

describe('the Agent Skill', () => {
  it('has the frontmatter the format asks for, under a directory of its own name', () => {
    expect(readdirSync(SKILLS)).toStrictEqual(['upwind']);
    expect(skill.startsWith('---\n')).toBe(true);
    expect(field('name')).toBe('upwind');
    expect(field('description')).not.toBe('');
    expect(field('description').length).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
    expect(field('compatibility').length).toBeLessThanOrEqual(COMPATIBILITY_LIMIT);
  });

  it('names only commands and options this upwind takes', () => {
    const unknown = commandLines().flatMap(({ command, options }) => {
      const spec = commandOf(command);
      if (spec === undefined) {
        return [command];
      }
      const taken = new Set([...spec.options, ...COMMON_OPTIONS].map((option) => option.long));
      return options.filter((option) => !taken.has(option)).map((option) => `${command} ${option}`);
    });

    expect(commandLines().map(({ command }) => command)).toContain('preview');
    expect(unknown).toStrictEqual([]);
  });

  it('starts with the diagnosis that writes nothing', () => {
    const first = commandLines().find(({ command }) => command === 'migrate');

    expect(first?.options).toStrictEqual(['dry-run', 'json']);
  });
});
