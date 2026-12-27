'use client';

import { useEffect } from 'react';

import type { Locale } from '@/i18n/locales.ts';
import { track } from '@/lib/analytics/client.ts';
import { LANDING_SECTIONS } from '@/lib/analytics/events.ts';

/** The share of a section on screen that counts as having reached it. */
const HALF = 0.5;

/** How far in from the top and the bottom of the window the middle band starts: 2% of it is left. */
const BAND_INSET = 0.49;

/**
 * `landing:section_view_v2` for each section of the landing page the reader reaches, once each per
 * page view: all of them in order are a funnel, and its steps are where readers stop reading.
 *
 * A section is reached when it crosses the middle of the window, or when half of it is on screen.
 * The first holds for a section of any height, however tall: it does not depend on how much of the
 * section fits, which for one taller than the window may never be a given share of it. The second
 * holds for the last, short sections, whose top a reader at the end of the page may never scroll as
 * high as the middle.
 *
 * Reaching a section reaches every section above it too, in order: a reader who jumped to the end
 * has passed them. So the events always arrive top to bottom, and the funnel counts how far down
 * readers got rather than which sections an observer happened to see. Sections are found by
 * `data-track-section`, which the page puts on each. Renders nothing.
 */
export function LandingSectionViews({ locale }: { readonly locale: Locale }): null {
  useEffect(() => {
    let reached = 0;
    function reach(target: Element): void {
      const name = target.getAttribute('data-track-section');
      const depth = LANDING_SECTIONS.findIndex((section) => section === name) + 1;
      const from = reached;
      if (depth <= from) {
        return;
      }
      reached = depth;
      for (const [offset, section] of LANDING_SECTIONS.slice(from, depth).entries()) {
        track('landing:section_view_v2', {
          section_name: section,
          section_index: from + offset + 1,
          section_count: LANDING_SECTIONS.length,
        });
      }
    }
    /** The entries for which `holds` is true reach their sections. */
    function reachWhere(
      holds: (entry: IntersectionObserverEntry) => boolean,
    ): IntersectionObserverCallback {
      return (entries) => {
        for (const entry of entries) {
          if (holds(entry)) {
            reach(entry.target);
          }
        }
      };
    }
    const sections = [...document.querySelectorAll('[data-track-section]')];
    function observing(observer: IntersectionObserver): IntersectionObserver {
      for (const element of sections) {
        observer.observe(element);
      }
      return observer;
    }
    // A band across the middle of the window: a section is in it once it crosses the middle. Its
    // margins are pixels, from the window's height: a percentage in `rootMargin` is a share of the
    // root's width, top and bottom too, as the specification has it, though Chromium takes it of
    // the height. So the band is drawn again whenever the window's height changes.
    function middleBand(): IntersectionObserver {
      const inset = Math.floor(innerHeight * BAND_INSET);
      return observing(
        new IntersectionObserver(
          reachWhere((entry) => entry.isIntersecting),
          { rootMargin: `-${inset}px 0px -${inset}px 0px` },
        ),
      );
    }
    let band = middleBand();
    let height = innerHeight;
    function onResize(): void {
      if (innerHeight !== height) {
        height = innerHeight;
        band.disconnect();
        band = middleBand();
      }
    }
    addEventListener('resize', onResize);
    // Half on screen, read from the ratio itself. `isIntersecting` says only that some of the
    // section is on screen, and an observer reports every section once as it starts, whatever its
    // thresholds: a sliver at the bottom of the window would be read as reached.
    const half = observing(
      new IntersectionObserver(
        reachWhere((entry) => entry.intersectionRatio >= HALF),
        { threshold: HALF },
      ),
    );
    return () => {
      removeEventListener('resize', onResize);
      band.disconnect();
      half.disconnect();
    };
    // The page in the other language is another page view, though React may keep this instance.
  }, [locale]);
  return null;
}
