import type { Route } from '@stayingupwind/core/bundle';

/** Select the Go Proxy's candidate paths. Its own entry evaluates the original conditions. */
export function goProxyCandidateMatchers(rules: readonly Route[]): Route[] {
  const seen = new Set<string>();
  const candidates: Route[] = [];
  for (const { source, sourceRegex } of rules) {
    if (seen.has(sourceRegex)) continue;
    seen.add(sourceRegex);
    candidates.push({ source, sourceRegex });
  }
  return candidates;
}
