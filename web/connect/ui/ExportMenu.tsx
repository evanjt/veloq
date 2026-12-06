// The one Export control of a detail header or a preview: a menu button labelled Export whose items
// each write one file. The pages decide which formats are offered and what each does; this draws
// them in the same place and the same way everywhere. With no item it draws nothing.

import { Menu, type MenuItem } from './Menu';

export function ExportMenu(props: {
  /** The button's text, also the menu's accessible name. */
  label: string;
  items: readonly MenuItem[];
  /** An export is being prepared; the button says so. */
  busy?: boolean;
  size?: 'sm' | 'md';
}) {
  if (props.items.length === 0) return null;
  return (
    <Menu
      label={props.label}
      trigger={props.label}
      items={props.items}
      size={props.size ?? 'sm'}
      {...(props.busy ? { busy: true } : {})}
    />
  );
}
