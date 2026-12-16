import type { Symptom } from './symptoms.ts';

const SUITE = 'test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts';
const RECORD = 'svg-rejection-by-the-image-optimizer';
const EXIF_SUITE =
  'test/e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts';

/**
 * The complete assertion and its first stack frame, never a location quoted in a code excerpt. The
 * frame names the matcher behind `Object.` where the case threw before it awaited anything.
 */
function imageFailureAt(
  assertion: string,
  matcher: string,
  position: string,
  suite = SUITE,
): Symptom {
  const prefix = `${assertion}\n`;
  return (message) => {
    if (!message.startsWith(prefix)) return false;
    const [frame] = message.slice(prefix.length).split('\n', 1);
    return (
      frame?.startsWith(`    at ${matcher} (`) === true &&
      frame.endsWith(`/${suite}:${position})`)
    );
  };
}

/** Vercel image CDN expectations, as each release reads them on the targets and lanes it names. */
const IMAGE_CDN = [
  {
    reading: 'vercel',
    record: RECORD,
    symptom: imageFailureAt(
      [
        'Error: expect(received).toContain(expected) // indexOf',
        '',
        'Expected substring: "INVALID_IMAGE_OPTIMIZE_REQUEST"',
        String.raw`Received string:    "\"url\" parameter is valid but image type is not allowed"`,
      ].join('\n'),
      'Object.toContain',
      '17:32',
    ),
    cases: {
      [SUITE]: [
        'avif-svg-signature-confusion rejects an ordinary SVG when dangerouslyAllowSVG is false',
      ],
    },
  },
  {
    reading: 'vercel',
    record: RECORD,
    symptom: imageFailureAt(
      [
        'Error: expect(received).toBe(expected) // Object.is equality',
        '',
        'Expected: 200',
        'Received: 400',
      ].join('\n'),
      'Object.toBe',
      '34:26',
    ),
    cases: {
      [SUITE]: ['avif-svg-signature-confusion rejects an SVG prefixed with <!--ftypavif-->'],
    },
  },
] as const;

/** Observed only at 16.4.5 on node under Node.js 24. */
export const IMAGE_CDN_16_4_5 = IMAGE_CDN.map((group) => {
  return {
    ...group,
    targets: ['node'] as const,
    nodes: ['24'] as const,
  };
});

const BOTH_LANES = ['24', '26'] as const;

/**
 * Observed at 16.5.1 on both targets under both Node.js versions, and at 16.5.0 under Node.js 24: the
 * suite is 16.4.5's byte for byte, and each case failed at the same assertion and position every time.
 */
export const IMAGE_CDN_16_5 = IMAGE_CDN.map((group) => ({ ...group, nodes: BOTH_LANES }));

/**
 * 16.5.2's suite of images whose EXIF leads back to itself: deployed, it expects of an AVIF what
 * Vercel's image CDN does, which is to pass one on as it is. Both targets answer the WebP the request
 * asks for, as `next start` does and as the case expects where it is not deployed.
 */
export const IMAGE_CDN_16_5_2 = [
  {
    reading: 'vercel',
    record: 'an-avif-passed-on-by-the-image-optimizer',
    targets: ['node'],
    nodes: ['24'],
    symptom: imageFailureAt(
      [
        'Error: expect(received).toBe(expected) // Object.is equality',
        '',
        'Expected: "image/avif"',
        'Received: "image/webp"',
      ].join('\n'),
      'toBe',
      '27:49',
      EXIF_SUITE,
    ),
    cases: {
      [EXIF_SUITE]: [
        'image-optimizer-sanitize-exif optimizes avif with cyclic EXIF and preserves orientation',
      ],
    },
  },
] as const;
