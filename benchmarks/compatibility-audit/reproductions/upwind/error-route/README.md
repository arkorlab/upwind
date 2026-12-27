# `/_error` asked for directly

[Next.js documents](https://nextjs.org/docs/pages/building-your-application/routing/custom-error#caveats) that
`/_error` answers 404 when it is asked for directly. `next start` does. Upwind 0.9.0 answers 200, with a page
titled "200: An unexpected error has occurred".

```sh
cp -r . /tmp/error-route && cd /tmp/error-route && npm install

npm run build && npm start                               # the reference
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:4803/_error    # 404

git init -q && git add -A && git commit -qm app
npx upwind@0.9.0 migrate --apply && npm install && npm run build
npx upwind preview --port 4804
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:4804/_error    # 200
```

The deployment tests ask for this in `docs-route-selection.test.ts`, "keeps the reserved Pages error route
inaccessible". Upstream expects a deployment made with an adapter to fail it, by `@gate !(deploy && adapter)`,
so Jest passes the case where the body fails. The published comparison counted Upwind's 200 as a pass, and the
404 of OpenNext and of vinext as failures.
