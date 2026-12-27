/**
 * The mark: one sheet, bent into a U. A curve is carried along one vector, so the two long edges are
 * the same curve and the two ends are parallel.
 *
 * It is geometry rather than a file. The header, the favicon and the cards all draw this path, so
 * there is no second copy of it to fall out of step. The path crosses itself: fill it `evenodd`.
 */
export const MARK_PATH = 'M4 28C4 76 38 76 38 28L60 8C60 56 26 56 26 8Z';

export const MARK_VIEW_BOX = '0 0 64 64';
