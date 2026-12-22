These are inert source fixtures from Next.js 16.5.0 at commit
`62f94d4a9a8fc30e79a6295413cfeba462ab75ac`, used only for source inspection.

`production.txt` is the committed Node production runtime:
https://github.com/vercel/next.js/blob/62f94d4a9a8fc30e79a6295413cfeba462ab75ac/turbopack/crates/turbopack-tests/tests/snapshot/runtime/default_build_runtime/output/%5Bturbopack%5D_runtime.js

Next.js 16.5.0 emits strict module factory chunks again, which 16.4.4 had reverted, so this runtime
installs a chunk's leading strict factory table as 16.4.3's (`../node-runtime/production.txt`) does.
It also builds a module context with a factory (`f`), and its chunk loader first calls an optional
`__turbopack_ensure_chunk__` hook. The shared async-module section of the committed development
runtime is byte for byte 16.4.3's (`../node-runtime/async-module.txt`), and `nodejs_runtime.rs`
inserts it at the same position.

Next.js 16.5.1 (`22ab07987c4de8e903097dd651c3a8ee99816a2a`), 16.5.2
(`48b4194cf6864e85853d656e8f0a12ad090726bc`) and 16.5.3
(`975316f40fa35190800c810527eeeeba42f09310`) keep this runtime: their `turbopack-ecmascript-runtime`
crate and the runtime snapshots are the same trees as 16.5.0's.

The fixtures are never evaluated. Next.js is Copyright Vercel, Inc.; these
sources are licensed under the MIT license:
https://github.com/vercel/next.js/blob/62f94d4a9a8fc30e79a6295413cfeba462ab75ac/license.md
