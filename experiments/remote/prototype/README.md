# Upwind Remote prototype

Runs a project's own `next dev` on another machine and leaves everything else where it is: the source,
the editor, the coding agents, Git, and `http://localhost:3000`.

It is an experiment. No package ships it and no Upwind command uses it. What was measured with it is in
[REPORT.md](REPORT.md).

```
 developer's machine                                          remote machine
┌──────────────────────────────┐                            ┌───────────────────────────────┐
│ editor, agents, git          │                            │ ~/.upwind-remote/sessions/<id>│
│   └─ saves ─▶ SourceTree     │   one SSH connection       │   src/  ◀─ atomic renames     │
│               (watch, batch) ├───── file batches ────────▶│ agent ──┘      │ inotify      │
│ browser ─▶ localhost:3000 ───┼───── TCP streams ─────────▶│   └─▶ next dev ◀─┘ (loopback) │
│ terminal ◀───────────────────┼───── logs, state ──────────┤                               │
└──────────────────────────────┘                            └───────────────────────────────┘
```

- **The local tree is the only source.** Nothing here writes to it. The remote copy is compared with it
  on every connection and made the same.
- **One connection, already open.** A save, an HTTP request and the HMR socket share it. A request
  costs one round trip: opening its stream and its first bytes leave together.
- **A save is sent when it happens**, 2 ms after the last write, as a whole file. A burst such as a
  branch switch is held for up to 40 ms and sent as one batch. Files over 64 KiB are sent as their
  changed middle.
- **The agent outlives the connection.** After a network failure the same dev server is still there.
- **Not sent:** what git ignores, `node_modules`, `.next`, `.git`, links that leave the project, and
  anything that looks like a secret (`.env*`, `.npmrc`, keys), even when it is committed.
  `--include <path>` sends one of those, and `--env-file` gives variables to the dev server.
- **Not exposed:** the dev server listens on the remote loopback, and the tunnel on the local one.

## Use it

Node.js 24 and Git here; Linux with Node.js 24, the project's package manager, and an SSH server there.

```sh
npm ci
node src/cli.ts dev ~/code/my-app --host me@machine     # Ctrl-C leaves the remote session running
node src/cli.ts status ~/code/my-app --host me@machine
node src/cli.ts stop ~/code/my-app --host me@machine
```

Every Git worktree is a session of its own, with its own source, `.next` and dev server. Give each its
own `--port`. With Next.js's `experimental.turbopackSeedCacheFromWorktree` on, a new one starts from
the cache of another.

## Measure it on Google Cloud

From the machine whose experience is in question. It needs `gcloud`, signed in, and pnpm.

```sh
npm ci && npx playwright install chromium
node gcp/experiment.ts plan                    # what it would create and the most it can cost
node gcp/experiment.ts run --project <id>      # asks, creates, measures, deletes
node gcp/experiment.ts status --project <id>   # what is left, and what was spent
node gcp/experiment.ts down --project <id>     # deletes whatever is left
```

`run` times a local `next dev` first, then one machine after another in Tokyo, over a direct SSH
connection and through Identity-Aware Proxy, and with Mutagen if it is installed. It makes a network
of its own whose firewall lets in SSH and ping from your address only.

Three things delete a machine, each without the others: the end of the run, Compute Engine itself after
`--minutes`, and `down`. The most a machine can cost is set aside in `~/.upwind-remote/gcp-ledger.json`
before it is created, and nothing is created that could pass $17 of the $20 allowed. The ledger is this
script's own count at list prices. It is not Google's bill, and does not see what other tools create.

## Measure it on one Linux machine

`bench/lab.sh` makes two network namespaces with an emulated link between them. The kernel's own
emulator is not needed: [`netem/`](netem/main.go) delays, limits and drops the packets.

```sh
sudo bench/lab.sh up
sudo bench/lab-hmr.sh 20 100 0 0 --target prototype    # 20 ms round trip, 100 Mbit/s, no loss
sudo bench/matrix.sh                                   # everything in results/lab, over an hour
node bench/stages.ts results/lab/all-prototype-20.json # where the time went
```

| `--target`     | The dev server is                  | Files arrive by                      |
| -------------- | ---------------------------------- | ------------------------------------ |
| `local`        | on this side, without any of this  |                                      |
| `prototype`    | on the other side                  | the connection above                 |
| `mutagen`      | on the other side, behind `ssh -L` | Mutagen, one-way, with its defaults  |
| `remote-first` | on the other side, behind `ssh -L` | being written there: the lower bound |

Mutagen is the user's to install. Its official builds include SSPL code, so none is bundled here.

## Tests

```sh
npm run typecheck
npm test     # sessions against a stand-in for ssh, and the cloud scripts against one for gcloud
```
