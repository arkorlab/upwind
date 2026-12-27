/**
 * What of an event may leave the browser: the last thing every event passes through before it is
 * sent (`before_send`), PostHog's own and this site's alike.
 *
 * A visitor's text reaches a page in more ways than typing into it: the query of the URL they
 * followed, the path they mistyped, the address of the page that linked here, the message of an
 * error, the words of a link that hands a prompt to an assistant. The SDK reads all of those. So
 * this keeps a list of what is sent rather than of what is not: an event, a property or a field
 * that is not named here is dropped, and one an SDK upgrade adds is not sent until someone has read
 * what it holds and named it.
 *
 * - **Addresses** keep their origin and path, never a query or a fragment, and the path only when it
 *   is one of this site's own pages (`knownPath`). Another site's address, a referrer's, is its
 *   origin alone.
 * - **Campaign parameters** keep a value shaped like a campaign's name (`CAMPAIGN_VALUE`).
 * - **An error** keeps its kind and where in this site's own scripts it was thrown, never its message,
 *   as the CLI's telemetry does (`packages/telemetry/src/errors.ts`).
 * - **A clicked element** keeps its tag, its place and its classes, never its words or attributes.
 *
 * `scripts/check-analytics.mjs` holds this to what the SDK really sends, from a real browser.
 */

import type { CaptureResult } from 'posthog-js';

import { DOCS_ORDER } from '../docs/nav.ts';
import { COMMUNITY_PATH } from '../site.ts';
import { siteContext } from './context.ts';
import type { AnalyticsEventName, AnalyticsEvents } from './events.ts';

type Fields = Record<string, unknown>;

/** The Agent Skill, a file of this site and no page of it. */
const SKILL_PATH = '/SKILL.md';

/** Said in place of a path that is none of this site's pages: what was typed is not sent. */
const UNKNOWN_PATH = '(unknown)';

/** The site's own events. A record, so that one added to `events.ts` and not here is a type error. */
const SITE_EVENTS: Readonly<Record<AnalyticsEventName, true>> = {
  'landing:section_view_v2': true,
  'landing:create_command_copy': true,
  'landing:agent_prompt_copy': true,
  'landing:agent_command_copy': true,
  'landing:prompt_view': true,
  'landing:example_report_view': true,
  'landing:example_report_select': true,
  'landing:example_report_detail_view': true,
  'landing:agent_goal_select': true,
  'landing:faq_toggle': true,
  'site:check_mode_switch': true,
  'site:agent_link_click': true,
  'site:outbound_link_click': true,
  'site:internal_link_click': true,
  'site:language_switch_click': true,
  'site:not_found_view': true,
  'docs:search_dialog_view': true,
  'docs:search_results_view': true,
  'docs:search_result_click': true,
  'docs:search_dialog_cancel': true,
  'docs:search_index_fail': true,
  'docs:page_copy': true,
  'docs:page_actions_view': true,
  'docs:code_block_copy': true,
  'docs:prompt_copy': true,
  'docs:client_question_view': true,
  'docs:client_question_send': true,
  'docs:heading_link_copy': true,
  'docs:tab_click': true,
  'docs:mobile_nav_view': true,
  'docs:theme_toggle_click': true,
  'docs:article_end_view': true,
};

/** The names a type spells out, without the index signature of an event that carries nothing. */
type Named<Key> = Key extends string ? (string extends Key ? never : Key) : never;
/**
 * Every property name of every event of a union, where `keyof` alone gives only the shared ones.
 * `Named` is applied to one event at a time: in a union with `string`, every name is only `string`.
 */
type KeysOf<Union> = Union extends unknown ? Named<keyof Union> : never;
type SiteProperty = KeysOf<AnalyticsEvents[AnalyticsEventName]>;

