import type { PackageId } from '@/lib/site.ts';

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
    readonly copyCommand: string;
    readonly copied: string;
    readonly copyFailed: string;
  };
  /** What a reader runs, in the order they run it, and the way out. */
  readonly steps: {
    readonly dev: Step;
    readonly build: Step;
    readonly preview: Step;
    readonly deploy: Step;
    readonly leave: Step;
  };
  readonly serves: {
    readonly title: string;
    readonly body: string;
    readonly items: readonly Term[];
    readonly rangeLabel: string;
    readonly rangeNote: string;
  };
  readonly packages: {
    readonly title: string;
    readonly body: string;
    readonly summaries: Readonly<Record<PackageId, string>>;
    readonly npmLabel: string;
    readonly readmeLabel: string;
  };
  readonly status: {
    readonly title: string;
    readonly body: string;
    readonly points: readonly string[];
    /** `MIT` and `Apache-2.0` are their own names; these are the words around them. */
    readonly licence: {
      readonly label: string;
      readonly conjunction: string;
      readonly note: string;
    };
    readonly contributing: string;
    readonly issues: string;
  };
  readonly start: {
    readonly title: string;
    readonly body: string;
    readonly docs: string;
    /** What the picture at the foot of the page shows, for whoever does not see it. */
    readonly mascot: string;
  };
  readonly footer: {
    readonly builtWith: string;
    readonly docs: string;
    readonly repository: string;
    readonly npm: string;
    readonly licence: string;
  };
  readonly notFound: {
    readonly title: string;
    readonly body: string;
    readonly home: string;
  };
}
