import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { upwind } from '../src/targets/upwind.ts';

test('a preview-only or unrelated Upwind build is never accepted as deployable', async () => {
  assert.deepEqual(
    upwind.build.map((step) => step.command),
    [['upwind', 'deploy', '--build-only']],
  );
  const app = await mkdtemp(path.join(os.tmpdir(), 'comparison-build-note-'));
  try {
    const out = path.join(app, '.arkor');
    await mkdir(out);
    const bundle = { deploymentId: 'correct', functions: {}, staticFiles: [], prerenders: [] };
    await writeFile(path.join(out, 'bundle.json'), JSON.stringify(bundle));
    await assert.rejects(upwind.artifacts(app), /upwind-deploy\.json/u);
    const note = path.join(out, 'upwind-deploy.json');
    await writeFile(note, JSON.stringify({ deploymentId: 'stale' }));
    await assert.rejects(upwind.artifacts(app), /same deployment/u);
    await writeFile(note, JSON.stringify({ deploymentId: 'correct' }));
    await upwind.artifacts(app);
  } finally {
    await rm(app, { recursive: true, force: true });
  }
});
