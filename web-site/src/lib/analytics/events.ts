/**
 * Every event this site captures by name, and what each one carries.
 *
 * The names follow PostHog's naming guide (`/docs/product-analytics/best-practices`):
 *
 * - **`category:object_action`**, lowercase, snake case. The category is where it happened
 *   (`site`, `landing`, `docs`); the object is what was used; the action is one verb, in the
 *   present tense, from this list and no other: `view`, `click`, `copy`, `cancel`, `fail`.
 * - **Fixed strings.** A value that varies — which section, which page, which link — is a property,
 *   never part of a name, so one event stays one definition however many pages there are.
 * - **Properties** are `object_adjective` (`link_placement`, `search_result_count`), booleans are
 *   `is_…`, and a property that is not known is left out rather than sent as a placeholder.
 *
 * A change to what an event means is a new name (`…_v2`), not a new meaning under the old one:
 * insights built on the old name keep meaning what they did.
 *
 * - **No property holds what a visitor typed, pasted or was sent**: no query, no address with one, no
 *   path that is not a page's. Say which of a fixed list it was, or how many, or how long. A new
 *   event or property is sent only once `sanitize.ts` names it too.
 *
 * PostHog's own events come on top of these: `$pageview` and `$pageleave` (with how far the page
 * was scrolled), `$autocapture` for every click and form change, `$rageclick`, `$dead_click`,
 * `$web_vitals`, `$exception`, and heatmaps. `before_send` adds the site's context to all of them
 * alike (`context.ts`).
 */

import type { Locale } from '@/i18n/locales.ts';

import type { Agent } from '../agent-links.ts';

/** The landing page's sections, top to bottom: the order a reader meets them in. */
export const LANDING_SECTIONS = [
  'hero',
  'why',
  'proof',
  'agents',
  'supported',
  'commands',
  'faq',
  'open',
  'start',
] as const;
export type LandingSection = (typeof LANDING_SECTIONS)[number];

/** What a reader of the landing page hands an agent, in the order they are offered. */
export const AGENT_GOALS = [
  'try_app',
  'check_app',
  'keep_vercel',
  'opennext',
  'cache_components',
  'debug',
  'new_app',
] as const;
export type AgentGoal = (typeof AGENT_GOALS)[number];

/** Which part of the page a link was in, read from the nearest `data-track-placement`. */
export type LinkPlacement =
  | LandingSection
  | 'header'
  | 'footer'
  | 'community_top'
  | 'community_people'
  | 'community_join'
  | 'not_found'
  | 'docs_header'
  | 'docs_footer'
  | 'sidebar'
  | 'mobile_nav'
  | 'breadcrumbs'
  | 'toc'
  | 'pager'
  | 'page_actions'
  | 'docs_content'
  | 'docs_page_footer'
  | 'other';

/** Where an outbound link goes, read from its URL (`links.ts`). */
export type OutboundTarget =
  | 'github_repository'
  | 'github_issues'
  | 'github_pull_requests'
  | 'github_contributing'
  | 'github_license'
  | 'github_source'
  | 'github_edit'
  | 'github_profile'
  | 'github_other'
  | 'npm_package'
  | 'npm_other'
  | 'discord'
  | 'claude'
  | 'chatgpt'
  | 'other';

/** The runs whose results the landing page shows, by what they came to (`scripts/example-report.mjs`). */
export type ExampleName = 'success' | 'failure' | 'stopped';

/** Where on the landing page a prompt or a command was taken from. */
export type PromptSource = 'hero' | 'agents' | 'example_report';

