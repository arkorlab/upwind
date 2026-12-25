---
title: Rust Route Handlers
sidebar: Rust Route Handlers
description: Write an App Router Route Handler in Rust — `app/**/route.rs` — compiled to WebAssembly by the adapter and run on Cloudflare Workers.
---

A Rust Route Handler is an App Router Route Handler written in Rust: a `route.rs` where you would put a `route.ts`. The adapter compiles it with Cargo and `wasm-bindgen` while Next.js loads its configuration, hands Next.js a small JavaScript wrapper in its place, and the deployment runs the compiled WebAssembly in a Worker. This page is for anyone who wants a CPU-heavy or Rust-native piece of an app — parsing, image or document generation, cryptography, a crate you already trust — behind a URL of the same Next.js app.

## How it works

1. **While Next.js loads `next.config`** (`next dev` or `next build`, the adapter's `modifyConfig`), the adapter finds every `route.rs` under `app/` or `src/app/`, builds each with Cargo for `wasm32-unknown-unknown`, and runs `wasm-bindgen` on the result.
2. **Beside each `route.rs`** it writes `route.upwind-rust.js`, a generated Route Handler that exports one function per method your Rust code exports, and adds `upwind-rust.js` to `pageExtensions` so Next.js routes that file like any `route.js`.
3. **Next.js builds the app** as it always does. The wrapper imports the Rust module, which carries the Wasm, so the bundler puts both in the server output.
4. **The adapter writes the bundle.** The route is an ordinary `app-route` entrypoint marked `"sourceLanguage": "rust"`, and its Wasm is a module of the Function, compiled once by Cloudflare at upload. A Worker initializes it the first time a request needs it.

Because the wrapper is a real Route Handler, everything in front of it is unchanged: `basePath`, rewrites, redirects, headers from `next.config`, `proxy.ts` and the default `HEAD` and `OPTIONS` answers all behave as they do for a `route.ts`.

## Before you begin

- **The adapter loaded in development as well as in the build.** `upwind dev` names the installed adapter for Next.js by itself. Under a plain `next dev`, `next.config` has to set `adapterPath`.
- **Next.js 16.2 or later 16.x**, the range the adapter supports. The repository's tests build Rust routes with Next.js 16.5.0 to 16.5.3, with Turbopack and with Webpack.
- **Rust 1.85 or later** through rustup, with the `wasm32-unknown-unknown` target. The handler crate uses the Rust 2024 edition, which arrived in 1.85.
- **The `wasm-bindgen` CLI, version 0.2.130.** Installing it with `cargo install --locked` needs Rust 1.88 or later. It must be the same version as the `wasm-bindgen` crate the handler links, which Upwind pins to `=0.2.130`.
- **`cargo` and `wasm-bindgen` on `PATH`** of the process that runs `next dev` or `next build` — your shell, and your CI job. The adapter runs both by name; there is no setting that points elsewhere.
- **Optional: Cargo 1.91 or later.** Successive builds of one route always reuse its compiled dependencies. From Cargo 1.91, which can put intermediate artifacts in a separate [build directory](https://doc.rust-lang.org/cargo/reference/config.html#buildbuild-dir), every route shares them as well.
- **Network access to crates.io on the first build** of a route, or whatever registry your Cargo configuration names: the build fetches the crates its lockfile names before it compiles offline.

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.130 wasm-bindgen-cli
```

:::prompt{title="Add a Rust Route Handler" description="Paste into a coding agent at the root of a Next.js app that uses Upwind."}
Add a Rust Route Handler to this Next.js app, served by Upwind.

1. Check that the adapter this app builds with supports Rust routes: the file `src/rust-routes/compiler.ts` must exist in it — in `node_modules/@stayingupwind/adapter/`, or in the Upwind checkout that `adapterPath` in `next.config` (or `NEXT_ADAPTER_PATH`) points into. If it does not, stop and tell me: the adapter is too old to have Rust support.
2. Check the toolchain and stop with what is missing if any check fails: `rustc --version` prints 1.85 or later; `rustup target list --installed` lists `wasm32-unknown-unknown` (add it with `rustup target add wasm32-unknown-unknown`); `wasm-bindgen --version` prints 0.2.130 (install it with `cargo install --locked --version 0.2.130 wasm-bindgen-cli`, which needs Rust 1.88 or later).
3. Create `app/api/hello/[name]/route.rs` — under `src/app` instead if the project has `src/app` and no `app` directory — with exactly this content, and no `Cargo.toml` beside it:

   ```rust
   use wasm_bindgen::prelude::*;
   use web_sys::{Request, Response};

   #[wasm_bindgen]
   pub fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
       let name = js_sys::Reflect::get(&params, &"name".into())?
           .as_string()
           .unwrap_or_default();
       Response::new_with_opt_str(Some(&format!("Hello, {name}!")))
   }
   ```

4. Confirm that the directory holds no other `route.*`, `page.*` or `route.go` file, and that `pageExtensions` in `next.config` (if set) does not contain `rs`.
5. Append these three lines to `.gitignore` if they are not there: `.upwind/`, `route.upwind-rust.js`, `!route.upwind-rust.js/`.
6. Start the project's dev script in the background, wait until the server answers, then request `/api/hello/Ada` (after the `basePath`, if one is set) and confirm the body is `Hello, Ada!`. Stop the dev server.
7. Run the project's build script and confirm that `.arkor/bundle.json` has an entrypoint whose `pathname` ends in `/api/hello/[name]` and that carries `"sourceLanguage": "rust"`.

Do not edit any generated `route.upwind-rust.js` file or anything under `.upwind/`, and do not change any other route. Report the files you created, the tool versions you found, and any line of the dev or build output that mentions Rust, Cargo or wasm-bindgen.
:::

## Write a handler

:::steps
1. Install the tools

   ```sh
   rustup target add wasm32-unknown-unknown
   cargo install --locked --version 0.2.130 wasm-bindgen-cli
   ```

2. Create the route

   Put a `route.rs` where a `route.ts` would go. This one answers `GET /api/hello/<name>`:

   ```rust title="app/api/hello/[name]/route.rs"
   use wasm_bindgen::prelude::*;
   use web_sys::{Request, Response};

   #[wasm_bindgen]
   pub fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
       let name = js_sys::Reflect::get(&params, &"name".into())?
           .as_string()
           .unwrap_or_default();
       Response::new_with_opt_str(Some(&format!("Hello, {name}!")))
   }
   ```

   A single file needs no `Cargo.toml`: it is built against [Upwind's own manifest and lockfile](#a-single-file-handler).

3. Keep generated files out of Git

   ```gitignore title=".gitignore"
   .upwind/
   route.upwind-rust.js
   !route.upwind-rust.js/
   ```

   The first line excludes the compiled modules and Cargo caches, the second the generated wrapper beside each `route.rs`. The third keeps an App Router _directory_ that happens to be named `route.upwind-rust.js` under version control.

4. Run it

   ::pm{type="run" script="dev"}

   The first start compiles the route before Next.js is ready, so it takes as long as one Cargo build. Then:

   ```console
   $ curl http://localhost:3000/api/hello/Ada
   Hello, Ada!
   ```

5. Build it

   ::pm{type="run" script="build"}

   The same handler ships in `.arkor/`. A Cargo or `wasm-bindgen` failure fails the build, with Cargo's own diagnostics in the message.
:::

## File conventions

| Rule                                                                                                                                         | What happens otherwise                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The file is `route.rs` in a route segment under `app/` or `src/app/`. When both directories exist, `app/` wins, as it does for Next.js.      | A `route.rs` anywhere else is not a route.                                                                                                                       |
| Route groups `(name)`, dynamic segments `[id]`, catch-all `[...parts]` and optional catch-all `[[...parts]]` work as they do for `route.ts`. | —                                                                                                                                                                |
| Private folders (`_name`) and `.next`, `.arkor`, `.upwind`, `.git` and `node_modules` are never searched.                                    | A `route.rs` inside one is not a route.                                                                                                                          |
| `route.rs` is a regular file, not a symlink.                                                                                                 | `… must be a regular Rust source file`                                                                                                                           |
| The directory holds no other route or page: no `route.<ext>` or `page.<ext>` for any of your `pageExtensions`, and no `route.go`.            | `… route.rs conflicts with route.ts` (or whichever file). The build fails; `next dev` logs it and leaves the Rust route unbuilt until one of the two files goes. |
| `pageExtensions` does not include `rs`. The adapter registers Rust handlers itself.                                                          | `remove rs from pageExtensions to use …/route.rs; the adapter registers Rust handlers`                                                                           |
| `route.upwind-rust.js` beside a `route.rs` is the adapter's. Never edit it, and never create a file of that name yourself.                   | `… is reserved for Rust routes and is not an unmodified generated entry`                                                                                         |
| `.upwind/` and `.upwind/rust-routes/` are real directories when they exist, not symlinks.                                                    | `… must be a real directory`                                                                                                                                     |

Other Rust files of the crate can sit beside `route.rs` — `mod util;` finds `util.rs` next to it, as it does for any crate root — and Next.js ignores them, since `.rs` is not a page extension.

## The handler API

### Methods

Export one function per HTTP method with `#[wasm_bindgen]`. The name is the method, in lower case or upper case:

