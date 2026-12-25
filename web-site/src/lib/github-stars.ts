import { REPOSITORY_URL } from './site.ts';

/** How long one answer is shown before GitHub is asked again. */
const AN_HOUR = 3600;
/**
 * How long one request may take, and how many are made. No visitor waits for them: the page is made
 * by the build, or behind an answer already given. At 3 seconds and one try, a busy build left the
 * count out of one language and not the other, for an hour.
 */
const PATIENCE = 10_000;
const TRIES = 2;

/**
 * How many stars the repository has, or nothing when GitHub did not say.
 *
 * Asked without a token, from the server, and kept for an hour: a visitor's browser asks GitHub
 * nothing, and GitHub's limit on unsigned requests is met a few times a day. A refusal, a slow
 * answer or an answer that is not a count all come back as nothing, and the header then shows the
 * mark alone. A number that is wrong is worse than none.
 */
export async function repositoryStars(): Promise<number | undefined> {
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const stars = await askForStars();
    if (stars !== undefined) {
      return stars;
    }
  }
  return undefined;
}

async function askForStars(): Promise<number | undefined> {
  const { pathname } = new URL(REPOSITORY_URL);
  try {
    const response = await fetch(`https://api.github.com/repos${pathname}`, {
      // GitHub answers 403 to a request that names no agent, and a Worker's `fetch` adds none.
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'upwind-website' },
      next: { revalidate: AN_HOUR },
      signal: AbortSignal.timeout(PATIENCE),
    });
    if (!response.ok) {
      return undefined;
    }
    const { stargazers_count: count } = (await response.json()) as { stargazers_count?: unknown };
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
      ? count
      : undefined;
  } catch {
    return undefined;
  }
}

/** A count as a header has room for it: 189, 1.2K, 30K, 1.5M. Cut, not rounded up. */
export function shortCount(count: number): string {
  for (const [unit, letter] of [
    [1_000_000, 'M'],
    [1000, 'K'],
  ] as const) {
    if (count >= unit) {
      const tenths = Math.floor((count / unit) * 10) / 10;
      return `${tenths >= 100 || Number.isInteger(tenths) ? Math.floor(tenths) : tenths}${letter}`;
    }
  }
  return String(count);
}