/** Their properties, held to `events.ts` the same way. */
const SITE_PROPERTIES: Readonly<Record<SiteProperty, true>> = {
  agent_name: true,
  code_language: true,
  code_title: true,
  copy_method: true,
  destination_hash: true,
  destination_host: true,
  destination_path: true,
  check_mode: true,
  check_surface: true,
  detail_name: true,
  example_name: true,
  goal_name: true,
  is_open: true,
  question_id: true,
  heading_id: true,
  http_status: true,
  is_new_tab: true,
  is_same_page: true,
  is_success: true,
  is_terminal: true,
  link_placement: true,
  link_target: true,
  package_name: true,
  prompt_source: true,
  prompt_title: true,
  search_input_method: true,
  search_query_length: true,
  search_result_count: true,
  search_result_position: true,
  search_trigger: true,
  section_count: true,
  section_index: true,
  section_name: true,
  source_locale: true,
  tab_group: true,
  tab_label: true,
  target_locale: true,
  theme_name: true,
};

/**
 * PostHog's own events this site asks for (`client.ts`). `$set` marks a visitor on any host but the
 * site's as an internal one, and carries nothing else (`PERSON_PROPERTIES`).
 */
const POSTHOG_EVENTS: ReadonlySet<string> = new Set([
  '$pageview',
  '$pageleave',
  '$autocapture',
  '$rageclick',
  '$dead_click',
  '$web_vitals',
  '$exception',
  '$$heatmap',
  '$set',
]);

/** The SDK's properties sent as they are: the browser, the session, the SDK itself, and counts. */
const PLAIN_PROPERTIES: ReadonlySet<string> = new Set([
  'distinct_id',
  'title',
  'token',
  '$browser',
  '$browser_language',
  '$browser_language_prefix',
  '$browser_version',
  '$ce_version',
  '$config_defaults',
  '$configured_session_timeout_ms',
  '$dead_click_absolute_delay_ms',
  '$dead_click_absolute_timeout',
  '$dead_click_event_timestamp',
  '$dead_click_last_mutation_timestamp',
  '$dead_click_mutation_delay_ms',
  '$dead_click_mutation_timeout',
  '$dead_click_scroll_delay_ms',
  '$dead_click_scroll_timeout',
  '$dead_click_selection_changed_delay_ms',
  '$dead_click_selection_changed_timeout',
  '$dead_click_visibility_changed_delay_ms',
  '$dead_click_visibility_changed_timeout',
  '$device',
  '$device_id',
  '$device_type',
  '$event_type',
  '$exception_level',
  '$host',
  '$insert_id',
  '$is_identified',
  '$lib',
  '$lib_custom_api_host',
  '$lib_version',
  '$os',
  '$os_version',
  '$pageview_id',
  '$prev_pageview_duration',
  '$prev_pageview_id',
  '$prev_pageview_last_content',
  '$prev_pageview_last_content_percentage',
  '$prev_pageview_last_scroll',
  '$prev_pageview_last_scroll_percentage',
  '$prev_pageview_max_content',
  '$prev_pageview_max_content_percentage',
  '$prev_pageview_max_scroll',
  '$prev_pageview_max_scroll_percentage',
  '$process_person_profile',
  '$raw_user_agent',
  '$referring_domain',
  '$screen_height',
  '$screen_width',
  '$session_entry_host',
  '$session_entry_referring_domain',
  '$session_id',
  '$time',
  '$timezone',
  '$timezone_offset',
  '$viewport_height',
  '$viewport_width',
  '$window_id',
]);

const URL_PROPERTIES: ReadonlySet<string> = new Set([
  '$current_url',
  '$referrer',
  '$session_entry_referrer',
  '$session_entry_url',
]);

const PATH_PROPERTIES: ReadonlySet<string> = new Set([
  '$pathname',
  '$prev_pageview_pathname',
  '$session_entry_pathname',
]);

/**
 * Which campaign brought a visitor, as the SDK reads it from this page's URL or the session's first.
 * Not `utm_content` or `utm_term`: they tell one link of a campaign from another, which is where a
 * mailing puts who it was sent to, in a value no pattern tells from a campaign's name.
 */
const CAMPAIGN_PROPERTY = /^(?:\$session_entry_)?utm_(?:source|medium|campaign)$/u;
/** A campaign's name, as a link's author writes one: not an address, a path or a sentence. */
const CAMPAIGN_VALUE = /^[\w.-]{1,64}$/u;