| Method    | Export                 | If you export none                                                                    |
| --------- | ---------------------- | ------------------------------------------------------------------------------------- |
| `GET`     | `get` or `GET`         | `405`                                                                                 |
| `HEAD`    | `head` or `HEAD`       | Next.js answers from `GET`, without the body; `405` without a `GET`                   |
| `POST`    | `post` or `POST`       | `405`                                                                                 |
| `PUT`     | `put` or `PUT`         | `405`                                                                                 |
| `PATCH`   | `patch` or `PATCH`     | `405`                                                                                 |
| `DELETE`  | `delete` or `DELETE`   | `405`                                                                                 |
| `OPTIONS` | `options` or `OPTIONS` | Next.js answers `204` with an `Allow` header, for example `Allow: GET, HEAD, OPTIONS` |

- Export **at least one** method, or the route fails: `export a handler such as #[wasm_bindgen] pub fn get`.
- Export **one function per method**. `get` and `GET` together fail: `export only one handler for GET`.
- `pub fn delete` works even though `delete` is reserved in JavaScript: `wasm-bindgen` exports it as `_delete`, and the adapter maps that back to `DELETE`.
- Other exports are allowed and ignored.

### Arguments and return value

```rust
#[wasm_bindgen]
pub fn get(request: web_sys::Request, params: js_sys::Object) -> Result<web_sys::Response, JsValue>

#[wasm_bindgen]
pub async fn post(request: web_sys::Request, params: js_sys::Object) -> Result<web_sys::Response, JsValue>
```

