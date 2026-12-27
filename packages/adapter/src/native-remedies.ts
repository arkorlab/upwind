/**
 * What to use on Workers for a package that is nothing without its native addon, said where a build
 * finds one, and again in the error of whatever comes to load it. Each has been run on Workers.
 */
const REMEDIES: ReadonlyMap<string, string> = new Map([
  ['@napi-rs/canvas', '`next/og` draws pictures without it'],
  ['@node-rs/argon2', 'hash-wasm reads and writes the same hashes'],
  ['@node-rs/bcrypt', 'bcryptjs reads and writes the same hashes'],
  [
    '@prisma/client',
    'From Prisma 6.16, `engineType = "client"` in its generator and a driver adapter do without it',
  ],
  ['@resvg/resvg-js', '@resvg/resvg-wasm draws the same pictures'],
  ['argon2', 'hash-wasm reads and writes the same hashes'],
  [
    'bcrypt',
    '`npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes',
  ],
  ['better-sqlite3', 'D1 is SQLite on Workers'],
  ['canvas', '`next/og` draws pictures without it'],
  ['libsql', '`@libsql/client` connects without it'],
  ['sharp', '`next/image` resizes pictures without it'],
  ['sqlite3', 'D1 is SQLite on Workers'],
]);

export function remedyFor(name: string): string | undefined {
  return REMEDIES.get(name);
}
