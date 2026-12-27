/**
 * The cookies of `Set-Cookie` headers that were joined into one, as Next.js parts them
 * (`splitCookiesString`): at each comma a name and its `=` follow, so the one inside an `Expires`
 * parts nothing.
 */
export function splitJoinedCookies(joined: string): string[] {
  return joined
    .split(/,(?=[^=;,]*=)/u)
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie !== '');
}
