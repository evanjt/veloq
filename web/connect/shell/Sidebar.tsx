// The sidebar: the pages in their groups, collapsing to icons. Settings sits
// apart at the foot. The choice is kept in this browser.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { NAV, type NavKey } from '../pages';
import { RailGlyph } from '../RailGlyph';
import { IconButton, NavLink } from '../ui';

/** Where the browser keeps whether the sidebar is collapsed. */
export const SIDEBAR_KEY = 'veloq-connect-sidebar';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function keepCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // A browser that refuses storage still collapses the sidebar for this visit.
  }
}

/** The sidebar's state and the control that flips it, shared with the shell that sizes its column. */
export function useCollapsed(): [collapsed: boolean, toggle: () => void] {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  return [
    collapsed,
    () => {
      keepCollapsed(!collapsed);
      setCollapsed(!collapsed);
    },
  ];
}

export function Sidebar({
  current,
  collapsed,
  onToggle,
}: {
  current: NavKey | null;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <nav id="rail" aria-label={t('connectPage.railLabel')} data-collapsed={collapsed}>
      <div className="rail-head">
        <a className="brand" href="#/">
          Veloq
        </a>
        <IconButton
          id="sidebar-toggle"
          icon={collapsed ? 'chevron-right' : 'chevron-left'}
          aria-controls="rail"
          aria-expanded={!collapsed}
          label={t(collapsed ? 'connectPage.nav.expand' : 'connectPage.nav.collapse')}
          onClick={onToggle}
        />
      </div>
      {NAV.map((group) => (
        <div
          key={group.title ?? 'foot'}
          className={group.title === null ? 'group group-foot' : 'group'}
          role={group.title === null ? undefined : 'group'}
          aria-labelledby={group.title ?? undefined}
        >
          {group.title === null ? null : (
            <h2 className="group-title" id={group.title}>
              {t(group.title)}
            </h2>
          )}
          <ul>
            {group.entries.map((entry) => {
              const selected = entry.key === current;
              return (
                <li key={entry.key}>
                  <NavLink
                    href={entry.href}
                    tab={entry.key}
                    current={selected}
                    title={collapsed ? t(entry.title) : undefined}
                    icon={<RailGlyph icon={entry.icon} selected={selected} />}
                    label={<span className="label">{t(entry.title)}</span>}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
