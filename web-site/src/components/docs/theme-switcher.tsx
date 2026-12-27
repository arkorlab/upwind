'use client';

import { type ReactNode, useSyncExternalStore } from 'react';

import { track } from '@/lib/analytics/client.ts';

import { Icon } from './icon.tsx';
import {
  applyChoice,
  asChoice,
  storeChoice,
  THEME_CHANGED,
  THEME_STORAGE_KEY,
  toggledChoice,
} from './theme.ts';

const SYSTEM_DARK = '(prefers-color-scheme: dark)';

function systemDark(): boolean {
  return matchMedia(SYSTEM_DARK).matches;
}

function pageDark(): boolean {
  const root = document.documentElement;
  return root.classList.contains('dark') || (!root.classList.contains('light') && systemDark());
}

function unknown(): null {
  return null;
}

/** The system's scheme, a change on this page, and a choice made in another tab. */
function subscribe(onChange: () => void): () => void {
  const media = matchMedia(SYSTEM_DARK);
  function onStorage(event: StorageEvent): void {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) {
      return;
    }
    // Which says `THEME_CHANGED`, and that is what `onChange` hears below.
    applyChoice(event.key === null ? null : asChoice(event.newValue));
  }
  media.addEventListener('change', onChange);
  addEventListener('storage', onStorage);
  addEventListener(THEME_CHANGED, onChange);
  return () => {
    media.removeEventListener('change', onChange);
    removeEventListener('storage', onStorage);
    removeEventListener(THEME_CHANGED, onChange);
  };
}

/**
 * One press shows the other scheme. A toggle button, pressed while the page is dark, which says
 * nothing about that until it has hydrated: only the browser knows the system's scheme.
 */
export function ThemeSwitcher({
  label,
  className,
}: {
  readonly label: string;
  readonly className: string;
}): ReactNode {
  const dark = useSyncExternalStore<boolean | null>(subscribe, pageDark, unknown);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={dark ?? undefined}
      onClick={() => {
        const wasDark = pageDark();
        const choice = toggledChoice(wasDark, systemDark());
        applyChoice(choice);
        storeChoice(choice);
        track('docs:theme_toggle_click', { theme_name: wasDark ? 'light' : 'dark' });
      }}
      className={className}
    >
      <Icon name="sun-moon" className="size-4.5" />
    </button>
  );
}
