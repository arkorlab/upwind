import type { Prerender } from './schema.ts';
import { placeholderSegments } from './spelling.ts'; // oxlint-disable-line import/no-cycle -- existing cycle, see CONTRIBUTING.md

/** The parameter a route's segment stands for: `[id]`, `[...slug]` and `[[...slug]]` alike. */
const PARAMETER = /^\[\[?(?:\.\.\.)?(.+?)\]\]?$/u;

/**
 * Whether a prerender varies on query keys not already identified by its pathname: a key that
 * names none of the route's parameters, or one whose segment the pathname leaves a placeholder.
 *
 * A shell completed with the parameters its route's entries vary on — `/de/fr/posts/[id]` of
 * `/[lang]/[region]/posts/[id]`, which Next.js 16.4 keys on `lang` and `region` alone — is
 * identified by the values it was completed with, as a page is by all of its. A pathname that
 * holds a bracket anywhere else — a template's payload (`/posts/[id].rsc`), a value spelled with
 * one — is taken to vary, as it always was: nothing here reads which of its parameters it names.
 */
export function queryDependent(
  prerender: Prerender | undefined,
  route: string,
  pathname: string,
): boolean {
  const allowed = prerender?.allowQuery ?? [];
  if (allowed.length === 0) {
    return false;
  }
  const placeholders = placeholderSegments(pathname, route);
  const unresolved = new Set<string>();
  for (const [index, segment] of pathname.split('/').entries()) {
    const parameter = placeholders[index] === true ? PARAMETER.exec(segment)?.[1] : undefined;
    if (parameter !== undefined) {
      unresolved.add(parameter);
    } else if (segment.includes('[')) {
      return true;
    }
  }
  const identified = new Set(
    route.split('/').flatMap((segment) => {
      const parameter = PARAMETER.exec(segment)?.[1];
      return parameter === undefined || unresolved.has(parameter)
        ? []
        : [parameter, `nxtP${parameter}`];
    }),
  );
  return allowed.some((key) => !identified.has(key));
}

/**
 * Whether every key a prerender's entries vary on (`allowQuery`) names one of its route's
 * parameters, as the build names them (`id`, `nxtPid`): a key that names none is a query of its own.
 */
export function keyedByParameters(prerender: Prerender): boolean {
  const keys = new Set(
    prerender.route.split('/').flatMap((segment) => {
      const parameter = PARAMETER.exec(segment)?.[1];
      return parameter === undefined ? [] : [parameter, `nxtP${parameter}`];
    }),
  );
  return (prerender.allowQuery ?? []).every((key) => keys.has(key));
}
