import { describe, expect, it, vi } from 'vitest';

import manifest from '../package.json' with { type: 'json' };
import { handleNodeWebSocket } from '../src/websocket.ts';

// A `ws` of another major version, which does not export the codecs the helper frames with.
vi.mock(import('ws'), () => ({}));

describe('handleNodeWebSocket with a ws it cannot use', () => {
  it('names the range of ws that the package declares', async () => {
    const upgrade = vi.fn<() => void>();

    await expect(
      handleNodeWebSocket(
        new Request('https://example.com/socket', {
          headers: {
            upgrade: 'websocket',
            'sec-websocket-version': '13',
            'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          },
        }),
        upgrade,
      ),
    ).rejects.toThrow(`requires ws ${manifest.peerDependencies.ws} with Receiver and Sender`);
    expect(upgrade).not.toHaveBeenCalled();
  });
});
