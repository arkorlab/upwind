import type { RouterReferences } from '../bundle/carried.ts';
import {
  type ConditionCaptures,
  conditionCaptures,
  type ConditionReading,
} from '../request/conditions.ts';
import { allowRecoveryScript } from '../request/csp.ts';
import type { Gathered } from './configured-headers.ts';
import type { HeaderRule } from './schema.ts';

/**
 * Filling in the `$` references of a header rule of `next.config`, in its headers' names and values,
 * as the router of the deployment fills them.
 */

/** Nothing a condition matched: what a rule with none of them, or that refers to none, is filled in with. */
export const NO_CAPTURES: ConditionCaptures = new Map();

/** A `$` reference by name, of which only a condition gives what it names (`conditionCaptures`). */
const NAMED_REFERENCE = /\$[a-z]/iu;

/** Whether a rule's headers refer to anything by name. */
function refersToNames(set: Readonly<Record<string, string>>): boolean {
  return Object.entries(set).some(
    ([name, value]) => NAMED_REFERENCE.test(value) || NAMED_REFERENCE.test(name),
  );
}

/**
 * A compiled header key or value with its captures filled in as the deployment's router fills them
 * (`references`, as its manifest says; `routerReferencesSchema`): those of the path, and those of the
 * rule's conditions (`captured`), which the build writes by name: `value: ':lang'` of a rule for a
 * cookie `lang` is `$lang`, and a file was served with those five characters.
 *
 * Next's adapter converts `source: '/docs/:slug', value: ':slug'` to a positional capture and
 * `$1`. A colon left in that compiled value can be an escaped literal, so it must not be mapped
 * back through the source. Keep the existing named-group form for older manifests as well.
 */
export function interpolateHeader(
  value: string,
  match: RegExpExecArray,
  references: RouterReferences | undefined,
  captured: ConditionCaptures = NO_CAPTURES,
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
    ? replaceReferences(out, match, captured)
    : replaceInTurn(out, match, captured);
}

/**
 * Every `$` reference in `template` filled in as `@next/routing` filled them before 16.4, which is
 * what a deployment whose Functions route with that router answers with: each positional capture in
 * order, then each named group, then what the rule's conditions matched, replaced over the whole value
 * in turn and as a replacement string. So `$1` takes the start of `$10` and `$01` stays literal, a
 * name takes the start of a longer one, and a capture's own `$&` or `$$` is read as well.
 *
 * String searches rather than a regular expression compiled for each capture, since this runs on
 * the request path.
 */
