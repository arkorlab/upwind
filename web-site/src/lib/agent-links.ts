/**
 * A prompt handed to a coding agent by a link: the agent opens with the prompt filled in, and the
 * reader reads it there and sends it.
 *
 * Each address is one its maker documents:
 *
 * - Claude Code, `claude.ai/code/new?q=&repo=`: in the browser, or in the Claude app where that is
 *   installed. `repo` picks a repository the reader has connected, and is passed over for any other
 *   (support.claude.com, "Open the Claude mobile app with a link").
 * - Codex, `codex://new?prompt=&originUrl=`: the desktop app alone; without it the link does nothing.
 *   `originUrl` picks a workspace that is open already by its Git remote
 *   (developers.openai.com/codex/app/commands).
 * - Cursor, `cursor.com/link/prompt?text=`: a page that opens the editor. It takes no repository
 *   (cursor.com/docs/integrations/deeplinks).
 */

export const AGENTS = ['claude_code', 'codex', 'cursor'] as const;
export type Agent = (typeof AGENTS)[number];

/** Their own names, the same in every language. */
export const AGENT_NAMES: Readonly<Record<Agent, string>> = {
  claude_code: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
};

/** The longest link made: under the 10,000 characters Cursor takes, the least any of them says. */
export const LINK_LIMIT = 8000;

export function agentLink(agent: Agent, prompt: string, repository?: string): string {
  const text = encodeURIComponent(prompt);
  switch (agent) {
    case 'claude_code': {
      const repo = repository === undefined ? '' : `&repo=${encodeURIComponent(repository)}`;
      return `https://claude.ai/code/new?q=${text}${repo}`;
    }
    case 'codex': {
      const origin =
        repository === undefined
          ? ''
          : `&originUrl=${encodeURIComponent(`https://github.com/${repository}`)}`;
      return `codex://new?prompt=${text}${origin}`;
    }
    case 'cursor': {
      return `https://cursor.com/link/prompt?text=${text}`;
    }
  }
}

/** The repository this site is about, which is never the reader's own app. */
const UPWIND = 'arkorlab/upwind';

/**
 * What stands before `owner/name` in an address on GitHub: a URL, where a colon starts a port; Git's
 * `user@host:path`, where it starts the path; and a host alone, where it starts either, a port being a
 * number with a whole `owner/name` after it.
 */
const ADDRESS = new RegExp(
  [
    String.raw`^(?:https?|ssh)://(?:[^/@\s]*@)?(?:www\.|ssh\.)?github\.com(?::\d+)?/`,
    String.raw`^[^/@\s]*@(?:www\.)?github\.com[/:]`,
    String.raw`^(?:www\.)?github\.com(?::\d+(?=/[^/?#]+/[^/?#]))?[/:]`,
  ].join('|'),
  'iu',
);

/**
 * The repository a reader typed: `owner/name`, or its address on GitHub in any of the spellings Git
 * and a browser use. Only its owner and name are kept, so a token or a query pasted with an address
 * goes nowhere. `upwind` for this project's own repository, `invalid` for anything else.
 */
export function readRepository(
  typed: string,
): { readonly repository: string } | 'empty' | 'invalid' | 'upwind' {
  const text = typed.trim();
  if (text === '') {
    return 'empty';
  }
  const path = text.replace(ADDRESS, '').replace(/[?#].*$/u, '');
  const [, owner, name] =
    /^([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/.*)?$/iu.exec(path) ?? [];
  if (owner === undefined || name === undefined || name === '.' || name === '..') {
    return 'invalid';
  }
  const repository = `${owner}/${name}`;
  return repository.toLowerCase() === UPWIND ? 'upwind' : { repository };
}
