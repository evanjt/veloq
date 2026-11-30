// The connect page's button, and the only one pages render, drawn by the component kit. Variants
// mirror the app's Button: primary, secondary, ghost and destructive. State never rests on colour
// alone: pressed adds `aria-pressed`, busy adds `aria-busy` and a spinner, and focus-visible draws
// an outline.

import { Button as KitButton } from '@mantine/core';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'color'> & {
  /** A class the page names for its own layout rules. */
  className?: string;
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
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
  children,
  ...rest
}: ButtonProps) {
  return (
    <KitButton
      {...rest}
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
  );
}

/** A link drawn as a button, for an action that leaves the page; it opens in a new tab. */
export function LinkButton({
  variant = 'secondary',
  size = 'md',
  href,
  children,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  href: string;
  children: ReactNode;
}) {
  return (
    <KitButton
      {...look(variant, size)}
      component="a"
      data-kit="button"
      data-variant={variant}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </KitButton>
  );
}