|           | Type                        | What it is                                                                                                                                                                                              |
| --------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request` | `web_sys::Request`          | The Fetch request Next.js hands a Route Handler: `url()`, `method()`, `headers()`, `body()`, `signal()`. Its URL is the destination after `proxy.ts` and rewrites, with the query.                      |
| `params`  | `js_sys::Object`            | The route's dynamic parameters, never `undefined`: `{}` for a static route.                                                                                                                             |
| return    | `Result<Response, JsValue>` | The response. An `async fn` returns a JavaScript promise of it, which Next.js awaits. An `Err` is thrown as a JavaScript exception, and Next.js answers the request as for a Route Handler that throws. |

How `params` looks, read with `js_sys::Reflect::get`:

| Route                                 | URL                  | `params`                    |
| ------------------------------------- | -------------------- | --------------------------- |
| `app/api/items/[id]/route.rs`         | `/api/items/abc`     | `{ "id": "abc" }`           |
| `app/api/files/[...parts]/route.rs`   | `/api/files/a%2Fb/c` | `{ "parts": ["a/b", "c"] }` |
| `app/api/files/[[...parts]]/route.rs` | `/api/files`         | `{}`                        |

A single segment is a string; a catch-all is an array of strings, each decoded on its own, so an encoded slash inside a segment stays distinguishable from the separator.

### Always dynamic

The generated `GET` calls Next.js's `connection()` before it loads the Rust module, because Rust can read the request or outside state where Next.js cannot see it. So a Rust `GET` is never prerendered at build time, and runs for every request. Set `Cache-Control` on the response yourself if a browser or a cache in front may keep it.

The wrapper exports nothing but the methods, so route segment config — `dynamic`, `revalidate`, `runtime`, `maxDuration` — does not apply to a Rust route. It always runs as a Node.js-runtime route as far as Next.js is concerned, which on Workers means inside the app Function.

### Reading the request

- **The URL and query.** `request.url()` is the full URL. Parsing it takes `web_sys::Url` and `UrlSearchParams`, which the single-file manifest does not enable: add a [`Cargo.toml` of your own](#your-own-cargotoml) with those `web-sys` features, as the [palette example](#a-complete-example) does.
- **Headers.** `request.headers().get("name")?` returns `Option<String>`.
- **The body without copying it.** Pass the request's stream straight into the response — the bytes never enter Wasm memory:

  ```rust
  #[wasm_bindgen]
  pub fn post(request: Request, _params: js_sys::Object) -> Result<Response, JsValue> {
      Response::new_with_opt_readable_stream(request.body().as_ref())
  }
  ```

- **The body as text or bytes.** `request.text()?` and `request.array_buffer()?` return promises: await them with `wasm_bindgen_futures::JsFuture` in an `async fn`.

### Streaming a response

Return a `Response` built on a `ReadableStream`, and its chunks go out as they are enqueued. The single-file manifest enables `ReadableStream`, `TransformStream`, `WritableStream` and `WritableStreamDefaultWriter`; a stream from an `UnderlyingSource` needs `UnderlyingSource` and `ReadableStreamDefaultController` in a `Cargo.toml` of your own. Watch `request.signal()` (the `AbortSignal` feature) to stop work when the client disconnects.

### Panics

:badge[Next release]{tone="next"} A panic fails the request it happens in, and no other. Before headers are sent, the request answers `500`, as for a Route Handler that throws; after, the response body is cut off.

Nothing unwinds on this target: a panic drops nothing, and what the code had borrowed or locked stays so. The WebAssembly instance therefore takes no request after it. The next request starts a new one, in which Rust's globals have their first values again, and the requests that were waiting in the old one finish there. Instances that ended may hold 16 MB between them; past that, the oldest give up their memory, and a request still waiting in one fails too.

A JavaScript exception that passes through Rust does the same as a panic: one from `wasm_bindgen::throw_str`, or from an imported function not marked `catch`. For an error you expect, return an `Err`. It answers `500` as well, and the instance goes on.

In 0.8.1 and earlier, the instance goes on after a panic too. A `RefCell` or a lock the panic left taken then fails every later request in that isolate, and a panic in an `async fn` leaves its own request without an answer.

The logs show a panic as `RuntimeError: unreachable`. For its message and its place in the source, set a panic hook as the module starts:

```rust
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn error(message: &str);
}

