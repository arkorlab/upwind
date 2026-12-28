import { describe, expect, it } from 'vitest';

import { configFileOrder } from '../../adapter/src/project-config.ts';
import { UPWIND_CONFIG_FILES } from '../src/config-files.ts';

describe('the configuration files a command looks for', () => {
  it('are the ones the adapter reads, in the order it reads them', () => {
    expect([...UPWIND_CONFIG_FILES, 'vercel.json']).toStrictEqual(configFileOrder());
  });
});
