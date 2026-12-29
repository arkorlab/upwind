import { type Auth, betterAuth, type BetterAuthOptions } from 'better-auth';

/**
 * The auth instance of a run that has no key to sign with: made like any other, and unable to
 * answer anything.
 *
 * It is made, because `auth.ts` is evaluated where nobody has asked for a session yet — above all by
 * `next build`, on a machine that has no business holding the key. A throw there would fail a build
 * that is right. Better Auth's CLI is another: it reads the options off the instance to write its
 * migrations, and needs no key for it.
 *
 * What refuses is the key itself. Better Auth builds one context for an instance, reads the key while
 * it does, and has the handler, every `auth.api` call and every plugin wait for that context. So the
 * key is a property that throws when it is read, and whoever asks for anything is given the reason —
 * in a route, a page, an action or a proxy alike. A stand-in value would have been a key, there for
 * whatever a later release of Better Auth did with it.
 */
export function keylessAuth<O extends BetterAuthOptions>(options: O, reason: string): Auth<O> {
  const unreadable: PropertyDescriptor = {
    enumerable: true,
    get: () => {
      throw new Error(reason);
    },
  };
  const auth = betterAuth(
    Object.defineProperties({ ...options }, { secret: unreadable, secrets: unreadable }),
  );
  // eslint-disable-next-line unicorn/prefer-await -- Nobody has asked for anything yet.
  auth.$context.catch(() => {
    // Handled here, because `next build` prints a rejection that nobody handles as an error.
  });
  return { ...auth, options };
}
