'use client';

import { type ReactNode, useLayoutEffect, useSyncExternalStore } from 'react';

import { applyChoice, storedChoice, THEME_CHANGED, THEME_SCRIPT } from './theme.ts';

function subscribeNever(): () => void {
  return () => undefined;
}

/**
 * The reader's stored scheme on `<html>` (`theme.ts`), in the `<head>` of every document.
 *
 * The first paint is the inline script's: it runs while the document is parsed, before the body is
 * painted. The rest is this component's. Moving to the other language mounts the root layout
 * afresh, and React resets the attributes of the `<html>` it mounts, class included: so every mount
 * puts the choice back before the browser paints, and tells the switches to read it again. A script
 * React creates in the browser never runs, so the script is rendered only into the document the
 * server sends, and dropped once it has hydrated.
 */
export function ThemeScript(): ReactNode {
  const serverDocument = useSyncExternalStore(
    subscribeNever,
    () => false,
    () => true,
  );
  useLayoutEffect(() => {
    applyChoice(storedChoice());
    dispatchEvent(new Event(THEME_CHANGED));
  }, []);
  // eslint-disable-next-line react/no-danger -- a fixed string of this module's, not content.
  return serverDocument ? <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /> : null;
}
