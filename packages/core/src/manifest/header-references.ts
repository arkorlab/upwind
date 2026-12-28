import type { RouterReferences } from '../bundle/carried.ts';
import { conditionCaptures } from '../request/conditions.ts';
import type { HeaderRule } from './schema.ts';

/**
 * The `$` references in the names and values of a rule's headers (`headers()` in `next.config`), as
 * Next.js's adapter leaves them for a router to fill: `$1` for what the path captured, and `$name`
 * for what a `has` condition took of the request.
 */

const NO_CAPTURES: ReadonlyMap<string, string> = new Map();
/** A reference by name. The path's are positional, so it is a condition's. */
const NAMED_REFERENCE = /\$[A-Za-z_]/u;

/** Whether a rule's headers refer to anything by name, by the rule: it is asked on the request path. */
const named = new WeakMap<HeaderRule, boolean>();

function refersByName(rule: HeaderRule): boolean {
  let refers = named.get(rule);
  if (refers === undefined) {
    refers = Object.entries({ ...rule.documentHeaders, ...rule.headers }).some((field) =>
      field.some((text) => NAMED_REFERENCE.test(text)),
    );
    named.set(rule, refers);
  }
  return refers;
}

/**
 * What the conditions of a rule that holds for the request took of it, for its headers to be filled
 * with. Nothing is matched again for a rule whose headers name none of it, which is nearly every one.
 */
export function conditionReferences(
  rule: HeaderRule,
  url: URL,
  headers: Headers,
): ReadonlyMap<string, string> {
  return rule.has !== undefined && refersByName(rule)
    ? conditionCaptures(rule.has, url, headers)
    : NO_CAPTURES;
}

/**
 * A compiled header key or value with its captures filled in as the deployment's router fills them
 * (`references`, as its manifest says; `routerReferencesSchema`): what the path matched, and what
 * the rule's conditions took of the request (`conditions`), by name.
 *
 * Next's adapter converts `source: '/docs/:slug', value: ':slug'` to a positional capture and
 * `$1`. A colon left in that compiled value can be an escaped literal, so it must not be mapped
 * back through the source. Keep the existing named-group form for older manifests as well.
 */
export function interpolateHeader(
  value: string,
  match: RegExpExecArray,
  references: RouterReferences | undefined,
  conditions: ReadonlyMap<string, string> = NO_CAPTURES,
): string {
  let out = value;
  const groups = match.groups;
  if (groups !== undefined && value.includes(':')) {
    out = value.replaceAll(/:(\w+)/gu, (reference: string, name: string) =>
      Object.hasOwn(groups, name) ? (groups[name] ?? reference) : reference,
    );
  }
  if (!value.includes('$')) return out;
  return references === 'one-pass'
    ? replaceReferences(out, match, conditions)
    : replaceInTurn(out, match, conditions);
}

/**
 * Every `$` reference in `template` filled in as `@next/routing` filled them before 16.4, which is
 * what a deployment whose Functions route with that router answers with: each positional capture in
 * order, then each named group, then each of a condition's, replaced over the whole value in turn
 * and as a replacement string. So `$1` takes the start of `$10` and `$01` stays literal, a name
 * takes the start of a longer one, and a capture's own `$&` or `$$` is read as well.
 *
 * String searches rather than a regular expression compiled for each capture, since this runs on
 * the request path.
 */
function replaceInTurn(
  template: string,
  match: RegExpExecArray,
  conditions: ReadonlyMap<string, string>,
): string {
  let out = template;
  for (let index = 1; index < match.length; index += 1) {
    // The router reads replacement tokens in a captured value; a callback would not.
    // eslint-disable-next-line unicorn/no-unsafe-string-replacement
    out = out.replaceAll(`$${index}`, match[index] ?? '');
  }
  // Optional named groups can be undefined even though RegExpExecArray types them as strings.
  const groups: Record<string, string | undefined> = match.groups ?? {};
  for (const captures of [Object.entries(groups), conditions]) {
    for (const [name, captured = ''] of captures) {
      // eslint-disable-next-line unicorn/no-unsafe-string-replacement
      out = out.replaceAll(`$${name}`, captured);
    }
  }
  return out;
}

const POSITIONAL = /^\d+$/u;
const DIGIT = /\d/u;

/**
 * The name a `$` reference at `at` spells: the longest of `names` it begins with, where a
 * positional one may not be followed by a digit — `$1` is not the start of `$10`.
 */
function referenceAt(template: string, at: number, names: readonly string[]): string | undefined {
  return names.find((name) => {
    if (!template.startsWith(name, at + 1)) {
      return false;
    }
    return !POSITIONAL.test(name) || !DIGIT.test(template.charAt(at + 1 + name.length));
  });
}

/**
 * Every `$` reference in `template` filled in, as `@next/routing` fills a destination and a header
 * from 16.4 (`replaceDestination`): in one pass, each reference read as the longest name it spells —
 * a positional capture, a named group, or what a condition took where neither is of that name — and
 * what that names put in as it is, `$` and all. A reference to nothing is left as it was written, so
 * `$01`, and a `$10` past the last capture, stay literal. What a deployment whose Functions route
 * with that router answers with (`routerReferences`); one whose Functions route with the router
 * before is filled in turn (`replaceInTurn`).
 *
 * No regular expression is compiled for it, because this runs on the request path: the names are a
 * handful, and asking each of them at each `$` is cheaper than building a pattern out of them.
 */
function replaceReferences(
  template: string,
  match: RegExpExecArray,
  conditions: ReadonlyMap<string, string>,
): string {
  // Optional named groups can be undefined even though RegExpExecArray types them as strings.
  const groups: Record<string, string | undefined> = match.groups ?? {};
  const captures = new Map<string, string | undefined>(conditions);
  for (const [name, captured] of Object.entries(groups)) {
    captures.set(name, captured);
  }
  for (let index = 1; index < match.length; index += 1) {
    captures.set(String(index), match[index]);
  }
  const names = [...captures.keys()].toSorted((a, b) => b.length - a.length);
  let out = '';
  let from = 0;
  let at = template.indexOf('$');
  while (at !== -1) {
    const name = referenceAt(template, at, names);
    if (name === undefined) {
      at = template.indexOf('$', at + 1);
    } else {
      out += `${template.slice(from, at)}${captures.get(name) ?? ''}`;
      from = at + 1 + name.length;
      at = template.indexOf('$', from);
    }
  }
  return `${out}${template.slice(from)}`;
}
