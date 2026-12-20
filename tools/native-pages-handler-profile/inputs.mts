// Fixed public input pins. Regeneration requires independent source review; never derive these from candidate builds.
export const IMAGE = 'node@sha256:2dd9a4f758e173b65fee15388f7706af6fb01ef50cf7a2c0538711d67a6981ae';
export const IMAGE_ID = 'sha256:dc1f22974dab4be31a8b56d58cb1f8fc218e83de83ccd831d885b3d7ac1223fb';
/** The published `getHandler` source, `dist/server/route-modules/pages/pages-handler.js`, of 16.4.x. */
const NEXT_SOURCE = 'b20671fb66060f58b98fe7677adf844d10697a97b463eb2390eb00831500bda1';
/** The published `getHandler` source of 16.5.0 to 16.5.3. */
const NEXT_SOURCE_16_5 = 'ea9228213c0ac68034b880f2372f851a57c8cc3a59092a94237874178c40d945';
export const PACKAGE_MANAGER =
  'pnpm@12.15.0+sha512.b3951d6d6ff4a9f13dc7cf56cd28d2b8eb37dbcc9c68e52e1e1191873ea9f82a017287ab50baadc5ccc494f036c67c0e47eb13608c2fa36f47711b61ea128e61';
export const SWC_INTEGRITY =
  'sha512-QymWvfUwDEC5/lpJOsxX5VAbyoR2D13+2Jsjz4be7gT4LPqEgdpkeLIR/HFfCLgKzoMhpJbp6I/JnogyNZHcaA==';
export const FIXTURE_FILES = {
  'adapter.mjs': '2b8bb38444eb445e044a5d757a2ae3ba4db828b124a22bc73ed828c83bbc4321',
  'next.config.mjs': '0b6d88809a35b3cb0a2691051fdcc64b3bf25bc431d4eb6d23feba4e7659f192',
  'package.json': 'a4f57987141ef909711421b673e8f21cebc3821abc2a0ff0ccf05fb91bd941a6',
  'pages/blog/[slug].js': '65035beb49a70790076434c90fd9f8c12184e1da0fccf61e97346d8a544bf5c4',
  'pnpm-lock.yaml': '404a690b1c38fb8342c10604979b3e9c9eb48db09359c5a3647ed514630411b6',
  'pnpm-workspace.yaml': '88e934fe6ccbe96f25789faf958f3478625f934dd651b8968f3c33a4e1c88d31',
} as const;
export const SERVER_MINIFICATION_OFF_CONFIG =
  'd3c5b5fab607b9300eb21e847197612fd64b5137490e328f26c33ea44267fcb0';
/**
 * The releases a run may compile with, each with its `getHandler` source. 16.4.3 is the original
 * input; a later one replaces only the manifest and lock (`fixture-<version>/`). 16.4.4 to 16.4.6
 * publish 16.4.3's `NEXT_SOURCE`, and 16.5.0 its own, which 16.5.1 to 16.5.3 publish too.
 */
