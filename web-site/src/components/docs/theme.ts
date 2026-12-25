/**
 * The reader's colour scheme, the system's, unless they chose the other one with
 * the switch in the header. A choice is
 * `light` or `dark` on `<html>`, which the `dark` variant in `globals.css` goes by, and in local
 * storage, from which `THEME_SCRIPT` puts it back on `<html>` before the first paint of every page.
 *
 * No choice is the default, and it is also what a choice turns back into once it matches the
 * system's own scheme: a reader who never chose, or who switched back, follows the system when it
 * changes. Local storage rather than a cookie, because the server never needs the choice, and a
 * page that read a cookie would lose its static shell.
 */

export const THEME_STORAGE_KEY = 'theme';

export type ThemeChoice = 'light' | 'dark';

/**
 * Puts a stored choice back on `<html>`. It runs inline in `<head>`, before the body is painted, so
 * a page never shows the system's scheme first and then the reader's.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t==="light"||t==="dark")document.documentElement.classList.add(t)}catch(e){}`;

/** Sent on the page when the choice is applied, so that every switch and every canvas on it reads it again. */
export const THEME_CHANGED = 'upwind:theme-changed';

/** The choice the switch leaves: the other scheme, or none when that scheme is the system's own. */
export function toggledChoice(dark: boolean, systemDark: boolean): ThemeChoice | null {
  const next = !dark;
  if (next === systemDark) {
    return null;
  }
  return next ? 'dark' : 'light';
}

export function asChoice(value: string | null): ThemeChoice | null {
  return value === 'light' || value === 'dark' ? value : null;
}

export function storedChoice(): ThemeChoice | null {
  try {
    return asChoice(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeChoice(choice: ThemeChoice | null): void {
  try {
    if (choice === null) {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, choice);
    }
  } catch {
    // Nothing to keep it in: this page shows it, and the next one shows the system's scheme.
  }
}

/**
 * Puts a choice on the page and says so (`THEME_CHANGED`). The one way a choice is applied, so that
 * whatever reads the scheme from script hears of every change: the sand is drawn on a canvas in the
 * colours of the moment, and a choice that arrived from another tab was once applied without the
 * event, which left the grains in the old scheme's colour until the window was resized.
 */
export function applyChoice(choice: ThemeChoice | null): void {
  const root = document.documentElement;
  root.classList.remove('light', 'dark');
  if (choice !== null) {
    root.classList.add(choice);
  }
  dispatchEvent(new Event(THEME_CHANGED));
}
