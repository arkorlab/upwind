import type { BetterAuthOptions } from 'better-auth';

/**
 * What `defineAuth` takes: Better Auth's options, in which a provider may be declared without its
 * credentials.
 *
 * `{ github: {} }` is a whole declaration here. While a project has no credentials upwind plays the
 * provider (`fake-oauth.ts`), and once it has, they are found in the environment by the provider's id
 * (`zero-config.ts`).
 */

/** The options of a provider that hold its credentials. Which of them it has is up to the provider. */
export type Credential = 'clientId' | 'clientKey' | 'clientSecret';

type Providers = NonNullable<BetterAuthOptions['socialProviders']>;

/**
 * One provider's declaration, naming no credential.
 *
 * All of them left out, rather than each of them optional: `clientId: process.env.GITHUB_ID` is
 * nothing where that variable is not set, and Better Auth's own type is right to refuse it.
 */
type Bare<Declaration> = Omit<Declaration, Credential> & Partial<Record<Credential, never>>;

export interface AuthOptions extends Omit<BetterAuthOptions, 'socialProviders'> {
  socialProviders?:
    | {
        [Id in keyof Providers]:
          | Bare<Exclude<Providers[Id], (() => unknown) | undefined>>
          | Providers[Id];
      }
    | undefined;
}

/**
 * The same options once they are complete, as Better Auth takes them: those that already were, as
 * they are, and no options at all as Better Auth's own.
 */
export type Complete<O extends AuthOptions> = O extends BetterAuthOptions
  ? O
  : AuthOptions extends O
    ? BetterAuthOptions
    : Omit<O, 'socialProviders'> & Pick<BetterAuthOptions, 'socialProviders'>;
