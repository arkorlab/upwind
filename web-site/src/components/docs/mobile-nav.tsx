'use client';

import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useRef } from 'react';

import { track } from '@/lib/analytics/client.ts';

import { buttonClasses } from './button.ts';
import { Icon } from './icon.tsx';

/**
 * The sidebar on a narrow screen: a button in the header that opens it as a modal drawer.
 *
 * A `<dialog>` shown with `showModal()`, so the browser does the hard parts — the focus moves in
 * and comes back, Escape closes it, the page behind is inert. It closes itself when a link inside
 * it has taken the reader to another page.
 */
export function MobileNav({
  label,
  closeLabel,
  children,
}: {
  readonly label: string;
  readonly closeLabel: string;
  readonly children: ReactNode;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          track('docs:mobile_nav_view', {});
        }}
        className={`${buttonClasses({ variant: 'ghost', size: 'icon' })} text-current! hover:bg-transparent`}
      >
        <Icon name="menu" className="size-5" />
      </button>
      <dialog
        ref={dialog}
        aria-label={label}
        onClick={(event) => {
          // A click on the backdrop lands on the dialog itself, outside its panel.
          if (event.target === event.currentTarget) {
            event.currentTarget.close();
          }
        }}
        className="m-0 h-dvh max-h-none w-[min(20rem,85vw)] max-w-none bg-transparent p-0 text-on-field backdrop:bg-backdrop"
      >
        <div data-track-placement="mobile_nav" className="on-field flex h-full flex-col bg-field">
          <div className="flex items-center justify-between px-ui-stack py-2">
            <span className="text-ui-label font-semibold">{label}</span>
            <button
              type="button"
              aria-label={closeLabel}
              onClick={() => dialog.current?.close()}
              className={`${buttonClasses({ variant: 'ghost', size: 'icon' })} text-current! hover:bg-transparent`}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-ui-stack">{children}</div>
        </div>
      </dialog>
    </>
  );
}
