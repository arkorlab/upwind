import { describe, expect, it, vi } from 'vitest';

import { parseDeployRequest } from '../../src/deploy/args.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { buildStaticAssetsPlan } from '../../src/deploy/static-assets-plan.ts';
import { ownVersion } from '../../src/manifest.ts';
import * as output from '../../src/output.ts';
import { bundleOf, deployableFunction, projectDir } from './bundle.ts';
import { projectWith } from './project.ts';

vi.mock(import('../../src/deploy/static-assets-plan.ts'), async (original) => {
  return {
    ...(await original()),
    buildStaticAssetsPlan: vi.fn(),
  };
});

const tag = 'upwind-static-assets';
const ok = (result: unknown) => Response.json({ success: true, result });
const failure = (status: number, code: number) =>
  Response.json({ success: false, errors: [{ code, message: 'failed' }] }, { status });

async function deploy(settings: Response, activation = ok({}), dryRun = false) {
  const dir = projectWith({ dir: projectDir(), adapterVersion: await ownVersion() });
  const command = parseDeployRequest([dir, '--static-assets', ...(dryRun ? ['--dry-run'] : [])]);
  if (command.answer !== undefined) throw new Error('expected deploy');
  vi.mocked(buildStaticAssetsPlan).mockResolvedValueOnce({
    bundle: bundleOf(deployableFunction(dir)),
    bundleDir: dir,
    notFoundHtml: import.meta.filename,
    problems: [],
  });
  const methods: string[] = [];
  const fields = {};
  const json = vi.spyOn(output, 'setJson').mockImplementation((values) => {
    Object.assign(fields, values);
  });
  try {
    const code = await runDeploy(
      command.options,
      { apiToken: 'mock', accountId: 'test' },
      {
        fetch: (input, init) => {
          const request = new Request(input, init);
          methods.push(request.method);
          if (request.url.endsWith('/workers/subdomain'))
            return Promise.resolve(ok({ subdomain: 'test' }));
          if (request.url.endsWith('/script-settings')) return Promise.resolve(settings);
          if (request.url.endsWith('/assets-upload-session'))
            return Promise.resolve(ok({ jwt: 'done', buckets: [] }));
          if (request.method === 'PUT') return Promise.resolve(ok({}));
          return Promise.resolve(activation);
        },
      },
    );
    return { code, methods, fields };
  } finally {
    json.mockRestore();
  }
}

describe('static Worker ownership and publication', () => {
  it.each([
    ['no error code', Response.json({ success: false, errors: [] }, { status: 404 })],
    ['unknown 404', failure(404, 999)],
    ['denied', failure(403, 10_007)],
    ['other Worker', ok({ tags: ['other'] })],
    ['string tags', ok({ tags: tag })],
    ['malformed array', ok({ tags: [tag, null] })],
    ['empty tag', ok({ tags: [tag, ''] })],
    ['missing tags', ok({})],
  ] as const)('stops before writes for %s', async (_, settings) => {
    const result = await deploy(settings);

    expect(result.methods).toStrictEqual(['GET', 'GET']);
    expect(result).toMatchObject({
      code: 1,
      fields: { stage: 'refused-by-account', plan: { accountRead: true } },
    });
  });

  it('does not contact the account during dry-run', async () => {
    await expect(deploy(ok({}), ok({}), true)).resolves.toMatchObject({
      code: 0,
      methods: [],
      fields: { stage: 'dry-run' },
    });
  });

  it('creates a missing Worker and updates a tagged Worker', async () => {
    for (const settings of [failure(404, 10_007), ok({ tags: [tag] })]) {
      await expect(deploy(settings)).resolves.toMatchObject({
        code: 0,
        methods: ['GET', 'GET', 'POST', 'PUT', 'POST'],
      });
    }
  });

  it('reports a failed activation after publishing', async () => {
    const result = await deploy(ok({ tags: [tag] }), failure(403, 999));

    expect(result.fields).toMatchObject({
      stage: 'activation-failed',
      problems: [expect.stringContaining('my-shop-static')],
    });
  });
});
