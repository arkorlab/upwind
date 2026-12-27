'use client';

import { useEffect } from 'react';

/**
 * Noto Sans JP, for the Japanese pages only.
 *
 * Its stylesheet lists some 120 slices of the font by the characters each holds, and the browser
 * downloads the ones a page uses. The list alone is 30 kB compressed, which no English page needs, so
 * it is loaded here rather than imported by the layout. Until it arrives the page is set in the
 * platform's Japanese face; both set a character in the same square, so little moves.
 */
export function JapaneseFont(): null {
  useEffect(() => {
    import('@fontsource-variable/noto-sans-jp').catch(() => {
      // The platform's own face stays.
    });
  }, []);
  return null;
}
