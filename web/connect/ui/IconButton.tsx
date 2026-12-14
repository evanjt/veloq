// A button that is drawn as an icon. Its label is required: it is the accessible name and, for an
// icon with no text beside it, a tooltip shown on hover and on keyboard focus. An icon is an svg,
// never a typed character. Only the universal icons stand alone; any other icon carries its label
// as visible text.

import type { MouseEventHandler, ReactNode, Ref } from 'react';

import { Button, type ButtonSize, type ButtonVariant } from './Button';
import { Tooltip } from './Tooltip';

const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20',
  'zoom-in': 'M12 5v14M5 12h14',
  'zoom-out': 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  north: 'M12 3l5 14-5-3-5 3zM12 21v-2',
  caret: 'M6 9l6 6 6-6',
  ellipsis: 'M12 5v.01M12 12v.01M12 19v.01',
  'chevron-left': 'M15 6l-6 6 6 6',
  'chevron-right': 'M9 6l6 6-6 6',
  connector: 'M9 4v5M15 4v5M6 9h12v3a6 6 0 0 1-12 0zM12 18v3',
  person: 'M12 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5 20a7 7 0 0 1 14 0',
} as const;

export type IconName = keyof typeof PATHS;

/** The icons a person reads without a word beside them. */
type UniversalIcon =
  | 'close'
  | 'search'
  | 'zoom-in'
  | 'zoom-out'
  | 'fit'
  | 'north'
  | 'caret'
  | 'ellipsis'
  | 'chevron-left'
  | 'chevron-right';

export function Icon(props: { name: IconName; size?: number; 'data-kit'?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.size ?? 20}
      height={props.size ?? 20}
      aria-hidden="true"
      focusable="false"
      {...(props['data-kit'] === undefined ? {} : { 'data-kit': props['data-kit'] })}
    >
      <path
        d={PATHS[props.name]}
        fill="none"
        stroke="currentColor"
        style={{ strokeWidth: 'var(--stroke-icon)' }}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type Shared = {
  /** The accessible name, and the tooltip when no text is drawn. */
  label: string;
  id?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  ref?: Ref<HTMLButtonElement>;
  'aria-controls'?: string;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'menu';
  className?: string;
  'data-action'?: string;
};

export type IconButtonProps = Shared &
  (
    | { icon: UniversalIcon; text?: ReactNode }
    | { icon: Exclude<IconName, UniversalIcon>; text: ReactNode }
  );

export function IconButton({
  icon,
  text,
  label,
  variant = 'ghost',
  size = 'sm',
  ...rest
}: IconButtonProps) {
  const button = (
    <Button {...rest} variant={variant} size={size} aria-label={label} data-icon={icon}>
      <Icon name={icon} />
      {text}
    </Button>
  );
  return text === undefined ? <Tooltip text={label}>{button}</Tooltip> : button;
}

/** The cross that dismisses a pane, card or dialog, always at the top right of its header. */
export function CloseButton(props: {
  /** What it closes, for example "Close preview". */
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
  id?: string;
  className?: string;
  'data-action'?: string;
}) {
  return <IconButton {...props} icon="close" />;
}
