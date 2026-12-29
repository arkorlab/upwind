import type { Person } from '../content/community.ts';
import { COMMUNITY_PATH, REPOSITORY_URL } from './site.ts';

/** The PNG written at build time by scripts/avatars.ts. */
export function avatarFile(login: string): string {
  return `${login}.png`;
}

export function avatarPath(login: string): string {
  return `${COMMUNITY_PATH}/${avatarFile(login)}`;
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
