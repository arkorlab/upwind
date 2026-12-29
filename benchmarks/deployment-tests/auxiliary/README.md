# What stands behind a group of failures

Next.js's suite says that a case failed, not that a feature is unusable. Where many cases of vinext failed on
one precondition, these checks take the precondition away, or ask for the feature itself. **None is a result
of the suite**, none is counted in a record, and the suite's own expectations are as upstream wrote them.

```sh
# Node.js 24, pnpm 12, Playwright with its Chromium, and a checkout of vercel/next.js at v16.5.3
./run.sh <checkout of Next.js> <check>
```

Run on 2026-12-29 with vinext 1.4.9, Next.js 16.5.3 and Node.js 24.24.0, on Linux:

| Group in the suite                                  | Check                      | What it showed                                                                                                                                                 | What it means for an application                                                                                            |
| --------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `worker`, 8 cases                                   | `worker`                   | All eight work: workers, module and shared workers, WebAssembly and images in them. The suite stops at the first script whose URL has no `?dpl=`               | Web Workers work. vinext documents script names made from a hash alone, so skew protection by the query does not cover them |
| `middleware-general/node-runtime`, 68               | `middleware`               | The Worker does not start. The middleware awaits a timer at the top of its module, which workerd refuses: "Disallowed operation called within global scope"    | One cause, and not 68. A module that awaits a timer or I/O at its top takes the whole application down                      |
|                                                     | `middleware-without-await` | Without those three lines the application starts, redirects and answers. Reading `package.json` with `fs` still answers 500                                    | Middleware on the Node.js runtime works otherwise. Project files are not in the Worker                                      |
| `prerendered-http-status-codes`, 37                 | `status-kv`                | 25 of 50 pages answer with the status Next.js gives them. The rest answer 200, since the error is met once the response has begun                              | With pages rendered on request, an error inside `<Suspense>` is a 200                                                       |
|                                                     | `status-static-assets`     | 50 of 50, with `--prerender` and the Static Assets cache                                                                                                       | The setup decides. This one is documented for output that does not change, and revalidates no page                          |
| `prefetch-app-shell` 24, `prefetch-static-shell` 48 | `app-shell`                | The build stops, as `navigation` and `prefetch` are not exported by `next/cache`. With both left empty it builds, and pages navigate, but no shell shows early | Two causes, one behind the other. Navigation works, and is not instant                                                      |
|                                                     | `app-shell-next`           | With `next start`, the shell shows before any answer to the navigation                                                                                         | The reference                                                                                                               |
| `webpack-loader-resolve`, 3                         | `loader`                   | The server starts here, and no loader has run. In the suite it stopped: vinext calls each loader once with no file, and this one threw                         | vinext documents loaders as not supported. A loader that throws without `resourceQuery` can also stop the preview           |

Three more groups were read from their logs and vinext's documentation, with no check of their own:

- `cache-components` (22) and `cache-components-prerender-matrix`: what the tests expect to be made in the
  build is made on request. vinext documents Cache Components as incomplete. Of the matrix's 28 counted before,
  24 ask for Vercel's `x-vercel-cache`, which `next start` does not send either, and no longer count.
- `instant-navigation-testing-api` (22): it needs a testing API that `next build` puts in Next.js's own client
  router. vinext has none, and leaves the suite out of its own run.
