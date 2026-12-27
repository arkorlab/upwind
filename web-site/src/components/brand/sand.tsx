'use client';

import { type ReactNode, useEffect, useRef } from 'react';

import { BESIDE_FIELD, CARD_FIELD, CREST_FIELD, HERO_FIELD } from '@/brand/upwind/boundary.ts';
import { pageStrips, type Piece } from '@/brand/upwind/pieces.ts';
import type { SandReply, SandRequest } from '@/brand/upwind/sand.worker.ts';
import { cx } from '@/components/docs/cx.ts';
import { THEME_CHANGED } from '@/components/docs/theme.ts';

/**
 * The page's sand, on canvases. `brand/upwind/pieces.ts` says what each one shows; this decides when.
 *
 * A canvas is painted when it comes near the window and emptied once it has left it, so a long page
 * holds the pixels of a screen or two. It is painted again when its size or the colour scheme
 * changes, and at no other time: nothing here animates. The grains are worked out in a worker, so a
 * slow phone goes on scrolling while they are. Without JavaScript the fields are there and end in a
 * clean edge.
 */

/** Past this the grain is finer than anybody sees, and the canvas many times the memory. */
const MAX_SCALE = 3;
/** The most pixels one canvas may hold; a larger one is drawn at a lower scale. */
const MAX_PIXELS = 6_000_000;

let worker: Worker | undefined;
let lastId = 0;
const waiting = new Map<number, (buffer: ArrayBuffer) => void>();

/** Asks for the pixels; the returned function says they are no longer wanted. */
function ask(request: Omit<SandRequest, 'id'>, answer: (buffer: ArrayBuffer) => void): () => void {
  if (worker === undefined) {
    worker = new Worker(new URL('../../brand/upwind/sand.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.addEventListener('message', ({ data }: MessageEvent<SandReply>) => {
      waiting.get(data.id)?.(data.buffer);
      waiting.delete(data.id);
    });
  }
  lastId += 1;
  const id = lastId;
  waiting.set(id, answer);
  worker.postMessage({ ...request, id } satisfies SandRequest);
  return () => {
    waiting.delete(id);
  };
}

const NOTHING = (): void => undefined;

function paintCanvas(canvas: HTMLCanvasElement, piece: Piece): () => void {
  const { clientWidth, clientHeight } = canvas;
  if (clientWidth === 0 || clientHeight === 0) {
    return NOTHING;
  }
  const scale = Math.min(
    MAX_SCALE,
    Math.max(1, devicePixelRatio),
    Math.max(1, Math.sqrt(MAX_PIXELS / (clientWidth * clientHeight))),
  );
  const width = Math.round(clientWidth * scale);
  const height = Math.round(clientHeight * scale);
  const style = getComputedStyle(canvas);
  const [red = 0, green = 0, blue = 0] = (style.color.match(/[\d.]+/gu) ?? []).map(Number);
  const amount = Number(style.getPropertyValue('--sand')) || 1;
  return ask({ piece, width, height, scale, amount, colour: [red, green, blue] }, (buffer) => {
    // Sized only now, so a canvas painted again keeps its old picture until the new one is here.
    canvas.width = width;
    canvas.height = height;
    canvas
      .getContext('2d')
      ?.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
  });
}

function Canvas({
  piece,
  className,
  style,
}: {
  readonly piece: Piece;
  readonly className?: string | undefined;
  readonly style?: React.CSSProperties;
}): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  // The piece's own words: the same piece, said again by another render, is not painted again.
  const said = JSON.stringify(piece);

  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) {
      return undefined;
    }
    const wanted = JSON.parse(said) as Piece;
    let near = false;
    let cancel = NOTHING;
    const draw = (): void => {
      if (near) {
        cancel();
        cancel = paintCanvas(canvas, wanted);
      }
    };
    const visibility = new IntersectionObserver(
      ([entry]) => {
        const now = entry?.isIntersecting === true;
        if (now === near) {
          return;
        }
        near = now;
        if (near) {
          draw();
        } else {
          cancel();
          canvas.width = 0;
        }
      },
      { rootMargin: '60% 0px' },
    );
    visibility.observe(canvas);
    let size = `${canvas.clientWidth}x${canvas.clientHeight}`;
    const resize = new ResizeObserver(() => {
      const next = `${canvas.clientWidth}x${canvas.clientHeight}`;
      if (next !== size) {
        size = next;
        draw();
      }
    });
    resize.observe(canvas);
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', draw);
    addEventListener(THEME_CHANGED, draw);
    return () => {
      cancel();
      visibility.disconnect();
      resize.disconnect();
      scheme.removeEventListener('change', draw);
      removeEventListener(THEME_CHANGED, draw);
    };
  }, [said]);

  return <canvas ref={ref} aria-hidden="true" className={className} style={style} />;
}

