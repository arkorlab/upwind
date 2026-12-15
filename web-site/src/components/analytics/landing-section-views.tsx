'use client';

import { useEffect } from 'react';

import type { Locale } from '@/i18n/locales.ts';
import { track } from '@/lib/analytics/client.ts';
import { LANDING_SECTIONS, type LandingSection } from '@/lib/analytics/events.ts';

/**
 * `landing:section_view` for each section of the landing page the reader reaches, once each per
 * page view: the six of them in order are a funnel, and its steps are where readers stop reading.
 *
 * A section is reached when half of it is on screen, or — for one taller than half the window — when
 * it fills half the window. Sections are found by `data-track-section`, which the page puts on each.
 * Renders nothing.
 */
export function LandingSectionViews({ locale }: { readonly locale: Locale }): null {
  useEffect(() => {
    const seen = new Set<LandingSection>();
    const observer = new IntersectionObserver(
      (entries) => {
        const reached = entries
          .filter(
            (entry) =>
              entry.isIntersecting &&
              (entry.intersectionRatio >= 0.5 ||
                entry.intersectionRect.height >= (entry.rootBounds?.height ?? innerHeight) / 2),
          )
          .map((entry) => {
            const name = entry.target.getAttribute('data-track-section');
            return LANDING_SECTIONS.find((section) => section === name);
          })
          .filter((name): name is LandingSection => name !== undefined && !seen.has(name))
          // Two sections reached at once are captured in the order a reader meets them.
          .sort((a, b) => LANDING_SECTIONS.indexOf(a) - LANDING_SECTIONS.indexOf(b));
        for (const name of reached) {
          seen.add(name);
          track('landing:section_view', {
            section_name: name,
            section_index: LANDING_SECTIONS.indexOf(name) + 1,
            section_count: LANDING_SECTIONS.length,
          });
        }
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const element of document.querySelectorAll('[data-track-section]')) {
      observer.observe(element);
    }
    return () => {
      observer.disconnect();
    };
    // The page in the other language is another page view, though React may keep this instance.
  }, [locale]);
  return null;
}
