# Upwind #741 | local lifecycle review package

Reference checkout: Upwind merge commit `a4631a7bd3d6bec67cebf32027b826fcdfb2cb93`. The merged [#743](https://github.com/arkorlab/upwind/pull/743) remains dry-run only. Nothing in this package changes the released CLI or any Cloudflare account.

## Verified scenarios

- **Ambiguous first create:** seven unit tests exercise the local retry protocol. Record an attempt before the first create. Re-read verified ownership after a lost response; don't send another create while the previous outcome is uncertain. Stop on unknown inventory, incompatible or unmanaged ownership, or unavailable lock/journal.
- **Actual Upwind transport behavior:** two synthetic-fetch tests call the merged HTTP client. The existing generic script uploader repeats a PUT after an injected post-commit response failure. The tested alternative disables automatic repeat for that specific write, so the trace is one PUT followed by a separate read. This is not evidence that Cloudflare readback has the same semantics as the fake response.
- **Retained SQLite state:** one local Miniflare/Workerd acceptance test keeps the same object ID and increments one project's count from 1 to 4 through app update, app rollback, app removal, and recreation. Another project's same key stays isolated. Removal in the fixture is a runtime configuration change, not the Upwind destroy command.

## Integration decisions before activation

1. **Provider write semantics:** the current generic `putScript` opts in to retries. Do not reuse it for lifecycle mutations without a separate nonrepeatable path and verified provider readback. The ambiguous write marker must survive process death and be keyed by canonical project and owner, not a release ID.
2. **Activation order:** reconcile against fresh inventory under the effective project lock before changing traffic. Also account for the existing same-release fast path. A release may only be resumed when its recorded owner requirements still hold. An unresolved attempt, lock loss, or unexpected owner must not trigger a second write or traffic switch.
3. **Teardown:** current Worker selection matches built-in workers and deployment Functions. Keep stable owners outside that deletion set, and do not store their only evidence in a bucket or mark that ordinary teardown can remove. Test the real destroy command with a fake account before claiming it retains ownership.
4. **Rollback:** validate the target app's compatibility with the current retained owner. Do not promise rollback of the owner across a class lifecycle change. Keep existing external owners untouched. Confirm with the maintainers whether to use declarative exports or tagged migrations and verify provider behavior in an approved disposable account before implementing live execution.

References: [design issue](https://github.com/arkorlab/upwind/issues/741), [Cloudflare lifecycle docs](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/), [Cloudflare rollback constraints](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).

## Run locally

From the repository root, install workspace dependencies using the pinned toolchain and run:

```sh
pnpm --filter upwind exec vitest run test/deploy/owned-object-review
node --test packages/upwind/test/deploy/owned-object-review/retained-owner.check.mjs
```

The retry prototype consumes already verified ownership data. It does not implement the lock, journal backend, provider metadata mapping, migration execution, release activation, or rollback commands. This review package contains no deployment commands and is not intended to be shipped as CLI code.
