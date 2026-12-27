<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Design

Read [`src/brand/README.md`](src/brand/README.md) before changing anything a reader sees: a page, a component, the README's banner, a release picture. It says what is decided, what to do and what not to, and how to check. Then run:

```bash
node scripts/brand/check.mjs          # the rules a machine can decide
node scripts/brand/render.mjs --check # the committed pictures are what the template draws
```

Both pass before a person looks, and neither replaces looking: open the page, wide and narrow, in both languages and both schemes.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
