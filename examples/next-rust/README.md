# A color palette from a Rust Route Handler

[日本語](README.ja.md)

Enter a color such as `#f76a41`. A [Rust Route Handler](app/api/palette/route.rs) parses the HEX value into an `Rgb`, mixes two shades and two tints, and draws five labeled swatches as an SVG. The page displays that response and lets you download the same SVG. Its `X-Rust-Arch` header comes from the compiled Rust code.

The [English and Japanese pages](app) are prerendered. [Next.js Proxy](proxy.ts) checks your saved choice or browser language at the English home page. Generating a palette puts its color in the address, so you can share it or switch languages and keep it. The opening example is part of the page. The browser requests a Rust-generated image when you submit a color or open a link that includes one.

## Run locally

Use Node.js 24 or later, pnpm 12.18.0 and rustup. From the root of this upwind checkout, build the adapter and install the example:

```sh
rustup toolchain install 1.100.1 --profile minimal --target wasm32-unknown-unknown
rustup override set 1.100.1 --path examples/next-rust
cargo +1.100.1 install --locked --version 0.2.130 wasm-bindgen-cli
pnpm install --frozen-lockfile
pnpm --filter @stayingupwind/adapter build
cd examples/next-rust
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). To request the image directly:

```sh
curl --get --data-urlencode 'color=#f76a41' --dump-header - \
  --output palette.svg http://localhost:3000/api/palette
```

The endpoint accepts three or six hexadecimal digits, in either case, with or without a leading `#`. It returns HTTP 400 for a missing or invalid color. `X-Rust-Arch: wasm32` identifies the compilation architecture. Run `pnpm test` in the example to check parsing, palette generation and language routing. Run `pnpm build` and then `node tests/worker.mjs` to exercise the production bundle in local workerd.

## Deploy on Arkor

Import `arkorlab/upwind`, choose the Next.js preset and branch `main`, and set the root directory to `examples/next-rust`. The example has its own pnpm lockfile. Arkor supplies the Rust toolchain and adapter. [Git deployment guide](https://www.arkor.dev/docs/deployments/git)

If you'd like to support Rust Route Handlers on Workers, [star upwind on GitHub](https://github.com/arkorlab/upwind).
