'use client';

import { type ReactNode, useEffect, useRef } from 'react';

import { grainSize, paintPrint } from '@/brand/upwind/sand.ts';

/** Past this the grain is finer than anybody sees. */
const MAX_SCALE = 2;

const ease = (value: number): number => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/**
 * One of Hokusai's prints, as light sand on the field: where the print is light, grains fall. It
 * thins to nothing towards the text beside it, or above it where the two are stacked, so the field
 * the words stand on stays flat.
 *
 * `from` and `down` say which part of the print to keep when the box is not its shape, as shares of
 * what is left over. Painted once it is near the window, and again when its size changes; without
 * JavaScript the field is plain.
 */
export function PrintSand({
  src,
  from,
  down,
  className,
}: {
  readonly src: string;
  readonly from: number;
  readonly down: number;
  readonly className?: string;
}): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) {
      return undefined;
    }
    let tones: { data: Uint8ClampedArray; width: number; height: number } | undefined;
    let gone = false;
    const draw = (): void => {
      const { clientWidth, clientHeight } = canvas;
      if (tones === undefined || clientWidth === 0 || clientHeight === 0) {
        return;
      }
      const scale = Math.min(MAX_SCALE, Math.max(1, devicePixelRatio));
      const width = Math.round(clientWidth * scale);
      const height = Math.round(clientHeight * scale);
      // The print covers the box.
      const aspect = width / height;
      const tall = Math.min(tones.height, tones.width / aspect);
      const wide = tall * aspect;
      const left = (tones.width - wide) * from;
      const top = (tones.height - tall) * down;
      const source = tones;
      // Beside the text it thins towards it; under the text, towards the top.
      const stacked = clientWidth > innerWidth * 0.9;
      const [red = 0, green = 0, blue = 0] = (
        getComputedStyle(canvas).color.match(/[\d.]+/gu) ?? []
      ).map(Number);
      const buffer = new ArrayBuffer(width * height * 4);
      paintPrint(
        { data: new Uint32Array(buffer), width, height },
        {
          colour: [red, green, blue],
          grain: grainSize(scale),
          tone: (x, y) => {
            const column = Math.min(source.width - 1, Math.floor(left + (x / width) * wide));
            const row = Math.min(source.height - 1, Math.floor(top + (y / height) * tall));
            const light = (source.data[(row * source.width + column) * 4] ?? 0) / 255;
            const ink = Math.min(1, Math.max(0, (light - 0.04) * 1.12)) ** 1.7;
            // It thins out at its foot too: the footer below is the same field, with no line between.
            const foot = ease((height - y) / height / (stacked ? 0.3 : 0.22));
            return ink * foot * (stacked ? ease(y / height / 0.5) ** 2 : ease(x / width / 0.5));
          },
        },
      );
      canvas.width = width;
      canvas.height = height;
      canvas
        .getContext('2d')
        ?.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
    };
    const image = new Image();
    image.addEventListener('load', () => {
      if (gone) {
        return;
      }
      const sheet = document.createElement('canvas');
      sheet.width = image.naturalWidth;
      sheet.height = image.naturalHeight;
      const context = sheet.getContext('2d');
      if (context === null) {
        return;
      }
      // Grey, so one channel is the tone.
      context.filter = 'grayscale(1)';
      context.drawImage(image, 0, 0);
      tones = context.getImageData(0, 0, sheet.width, sheet.height);
      draw();
    });
    // Asked for only once the print is near the window: most visits never reach it.
    const near = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting === true) {
          near.disconnect();
          image.src = src;
        }
      },
      { rootMargin: '60% 0px' },
    );
    near.observe(canvas);
    let size = `${canvas.clientWidth}x${canvas.clientHeight}`;
    const resize = new ResizeObserver(() => {
      const next = `${canvas.clientWidth}x${canvas.clientHeight}`;
      if (next !== size) {
        size = next;
        draw();
      }
    });
    resize.observe(canvas);
    return () => {
      gone = true;
      near.disconnect();
      resize.disconnect();
    };
  }, [src, from, down]);

  return <canvas ref={ref} aria-hidden="true" className={className} />;
}
