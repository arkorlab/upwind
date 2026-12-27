#!/bin/bash
# own-e2e.sh <output directory>
#
# OpenNext's own examples/e2e/cache-components at the released 1.21.2, with the packages from npm in
# place of the workspace's: does its page regenerate after `revalidateTag(tag, 'max')`?
#   1. its Playwright test, as it is, five times over
#   2. the same steps, looking at the document and at the browser separately
# Its `use-cache/fetch` page fetches opennext.js.org while building: behind a proxy, NODE_USE_ENV_PROXY=1.
set -e
out=$(realpath -m "$1")
here=$(dirname "$(realpath "$0")")
tools=$here/../../upwind/cache-components
mkdir -p "$out"
git clone --quiet --depth 1 --branch '@opennextjs/cloudflare@1.21.2' https://github.com/opennextjs/opennextjs-cloudflare "$out/upstream"
app=$out/app
cp -r "$out/upstream/examples/e2e/cache-components" "$app"
cd "$app"
NEXT=${NEXT:-16.5.3} WRANGLER=${WRANGLER:-4.176.1} node -e '
const fs = require("fs"), p = JSON.parse(fs.readFileSync("package.json"));
p.dependencies = { "@opennextjs/cloudflare": "1.21.2", next: process.env.NEXT, react: "19.3.1", "react-dom": "19.3.1" };
p.devDependencies = { "@playwright/test": "1.63.0", "@types/node": "20.17.6", "@types/react": "19.3.0", "@types/react-dom": "19.3.0", typescript: "5.9.3", wrangler: process.env.WRANGLER };
p.packageManager = "pnpm@12.18.0";
fs.writeFileSync("package.json", JSON.stringify(p, null, 2));
// Its tests import a configuration from outside this directory, which `next build` would type-check.
const t = fs.readFileSync("tsconfig.json", "utf8");
fs.writeFileSync("tsconfig.json", t.replace("\"exclude\": [", "\"exclude\": [\"e2e\", "));'
# The Playwright configuration sits in the app and `next build` type-checks it, so it is plain JavaScript.
cat > audit.config.mjs <<'P'
import { defineConfig, devices } from '@playwright/test';
export default defineConfig({ testDir: './e2e', testMatch: 'prerendered-revalidation.test.ts', workers: 1, retries: 0, repeatEach: 5, reporter: 'list', metadata: { isWorker: true }, use: { baseURL: process.env.BASE, ...devices['Desktop Chrome'] } });
P
cp "$here/document-or-browser.mjs" audit.mjs
cp "$here/../../../../build-comparison/overlays/opennext/cache-components/pnpm-workspace.yaml" .
pnpm install --no-frozen-lockfile > "$out/install.log" 2>&1
PATH=$app/node_modules/.bin:$PATH CI=1 WRANGLER_SEND_METRICS=false ${LOCK:+flock "$LOCK"} opennextjs-cloudflare build > "$out/build.log" 2>&1
"$tools/serve.sh" opennext "$app" localhost "$out/playwright.serve.log" -- env -u CI node_modules/.bin/playwright test -c audit.config.mjs -g 'max profile'
"$tools/serve.sh" opennext "$app" localhost "$out/document.serve.log" -- node audit.mjs own-e2e e2e 5
grep -c 'code had hung' "$out"/*.serve.log
