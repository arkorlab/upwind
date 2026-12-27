import { PEOPLE, type Person } from '../content/community.ts';
import { COMMUNITY_PATH, REPOSITORY_URL } from './site.ts';

/**
 * Where a person's picture is served from: this site, never GitHub, so that a visitor's browser asks
 * GitHub nothing (`app/community/[file]/route.ts`). `.png` whatever the file is, as GitHub's own
 * `github.com/<login>.png` has it; the response says the type.
 */
export function avatarFile(login: string): string {
  return `${login}.png`;
}

export function avatarPath(login: string): string {
  return `${COMMUNITY_PATH}/${avatarFile(login)}`;
}

/** Whose picture a file is. */
export function personOf(file: string): Person | undefined {
  return PEOPLE.find(({ login }) => avatarFile(login) === file);
}

export function profileUrl(login: string): string {
  return `https://github.com/${login}`;
}

/** What somebody sent: the thing itself where there is one, and GitHub's list of theirs for more. */
export function sentUrl({ login, sent, numbers }: Person): string {
  if (numbers.length === 1) {
    return `${REPOSITORY_URL}/${sent === 'pulls' ? 'pull' : 'issues'}/${String(numbers[0])}`;
  }
  const query = `${sent === 'pulls' ? 'is:pr is:merged' : 'is:issue is:closed'} author:${login}`;
  return `${REPOSITORY_URL}/${sent}?q=${encodeURIComponent(query)}`;
}
