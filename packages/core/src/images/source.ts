import { REDIRECT_STATUSES } from '../request/constants.ts';

/**
 * What a source on the internet is asked for with, whoever asks: the edge, the Function, a server of
 * Node.js. It is what Next.js's own server sends, whose `fetch` is Node.js's, so that a host answers
 * a deployment as it answers `next start`. The `fetch` of a Worker sends none of these by itself, and
 * there are hosts that answer 403 to whoever does not say what it is. They name no application, and
 * nothing of the client's goes along. An `Accept-Encoding` is each transport's own to send, as it is
 * the one that decodes the answer.
 */
export const IMAGE_SOURCE_HEADERS: Readonly<Record<string, string>> = {
  accept: '*/*',
  'accept-language': '*',
  'sec-fetch-mode': 'cors',
  'user-agent': 'node',
};

/**
 * Where an answer says its image is instead, by its `Location` as it came: where it is a redirect,
 * and to something that is a URL from `base`, as Next.js's optimizer follows one.
 */
export function redirectedSource(response: Response, base: string): string | undefined {
  const location = response.headers.get('location');
  return location !== null && REDIRECT_STATUSES.has(response.status) && URL.canParse(location, base)
    ? location
    : undefined;
}
