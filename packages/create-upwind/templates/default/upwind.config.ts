import type { UpwindConfig } from '@stayingupwind/adapter';
import { phinbel } from 'phinbel/upwind';

export default {
  plugins: [phinbel()],
} satisfies UpwindConfig;
