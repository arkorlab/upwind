'use client';

import { useEffect } from 'react';

import { track } from '@/lib/analytics/client.ts';

/**
 * `landing:faq_toggle`: which of the landing page's questions are opened, and closed again. The
 * questions are plain `<details>` that work without JavaScript, so this listens from outside them:
 * `toggle` does not bubble, and is caught on its way down. Only an id in `ids` is sent. Renders
 * nothing.
 */
export function FaqToggles({ ids }: { readonly ids: readonly string[] }): null {
  useEffect(() => {
    const onToggle = (event: Event): void => {
      const { target } = event;
      if (!(target instanceof HTMLDetailsElement) || !target.id.startsWith('faq-')) {
        return;
      }
      const id = target.id.slice('faq-'.length);
      if (ids.includes(id)) {
        track('landing:faq_toggle', { question_id: id, is_open: target.open });
      }
    };
    document.addEventListener('toggle', onToggle, { capture: true });
    return () => {
      document.removeEventListener('toggle', onToggle, { capture: true });
    };
  }, [ids]);
  return null;
}
