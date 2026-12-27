// Same small payload and documented Next.js decompression ceilings in both runtimes.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
const app = resolve(process.argv[2]);
const local = createRequire(resolve(app, 'node_modules/.pnpm/node_modules/local.cjs'));
const { Miniflare, convertV4MiniflareOptions } = local('miniflare');

function check() {
  const payload = deflateSync('{"store":{}}');
  return [125, 128, 129, 500].map((limitMiB) => {
    try {
      return {
        limitMiB,
        value: inflateSync(payload, { maxOutputLength: limitMiB * 1024 ** 2 }).toString(),
      };
    } catch (e) {
      return { limitMiB, name: e.name, code: e.code, error: e.message };
    }
  });
}

const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    workers: [
      {
        name: 'inflate',
        modules: true,
        compatibilityDate: '2026-12-17',
        compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
        script: `
    import { deflateSync, inflateSync } from 'node:zlib';
    ${check.toString()}
    export default {fetch() {return Response.json(check());}};
  `,
      },
    ],
  }),
);
try {
  const r = await mf.dispatchFetch('http://localhost/');
  console.log(
    JSON.stringify(
      {
        node: process.version,
        workerd: local('workerd/package.json').version,
        miniflare: local('miniflare/package.json').version,
        nodeResponses: check(),
        workerResponses: await r.json(),
      },
      null,
      2,
    ),
  );
} finally {
  await mf.dispose();
}
