import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** A published Next.js release whose native sources the SDK qualifies, by their exact bytes. */
export interface NativeNextRelease {
  readonly version:
    | '16.4.3'
    | '16.4.4'
    | '16.4.5'
    | '16.4.6'
    | '16.5.0'
    | '16.5.1'
    | '16.5.2'
    | '16.5.3';
  /** The published `package.json`, by its exact bytes. */
  readonly packageJsonSha256: string;
  /**
   * The reviewed sources that differ between the releases, as frozen `[path, sha256]` pairs: the
   * factory template and the twelve runtimes, then the sources 16.5.0 changed (`LATER_PATHS`). Every
   * other reviewed source is the same published bytes in each (`node-manifest-framework.ts`).
   */
  readonly sources: readonly (readonly [string, string])[];
  /** The reviewed sha256 of a release-dependent source, from a lookup no caller can change. */
  readonly source: (relative: string) => string | undefined;
}

const MAX_PACKAGE_BYTES = 65_536;
const APP_PAGE_RUNTIME = 'dist/build/templates/app-page-runtime.js';
const RUNTIME = 'dist/compiled/next-server/';

/** Each release's sources, in one order: the factory template, then the twelve runtimes. */
const PATHS = [
  APP_PAGE_RUNTIME,
  `${RUNTIME}app-page-experimental.runtime.prod.js`,
  `${RUNTIME}app-page-turbo-experimental.runtime.prod.js`,
  `${RUNTIME}app-page-turbo.runtime.prod.js`,
  `${RUNTIME}app-page.runtime.prod.js`,
  `${RUNTIME}pages-turbo.runtime.prod.js`,
  `${RUNTIME}pages.runtime.prod.js`,
  `${RUNTIME}pages-api-turbo.runtime.prod.js`,
  `${RUNTIME}pages-api.runtime.prod.js`,
  `${RUNTIME}app-route-experimental.runtime.prod.js`,
  `${RUNTIME}app-route-turbo-experimental.runtime.prod.js`,
  `${RUNTIME}app-route-turbo.runtime.prod.js`,
  `${RUNTIME}app-route.runtime.prod.js`,
] as const;
/**
 * Sources 16.4.3 to 16.4.6 publish alike and 16.5.0 anew, in one order: two route templates, the
 * manifest evaluator, the RouteKind enum, three route module sources and the Pages handler.
 */
const LATER_PATHS = [
  'dist/build/templates/app-route.js',
  'dist/build/templates/pages-api.js',
  'dist/server/load-manifest.external.js',
  'dist/server/route-kind.js',
  'dist/server/route-modules/app-page/module.js',
  'dist/server/route-modules/app-route/module.js',
  'dist/server/route-modules/route-module.js',
  'dist/server/route-modules/pages/pages-handler.js',
] as const;
/** The `LATER_PATHS` bytes every 16.4 release publishes. */
const SOURCES_16_4 = [
  '01ee442c7e37226e4721aff08f74f95808ac9c83a277c6c7878104bfe2efc985',
  'a1943f62ef5d5a7c0093c560600484bd3029c047bd72e83803e36171dc6d8ac0',
  '6e88909558245f1e1e95d97de869a9210f58995e4e19fdba62c25adf8e43d826',
  '4dc92760c2e4925613034896faa04c52daaf7a4420d7bcbd6de5214b55d84fea',
  '0d658c55994938d4ffe32bbddb4e6009513248e1659e90e248d33bf3a98e0eed',
  '9f9ae9defd45e773888c948e844d7a401ca79ff5c09f14211c4abd9b725e3b1b',
  '2f1de319c06e89b9adda0365a655e8fc6b23ec0fa424a0ea9d513b6d814a1865',
  'b20671fb66060f58b98fe7677adf844d10697a97b463eb2390eb00831500bda1',
] as const;

/** The `LATER_PATHS` bytes 16.5.0 to 16.5.3 publish. */
const SOURCES_16_5 = [
  '6d33d27a41c5984c2268e1f22d280415f25286529a8a3ee978b44ca759ae73e7',
  '2f7ebf3a38e316737a2858e6f975ce5509ca9c89314b5b3ad45c3ff6d0e0bda6',
  'a7071389606aca50db97afd855c3161581a7f88ede49c8a24c0cc0fd85c63437',
  '6afb117eae3a9f1ff859eb9cc1180936fc7644076e58d037758263cd0981a5b7',
  'fa2e00630daaf8a90edb9396b2a84ebb8d432f51fdb6ed7c791bda832601d9fe',
  '2fd926a8718e82fa3757fa04e8dd943ab3def8bdd682f7521460809f4ed2ca5f',
  '9abbc6fbbd7ca1071e3b1cf50b92ac5e385bc8616b7db10cd3f2feb971cf815c',
  'ea9228213c0ac68034b880f2372f851a57c8cc3a59092a94237874178c40d945',
] as const;