/** On plain dark paper the sand is light, and there is less of it, because light spreads. */
const LIGHT_IN_DARK = 'dark:text-fg dark:[--sand:0.62]';

/**
 * Wind ripples, thinning to nothing over the lower half. A picture whose sides are not the page's, nor
 * a panel's, has a `margin` too: the share of each side over which it thins out.
 */
export function Ripples({
  className,
  margin,
}: {
  readonly className?: string;
  readonly margin?: number;
}): ReactNode {
  return <Canvas piece={{ kind: 'ripples', margin }} className={cx('text-fg', className)} />;
}

/**
 * The sand off the landing page's field. Positioned in `--u`, a hundredth of the page's width.
 *
 * The first strip lies over the ripples and stays black in the dark scheme; the strips below it cross
 * plain dark paper, where black sand could not be seen, and are light.
 */
export function PageDust({
  turns,
  className,
}: {
  readonly turns: number;
  readonly className?: string | undefined;
}): ReactNode {
  return pageStrips(turns).map(({ left, top, width, height }, strip) => (
    <Canvas
      key={top}
      piece={{ kind: 'page', turns, strip }}
      className={cx('text-field', strip > 0 && LIGHT_IN_DARK, className)}
      style={{
        left: `calc(var(--u) * ${left})`,
        top: `calc(var(--u) * ${top})`,
        width: `calc(var(--u) * ${width})`,
        height: `calc(var(--u) * ${height})`,
      }}
    />
  ));
}

/**
 * The field above coming down into the one below, for fields that are stacked: every section on a
 * phone, and the foot of the page on any screen.
 *
 * `from` is the colour of the field above.
 */
export function Crest({
  from,
  seed,
  className,
}: {
  readonly from: 'field' | 'bg';
  readonly seed: number;
  readonly className?: string | undefined;
}): ReactNode {
  return (
    <div
      aria-hidden="true"
      className={cx('pointer-events-none relative aspect-100/36 w-full', className)}
    >
      <svg
        viewBox={`0 0 ${CREST_FIELD.width} ${CREST_FIELD.height}`}
        preserveAspectRatio="none"
        className={cx('absolute inset-0 size-full', from === 'field' ? 'fill-field' : 'fill-bg')}
      >
        <path d={CREST_FIELD.path} />
      </svg>
      <Canvas
        piece={{ kind: 'crest', seed }}
        className={cx(
          'absolute top-0 left-0 aspect-100/60 w-full',
          from === 'field' ? 'text-field' : 'text-bg',
          LIGHT_IN_DARK,
        )}
      />
    </div>
  );
}

/** The first screen's field on a phone, coming down beside its picture. It fills its box. */
export function HeroField({ className }: { readonly className?: string | undefined }): ReactNode {
  return (
    <div aria-hidden="true" className={cx('absolute inset-0', className)}>
      <svg
        viewBox={`0 0 ${HERO_FIELD.width} ${HERO_FIELD.height}`}
        preserveAspectRatio="none"
        className="absolute inset-0 size-full fill-field"
      >
        <path d={HERO_FIELD.path} />
      </svg>
      <Canvas piece={{ kind: 'hero' }} className="absolute inset-0 size-full text-field" />
    </div>
  );
}

/**
 * The field above going on down the left side, with the paper on its right. It fills its box, and a
 * pixel over and under it: between two fields of one colour a fraction of a pixel is a white line. The
 * sand is cut to the same box, or there would be such a line between it and its own field.
 */
export function BesideField({ className }: { readonly className?: string | undefined }): ReactNode {
  return (
    <div
      aria-hidden="true"
      className={cx('pointer-events-none absolute inset-x-0 -inset-y-px', className)}
    >
      <svg
        viewBox={`0 0 ${BESIDE_FIELD.width} ${BESIDE_FIELD.height}`}
        preserveAspectRatio="none"
        className="absolute inset-0 size-full fill-field"
      >
        <path d={BESIDE_FIELD.path} />
      </svg>
      <Canvas
        piece={{ kind: 'beside' }}
        className={cx('absolute inset-0 size-full text-field', LIGHT_IN_DARK)}
      />
    </div>
  );
}

/** A panel with ripples on its right and the field, breaking into sand, on its left. */
export function CardField({ className }: { readonly className?: string }): ReactNode {
  return (
    <span aria-hidden="true" className={cx('absolute inset-0 overflow-hidden bg-bg', className)}>
      <Ripples className="absolute inset-0 size-full" />
      <svg
        viewBox={`0 0 ${CARD_FIELD.width} ${CARD_FIELD.height}`}
        preserveAspectRatio="xMaxYMid slice"
        className="absolute inset-0 size-full fill-field"
      >
        <path d={CARD_FIELD.path} />
      </svg>
      <Canvas piece={{ kind: 'card' }} className="absolute inset-0 size-full text-field" />
    </span>
  );
}
