# Does the adapter's knowledge of two fixtures change a result?

`packages/adapter/src/native-loaders.ts` of Upwind 0.9.0 holds `FIXTURE_BINDINGS`: the Git blobs of a stand-in
for the `bindings` package that exists only in two fixtures of Next.js's suite, `prerender-native-module` and
`app-dir/turbopack-reports`. An adapter that recognizes a test's own file is what a reader should worry about, so
we took it out and ran both.

On workerd it cannot matter: the 4 comparable cases of the two suites fail with it, as `upwind preview` refuses
an application with a native addon. So this ran on the Node.js target, where they pass.

| Adapter, built from the tag `v0.9.0`        | The 4 cases on the Node.js target |
| ------------------------------------------- | --------------------------------- |
| As released                                 | pass                              |
| Without the two hashes                      | pass                              |
| Made to throw as it is loaded, as a control | fail                              |

The function that reads the hashes was not called in the first two on that target, which carries the
application's own files and has no loader to recognize. The control shows that the adapter we had changed was the
one that ran.

## Run it again

```sh
git worktree add ../upwind-v090 v0.9.0 && cd ../upwind-v090
# In packages/adapter/src/native-loaders.ts, empty the set FIXTURE_BINDINGS.
pnpm install && pnpm build
```

Then run the two suites with `tools/deploy-tests` against the target `node`, as
[its README](../../../../../tools/deploy-tests/README.md) says, once with the change and once without. It ran on one
machine on 2026-12-27, and not on GitHub Actions.