function defineRelease(
  version: NativeNextRelease['version'],
  packageJsonSha256: string,
  sources: readonly string[],
  later: readonly string[] = SOURCES_16_4,
): NativeNextRelease {
  if (sources.length !== PATHS.length || later.length !== LATER_PATHS.length)
    throw new TypeError(`Incomplete Next.js ${version} sources`);
  const hashes = [...sources, ...later];
  const pairs = Object.freeze(
    [...PATHS, ...LATER_PATHS].map((relative, index) =>
      Object.freeze([relative, hashes[index] ?? ''] as const),
    ),
  );
  const byPath: ReadonlyMap<string, string> = new Map(pairs);
  return Object.freeze({
    version,
    packageJsonSha256,
    sources: pairs,
    source: (relative: string) => byPath.get(relative),
  });
}

// Exact published next@16.4.3 to next@16.4.6 and next@16.5.0 to next@16.5.3 sources, from their
// integrity-verified registry packages. 16.4.5 publishes the Pages runtimes as 16.4.4 does, and
// 16.4.6 publishes the page template and the Pages runtimes as 16.4.5 does. 16.5.0 publishes every
// one of them anew. 16.5.1 publishes every one as 16.5.0 does but the four App Router page
// runtimes, whose only change is the version string each embeds twice. 16.5.2 publishes the page
// template and the `LATER_PATHS` as 16.5.1 does, and the twelve runtimes anew: the matcher of a
// rewrite's conditions in each gains a mode that tests every value of a repeated query key, which no
// runtime asks for, and the App Router page ones follow a Server Action's redirects one by one, to
// keep the forwarded headers on their own origin, and build a prefetch's URL on the page's origin.
// 16.5.3 publishes every one as 16.5.2 does but the four App Router page runtimes, whose only change
// is, again, the version string.
export const NATIVE_NEXT_RELEASES: readonly NativeNextRelease[] = Object.freeze([
  defineRelease('16.4.3', 'b67bad7944d603b27dd2d2719b57203fd3b3e5c147b2efa6dea5ceb135274caf', [
    '0a6a5c726f95e2df2600b2fd6d71e37fd72f936f8f4dc5b94fa38d40fcd62a6b',
    '2974a9e688b53a8b9bf61ea8535f1b70f4fb4154fc60c64a231d337f556d99c7',
    'd0d80c2b545d96bfdebb2a3d5100c368a18a0757db211eba55abf977e37ee23f',
    '914353e0cf478e617e8a3b408fa74d9f526e9c338c8bda817cc05f05bfcce7a5',
    '9f24cd66e38f57c3144cbc456fe0f52853836d6218f449f54abba8e8c17c3921',
    '6a6fb036d30a72fcd4cb10b4ffc13318f5b0df6a205fd3fa1ce97cda1717d9c1',
    '28f90af862ee5ae750fddea94d36a55cda89e4636993569d0e60c36f2813dc98',
    '9bda335900891fa996b194d830883cb833a869a86e59f33ec7c80cf018309424',
    '322a597b07fdc559b86562fd68f1c828b554deac36e1e84a10e6687daa01a00f',
    '356d9c9be870fac47a341221841c76341c37a17eb038d6151e22a0788f87a906',
    '4755bc19f3115dc66c2e818cf7cee5c0979a6821a5fec9513beb808cebe8a0bc',
    '4010a14b45b58154eaf01034845c5003de0f7c3945657e9d84290fe66ea3d41c',
    'ff6aea920fbe3a9a4cf4179b0bc80bf20127136754cd9225586edb77f96dc254',
  ]),
  defineRelease('16.4.4', '30706a767e4f0c93dd18f073d4856641c2f9d135cbb182ee232c553e4c7c323d', [
    '5c33bd724b1310148a0e128351c877b987ea91893cd77750d072322df90a4150',
    'f0927c6bd58e33907c7574979516f3fdf12e047412c334b9b88c0d7cc0f34b32',
    '999a2f4623c0e9f23ba925f9ed51d9a37bf860fa1bf7229112ceb75d8787d549',
    '244c3d5778a3009aa96bd87590acecf356cf6df71155cdb92b67057dfcbed299',
    'b0640fff1e7bfd7b6cb2452cd65f58020fb1b5e0fc4e70508ac2b8ef0fd2014f',
    'c942ce0e1225d5173eb2c42dd9958727ae30c6a0e522b0ca939a2f9576c30f39',
    '0adbf685547722a714dd900f2981897f841d424024202d91e6931a54e98110d7',
    '4fbed6b321caa34a790fd6ee671a3ba8135d97dc8f49181f34c3c648f6124b6b',
    '8d0dd3380764b15950850af06f229d666471e0c92cb31960d45c9be4e0d750c9',
    'b0f88dacfa8f35841e4cc80faf8cee94716da591e31a68e0159b3b61db4d4723',
    '071075f8dec3ceeee13700b11accd19f93503c5ede4e052a4a25324a220000ad',
    'f85e8b56387771d0e9833ef879a2f5f38fd19ba4a1bfc5e8e3d8c68f8d9f769d',
    '5487d86709ea8de206e57dad2dca618008b436b3c0027f821382d51daee72704',
  ]),
  defineRelease('16.4.5', '76f5b7ef447577c2855eee017ae8a47aeefc1e4c95e71387b66c2671283682c8', [
    '5311e1a3e0dc044295cc4632c0be3458f1f1297a53f248d0f2663d6b5bc941f6',
    '76179aed630a854d00ed4d05f175bda066ce9c642c5c491319408de27cf718de',
    '6fa78bc291d30ac4a3802e7903ebe0cb268c24254991d12573db25dd67cf4dd3',
    '542b04050b28cd50b9565df01a1691585eaf1c45ad0abc2c6b37ba679345e29a',
    '73d1cbb842583340ffde959a86d7932115b81b68e8d0a0e2759990fc108c0194',
    'c942ce0e1225d5173eb2c42dd9958727ae30c6a0e522b0ca939a2f9576c30f39',
    '0adbf685547722a714dd900f2981897f841d424024202d91e6931a54e98110d7',
    '4fbed6b321caa34a790fd6ee671a3ba8135d97dc8f49181f34c3c648f6124b6b',
    '8d0dd3380764b15950850af06f229d666471e0c92cb31960d45c9be4e0d750c9',
    'f4d120d0fab6cc90eb3c44c41d6da148ad68f8fd2070349bd92af23a16e5ab82',
    'd8abc03d750a5e3b0195c865053650208701be436dcad80a1d1399207c48fe26',
    '43baf645026672a56cb8478dbd82be7e45d8ccfc58c4352b272f2d9ce7ab0d42',
    '5fe11bc762f2857a42d1d271e9107e3ecf7b9218eba4f72e4140ece190e97569',
  ]),
  defineRelease('16.4.6', 'ed29e68845a44d4cd30518dd0df0554fcf6f6ada99b81f4e8798d26dc6964f82', [
    '5311e1a3e0dc044295cc4632c0be3458f1f1297a53f248d0f2663d6b5bc941f6',
    '8ae6443acb762e96ba3c2ae455bab58ed62c77f3e9411cb546c701d872c405f0',
    '40b5be17576272d876fbaec6507dc9b9324e6358907fa5b3132434a0c4e04ed8',
    '211571517b965cdce52d54c546dd33c95d14737e8f855e17a4a2bb8f4061a795',
    'f2b9bc71da6c8b3c5b12c0e87d4e41616bb97d640a94832b2fae1f9da4b42a34',
    'c942ce0e1225d5173eb2c42dd9958727ae30c6a0e522b0ca939a2f9576c30f39',
    '0adbf685547722a714dd900f2981897f841d424024202d91e6931a54e98110d7',
    '4fbed6b321caa34a790fd6ee671a3ba8135d97dc8f49181f34c3c648f6124b6b',
    '8d0dd3380764b15950850af06f229d666471e0c92cb31960d45c9be4e0d750c9',
    '40d34576720fd4a364eb6edac5ea3f82bc060282b389cf8711ba38621ab5044c',
    '09f59e2688eb979f852265eacb1b4203e1a71e095c4ce212387da9bbebd13d25',
    '4257dfbf9cc1ac8d7365fee2cb48af345173680d27cd3fff0df0986714bff836',
    '95d5e4846badadba5954f2a86745d657314014b16924415534df12617fb2e2d0',
  ]),
  defineRelease(
    '16.5.0',
    '15c2efd5c7392e450a23b3a4648d90a81acf5d27a989eb1232759d8b1719f9e5',
    [
      'c66a5ed99109b1613495f5cddd57610c31df2d33df20faddd61106ae987111fe',
      '4de6e4a027b51ba9d684747eb7ab65eb74225ac438cd3b22164b5e75377ccec4',
      '638b55e9b9e6f95a73ca35a4befcb688839d4f474a95f8f666fbdaf5f299caf0',
      '35506fd71bd34ee53a54592c23b92f5ce0a1c0d1c075c599ba0b96954d172451',
      '7247ecdd09666a79900197eccf0b740985ed016cd8bc667d80b564c6c39982b9',
      'e332e859f0632fe1784f5990127266abbb99842509ec1ad6c08501e772c934da',
      '6eed82c96a6b377e56f68bf3bc12bbf8f046a5096396a11e415d71cc1af0d3e6',
      '6f76795f1efd4bf7e066d3a1ec9385bec4195524069359e397635408bec2afd5',
      'e50cf329aaeca33b9b970ef4bedfb6c7879f189c6ccd161740a9870614e019a5',
      '6e0a21d75632b6c035711339a974f5f8ca6663b5de6becd7219ed9d5432c9795',
      '9613f12904a20b86489ea73b011b4b40985b2a6c90353f39108169ab596c122f',
      'bb28310e986afbb83eb95963d0959e6cfb37514839692b2d82e9d8f33015ac1c',
      'cb11b7ae8e9f874f631ab721f0011fb9d79f00705dc85bf2e97b3f8c56e77368',
    ],
    SOURCES_16_5,
  ),
  defineRelease(
    '16.5.1',
    'f1ffcd62e448a0394080a030dd1dd26af46a23be34ec16bc180be46d2ac2ba2f',
    [
      'c66a5ed99109b1613495f5cddd57610c31df2d33df20faddd61106ae987111fe',
      '756243392d4faf1196a4cddf26f6f4e2316a88684ce8ae1af241eb0a79674eef',
      '0fee49c1bcb63bcee5b88f49890843a244ce8bfe150ff24d09cd7bad404b78fe',
      '7049436ac3ef33c79881efa3a84e83cf205d052e27e044874b2702bc44c2bccb',
      '495102fc380cf1483abff1ce0a4fb1e3d9b7e793a890b4e5a316e97b34e886cf',
      'e332e859f0632fe1784f5990127266abbb99842509ec1ad6c08501e772c934da',
      '6eed82c96a6b377e56f68bf3bc12bbf8f046a5096396a11e415d71cc1af0d3e6',
      '6f76795f1efd4bf7e066d3a1ec9385bec4195524069359e397635408bec2afd5',
      'e50cf329aaeca33b9b970ef4bedfb6c7879f189c6ccd161740a9870614e019a5',
      '6e0a21d75632b6c035711339a974f5f8ca6663b5de6becd7219ed9d5432c9795',
      '9613f12904a20b86489ea73b011b4b40985b2a6c90353f39108169ab596c122f',
      'bb28310e986afbb83eb95963d0959e6cfb37514839692b2d82e9d8f33015ac1c',
      'cb11b7ae8e9f874f631ab721f0011fb9d79f00705dc85bf2e97b3f8c56e77368',
    ],
    SOURCES_16_5,
  ),
  defineRelease(
    '16.5.2',
    'eae8089b05dbfc794edfb1eae38fd5a354aa281e6473527a7e5e4960e9a934d0',
    [
      'c66a5ed99109b1613495f5cddd57610c31df2d33df20faddd61106ae987111fe',
      '0c1794da8ad20e4d8ed596882b58978336d8c5c5aeae351d2c95a25b8e7ff4a5',
      '17ddfd575f5858a6c7964f47364ed7b9de49ef1fc47fdbba25b4fcee6c7e82e9',
      '0f9d9342d537d9f0ec1ff7473e0762ae6978e3ddf399f2593996888166c5f8f3',
      '73352942a8c6ba8a5ed6264ccc7895fb6ee102150d307f0add42d3f4755677b1',
      '017ae17cf777346db79ced91696b07bcf077011cd45c42b782c2ebb4c834f7e5',
      '0696b382a374c6bbfdf9442bdd2ca53f5b62d4da69d424835d13eec96c572cb2',
      'a77354a38c3a13ddd3ae0dfbe6fc6d56650df05a1d749adf072e92243dad118d',
      '48eca067dd5b67658226ae3029f0028b920e4e7db2ac0cbfc4c0b224be813c82',
      'db4990b327d5a5a07d32f3f34200586a7a1b3282ff800c28510aa12a677f3111',
      '029d30982f966b3ae8055a3ae7ec58dab843aad548ae11c68e9703c0a89965db',
      '545f0161fde58c65022e6c6a6398ede8dc2ddb2b6ef755768a78d85c34c72675',
      'e5fcc026dc6d782c1751ddfc01271d48474ba64a99e9fa2b2fbec87e5025efd1',
    ],
    SOURCES_16_5,
  ),
  defineRelease(
    '16.5.3',
    'ab687f610bb4ab4f0be52987927e59d7c212b57ca04277e3b8388c328c59749f',
    [
      'c66a5ed99109b1613495f5cddd57610c31df2d33df20faddd61106ae987111fe',
      '9c5deacff86e0859b6941e926040e48dadcd6b966b2aff166bab78bc3aa741d3',
      'd9a681dd3e055ebfb28136bf2cc3ff29481e7379317aa6ecac9d64ebb9d1e5fa',
      '93f6c20a31ae4611a57d314994d5c42bc3b7a2f6e207c2a8f0436f54432913bd',
      'd79b88530148fd3dbaf7ec851c644c08848555d114e07203f63397a186e9ca8b',
      '017ae17cf777346db79ced91696b07bcf077011cd45c42b782c2ebb4c834f7e5',
      '0696b382a374c6bbfdf9442bdd2ca53f5b62d4da69d424835d13eec96c572cb2',
      'a77354a38c3a13ddd3ae0dfbe6fc6d56650df05a1d749adf072e92243dad118d',
      '48eca067dd5b67658226ae3029f0028b920e4e7db2ac0cbfc4c0b224be813c82',
      'db4990b327d5a5a07d32f3f34200586a7a1b3282ff800c28510aa12a677f3111',
      '029d30982f966b3ae8055a3ae7ec58dab843aad548ae11c68e9703c0a89965db',
      '545f0161fde58c65022e6c6a6398ede8dc2ddb2b6ef755768a78d85c34c72675',
      'e5fcc026dc6d782c1751ddfc01271d48474ba64a99e9fa2b2fbec87e5025efd1',
    ],
    SOURCES_16_5,
  ),
]);