#[wasm_bindgen(start)]
fn start() {
    std::panic::set_hook(Box::new(|panic| error(&panic.to_string())));
}
```

### What the target does not have

`wasm32-unknown-unknown` has no operating system. What `std` needs one for — files, threads, sockets, the system clock — is unsupported there, and some of it [panics](#panics). Reach the platform through JavaScript instead: `js_sys` for `Date`, `JSON` and `Reflect`, `web_sys` for the Fetch API's types and streams, and `#[wasm_bindgen] extern "C"` for a global such as `fetch` or `setTimeout`. `std::env::consts::ARCH` reads `wasm32`. [Rust on Workers](https://developers.cloudflare.com/workers/languages/rust/) covers the platform side.

## Dependencies

### A single-file handler

A `route.rs` with no `Cargo.toml` beside it is built as the crate `upwind-rust-route` from the manifest and lockfile in the adapter ([`template/`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/rust-routes/template/Cargo.toml)). You get exactly these crates:

| Crate                  | Version    | Notes                                                                                                                                                           |
| ---------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wasm-bindgen`         | `=0.2.130` |                                                                                                                                                                 |
| `js-sys`               | `=0.3.107` |                                                                                                                                                                 |
| `web-sys`              | `=0.3.107` | Features: `Headers`, `ReadableStream`, `Request`, `RequestInit`, `Response`, `ResponseInit`, `TransformStream`, `WritableStream`, `WritableStreamDefaultWriter` |
| `wasm-bindgen-futures` | `=0.4.80`  | For `async fn` handlers and `JsFuture`                                                                                                                          |

The crate is edition 2024, its own workspace, and built with `opt-level = "s"`, `lto = true` and `codegen-units = 1`. Nothing else can be added without a manifest of your own.

### Your own `Cargo.toml`

Put a `Cargo.toml` beside `route.rs` for any other crate or `web-sys` feature. The adapter then builds your package instead of the template:

```toml title="app/api/palette/Cargo.toml"
[package]
name = "upwind-rust-palette"
version = "0.1.0"
edition = "2024"
publish = false

