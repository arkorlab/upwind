/**
 * `NODE_ENV` in the environment itself, for the code that reads `process.env` as an object.
 *
 * The Function's bundles replace the one expression `process.env.NODE_ENV`, and a deployment binds
 * no such variable. A library that keeps `process.env`, destructures it or hands it to a schema
 * would find no mode at all, and take the Function for a development run: an authentication library
 * then leaves `Secure` off its cookies and counts nobody's attempts to sign in.
 *
 * A value the deployment gives is kept, and an empty one is none: both as `next start` has it.
 */

const MODE = 'NODE_ENV';

export function installProductionMode(): void {
  // Through `Reflect`, because written out it is the expression the bundles replace.
  const given = Reflect.get(process.env, MODE) as string | undefined;
  if (given === undefined || given === '') {
    Reflect.set(process.env, MODE, 'production');
  }
}