const WEB_VITAL_VALUE = /^\$web_vitals_(?:CLS|FCP|INP|LCP)_value$/u;
const WEB_VITAL_EVENT = /^\$web_vitals_(?:CLS|FCP|INP|LCP)_event$/u;
const WEB_VITAL_FIELDS: ReadonlySet<string> = new Set([
  'delta',
  'id',
  'name',
  'navigationType',
  'rating',
  'timestamp',
  'value',
  '$session_id',
  '$window_id',
]);

const PERSON_PROPERTIES: ReadonlySet<string> = new Set(['$internal_or_test_user']);

/** The kinds of error JavaScript and the browser define; any other is a class someone named. */
const ERROR_TYPES: ReadonlySet<string> = new Set([
  'AbortError',
  'AggregateError',
  'DOMException',
  'Error',
  'EvalError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'QuotaExceededError',
  'RangeError',
  'ReferenceError',
  'SecurityError',
  'SyntaxError',
  'TimeoutError',
  'TypeError',
  'URIError',
  'UnhandledRejection',
]);

const PAGES: ReadonlySet<string> = new Set(DOCS_ORDER);

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The fields of an object that a list names. */
function only(value: Fields, names: ReadonlySet<string>): Fields {
  return Object.fromEntries(Object.entries(value).filter(([name]) => names.has(name)));
}

/**
 * A path, where it is one of this site's pages in either language. Where it is not, only which part
 * of the site it was under: `/docs/(unknown)`, `/ja/(unknown)`.
 */
export function knownPath(pathname: string): string {
  const prefix = /^\/ja(?:\/|$)/u.test(pathname) ? '/ja' : '';
  // Not a pattern that ends in `\/*$`: one tries again from every slash of a long run of them.
  let end = pathname.length;
  while (end > prefix.length && pathname[end - 1] === '/') {
    end -= 1;
  }
  const rest = pathname.slice(prefix.length, end);
  if (rest === '') {
    return prefix === '' ? '/' : prefix;
  }
  if (pathname === SKILL_PATH) {
    return SKILL_PATH;
  }
  if (rest === '/docs' || rest === COMMUNITY_PATH) {
    return `${prefix}${rest}`;
  }
  if (!rest.startsWith('/docs/')) {
    return `${prefix}/${UNKNOWN_PATH}`;
  }
  const slug = rest.slice('/docs/'.length);
  return `${prefix}/docs/${PAGES.has(slug) ? slug : UNKNOWN_PATH}`;
}

/** An address without what a visitor could have put in it. `$direct`, PostHog's "no referrer", stays. */
export function safeUrl(value: string, siteOrigin: string): string | undefined {
  if (value === '$direct') {
    return value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return undefined;
  }
  return url.origin === siteOrigin ? `${url.origin}${knownPath(url.pathname)}` : `${url.origin}/`;
}

const HEATMAP_POINT_FIELDS: ReadonlySet<string> = new Set(['target_fixed', 'type', 'x', 'y']);

/** Points of a heatmap, by the page each was on. Addresses that become one keep all their points. */
function heatmap(value: Fields, siteOrigin: string): Fields {
  const pages: Record<string, unknown[]> = {};
  for (const [address, points] of Object.entries(value)) {
    const page = safeUrl(address, siteOrigin);
    if (page !== undefined && Array.isArray(points)) {
      const safe = points.filter(isFields).map((point) => only(point, HEATMAP_POINT_FIELDS));
      pages[page] = [...(pages[page] ?? []), ...safe];
    }
  }
  return pages;
}

const ELEMENT_FIELDS: ReadonlySet<string> = new Set([
  'classes',
  'nth_child',
  'nth_of_type',
  'tag_name',
]);

/** Clicked elements, innermost first. PostHog reads their classes from `attr__class` as well. */
function elements(value: readonly unknown[]): Fields[] {
  return value.filter(isFields).map((element) => ({
    ...only(element, ELEMENT_FIELDS),
    ...(typeof element['attr__class'] === 'string' ? { attr__class: element['attr__class'] } : {}),
  }));
}