[lib]
path = "route.rs"
crate-type = ["cdylib"]

[dependencies]
js-sys = "=0.3.107"
wasm-bindgen = "=0.2.130"
web-sys = { version = "=0.3.107", features = [
  "Headers",
  "Request",
  "Response",
  "ResponseInit",
  "Url",
  "UrlSearchParams",
] }

[profile.release]
opt-level = "s"
lto = true
codegen-units = 1
```

- **`[lib]` with `path = "route.rs"` and `crate-type = ["cdylib"]`** is required. Without it Cargo builds no Wasm for the route: `Cargo must build route.rs as a [lib] with crate-type = ["cdylib"]`.
- **Commit the lockfile.** The build runs with `--locked` and `--frozen`, so it never resolves versions itself. The lockfile is the one of the package's workspace — beside the `Cargo.toml` for a package of its own, at the workspace root for a member of a Cargo workspace. Without it: `commit the Cargo lockfile at <path>`. After changing a dependency, run `cargo generate-lockfile` (or any `cargo build`) in that directory and commit the result.
- **Keep `wasm-bindgen` at the CLI's version**, `=0.2.130`. The CLI refuses a module built against another version of the crate.
- **The release profile is yours.** The build is `--release`, so `[profile.release]` of the workspace root applies. The values above are the template's, tuned for size.
- **Build scripts** should write only to `OUT_DIR`, and declare what they read with `cargo::rerun-if-changed` — see [Local development](#local-development) for why.

## How it is built

For each route, from the project directory (so `.cargo/config.toml` in it or above it, and Cargo's home configuration, apply):

| Step                                | Command                                                                                                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Find the workspace and its lockfile | `cargo locate-project --workspace --message-format plain --manifest-path <manifest>`                                                         |
| Download what the lockfile names    | `cargo fetch --locked --target wasm32-unknown-unknown --manifest-path <manifest>`                                                            |
| Compile, offline                    | `cargo build --release --lib --frozen --target wasm32-unknown-unknown --target-dir <cache> --message-format=json --manifest-path <manifest>` |
| Generate the bindings               | `wasm-bindgen <file>.wasm --target web --omit-default-module-path --no-typescript --out-dir <dir> --out-name bindings`                       |

What it leaves behind:

| Path                               | What it is                                                                                                                                                                                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/…/route.upwind-rust.js`       | The generated Route Handler. It starts with `// Generated by Upwind from route.rs. SHA-256: …`, which is how the adapter knows the file is its own and unmodified.                                                                                         |
| `.upwind/rust-routes/<key>/`       | One directory per route, named by the SHA-256 of its source page: the generated module (`route.mjs`, `bindings.js`, `bindings_bg.wasm`, and after 0.8.1 `instance.mjs`) in a subdirectory named by the hash of its contents, and Cargo's target directory. |
| `.upwind/rust-routes/cargo-build/` | Intermediate artifacts shared by every route, with Cargo 1.91 or later. Older Cargo keeps them in each route's target directory.                                                                                                                           |