function replaceInTurn(
  template: string,
  match: RegExpExecArray,
  captured: ConditionCaptures,
): string {
  let out = template;
  for (let index = 1; index < match.length; index += 1) {
    // The router reads replacement tokens in a captured value; a callback would not.
    // eslint-disable-next-line unicorn/no-unsafe-string-replacement
    out = out.replaceAll(`$${index}`, match[index] ?? '');
  }
  // Optional named groups can be undefined even though RegExpExecArray types them as strings.
  const groups: Record<string, string | undefined> = match.groups ?? {};
  for (const [name, value = ''] of Object.entries(groups)) {
    // eslint-disable-next-line unicorn/no-unsafe-string-replacement
    out = out.replaceAll(`$${name}`, value);
  }
  for (const [name, value] of captured) {
    // eslint-disable-next-line unicorn/no-unsafe-string-replacement
    out = out.replaceAll(`$${name}`, value);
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
 * a positional capture, a named group, or what a condition matched where neither has the name — and
 * what that names put in as it is, `$` and all. A
 * reference to nothing is left as it was written, so `$01`, and a `$10` past the last capture, stay
 * literal. What a deployment whose Functions route with that router answers with
 * (`routerReferences`); one whose Functions route with the router before is filled in turn
 * (`replaceInTurn`).
 *
 * No regular expression is compiled for it, because this runs on the request path: the names are a
 * handful, and asking each of them at each `$` is cheaper than building a pattern out of them.
 */
function replaceReferences(
  template: string,
  match: RegExpExecArray,
  conditions: ConditionCaptures,
): string {
  // Optional named groups can be undefined even though RegExpExecArray types them as strings.
  const groups: Record<string, string | undefined> = match.groups ?? {};
  const names = [
    ...Array.from({ length: match.length - 1 }, (_, at) => String(at + 1)),
    ...Object.keys(groups),
    ...conditions.keys(),
  ].toSorted((a, b) => b.length - a.length);
  const named = (name: string): string | undefined =>
    Object.hasOwn(groups, name) ? groups[name] : conditions.get(name);
  let out = '';
  let from = 0;
  let at = template.indexOf('$');
  while (at !== -1) {
    const name = referenceAt(template, at, names);
    if (name === undefined) {
      at = template.indexOf('$', at + 1);
    } else {
      const captured = POSITIONAL.test(name) ? match[Number(name)] : named(name);
      out += `${template.slice(from, at)}${captured ?? ''}`;
      from = at + 1 + name.length;
      at = template.indexOf('$', from);
    }
  }
  return `${out}${template.slice(from)}`;
}

/** What a matched rule's headers are filled in with (`interpolateHeader`). */
interface Filling {
  readonly match: RegExpExecArray;
  readonly references: RouterReferences | undefined;
  readonly captured: ConditionCaptures;
}

/**
 * A matched rule's filling: what its conditions matched is read again only for one that has any and
 * refers to something by name, which hardly a rule does.
 */
export function fillingOf(
  rule: HeaderRule,
  match: RegExpExecArray,
  references: RouterReferences | undefined,
  request: { readonly url: URL; readonly headers: Headers; readonly reading: ConditionReading },
): Filling {
  const refers =
    rule.has !== undefined &&
    (refersToNames(rule.headers) || refersToNames(rule.documentHeaders ?? {}));
  const { headers, reading, url } = request;
  const captured = refers ? conditionCaptures(rule, url, headers, reading) : NO_CAPTURES;
  return { match, references, captured };
}

/** Where else a rule's headers go beside the form they are gathered in, and what one of them permits. */
interface HeaderSetOptions {
  /** The document's form, which is given each header with the recovery script permitted in it. */
  readonly mirrored?: Gathered;
  readonly recoverySources?: Readonly<Record<string, string>> | undefined;
}

/** A Set-Cookie field cannot be comma-joined. Keep every one, including any Expires comma. */
function writeField(out: Gathered, name: string, value: string): void {
  if (name === 'set-cookie') {
    const earlier = out.headers[name];
    if (earlier !== undefined) {
      out.setCookies ??= [earlier];
      out.setCookies.push(value);
    }
  }
  out.headers[name] = value;
}

/**
 * The headers `set` names laid on `out`, filled in, each policy allowing the recovery script by the
 * source `recoverySources` names for it. Where a rule sets a document what it sets any other answer,
 * the document's are `mirrored`: they allow the script, and `out` keeps each policy as it is written.
 */
export function applyHeaderSet(
  out: Gathered,
  set: Readonly<Record<string, string>>,
  { match, references, captured }: Filling,
  { mirrored, recoverySources }: HeaderSetOptions = {},
): void {
  for (const [name, value] of Object.entries(set)) {
    const key = interpolateHeader(name, match, references, captured).toLowerCase();
    const interpolated = interpolateHeader(value, match, references, captured);
    const source =
      recoverySources === undefined || key !== 'content-security-policy'
        ? undefined
        : recoverySources[name];
    const permitted =
      source === undefined
        ? interpolated
        : (allowRecoveryScript({ [key]: interpolated }, source)[key] ?? interpolated);
    if (mirrored === undefined) {
      writeField(out, key, permitted);
    } else {
      writeField(out, key, interpolated);
      writeField(mirrored, key, permitted);
    }
  }
}