export const NEXT_RELEASES = {
  '16.4.3': { swc: SWC_INTEGRITY, source: NEXT_SOURCE, files: {} },
  '16.4.4': {
    swc: 'sha512-fg3Wr030Y3BDkCXi6HGsPz0BUPTGZJS8TZSrCO0tS3O/KBsCyx4eP6aeaizCpGmcUKhtb4l7JoMc88QO2qBl2g==',
    source: NEXT_SOURCE,
    files: {
      'package.json': '3d78dd3baf4b7bf415268c2a2176c562121c5661083a9e0e6bcec23b9f5f9730',
      'pnpm-lock.yaml': '7691c72d7d1718f8b657ef32d2cdea20f870ef69e80477df2ad9164ef558098e',
    },
  },
  '16.4.5': {
    swc: 'sha512-hPc+Fl+N22DAvqZHq559NmamXboOX5Lu8I5Wl0DezfrhTk1Zz21NQeYoZDmNI/NjTcrdsVxM72Fzn2lI+Q+vAw==',
    source: NEXT_SOURCE,
    files: {
      'package.json': '3485e0e85ad30f937713063acf2496810f118db1a9e1da735d0ec69e9d4f2539',
      'pnpm-lock.yaml': '6d86e8181c2edef7437aa1309a23df7428b013c19fc5a5d5677a6167fe7b9e5f',
    },
  },
  '16.4.6': {
    swc: 'sha512-oOpbNa8XOW1qCGd9VvzC4fbkkRxEls7/WI6tz+YHC0xRA7KpV1U7DrAnCPjzVyOk/karzWEepCOcTIDmwK8FwQ==',
    source: NEXT_SOURCE,
    files: {
      'package.json': 'f4beca927791e3e6f52fbd8a14fc678a5b90feec72838d806f63865969d87595',
      'pnpm-lock.yaml': '64c6b65e4ee830bf42238f0ee291353c59573d09c36543dfe9d11bd9a3ea5b4e',
    },
  },
  // 16.5.0 depends on more packages than 16.4.x, so its lock is pnpm's own resolution of its
  // manifest, every package entry of which is the reviewed public workspace lock's.
  '16.5.0': {
    swc: 'sha512-v7d+ytOVCwFs4cFUwkpl0naczJw1WeML23JUUPf5Db7Q0bqGAAh5bmdQJTDyYmCUMkH3x8YY9wVkJCQR35Wmww==',
    source: NEXT_SOURCE_16_5,
    files: {
      'package.json': '0517412e26d81af96d062625e4a4e18f8784b0e4a96ed78151f12ba546658eb4',
      'pnpm-lock.yaml': 'ef3a834811b156b98a43fc029acf8a9ecf7428367440b5702edb4d9b4e7fa9a1',
    },
  },
  // 16.5.1 depends on what 16.5.0 does, so its lock is 16.5.0's but for the release's own packages
  // and their integrities.
  '16.5.1': {
    swc: 'sha512-YmxdXdsqOhG78kaoU4XWi5nIurt3QMEr4W1lK/e3NSnDVkfN8V7HZezk61omXtB1D4nxrfVv9l39Zd2L+kkzXQ==',
    source: NEXT_SOURCE_16_5,
    files: {
      'package.json': 'f9d0fb599a8358372101f3774ef301854c0c961b1f4d6a51055ced35af0aeb16',
      'pnpm-lock.yaml': 'ef69114a8f4387659c00fb41ec38b88fb89bcfd35d76bb7777a20c9e979ab785',
    },
  },
  // 16.5.2 depends on what 16.5.1 does, so its lock is 16.5.1's in the same way.
  '16.5.2': {
    swc: 'sha512-vT0YsV7Q6Jlo5f3ChUAaYsAJQXQu5rxvIFktzmu9lxsnYKODGUT2PYW+LQrIn6MuDG6GF5JqeR71PainF0VmSg==',
    source: NEXT_SOURCE_16_5,
    files: {
      'package.json': 'fa2b642856bb6e7e51e08677e3cd627aa57e5372aab600fdb002ca9090bf48fd',
      'pnpm-lock.yaml': '8596264f1c66698a96b8e679fa81693cf1c5e4fb0f35fe226ff8e57dc144da25',
    },
  },
  // 16.5.3 depends on what 16.5.2 does, so its lock is 16.5.2's in the same way.
  '16.5.3': {
    swc: 'sha512-a4NaZ57dpkNJdm82l+tzHht5LzPuM5zlHQ1dQfBAP2WMNSREJc9DGI34QHCHuKb6i5CrrvtG0nyaeTTdZoMLMA==',
    source: NEXT_SOURCE_16_5,
    files: {
      'package.json': '2934f4bc89bd08684f41c7c86eb4825f01d131ad3b3949fe6f38cd95796198cd',
      'pnpm-lock.yaml': '8791d00d91318fce3a84dc53d43f7b9324a726f38ecd095fa1f9b4a0eab31431',
    },
  },
} as const;
