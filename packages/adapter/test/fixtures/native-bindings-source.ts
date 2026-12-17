import { createHash } from 'node:crypto';

/** The releases whose native-addon fixtures carry a `bindings` stand-in of their own. */
type FixtureBindingsRelease = '16.4' | '16.5';

// Next.js's `bindings` stand-in for its native-addon e2e fixtures, byte for byte, so that review is
// tied to its Git blob; source only, never executed here. As 16.4.3 to 16.4.6 publish it:
// https://github.com/vercel/next.js/blob/29bbeab09981148ade186e8599ecdede15abc281/test/e2e/prerender-native-module/bindings/index.js
const SOURCE_16_4 =
  // eslint-disable-next-line no-template-curly-in-string -- Byte-identical official fixture source, including its runtime template expressions.
  "// A minimal stand-in for the `bindings` npm package, reproducing only the part\n// both bundlers model: locate the calling package's root by walking up for a\n// `package.json`, then load the compiled binary from `build/Release`.\n//\n// Neither bundler evaluates this file. `@vercel/nft` maps the `bindings`\n// specifier to its own bundled copy, and Turbopack maps it to\n// `WellKnownFunctionKind::NodeBindings`; both then resolve the binary's path\n// themselves. `build/Release/<name>` is node-gyp's default output location and\n// is on both of their candidate lists, so this agrees with what they trace.\n\nconst fs = require('fs')\nconst path = require('path')\n\nfunction getCallerFile() {\n  const { prepareStackTrace } = Error\n  try {\n    Error.prepareStackTrace = (_error, stack) => stack\n    for (const frame of new Error().stack) {\n      const fileName = frame.getFileName()\n      if (typeof fileName === 'string' && fileName !== __filename) {\n        return fileName\n      }\n    }\n  } finally {\n    Error.prepareStackTrace = prepareStackTrace\n  }\n  throw new Error('bindings: could not determine the calling file')\n}\n\nfunction getPackageRoot(file) {\n  let dir = path.dirname(file)\n  while (!fs.existsSync(path.join(dir, 'package.json'))) {\n    const parent = path.dirname(dir)\n    if (parent === dir) {\n      throw new Error(`bindings: found no package.json above ${file}`)\n    }\n    dir = parent\n  }\n  return dir\n}\n\nmodule.exports = function bindings(name) {\n  const binary = path.join(\n    getPackageRoot(getCallerFile()),\n    'build',\n    'Release',\n    name\n  )\n\n  if (!fs.existsSync(binary)) {\n    throw new Error(\n      `bindings: ${binary} does not exist. The fixture addon is compiled by ` +\n        `node-gyp during install, which requires the package to be listed in ` +\n        `the test's pnpm.onlyBuiltDependencies.`\n    )\n  }\n\n  // Deliberately not wrapped. A non-context-aware addon fails on this line with\n  // Node's own `ERR_DLOPEN_FAILED` / \"Module did not self-register\", and the\n  // worker-thread tests assert on that message.\n  return require(binary)\n}\n";

// As 16.5.0 to 16.5.2 publish it, in both fixtures: the missing-binary error names pnpm's
// `allowBuilds` instead, and nothing else changed. 16.5.1 and 16.5.2 changed no file of either.
// https://github.com/vercel/next.js/blob/62f94d4a9a8fc30e79a6295413cfeba462ab75ac/test/e2e/prerender-native-module/bindings/index.js
const SOURCE_16_5 = SOURCE_16_4.replace(
  "`the test's pnpm.onlyBuiltDependencies.`",
  "`\\`allowBuilds\\` in the test's pnpm-workspace.yaml.`",
);

const PINNED: Readonly<
  Record<
    FixtureBindingsRelease,
    { readonly source: string; readonly gitBlob: string; readonly sha256: string }
  >
> = {
  '16.4': {
    source: SOURCE_16_4,
    gitBlob: 'fd4a2e414af0b19ae18ef43baed3eaa37a918db5',
    sha256: '9a1db23425d50159b5ca663ef1e6eef6a1e61b8d6519936b0b4d897d0a42817f',
  },
  '16.5': {
    source: SOURCE_16_5,
    gitBlob: 'd8b0867382e70b5f2e9e6b279e1c403138f0e801',
    sha256: '569844260d4690cee8985494121f420a5db6ef49b8e97db267cc93250063b5e4',
  },
};

/** Authenticate the original public source before a test can write or bundle it. */
export function reviewedFixtureBindingsSource(release: FixtureBindingsRelease): string {
  const { source, gitBlob, sha256 } = PINNED[release];
  const bytes = Buffer.from(source);
  // eslint-disable-next-line sonarjs/hashing -- SHA-1 identifies the immutable public Git blob, never an authentication token.
  const blob = createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex');
  if (blob !== gitBlob || createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw new Error(`Pinned Next.js ${release} bindings stand-in changed`);
  return source;
}
