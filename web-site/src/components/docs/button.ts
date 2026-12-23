import { cx } from './cx.ts';

/**
 * Arkor's buttons (`apps/web/src/components/ui/button.tsx`), for a `<button>` or for a link that
 * should look like one: a control that goes somewhere is a link, one that does something is a
 * button, and they look alike.
 *
 * - `primary`: the one thing an area is for, in the inverse fill. One per area.
 * - `secondary`: an outlined action beside it.
 * - `ghost`: a control that needs no frame — an icon in a toolbar.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

/** `md` is the standard height (36 px); `sm` sits in rows and toolbars; the icon sizes are square. */
export type ButtonSize = 'md' | 'sm' | 'icon' | 'icon-sm';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-inverse-bg text-inverse-fg hover:bg-gray-700 disabled:bg-gray-400 dark:hover:bg-gray-300',
  secondary: 'border-ui border-border bg-bg text-fg hover:bg-subtle disabled:text-muted',
  ghost: 'text-fg hover:bg-subtle disabled:text-muted',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'h-9 px-4',
  sm: 'h-8 px-3',
  icon: 'size-9',
  'icon-sm': 'size-8',
};

const BASE_CLASSES =
  'inline-flex items-center justify-center gap-2 rounded-ui text-ui-label font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed';

export function buttonClasses({
  variant = 'primary',
  size = 'md',
}: { readonly variant?: ButtonVariant; readonly size?: ButtonSize } = {}): string {
  return cx(BASE_CLASSES, SIZE_CLASSES[size], VARIANT_CLASSES[variant]);
}
