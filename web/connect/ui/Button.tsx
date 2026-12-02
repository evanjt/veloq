// The connect page's button, and the only one pages render, drawn by the component kit. Variants
// mirror the app's Button: primary, secondary, ghost and destructive. State never rests on colour
// alone: pressed adds `aria-pressed`, busy adds `aria-busy` and a spinner, and focus-visible draws
// an outline.

import { Button as KitButton } from '@mantine/core';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'color'> & {
  /** A class the page names for its own layout rules. */
  className?: string;
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  /** Why the button cannot act now. It stays focusable and does nothing, and the reason is read with it. */
  disabledReason?: string | undefined;
  children: ReactNode;
};

// The kit's own variant for each of ours. A destructive button draws in the danger colour.
const KIT_VARIANT = {
  primary: 'filled',
  secondary: 'default',
  ghost: 'subtle',
  destructive: 'outline',
} as const satisfies Record<ButtonVariant, string>;

// The theme sizes a control from the kit's size name: the compact control is the extra-small one.
const KIT_SIZE = { sm: 'xs', md: 'md' } as const satisfies Record<ButtonSize, string>;

// An outline destructive button draws its label and border in the danger family's shade 8, which
// the theme sets to `error-text`. Shade 6 would be `danger-fill`, the solid fill, which reads at
// 3.2 to 3.8:1 on the dark grounds and is not a text colour.
const DESTRUCTIVE_COLOR = 'danger.8';

const look = (
  variant: ButtonVariant,
  size: ButtonSize
): { variant: string; size: string; color?: string } => ({
  variant: KIT_VARIANT[variant],
  size: KIT_SIZE[size],
  ...(variant === 'destructive' ? { color: DESTRUCTIVE_COLOR } : {}),
});

export function Button({
  variant = 'secondary',
  size = 'md',
  busy = false,
  className,
  type = 'button',
  disabled,
  disabledReason,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const reasonId = useId();
  const refused = disabledReason !== undefined && disabledReason !== '' && !disabled;
  const refuse = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault();
  return (
    <>
      <KitButton
        {...rest}
        {...(refused
          ? {
              'aria-disabled': true,
              'aria-describedby': reasonId,
              'data-reason': 'true',
              onClick: refuse,
            }
          : onClick === undefined
            ? {}
            : { onClick })}
        {...look(variant, size)}
        type={type}
        className={className}
        data-kit="button"
        aria-busy={busy || undefined}
        loading={busy}
        {...(disabled === undefined ? {} : { disabled })}
        data-variant={variant}
      >
        {children}
      </KitButton>
      {refused ? (
        <span id={reasonId} data-kit="button-reason">
          {disabledReason}
        </span>
      ) : null}
    </>
  );
}

/**
 * A link drawn as a button, for an action that goes to another place in the app. It opens where
 * the person is. An optional `onClick` runs on a plain click, which the page may take over; a
 * modified click still follows the address.
 */
export function LinkButton({
  variant = 'secondary',
  size = 'md',
  href,
  onClick,
  id,
  children,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  href: string;
  id?: string;
  /** Runs on a plain click instead of following the address. */
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <KitButton
      {...look(variant, size)}
      component="a"
      data-kit="button"
      data-variant={variant}
      href={href}
      {...(id === undefined ? {} : { id })}
      {...(onClick === undefined
        ? {}
        : {
            onClick: (event: MouseEvent<HTMLAnchorElement>) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              onClick();
            },
          })}
    >
      {children}
    </KitButton>
  );
}

/**
 * A text link to an address outside the app. It is the one place that opens a new tab, and it
 * says so: an icon, and words for a screen reader.
 */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <a data-kit="external-link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false">
        <path
          d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span data-kit="visually-hidden"> {t('connectPage.newTab')}</span>
    </a>
  );
}

/**
 * A link drawn as a button, for an action that moves within the app. Without an `href` it is
 * disabled: `aria-disabled`, no address, and the `hint` as its title says why.
 */
export function ActionLink({
  variant = 'secondary',
  size = 'md',
  href,
  hint,
  children,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  href: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <KitButton
      {...look(variant, size)}
      component="a"
      data-kit="button"
      data-variant={variant}
      {...(href === null ? { 'aria-disabled': true, 'data-disabled': true } : { href })}
      {...(hint === undefined ? {} : { title: hint })}
    >
      {children}
    </KitButton>
  );
}
