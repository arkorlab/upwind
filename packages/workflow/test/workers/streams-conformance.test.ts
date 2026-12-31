import { streamsConformance } from '@workflow/world/test-support/streams-conformance.js';
import { describe, expect, it } from 'vitest';

import { createWorldOver } from '../../src/client/world.ts';
import { connect, createRun, deployed, nextRunId, world } from './helpers.ts';

// eslint-disable-next-line vitest/require-hook -- the SDK's own suite, which defines its tests as it is called.
streamsConformance({
  name: 'the World of a self-hosted project',
  streams: () => world.streams,
  secondStreams: () => createWorldOver(connect).streams,
  // eslint-disable-next-line unicorn/no-keyword-prefix -- the suite's option.
  newRunId: async () => createRun(await deployed()),
});

describe('what the SDK’s suite leaves to a World', () => {
  it('is whether a stream has a reader before its run is there: here it has none', async () => {
    await expect(world.streams.get(nextRunId(), 'out')).rejects.toMatchObject({
      name: 'WorkflowRunNotFoundError',
    });
  });
});
