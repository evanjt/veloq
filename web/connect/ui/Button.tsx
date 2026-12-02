// The connect page's button, and the only one pages render, drawn by the component kit. Variants
// mirror the app's Button: primary, secondary, ghost and destructive. State never rests on colour
// alone: pressed adds `aria-pressed`, busy adds `aria-busy` and a spinner, and focus-visible draws
// an outline.

import { Button as KitButton } from '@mantine/core';
import { useId } from 'react';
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

const look = (
  variant: ButtonVariant,
  size: ButtonSize
): { variant: string; size: string; color?: 'danger' } => ({
  variant: KIT_VARIANT[variant],
  size: KIT_SIZE[size],
  ...(variant === 'destructive' ? { color: 'danger' as const } : {}),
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

/** A link drawn as a button, for an action that leaves the page; it opens in a new tab. */
export function LinkButton({
  variant = 'secondary',
  size = 'md',
  href,
  sameTab = false,
  children,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  href: string;
  /** A route of this page, so it opens where the person is. */
  sameTab?: boolean;
  children: ReactNode;
}) {
  return (
    <KitButton
      {...look(variant, size)}
      component="a"
      data-kit="button"
      data-variant={variant}
      href={href}
      {...(sameTab ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
    >
      {children}
    </KitButton>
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
