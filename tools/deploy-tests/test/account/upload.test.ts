import { describe, expect, it } from 'vitest';

import { checkMetadata, rebuiltUpload } from '../../src/account/upload.ts';

const own = {
  script: (name: string) => name === 'dt-own',
  kv: (id: string) => id === 'kv-own',
  bucket: (name: string) => name === 'dt-own-cache',
};
const rules = { own, preview: false };
const base = { main_module: 'index.js', compatibility_date: '2026-12-01' };

async function bodyOf(form: FormData): Promise<{ body: Uint8Array<ArrayBuffer>; type: string }> {
  const response = new Response(form);
  return {
    body: new Uint8Array(await response.arrayBuffer()),
    type: response.headers.get('content-type') ?? '',
  };
}

function formOf(metadata: unknown): FormData {
  const form = new FormData();
  form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.set('index.js', new Blob(['export default {}'], { type: 'application/javascript+module' }));
  return form;
}

describe('what a Worker may be uploaded with', () => {
  it('takes the stores, the Workers and the values of an application', () => {
    const metadata = {
      ...base,
      bindings: [
        { type: 'plain_text', name: 'A', text: 'a' },
        { type: 'secret_text', name: 'B', text: 'b' },
        { type: 'assets', name: 'ASSETS' },
        { type: 'kv_namespace', name: 'KV', namespace_id: 'kv-own' },
        { type: 'r2_bucket', name: 'R2', bucket_name: 'dt-own-cache' },
        { type: 'service', name: 'SELF', service: 'dt-own' },
        { type: 'durable_object_namespace', name: 'DO', class_name: 'Queue' },
        { type: 'inherit', name: 'C' },
      ],
      migrations: { new_tag: 'v1', steps: [{ new_sqlite_classes: ['Queue'] }] },
      tail_consumers: [],
      logpush: false,
    };

    expect(checkMetadata(metadata, rules)).toStrictEqual(metadata);
  });

  it.each([
    ['Images, which reach every image kept', { type: 'images', name: 'IMAGES' }],
    ['a type nobody here has heard of', { type: 'account_admin', name: 'X' }],
    ['a namespace', { type: 'kv_namespace', name: 'KV', namespace_id: 'kv-other' }],
    ['a bucket', { type: 'r2_bucket', name: 'R2', bucket_name: 'backups' }],
    ['a Worker', { type: 'service', name: 'S', service: 'www' }],
    [
      'a Durable Object',
      { type: 'durable_object_namespace', name: 'D', class_name: 'C', script_name: 'www' },
    ],
    [
      'a bucket under another jurisdiction',
      { type: 'r2_bucket', name: 'R2', bucket_name: 'dt-own-cache', jurisdiction: 'eu' },
    ],
    ['nothing by name', { type: 'service', name: 'S' }],
  ])('refuses a binding of %s', (_, binding) => {
    expect(() => checkMetadata({ ...base, bindings: [binding] }, rules)).toThrow(/binding/u);
  });

  it.each([
    ['a field that is not known', 'observability', { observability: { enabled: true } }],
    ["logs sent where the account's go", 'logpush', { logpush: true }],
    ['a Worker that reads its logs', 'tail_consumers', { tail_consumers: [{ service: 'www' }] }],
    [
      'the Durable Objects of another Worker',
      'transferred_classes',
      { migrations: { steps: [{ transferred_classes: [{ from_script: 'www' }] }] } },
    ],
    ['assets with a field that is not known', 'from', { assets: { jwt: 'x', from: 'www' } }],
  ])('refuses %s', (_, field, more) => {
    expect(() => checkMetadata({ ...base, ...more }, rules)).toThrow(field);
  });

  it('gives a preview nothing of the Worker whose name it has', () => {
    const preview = { own, preview: true };
    const inherit = [{ type: 'inherit', name: 'SECRET' }];

    expect(() => checkMetadata({ ...base, bindings: inherit }, preview)).toThrow('inherit');

    // As wrangler sends every preview.
    const kept = { ...base, bindings: [], keep_bindings: ['plain_text', 'json', 'secret_text'] };

    expect(checkMetadata(kept, preview)).toStrictEqual({ ...base, bindings: [] });
    expect(checkMetadata(kept, rules)).toStrictEqual(kept);
  });
});

describe('an upload, written again', () => {
  it('sends the parts that were read, and the metadata that was checked', async () => {
    const { body, type } = await bodyOf(formOf({ ...base, bindings: [] }));
    const form = await rebuiltUpload(body, type, rules);

    expect([...form.keys()]).toStrictEqual(['metadata', 'index.js']);

    const metadata = form.get('metadata') as File;

    expect(JSON.parse(await metadata.text())).toStrictEqual({ ...base, bindings: [] });

    const code = form.get('index.js') as File;

    expect(code.type).toBe('application/javascript+module');
    await expect(code.text()).resolves.toBe('export default {}');
  });

  it('refuses two parts of one name, of which either may be read', async () => {
    const form = formOf(base);
    form.append('metadata', '{"bindings":[{"type":"images","name":"IMAGES"}]}');
    const { body, type } = await bodyOf(form);

    await expect(rebuiltUpload(body, type, rules)).rejects.toThrow('two parts');
  });

  it('refuses what is no upload', async () => {
    const { body, type } = await bodyOf(new FormData());

    await expect(rebuiltUpload(body, type, rules)).rejects.toThrow('no metadata');
    await expect(rebuiltUpload(body, 'application/json', rules)).rejects.toThrow('multipart');
  });

  it("keeps a preview off a zone's routes", async () => {
    const form = formOf(base);
    form.set('wrangler-session-config', '{"routes":["www.example.com/*"]}');
    const { body, type } = await bodyOf(form);

    await expect(rebuiltUpload(body, type, { own, preview: true })).rejects.toThrow('routes');
  });
});