/** The release a `package.json` is, by its exact bytes and the version it names. */
export function nativeNextReleaseOf(
  packageJsonSha256: string,
  version: unknown,
): NativeNextRelease | undefined {
  return NATIVE_NEXT_RELEASES.find(
    (candidate) =>
      candidate.packageJsonSha256 === packageJsonSha256 && candidate.version === version,
  );
}

/** Whether `sha256` is the published bytes of a release-dependent `relative` in some release. */
export function isReleaseSource(relative: string, sha256: string): boolean {
  return NATIVE_NEXT_RELEASES.some((candidate) => candidate.source(relative) === sha256);
}

/** Whether `sha256` is another release's bytes of `relative`, not those of `release`. */
export function isForeignReleaseSource(
  release: NativeNextRelease,
  relative: string,
  sha256: string,
): boolean {
  return release.source(relative) !== sha256 && isReleaseSource(relative, sha256);
}

/** Whether `relative` names a source whose reviewed bytes depend on the release. */
export function isReleasePath(relative: string): boolean {
  return ([...PATHS, ...LATER_PATHS] as readonly string[]).includes(relative);
}

const RELEASE_AT = new Map<string, { readonly key: string; readonly release: NativeNextRelease }>();

/**
 * The release of the `next` package at `root`, from its `package.json`, or undefined where that is
 * no supported release. Read once for each unchanged file; a build reads the same package often.
 */
export function nativeNextReleaseAt(root: string): NativeNextRelease | undefined {
  const file = path.join(root, 'package.json');
  let key: string;
  try {
    const info = statSync(file, { bigint: true });
    if (!info.isFile() || info.size > MAX_PACKAGE_BYTES) return undefined;
    key = `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}`;
  } catch {
    return undefined;
  }
  const known = RELEASE_AT.get(file);
  if (known?.key === key) return known.release;
  const bytes = readFileSync(file);
  let metadata: unknown;
  try {
    metadata = JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
  if (typeof metadata !== 'object' || metadata === null || !('name' in metadata)) return undefined;
  if (metadata.name !== 'next' || !('version' in metadata)) return undefined;
  const found = nativeNextReleaseOf(
    createHash('sha256').update(bytes).digest('hex'),
    metadata.version,
  );
  if (found !== undefined) RELEASE_AT.set(file, { key, release: found });
  return found;
}

/**
 * The reviewed sha256 of the release-dependent `relative` in the release of the `next` package at
 * `root`, or undefined where that is no supported release.
 */
export function nativeNextReleaseSourceAt(root: string, relative: string): string | undefined {
  return nativeNextReleaseAt(root)?.source(relative);
}
