# `next-ssh2`

A Route Handler that runs a command over SSH with [`ssh2`](https://github.com/mscdex/ssh2), which
has two native addons and goes on without them: `sshcrypto.node`, which its install script compiles,
and `cpu-features`, an optional dependency. A Worker loads neither, and the adapter builds the
Function without them (`packages/adapter/src/driver-changes.ts`).

`tools/next-matrix` starts ssh2's own server on this machine and has the built Function connect to
it from Miniflare. It builds the application twice, once for each way an install leaves it:

| `--fixture`         | Bundler   | Installed                                                 | Also                                                      |
| ------------------- | --------- | --------------------------------------------------------- | --------------------------------------------------------- |
| `next-ssh2`         | Turbopack | with both addons compiled, as npm 11 and Bun leave it     | built for Node.js and asked there, where ssh2 has its own |
| `next-ssh2-webpack` | Webpack   | with `--ignore-scripts`, as pnpm and npm 12 would have it |                                                           |

The first needs a C++ compiler and Python, as compiling any addon does, and fails without them
rather than pass as a build of the second kind. `allowScripts` in `package.json` has npm 12 compile
them too.

`next.config.mjs` lists ssh2 in `serverExternalPackages` for the Node.js build alone. Next.js asks
that of any project whose install compiled the addons, with an adapter or without; for Workers the
adapter adds it.

```bash
pnpm --filter @stayingupwind/adapter build
pnpm check:matrix --fixture next-ssh2 --versions latest
pnpm check:matrix --fixture next-ssh2-webpack --versions latest
```