export interface AnalyticsEvents {
  /**
   * A landing-page section was reached: it, or a section below it, crossed the middle of the
   * window or was half on screen. Once per section per page view, always top to bottom, so a funnel
   * of all of them in order shows where readers stop.
   */
  'landing:section_view_v2': {
    readonly section_name: LandingSection;
    /** 1-based, top to bottom. */
    readonly section_index: number;
    readonly section_count: number;
  };
  /** The `pnpm create upwind` command was copied: the landing page's activation step. */
  'landing:create_command_copy': Readonly<Record<string, never>>;
  /** The prompt for a goal was copied, by its button. Never the prompt, nor the repository in it. */
  'landing:agent_prompt_copy': {
    readonly goal_name: AgentGoal;
    readonly prompt_source: PromptSource;
    /** From the example report: which app's was open. */
    readonly example_name?: ExampleName;
    readonly is_success: boolean;
  };
  /** The command that checks an app without an agent was copied, by its button. */
  'landing:agent_command_copy': {
    readonly goal_name: AgentGoal;
    /** The check panel's commands say so; the command further down the page does not. */
    readonly prompt_source?: PromptSource;
    readonly is_success: boolean;
  };
  /**
   * A link that opens an agent with a prompt filled in was followed. That it was followed and no
   * more: nothing tells this site whether an app opened, or whether the prompt was sent. The link
   * itself holds the prompt, and is not sent; `site:outbound_link_click` leaves these links alone.
   */
  /** The first screen's prompt was opened to be read. Once a page view. */
  'landing:prompt_view': {
    readonly prompt_source: PromptSource;
  };
  /** The example results were opened. */
  'landing:example_report_view': {
    readonly example_name: ExampleName;
  };
  /** Another example was chosen in it. */
  'landing:example_report_select': {
    readonly example_name: ExampleName;
  };
  /** What it changed, what it did not test, or the CLI's whole answer, was opened. */
  'landing:example_report_detail_view': {
    readonly example_name: ExampleName;
    readonly detail_name: 'changes' | 'unverified' | 'cli_output';
  };
  /** A goal was chosen in the list of prompts: which jobs readers come with. */
  'landing:agent_goal_select': {
    readonly goal_name: AgentGoal;
  };
  /** A question on the landing page was opened or closed. `question_id` is one of the fixed ids. */
  'landing:faq_toggle': {
    readonly question_id: string;
    readonly is_open: boolean;
  };
  /** The check panel was switched between the prompt and the commands, on either page it is on. */
  'site:check_mode_switch': {
    /** `inspect` is the command that only reads. */
    readonly check_mode: 'prompt' | 'cli' | 'inspect';
    readonly check_surface: 'landing' | 'docs';
  };
  'site:agent_link_click': {
    readonly agent_name: Agent;
    readonly link_placement: LinkPlacement;
    /** On the landing page. */
    readonly goal_name?: AgentGoal;
    /** On a documentation page: the prompt card's title. */
    readonly prompt_title?: string;
  };
  /**
   * A link that leaves this site was followed — to GitHub, to Discord, to npm, to an assistant. The site's
   * conversion goal: what a reader does once the page has done its work.
   */
  'site:outbound_link_click': {
    readonly link_target: OutboundTarget;
    readonly link_placement: LinkPlacement;
    readonly destination_host: string;
    /** For `npm_package`: the package the link names. */
    readonly package_name?: string;
    /** Opened in another tab or window: a middle click, a modifier key, or `target="_blank"`. */
    readonly is_new_tab: boolean;
  };
  /** A link within this site was followed: which control a reader navigates with. */
  'site:internal_link_click': {
    readonly link_placement: LinkPlacement;
    readonly destination_path: string;
    /** The fragment, without `#`, where there is one. */
    readonly destination_hash?: string;
    /** A fragment link on the page it is on: "On this page", a heading. */
    readonly is_same_page: boolean;
    readonly is_new_tab: boolean;
  };
  /** The language switch was pressed. */
  'site:language_switch_click': {
    readonly source_locale: Locale;
    readonly target_locale: Locale;
  };
  /**
   * A 404 was shown: a link somewhere, or a typed URL, that leads nowhere. Not which path, which can
   * be anything; the pageview's referrer says which page of this site, or which other site, had the
   * link.
   */
  'site:not_found_view': Readonly<Record<string, never>>;
  /** The documentation search dialog was opened. */
  'docs:search_dialog_view': {
    readonly search_trigger: 'button' | 'keyboard_shortcut';
  };
  /**
   * A query was typed and the reader paused on its results, once per query settled on. A count of
   * zero is the documentation not having what a reader looked for. The words themselves are not sent:
   * a search field takes whatever is pasted into it.
   */
  'docs:search_results_view': {
    /** In characters. */
    readonly search_query_length: number;
    readonly search_result_count: number;
  };
  /** A search result was chosen. */
  'docs:search_result_click': {
    /** In characters. */
    readonly search_query_length: number;
    readonly search_result_count: number;
    /** 1-based. */
    readonly search_result_position: number;
    readonly destination_path: string;
    readonly destination_hash?: string;
    readonly search_input_method: 'pointer' | 'keyboard';
  };
  /** The search dialog was closed after a query without a result being chosen. */
  'docs:search_dialog_cancel': {
    /** In characters. */
    readonly search_query_length: number;
    readonly search_result_count: number;
  };
  /** The search index could not be fetched. */
  'docs:search_index_fail': {
    readonly http_status?: number;
  };
  /** "Copy page": the page's Markdown, put on the clipboard for a model. */
  'docs:page_copy': {
    readonly copy_method: 'button' | 'menu';
    readonly is_success: boolean;
  };
  /** The page actions menu (View as Markdown, Open in Claude, …) was opened. */
  'docs:page_actions_view': Readonly<Record<string, never>>;
  /** A code block's copy button was pressed. */
  'docs:code_block_copy': {
    readonly code_language: string;
    readonly code_title?: string;
    readonly is_terminal: boolean;
    readonly is_success: boolean;
  };
  /** A prompt card's prompt was copied, to paste into a coding agent. */
  'docs:prompt_copy': {
    readonly prompt_title: string;
    readonly is_success: boolean;
  };
  /** The form for a question about a client's project came on screen. */
  'docs:client_question_view': Readonly<Record<string, never>>;
  /** A question was sent from that form, and whether the server said it was received. */
  'docs:client_question_send': {
    readonly is_success: boolean;
  };
  /** A heading's link was copied. */
  'docs:heading_link_copy': {
    readonly heading_id: string;
    readonly is_success: boolean;
  };
  /** A tab was chosen; for the package-manager tabs, which package manager readers use. */
  'docs:tab_click': {
    readonly tab_label: string;
    readonly tab_group: 'package-manager' | 'content';
  };
  /** The navigation drawer was opened on a narrow screen. */
  'docs:mobile_nav_view': Readonly<Record<string, never>>;
  /** The color scheme was switched. */
  'docs:theme_toggle_click': {
    readonly theme_name: 'light' | 'dark';
  };
  /** The end of a page's text came into view: the page was read, or scrolled, to the end. */
  'docs:article_end_view': Readonly<Record<string, never>>;
}

export type AnalyticsEventName = keyof AnalyticsEvents;
