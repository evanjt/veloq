// Tabs drawn by the component kit, whose selection lives in the address hash, so a tab is
// linkable and the back button steps through them. Arrow keys, Home and End move between tabs.

import { Tabs as KitTabs } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';

export type TabItem = { id: string; label: string; panel: ReactNode };

/** The tab a hash names: `#...?tab=ID` or `#...&tab=ID`; the first tab otherwise. */
export function tabFromHash(
  hash: string,
  key: string,
  ids: readonly string[],
  fallback?: string
): string {
  const query = hash.split('?')[1] ?? '';
  const found = new URLSearchParams(query).get(key);
  if (found !== null && ids.includes(found)) return found;
  return fallback !== undefined && ids.includes(fallback) ? fallback : (ids[0] ?? '');
}

export function hashWithTab(hash: string, key: string, id: string): string {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  params.set(key, id);
  return `#${path}?${params.toString()}`;
}

export function Tabs(props: {
  label: string;
  items: readonly TabItem[];
  param?: string;
  /**
   * The tab the page holds, for a page whose own address would drop a `tab` value; with it the
   * hash is neither read nor written and `onChange` is told each choice.
   */
  value?: string;
  onChange?: (id: string) => void;
  /** The tab an address that names none opens on, in place of the first. */
  fallback?: string | undefined;
  /** A class the page names for its own layout rules; the kit's class stays. */
  className?: string;
  /** The tab labels stay on one line. */
  nowrap?: boolean;
}) {
  const key = props.param ?? 'tab';
  const ids = props.items.map((item) => item.id);
  const held = props.value !== undefined;
  const read = () => tabFromHash(window.location.hash, key, ids, props.fallback);
  const [own, setActive] = useState(() => (held ? (ids[0] ?? '') : read()));
  const active = props.value !== undefined && ids.includes(props.value) ? props.value : own;
  useEffect(() => {
    if (held) return undefined;
    const sync = () => setActive(read());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  });
  const choose = (id: string | null) => {
    if (id === null) return;
    setActive(id);
    props.onChange?.(id);
    if (!held) window.location.assign(hashWithTab(window.location.hash, key, id));
  };
  const current = props.items.find((item) => item.id === active) ?? props.items[0];
  if (!current) return null;
  return (
    <KitTabs
      value={current.id}
      onChange={choose}
      className={props.className}
      data-kit="tabs"
      data-nowrap={props.nowrap || undefined}
      keepMounted={false}
    >
      <KitTabs.List aria-label={props.label}>
        {props.items.map((item) => (
          <KitTabs.Tab key={item.id} value={item.id}>
            {item.label}
          </KitTabs.Tab>
        ))}
      </KitTabs.List>
      {props.items.map((item) => (
        <KitTabs.Panel key={item.id} value={item.id} tabIndex={0}>
          {item.panel}
        </KitTabs.Panel>
      ))}
    </KitTabs>
  );
}
