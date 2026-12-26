import type { ReactNode } from 'react';

import { NotFoundView } from '@/components/analytics/not-found-view.tsx';
import { en } from '@/content/en.ts';
import { ja } from '@/content/ja.ts';
import { explicitLocalePath } from '@/lib/routes.ts';

/**
 * The 404, in both languages at once.
 *
 * A page that does not exist is the one page whose reader's language is genuinely unknown: there is
 * no locale in a URL that matched no route, and the global 404 is rendered outside the `[locale]`
 * layout entirely. Rather than guess, it says the same short thing twice and offers each language's
 * front page — which is also what makes one component serve both 404s.
 *
 * Each link asks for its own language by name (`explicitLocalePath`), because a link to `/` would be
 * negotiated and could answer in the other one — an English link that lands on Japanese is the
 * failure this card exists to avoid.
 *
 * Plain anchors, not `next/link`: the router prefetches the links it can see, and `/en` is a
 * redirect that writes down the language a visitor asked for. A link that recorded a choice by being
 * scrolled past would be a worse bug than the one above. The proxy refuses to write on a prefetch
 * either way; this is the same answer said twice, and a language change is a whole new document
 * regardless — `<html lang>` and every word inside it.
 */
/** The ways back to what a reader was doing: the front page, then where most broken links were going. */
const LINKS = [
  { key: 'home', path: '' },
  { key: 'docs', path: '/docs' },
  { key: 'existingApp', path: '/docs/get-started/existing-app' },
  { key: 'troubleshooting', path: '/docs/resources/troubleshooting' },
] as const;

export function NotFoundCard(): ReactNode {
  return (
    <main
      id="content"
      // The skip link and these 404s both point a fragment at this element. A `main` is not
      // focusable of itself, so without this the browser may move the viewport and leave the focus
      // where it was — on the link in the header, a keyboard reader's next Tab going nowhere useful.
      tabIndex={-1}
      data-track-placement="not_found"
      data-opens-on-field
      className="on-field flex w-full flex-1 flex-col justify-center gap-14 bg-field px-(--gutter) py-24 text-on-field outline-none"
    >
      <NotFoundView />
      <div lang="en">
        <h1 className="text-[clamp(2.75rem,8vw,7rem)]/[1.05] font-[650] tracking-display [&:lang(ja)]:tracking-[-0.035em]">
          {en.notFound.title}
        </h1>
        <p className="mt-4 text-reading text-on-field-muted">{en.notFound.body}</p>
        <p className="mt-5 flex flex-wrap gap-x-7 gap-y-3 text-ui-title font-medium">
          {LINKS.map(({ key, path }) => (
            <a
              key={key}
              href={`${explicitLocalePath('en')}${path}`}
              className="underline underline-offset-4 hover:no-underline"
            >
              {en.notFound[key]}
            </a>
          ))}
        </p>
      </div>
      <div lang="ja">
        <h2 className="text-[clamp(2.75rem,8vw,7rem)]/[1.05] font-[650] tracking-[-0.035em]">
          {ja.notFound.title}
        </h2>
        <p className="mt-4 text-reading text-on-field-muted">{ja.notFound.body}</p>
        <p className="mt-5 flex flex-wrap gap-x-7 gap-y-3 text-ui-title font-medium">
          {LINKS.map(({ key, path }) => (
            <a
              key={key}
              href={`${explicitLocalePath('ja')}${path}`}
              className="underline underline-offset-4 hover:no-underline"
            >
              {ja.notFound[key]}
            </a>
          ))}
        </p>
      </div>
    </main>
  );
}
