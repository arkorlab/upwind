<!-- Draft reply for the maintainer to post on #774. Not posted. -->

Thanks for putting this in one place, and for keeping it a draft. We agree it should not merge as it is: its value is the questions it asks. Below are answers to those, two corrections to the package's own findings, and what we would like the next PRs to be.

We ran everything here against the fake transport, Miniflare and local SQLite files. Nothing touched an account, and normal deploy still refuses app-owned classes. What we say about Cloudflare's side comes from its documentation, its published API schema and the Wrangler this repository pins. None of that was checked against an account, and the list at the end is what a maintainer will check on a disposable one before execution is enabled.

## Two corrections first

**1. Lifecycle writes already have a non-repeatable path.** The README says `putScript` opts in to retries and should not be reused. That is true of the bare client, which is what `transport.test.ts` builds. It is not true of any command: deploy, rollback and destroy all run inside `withProjectLock`, whose guarded client sends every write once, whatever the caller asked for. After a write with an unknown outcome it refuses every later write and keeps the lock. `project-lock-uncertain.test.ts` covers this, and we added a case for `putScript` and an owner's name: one PUT under the lock, five outside it.

So the missing piece is what the next run does after that quarantine. It is not the transport.

**2. The Workerd check does not persist anything, and cannot show a delete.** Miniflare 5 no longer reads `durableObjectsPersist`. It is `resourcePersistencePath` now. With the option as written, the temporary directory stays empty, and the count restarts at 1 in a new `Miniflare` instance. The state survives `setOptions` only because it is the same process. With the right option the files are there (`do/<worker>-<class>/<id>.sqlite`), and the count survives an app update, an app rollback, the app's removal and a restart.

The second half matters more. Locally an object's storage is keyed by the Worker's name and the class's name. Take the owner out of the configuration, put it back under the same name, and the objects are still there. On an account, deleting a Worker deletes the namespaces it implements, and a Worker made again under that name gets a new, empty namespace with a new id. A local run cannot show that case. A fake with namespace ids can.

Smaller points:

