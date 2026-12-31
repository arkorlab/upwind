import type { AgentGoal } from '@/lib/analytics/events.ts';
import type { Command, FooterGroup, ProofRow, Reason, Served, ServedGroup } from '@/lib/landing.ts';

/**
 * Every word this site puts on a screen.
 *
 * One interface, two objects that satisfy it (`en.ts`, `ja.ts`), and a page that renders whichever it
 * is handed. The type is the whole of the checking: both dictionaries are literals in the same build,
 * so a string added to one and forgotten in the other is a type error rather than a page that falls
 * back to English in front of a reader.
 *
 * A `|` in a Japanese title or label is where a line of it may end (`Phrases` in
 * `components/prose.tsx`). A space is typed between Japanese and a Latin word, a number or code
 * (`scripts/brand/check.mjs` finds one left out).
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
    readonly community: string;
    readonly repository: string;
    /** Before the count where the bar has room for it: what a press is for, and not a count alone. */
    readonly star: string;
    /** Said after the repository's name, with `{count}` where the number goes. It holds what is seen. */
    readonly stars: string;
    readonly npm: string;
  };
  readonly hero: {
    /** The headline, broken where it is meant to break. It says what Upwind is, in both languages. */
    readonly title: readonly string[];
    /** Where it runs, then what it is built on and what the reader keeps. */
    readonly body: readonly string[];
    /**
     * What the tests of Upwind came to, on a link to the page that shows it: not a check of the
     * reader's app. `{passed}` is how many cases passed.
     */
    readonly badge: string;
  };
  /** Why Upwind: the reasons, and what was measured. */
  readonly why: {
    readonly title: string;
    readonly items: Readonly<Record<Reason, Term>>;
    readonly compare: string;
    /** Beside it, for the reader who already runs OpenNext. */
    readonly fromOpennext: string;
  };
  readonly proof: {
    /** The first of the figures in words, with `{passed}` for how many cases it is out of. */
    readonly title: string;
    readonly body: string;
    /** Names the first column, for a reader who cannot see the table. */
    readonly measure: string;
    readonly rows: Readonly<Record<ProofRow, string>>;
    /** A time of the table, where `{n}` is the number. */
    readonly seconds: string;
    readonly report: string;
    /** What is run every day, beside what was measured once. */
    readonly daily: { readonly title: string; readonly body: string; readonly runs: string };
  };
  /** The prompts for a coding agent. */
  readonly agent: {
    readonly goals: Readonly<
      Record<
        AgentGoal,
        /** `summary`: what the agent does with this prompt and what comes back, shown for the goal chosen. */
        { readonly label: string; readonly summary: string; readonly prompt: string }
      >
    >;
    readonly title: string;
    /** Names the choice of a goal, for a reader who cannot see the choices. */
    readonly choose: string;
    readonly copyPrompt: string;
    /** Said on the button while the copy is fresh. */
    readonly promptCopied: string;
    /** Said under the button once the clipboard took the prompt: where it goes next. */
    readonly copied: string;
    /** The same for the prompt that makes an app, when there is none to have open. */
    readonly copiedNewApp: string;
    readonly copyFailed: string;
    readonly showPrompt: string;
    readonly guide: string;
    /** The link to the page about working with a coding agent: it says what is behind it. */
    readonly allAgents: string;
    readonly copyCommand: string;
    /** Said under a command the clipboard refused: the command is selected by then. */
    readonly commandFailed: string;
    readonly commandCopied: string;
  };
  /** Whether an app is supported: the command that says, and what a build may be made of. */
  readonly supported: {
    readonly title: string;
    readonly note: string;
    /** What the command sends, on a line of its own under what it does. */
    readonly telemetry: string;
    readonly groups: Readonly<Record<ServedGroup, string>>;
    /** What a build may be made of, each a name and no more: the page links each to its guide. */
    readonly items: Readonly<Record<Served, string>>;
    /** The condition a name alone would hide, beside the name. */
    readonly conditions: Readonly<Partial<Record<string, string>>>;
    /** To the page for agencies: where a client's app is delivered, and its existing data. */
    readonly clients: string;
    readonly more: string;
  };
  /** The four commands, in the order they are run. */
  readonly commands: {
    readonly title: string;
    readonly items: Readonly<Record<Command, string>>;
    readonly reference: string;
    /** To the page for who would serve other people's apps: a bundle can go to a host of their own. */
    readonly hosts: string;
  };
  readonly open: {
    readonly title: string;
    readonly body: string;
    readonly star: string;
    readonly contributing: string;
    readonly issues: string;
    readonly releases: string;
    readonly packages: string;
    readonly licence: { readonly label: string; readonly conjunction: string };
  };
  readonly start: {
    readonly title: string;
    readonly newApp: string;
    /** Whose print the foot of the page carries, and where the picture of it is from. */
    readonly print: string;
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
