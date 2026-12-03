import assert from 'node:assert/strict';

const TIMEOUT_MS = 15_000;
const OK = 200;

/** Both uploads exceed the handler's one-byte in-memory threshold. */
export async function verifyGoMultipart(url: URL): Promise<void> {
  await Promise.all(
    ['first', 'second'].map(async (payload) => {
      const form = new FormData();
      form.append('upload', new Blob([payload]), 'part.bin');
      const response = await fetch(new URL(payload, url), {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      assert.equal(response.status, OK);
      assert.equal(await response.text(), payload);
    }),
  );
}