- `retained-owner.check.mjs` runs under `node --test`, which CI does not run. Please make it a Vitest file.
- The `ssh-keygen` change to `knip.config.ts` is on `main` already (#777). Please drop it.
- The fixture's "removal" removes the app. The owner is never removed.

## Owner identity

`reconcile.ts` takes `Inventory.present.owner` as given, so the question it asks us is what makes that field true. Our answer:

An owner is the project's when **the project's owner mark records it and the namespace id that record names is the namespace on the account**. While the record has no id yet, it is the project's when the Worker carries **the claim the record holds**. The claim is a random value, written to the mark before the Worker is made, and put on the Worker as a tag by the request that creates it.

A name alone is not enough, and neither is a tag alone. We modelled both and ran them:

- With the name alone, a Worker somebody else made under the owner's name is uploaded to.
- With the name alone, or with a record that holds no namespace id, an owner deleted and made again under the same name is served as if nothing had been stored. The deploy succeeds and says nothing.
- Tags can be copied. An owner made again with the first one's tags is still refused, because its namespace id is not the one recorded.

Anything else under the owner's name is refused, with nothing written to it. That includes a Worker that carries tags reading as this project's when the mark records nothing. No adoption in the first implementation.

One thing we would like checked on an account, and are not asking you for: the upload schema lets a Function bind a namespace by `namespace_id` instead of class and script name. In the model, a Function bound by class silently reaches the new empty namespace after a same-name recreate. One bound by id reaches nothing, and the request fails. If Cloudflare takes that binding, it is the stronger one.

## What survives an ordinary teardown

Two things: the owner Worker, which is the namespace and the data, and `upwind/owner.json` in `<project>-artifacts` with the owner records in it. This is what `settleBucket` already does when it leaves `deploy.storage` behind.

Today's destroy gets half of it right. It never touches a Worker of an owner's name, because the name is no Function's. But it deletes the mark and the bucket, and `readAccount` does not count the owner or report anything. After a destroy and a deploy, the project would meet its own owner with no record of it and refuse it. We pinned that as a test, to be inverted by the PR that fixes it.

On where the evidence lives, the README says not to keep it in a bucket or mark that teardown can remove. We would turn that around: keep it in the mark, and make teardown keep the mark whenever it records an owner. The other places are worse:

- A separate object in the bucket is purged with everything but the mark.
- An entry inside the v1 mark's `made` is forgotten by today's destroy, which then deletes the bucket. We ran it.
- Tags on the Worker go with the Worker, and can be copied.

`destroy --include-storage` should not start deleting owners. It is an existing flag, and a job that cleans up previews with it would start deleting state after an upgrade. Deleting an owner is a later PR, by name, and without `force`, so that Cloudflare refuses it while a Function still binds the class.

## The first lifecycle format

**A tagged migration, one fixed tag**: `new_tag: "upwind-do-v1"`, one step, `new_sqlite_classes: ["UpwindDurableObject"]`, sent only while the Worker has no migration tag. No migration on any later upload.

Reasons, in order of weight:

1. Cloudflare documents the move from `migrations` to `exports` as possible without moving data, and the move back as impossible. Starting on the tagged side keeps both open.
2. `<project>-cache` already does exactly this for `CacheScope`. The reader, the types and the fake are there.
3. Under the lifecycle above, the two formats came out the same in the model: every single failed write of a first deploy recovered, with no violation. A duplicate of the provisioning upload arriving late is refused by the tag precondition with one, and is a no-op with the other.
4. What `exports` is better at is delete, rename and transfer. The first implementation does none of them. When adopting an existing namespace is designed, `expecting-transfer` is the reason to move.

## Keeping data across redeploys

- After the class is created, no upload carries a lifecycle change. The owner is uploaded again only when its class code's digest changed.
- Every deploy and every rollback reads the namespace under the owner's name and holds it to the recorded id before it uploads anything bound to it. A missing Worker or namespace is `lost`. A different id is `replaced`. Both stop the run. Neither makes a new, empty owner.
- A build that no longer declares a recorded binding is refused, as the dry run already says. Nothing is deleted.
- Rollback writes nothing to the owner. The older Function meets the newer class code and the same objects.

That last point has a consequence we should say out loud. The owner has to exist before the Functions that bind it, so its new class code is live before activation. A failed check does not undo it, and neither does a rollback. The contract is that class code has to keep answering every deployment still kept. A failed activation should report that the owner's code was updated.

## Recovery

Per binding: write the record with the claim, create the Worker with a create-only request carrying the claim, upload the code with the migration, read the namespace back, record its id. Each write is sent once, under the lock. A run that stops anywhere is finished by the next one, which reads the mark and the account and continues:

| Mark record | On the account                      | Next run                                 |
| ----------- | ----------------------------------- | ---------------------------------------- |
| none        | nothing                             | make the owner                           |
| none        | a Worker or namespace               | refuse: `foreign`                        |
| no id yet   | nothing                             | create again, with the recorded claim    |
| no id yet   | Worker with the claim, no namespace | upload with the migration, record the id |
| no id yet   | Worker with the claim, namespace    | record the id                            |
| no id yet   | Worker without the claim            | refuse: `foreign`                        |
| id          | the same namespace                  | nothing; upload code if it changed       |
| id          | Worker or namespace gone            | refuse: `lost`                           |
| id          | another namespace id                | refuse: `replaced`                       |

This is where we differ from `reconcile.ts`. Its "absent after a recorded attempt" holds forever, and nothing says how a person gets out of it. Creating again is safe here because the create request never replaces, and the claim is the recorded one. If the first request lands late it gets a 409. If it landed first, the Worker carries the claim, and the run continues.

We ran every write of five scenarios failing four ways, and then the same again in the following run. The four ways are: never sent, answer lost, process ended before sending, process ended after. The scenarios are a first deploy, a deploy of new class code over stored objects, a destroy and the deploy after it, a rollback, and a deletion followed by a redeploy. That is 6,304 cases. All recovered within three runs. None doubled a namespace, deleted one, or wrote to a Worker that was not the project's.

Two things stay a person's to resolve, and both lose nothing:

- `foreign`, `lost` and `replaced` need somebody to say whose the Worker is, or that the data is gone. The refusal has to say what was found and what to do.
- The mark is last-writer-wins. A mark write that was given up on and lands after a later run finished, or two runs let in by a lock deleted too early, can leave a mark that no longer names the Worker on the account. In the model that happened in 2 of 30 late arrivals and 24 of 248 write orders. Every one ended with the owner intact and later runs refusing it. A conditional write through the agent would close it. It does not need to be in the first implementation.

## The mark

```jsonc
{
  "v": 2, // only once an owner is recorded; a project with none stays at 1
  "project": "shop",
  "made": {},
  "pending": [],
  "durableObjects": {
    "COUNTERS": {
      "worker": "shop-do-238042785d4403dd6c9992c9",
      "claim": "…", // written before the Worker is made
      "namespaceId": "…", // absent until it has been read back
    },
  },
}
```

The version matters. A released CLI reads a mark that is not `v: 1` as no mark, and refuses deploy, rollback and destroy without changing anything. We ran all three. That is the behaviour we want from a version that knows nothing of owners.

## What we would like next

Two PRs.

**A. Every command understands an owner and a v2 mark. Deploy still makes none.**

- The mark reads v1 and v2, and writes v1 while it records no owner.
- `readAccount` counts owner Workers, and reports one that has no bucket.
- `destroy` keeps recorded owners, the mark and the bucket, and lists them. `--include-storage` does not delete them.
- `rollback` holds each binding of its target to the record, and writes nothing to an owner.
- `fake-cloudflare.ts` gains namespaces with ids that go when their Worker does, Worker ids and tags, and the create-only 409.
- The dry run shows `made`, `pending`, `foreign`, `lost` or `replaced` per binding when it can read the account, with no non-GET request.

**B. Making the owner, with normal deploy still fail-closed until a maintainer has run the account checks.**

- One test per row of the table above. The refusals end with no write to the owner.
- The record before the Worker, a create-only request, the id recorded only after it is read back.
- All of it inside `withProjectLock`.
- The single-fault matrix for each write: the next run converges, one namespace, data intact.
- No migration on any upload after the first, and a refusal for any migration tag but ours.
- Refusal messages that name what was found and the next step.

`packages/upwind/test/deploy/owned-object-lifecycle/` on `claude/focused-sagan-l5pytk` is the model those numbers came from, with a fake account that has namespace ids, lost answers, ended processes, late writes and reordered runs. It is not CLI code. Take from it what helps, the provider especially.

Out of scope for both: adopting, deleting, renaming or transferring a namespace, classes with a Container, and `exports`.

What a maintainer checks on a disposable account before B is enabled:

- Namespace ids in the listing, and a new id after a delete and recreate.
- A delete without `force` refused while the class is bound.
- Tags on the create request, the 409 on a duplicate, and tags surviving an upload.
- The answers to a repeated `new_sqlite_classes` and to a mismatched `old_tag`.
- An upload bound to a class with no namespace.
- Optionally, a binding by `namespace_id`.

For this PR: leave it as a draft, or close it once this is settled. The reconcile prototype's shape is right: record first, read back, stop rather than repeat. The next PR can keep it once identity is a namespace id and a claim, and "absent" has a way forward.
