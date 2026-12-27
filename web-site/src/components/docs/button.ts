import { cx } from './cx.ts';

/**
 * The buttons, for a `<button>` or for a link that should look like one: a control that goes somewhere is a link, one that does something is a
 * button, and they look alike.
 *
 * - `primary`: the one thing an area is for, in the inverse fill. One per area.
 * - `secondary`: an outlined action beside it.
 * - `ghost`: a control that needs no frame — an icon in a toolbar.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

/** `md` is the standard height (44 px); `sm` sits in rows and toolbars; the icon sizes are square. */
export type ButtonSize = 'md' | 'sm' | 'icon' | 'icon-sm';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border-ui border-inverse-bg bg-inverse-bg text-inverse-fg hover:bg-bg hover:text-fg disabled:border-line disabled:bg-subtle disabled:text-muted',
  secondary:
    'border-ui border-frame bg-bg text-fg hover:bg-inverse-bg hover:text-inverse-fg disabled:border-line disabled:bg-bg disabled:text-muted',
  ghost: 'text-fg hover:bg-subtle disabled:text-muted',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'h-11 px-5',
  sm: 'h-9 px-3',
  icon: 'size-11',
  'icon-sm': 'size-9',
};

const BASE_CLASSES =
  'inline-flex items-center justify-center gap-2 rounded-ui text-ui-label font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed';

export function buttonClasses({
  variant = 'primary',
  size = 'md',
}: { readonly variant?: ButtonVariant; readonly size?: ButtonSize } = {}): string {
  return cx(BASE_CLASSES, SIZE_CLASSES[size], VARIANT_CLASSES[variant]);
}