In `.arkor/bundle.json`, the route is an entrypoint like any Route Handler's, with `"kind": "app-route"` and `"sourceLanguage": "rust"`. Its Wasm is a module of the Function that holds the route.

**Which Worker.** `upwind build` builds for a host that routes each request to the Function holding its route. There, a mixed app gets its Rust routes in an app Function of their own (`app-2`, say), so that a JavaScript route never waits for Rust's Wasm, and Rust never waits for JavaScript's code, to start. An app with no JavaScript routes of its own keeps Rust in the first Function. Setting `functions.split` to `false` in the project's configuration file keeps every route in one Worker; [Large apps](/docs/develop/large-apps) describes that setting. A bundle built under a plain `next build`, with the adapter's defaults, keeps them together too.

**Webpack.** Turbopack is the default. For the experimental Webpack build on Workers, run `next build --webpack` with the default Node.js route runtime; the adapter emits each route's Wasm under the route's own key so that the route's trace carries it.

## Local development

Rust routes work under `upwind dev`, and under `next dev` with the adapter in `next.config`. The adapter watches what Cargo reads, not just `route.rs`:

- **Adding a route** to an existing `app/` or `src/app/` directory works while the server runs; each route appears once its own build finishes. Creating the _first_ `app/` or `src/app/` of a Pages Router project needs a restart of the dev server, because Next.js only starts routing the App Router [at startup](https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/lib/router-utils/setup-dev-bundler.ts#L428-L430).
- **Saving** `route.rs`, a local `Cargo.toml` or `Cargo.lock`, a module the crate declares, a file it includes with `include_str!` or `include_bytes!`, a build script, a `.cargo/config.toml` or anything a build script declared with `cargo::rerun-if-changed` triggers a rebuild — even while another route is compiling.
- **A failed build never serves the old code.** The route's handler is replaced by one that throws Cargo's error, which the terminal also prints as `@stayingupwind/adapter: …/route.rs: …`. Requests to it fail until a save fixes the build.
- **A build that rewrites its own inputs** is retried a bounded number of times. After 16 consecutive retries triggered by changes to Cargo sources during failed builds, the watcher pauses and warns: `Rust sources kept changing during failed builds in <project>. Automatic retries paused. Write build outputs to OUT_DIR, then save an input to retry.` Save an input once the builds stop to try again. A build script that writes into the source tree is the usual cause: write to `OUT_DIR` and declare external inputs with [`cargo::rerun-if-changed`](https://doc.rust-lang.org/cargo/reference/build-scripts.html#outputs-of-the-build-script).
- **Symlinked inputs.** Changing where a tracked symlink points starts a fresh Cargo cache under `.upwind/rust-routes/<key>/linked-cargo/`, beside the caches of earlier builds.

:::caution[Generated entries you may still have open]
When the adapter replaces or removes a `route.upwind-rust.js`, it keeps the previous file under `.upwind/rust-routes/retired/<route directory>/` — entries for `app/api/hello` go under `retired/app/api/hello/`, each named by the time it was retired; sort by modification time to find the latest. Where the file system cannot link the file there, it stays beside the route as `_upwind-recovery-<uuid>`. Close editors that hold old entries, and recover any edit you need, before deleting these files or clearing `.upwind/`.
:::

## Limits and caveats

- **Workers only.** Rust routes are built and tested for the Workers (`cloudflare`) target.
- **No static export.** `output: 'export'` writes no Function, and a Rust route needs one to run.
- **A Function is at most 64 MiB**, uncompressed, its Wasm included. The build refuses a Function past that. Keep `opt-level = "s"` (or `"z"`) and `lto = true` for large crates.
- **Each isolate initializes the Wasm once**, on the first request for a route in that isolate, then reuses the instance. Rust globals (a `static`, a `OnceCell`) live as long as that isolate and are not shared between isolates. :badge[Next release]{tone="next"} After a [panic](#panics), the next request starts a new instance, with globals of its own.
- **`/404` and `/500`.** A Rust route at either path owns that URL. Next.js's built-in status page is still used to render errors in every Function.
- **Platform limits** — CPU time, memory, subrequests — are Cloudflare's, as for any Worker.

## Troubleshooting

| Message                                                                                                                               | Cause and fix                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Cargo must build route.rs as a [lib] with crate-type = ["cdylib"]`                                                                   | Your `Cargo.toml` does not build `route.rs` as a `cdylib` library. Add the `[lib]` section shown [above](#your-own-cargotoml). |
| `commit the Cargo lockfile at <path>`                                                                                                 | No `Cargo.lock` at the workspace root. Generate it with `cargo generate-lockfile` there and commit it.                         |
| Cargo says the lock file needs to be updated                                                                                          | A dependency changed and the lockfile did not. Update it locally and commit it: the build runs `--locked`.                     |
| `export a handler such as #[wasm_bindgen] pub fn get`                                                                                 | No method function is exported. Mark it `pub` and `#[wasm_bindgen]`.                                                           |
| `export only one handler for <METHOD>`                                                                                                | Two exports name the same method, such as `get` and `GET`. Keep one.                                                           |
| `… route.rs conflicts with <file>`                                                                                                    | Another `route.*`, `page.*` or `route.go` is in the same directory. Move one of them.                                          |
| `remove rs from pageExtensions …`                                                                                                     | `next.config` lists `rs` in `pageExtensions`. Remove it.                                                                       |
| `… is reserved for Rust routes and is not an unmodified generated entry`                                                              | A `route.upwind-rust.js` was edited, or is not the adapter's. Delete it and let the adapter write it again.                    |
| `cargo` or `wasm-bindgen` not found (`ENOENT`)                                                                                        | The tool is not on the `PATH` of the process running Next.js. Install it, or fix `PATH` in that shell or CI job.               |
| wasm-bindgen reports a schema or version mismatch                                                                                     | The CLI and the `wasm-bindgen` crate differ. Install CLI 0.2.130 and pin the crate to `=0.2.130`.                              |
| `Cargo input links kept changing during compilation`                                                                                  | A symlink among Cargo's inputs kept changing target during the build. Stop whatever rewrites it and build again.               |
| `Rust sources kept changing during failed builds …`                                                                                   | See [Local development](#local-development): a failing build writes into its own inputs.                                       |
| `RuntimeError: unreachable` in the logs, and a `500`                                                                                  | The handler panicked. [Panics](#panics) shows how to log the message.                                                          |
| `The WebAssembly instance this request was waiting in ended when another request panicked in it, …` :badge[Next release]{tone="next"} | Requests that waited long, while others panicked again and again. Fix the [panics](#panics) that the logs show before it.      |
| The URL answers `404`                                                                                                                 | No adapter with Rust support is in use, the file is in a private folder, or it is not named `route.rs`.                        |

## A complete example

The [palette example](https://github.com/arkorlab/upwind/tree/main/examples/next-rust) parses a hex color in Rust and returns five swatches as an SVG. It uses a `Cargo.toml` of its own (the one [above](#your-own-cargotoml)) for `Url` and `UrlSearchParams`, answers `400` for a missing or invalid color, and sets `X-Rust-Arch` from the compiled code. Its handler, condensed (the unit tests and the SVG's description left out):

```rust title="app/api/palette/route.rs"
use std::{fmt, str::FromStr};

use js_sys::Object;
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response, ResponseInit, Url};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rgb([u8; 3]);

#[derive(Debug, PartialEq, Eq)]
enum ColorError {
    Missing,
    WrongLength,
    InvalidDigit,
}

impl fmt::Display for ColorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Missing => "The color query parameter is required.",
            Self::WrongLength => "A color needs three or six hexadecimal digits.",
            Self::InvalidDigit => "Use hexadecimal digits 0-9, A-F or a-f.",
        })
    }
}

impl FromStr for Rgb {
    type Err = ColorError;

    fn from_str(input: &str) -> Result<Self, Self::Err> {
        fn nibble(byte: u8) -> Result<u8, ColorError> {
            match byte {
                b'0'..=b'9' => Ok(byte - b'0'),
                b'A'..=b'F' => Ok(byte - b'A' + 10),
                b'a'..=b'f' => Ok(byte - b'a' + 10),
                _ => Err(ColorError::InvalidDigit),
            }
        }

        let digits = input.strip_prefix('#').unwrap_or(input).as_bytes();
        match *digits {
            [r, g, b] => Ok(Self([nibble(r)? * 17, nibble(g)? * 17, nibble(b)? * 17])),
            [r1, r2, g1, g2, b1, b2] => {
                let channel = |hi, lo| Ok(nibble(hi)? * 16 + nibble(lo)?);
                Ok(Self([channel(r1, r2)?, channel(g1, g2)?, channel(b1, b2)?]))
            }
            _ => Err(ColorError::WrongLength),
        }
    }
}

impl fmt::Display for Rgb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let [r, g, b] = self.0;
        write!(f, "#{r:02X}{g:02X}{b:02X}")
    }
}

impl Rgb {
    fn blend(self, toward: u8, quarters: u16) -> Self {
        Self(self.0.map(|channel| {
            let total = u16::from(channel) * (4 - quarters) + u16::from(toward) * quarters;
            ((total + 2) / 4) as u8
        }))
    }

    fn palette(self) -> [Self; 5] {
        [self.blend(0, 2), self.blend(0, 1), self, self.blend(255, 1), self.blend(255, 2)]
    }
}

fn render_svg(base: Rgb) -> String {
    let swatches: String = base
        .palette()
        .into_iter()
        .enumerate()
        .map(|(index, color)| {
            let x = index * 150;
            let middle = x + 75;
            format!(
                "<rect x=\"{x}\" width=\"150\" height=\"212\" fill=\"{color}\"/>\n<text x=\"{middle}\" y=\"242\">{color}</text>\n"
            )
        })
        .collect();
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="750" height="260" viewBox="0 0 750 260" role="img">
<title>Palette for {base}</title>
<rect width="750" height="260" fill="white"/>
<g fill="#202020" font-family="monospace" font-size="24" text-anchor="middle">
{swatches}</g>
</svg>"##
    )
}

#[wasm_bindgen]
pub fn get(request: Request, _params: Object) -> Result<Response, JsValue> {
    let input = Url::new(&request.url())?.search_params().get("color");
    let color = input.as_deref().ok_or(ColorError::Missing).and_then(Rgb::from_str);
    let (status, content_type, cache, body) = match color {
        Ok(base) => (200, "image/svg+xml; charset=utf-8", "public, max-age=3600", render_svg(base)),
        Err(error) => (400, "text/plain; charset=utf-8", "no-store", error.to_string()),
    };
    let init = ResponseInit::new();
    init.set_status(status);
    let response = Response::new_with_opt_str_and_init(Some(&body), &init)?;
    let headers = response.headers();
    headers.set("Content-Type", content_type)?;
    headers.set("Cache-Control", cache)?;
    headers.set("X-Rust-Arch", std::env::consts::ARCH)?;
    Ok(response)
}
```

```console
$ curl --get --data-urlencode 'color=#f76a41' --dump-header - --output palette.svg http://localhost:3000/api/palette
HTTP/1.1 200 OK
content-type: image/svg+xml; charset=utf-8
cache-control: public, max-age=3600
x-rust-arch: wasm32
```

Ordinary `#[cfg(test)]` unit tests in `route.rs` run on the host with `cargo test --manifest-path app/api/palette/Cargo.toml`; they never reach the Wasm build, which compiles only the library.

## Related

::::cards
:::card{title="Go Route Handlers" href="/docs/develop/go"}
The same idea for Go: `route.go`, compiled for `js/wasm` and run in a Worker of its own.
:::

:::card{title="Runtimes" href="/docs/develop/runtimes"}
Where each kind of route runs: the Node.js runtime, the edge runtime, and WebAssembly.
:::

:::card{title="Large apps" href="/docs/develop/large-apps"}
How routes are spread across Functions, and the `functions.split` setting.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
What `.arkor/bundle.json` says about each entrypoint, `sourceLanguage` included.
:::
::::