const FRAME_FIELDS: ReadonlySet<string> = new Set([
  'chunk_id',
  'colno',
  'function',
  'in_app',
  'lineno',
  'platform',
]);

/** A frame in a script this site built. An extension's, or a page's own address, is left out. */
function frame(value: unknown, siteOrigin: string): Fields[] {
  const filename = isFields(value) ? value['filename'] : undefined;
  if (!isFields(value) || typeof filename !== 'string') {
    return [];
  }
  const script = filename.split(/[?#]/u, 1)[0] ?? '';
  return script.startsWith(`${siteOrigin}/_next/static/`)
    ? [{ ...only(value, FRAME_FIELDS), filename: script }]
    : [];
}

const MECHANISM_FIELDS: ReadonlySet<string> = new Set([
  'exception_id',
  'handled',
  'parent_id',
  'synthetic',
]);

function exceptions(value: readonly unknown[], siteOrigin: string): Fields[] {
  return value.filter(isFields).map((entry) => {
    const type = entry['type'];
    const kind = typeof type === 'string' && ERROR_TYPES.has(type) ? type : 'OtherError';
    const stack = entry['stacktrace'];
    const frames = isFields(stack) && Array.isArray(stack['frames']) ? stack['frames'] : [];
    const mechanism = entry['mechanism'];
    return {
      type: kind,
      // What PostHog shows as the message: the kind again, never what the error said.
      value: kind,
      ...(isFields(mechanism)
        ? { mechanism: { type: 'generic', ...only(mechanism, MECHANISM_FIELDS) } }
        : {}),
      stacktrace: { type: 'raw', frames: frames.flatMap((item) => frame(item, siteOrigin)) },
    };
  });
}

/** One property as it may be sent, or `undefined` for one that may not be. */
function safeProperty(name: string, value: unknown, siteOrigin: string): unknown {
  if (PLAIN_PROPERTIES.has(name) || Object.hasOwn(SITE_PROPERTIES, name)) {
    return value;
  }
  if (WEB_VITAL_VALUE.test(name)) {
    return value;
  }
  if (typeof value === 'string') {
    if (URL_PROPERTIES.has(name)) {
      return safeUrl(value, siteOrigin);
    }
    if (PATH_PROPERTIES.has(name)) {
      return knownPath(value);
    }
    return CAMPAIGN_PROPERTY.test(name) && CAMPAIGN_VALUE.test(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    if (name === '$elements') {
      return elements(value);
    }
    return name === '$exception_list' ? exceptions(value, siteOrigin) : undefined;
  }
  if (!isFields(value)) {
    return undefined;
  }
  if (name === '$heatmap_data') {
    return heatmap(value, siteOrigin);
  }
  if (name === '$set') {
    return only(value, PERSON_PROPERTIES);
  }
  return WEB_VITAL_EVENT.test(name) ? only(value, WEB_VITAL_FIELDS) : undefined;
}

/**
 * An event as it may be sent from a page of `siteOrigin`, with the page's area, language and
 * documentation page (`context.ts`), or `null` for one this site does not send.
 */
export function sanitize(event: CaptureResult, siteOrigin: string): CaptureResult | null {
  if (!POSTHOG_EVENTS.has(event.event) && !Object.hasOwn(SITE_EVENTS, event.event)) {
    return null;
  }
  const properties: Fields = {};
  for (const [name, value] of Object.entries(event.properties)) {
    const safe = safeProperty(name, value, siteOrigin);
    if (safe !== undefined) {
      properties[name] = safe;
    }
  }
  // The page the event was captured on — for a `$pageleave` on a client-side navigation, the one
  // being left — rather than the one in the address bar now.
  const page = properties['$current_url'];
  return {
    uuid: event.uuid,
    event: event.event,
    properties: {
      ...properties,
      ...(typeof page === 'string' ? siteContext(new URL(page).pathname) : {}),
    },
    ...(event.$set === undefined ? {} : { $set: only(event.$set, PERSON_PROPERTIES) }),
    ...(event.timestamp === undefined ? {} : { timestamp: event.timestamp }),
  };
}
