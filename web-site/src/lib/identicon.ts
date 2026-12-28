import { createHash } from 'node:crypto';

/** A square of the picture, and the border around the five by five of them. */
const CELL = 70;
const BORDER = 35;
const SIDE = 2 * BORDER + 5 * CELL;

/**
 * The picture GitHub gives an account that has set none, as an SVG: five by five squares, the same on
 * the left and on the right, in one colour. GitHub makes all of it from the account's number, so it can
 * be drawn here without asking, and is the one people know from there.
 *
 * It stands in for a picture that GitHub did not give when the site was built. The first letter of the
 * name would not do: an x beside somebody reads as a mark against them.
 */
export function identicon(id: number): string {
  const hash = createHash('md5').update(String(id)).digest();
  // Half a byte to a square, down the middle column first and then outwards.
  const squares: string[] = [];
  for (let index = 0; index < 15; index += 1) {
    const byte = hash[index >> 1] ?? 0;
    if ((index % 2 === 0 ? byte >> 4 : byte) % 2 === 0) {
      const out = Math.floor(index / 5);
      for (const column of new Set([2 - out, 2 + out])) {
        const x = BORDER + column * CELL;
        const y = BORDER + (index % 5) * CELL;
        squares.push(
          `M${String(x)} ${String(y)}h${String(CELL)}v${String(CELL)}h-${String(CELL)}z`,
        );
      }
    }
  }
  const hue = ((((hash[12] ?? 0) & 15) << 8) | (hash[13] ?? 0)) * (360 / 4095);
  const saturation = 65 - (hash[14] ?? 0) * (20 / 255);
  const lightness = 75 - (hash[15] ?? 0) * (20 / 255);
  // In whole numbers: `next/og` draws a colour with a fraction in it as black.
  const colour = `hsl(${String(Math.round(hue))} ${String(Math.round(saturation))}% ${String(Math.round(lightness))}%)`;
  const side = String(SIDE);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#f0f0f0" d="M0 0h${side}v${side}H0z"/><path fill="${colour}" d="${squares.join('')}"/></svg>`;
}
