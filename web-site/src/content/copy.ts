import type { AgentGoal } from '@/lib/analytics/events.ts';
import type { Command, DecideOption, FooterGroup, Reason, Served } from '@/lib/landing.ts';

/**
 * Every word this site puts on a screen.
 *
 * One interface, two objects that satisfy it (`en.ts`, `ja.ts`), and a page that renders whichever it
 * is handed. The type is the whole of the checking: both dictionaries are literals in the same build,
 * so a string added to one and forgotten in the other is a type error rather than a page that falls
 * back to English in front of a reader.
 *
 * What is *not* here: package names, paths, versions and commands. `upwind build`, `/__upwind` and
 * `.arkor/` are spelled the same in every language, and a name that can be translated by accident
 * is a name that will be.
 */

export interface Term {
  /** Names a thing, and is often code; the page decides whether it is set in the mono face. */
  readonly term: string;
  readonly description: string;
}

export interface Step {
  /** A command, or a sentence where the step is not one. */
  readonly title: string;
  readonly body: string;
}

export interface Copy {
  readonly meta: {
    readonly title: string;
    readonly description: string;
    readonly siteName: string;
    readonly ogImageAlt: string;
  };
  readonly nav: {
    readonly skipToContent: string;
    readonly docs: string;
    readonly repository: string;
    readonly npm: string;
  };
  readonly hero: {
    /** The headline, broken where it is meant to break. */
    readonly title: readonly string[];
    readonly body: string;
    /** The page's one filled button: it copies the first goal's prompt. */
    readonly copyPrompt: string;
    /** Said under the button once the clipboard took the prompt: where it goes next. */
    readonly copied: string;
    readonly copyFailed: string;
    readonly readPrompt: string;
    readonly cli: string;
  };
  /** What happens after the button: the prompt, the reply, the choice, and the other prompts. */
  readonly handoff: {
    readonly ask: Step & {
      readonly promptLabel: string;
      readonly openIn: string;
      readonly openInNote: string;
      readonly repositoryLabel: string;
      readonly repositoryHint: string;
      readonly repositoryInvalid: string;
      readonly repositoryUpwind: string;
      /** What a repository adds to the start of the prompt, where `{repository}` is its name. */
      readonly repositoryLine: string;
      /** The link to the Agent Skill the prompts name. */
      readonly skill: string;
    };
    readonly reply: Step & {
      /** Says that the rows are the shape of a reply, and not one. */
      readonly caption: string;
      readonly rows: readonly Term[];
    };
    readonly decide: Step & { readonly options: Readonly<Record<DecideOption, string>> };
    readonly goals: Step & { readonly guide: string };
    readonly why: Step & { readonly items: Readonly<Record<Reason, Term>> };
  };
  /** The prompts for a coding agent. */
  readonly agent: {
    readonly goals: Readonly<
      Record<AgentGoal, { readonly label: string; readonly prompt: string }>
    >;
    readonly copyPrompt: string;
    readonly copied: string;
    readonly copyFailed: string;
    readonly copyCommand: string;
    readonly commandCopied: string;
  };
  /** The four commands, in the order they are run. */
  readonly commands: {
    readonly title: string;
    readonly body: string;
    /** The command that checks an existing app without an agent, above the four. */
    readonly checkLabel: string;
    readonly checkNote: string;
    readonly items: Readonly<Record<Command, string>>;
    readonly reference: string;
  };
  readonly serves: {
    readonly title: string;
    readonly body: string;
    /** What a build may be made of, each a name and no more: the page links each to its guide. */
    readonly items: Readonly<Record<Served, string>>;
    readonly rangeLabel: string;
    readonly more: string;
  };
  readonly open: {
    readonly title: string;
    readonly body: string;
    readonly star: string;
    readonly contributing: string;
    readonly issues: string;
    readonly releases: string;
    readonly packages: string;
    readonly licence: {
      readonly label: string;
      readonly conjunction: string;
      readonly note: string;
    };
  };
  readonly start: {
    readonly title: string;
    readonly body: string;
    readonly newApp: string;
    readonly docs: string;
    /** The mascot's picture, for a reader who cannot see it. */
    readonly mascot: string;
  };
  readonly footer: {
    readonly builtWith: string;
    /** The headings of the footer's lists of pages. */
    readonly groups: Readonly<Record<FooterGroup, string>>;
    readonly docs: string;
    readonly repository: string;
    readonly npm: string;
    readonly licence: string;
  };
  readonly notFound: {
    readonly title: string;
    readonly body: string;
    readonly home: string;
    readonly docs: string;
    readonly existingApp: string;
    readonly troubleshooting: string;
  };
}
