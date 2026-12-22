// The sidebar: the pages in their groups, each with the letter after `g` that
// opens it, collapsing to icons whose tooltip names the page and its chord. The
// foot group sits apart. The choice is kept in this browser.

import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { NAV, type NavKey } from '../pages';
import { carryScope } from '../scope';
import { parse, write, type Route } from '../router';
import { RailGlyph } from '../RailGlyph';
import { readStored, STORAGE_KEYS, writeStored } from '../storage';
import { IconButton } from '../ui/IconButton';
import { NavLink } from '../ui/NavLink';

/** Where the browser keeps whether the sidebar is collapsed. */
export const SIDEBAR_KEY = STORAGE_KEYS.sidebar.key;

/** The choice while storage refuses it, so a blocked browser still collapses the sidebar for the visit. */
let unkept: boolean | null = null;
const listeners = new Set<() => void>();

function readCollapsed(): boolean {
  try {
    return readStored(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return unkept ?? false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setCollapsed(collapsed: boolean) {
  try {
    writeStored(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // A browser that refuses storage still collapses the sidebar for this visit.
    unkept = collapsed;
  }
  for (const listen of listeners) listen();
}

/** The sidebar's state and the setter that keeps it; every reader redraws on a change. */
export function useCollapsedChoice(): [collapsed: boolean, set: (collapsed: boolean) => void] {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false);
  return [collapsed, setCollapsed];
}

/** The sidebar's state and the control that flips it, shared with the shell that sizes its column. */
export function useCollapsed(): [collapsed: boolean, toggle: () => void] {
  const [collapsed, set] = useCollapsedChoice();
  return [collapsed, () => set(!collapsed)];
}

export function Sidebar({
  current,
  route,
  collapsed,
  onToggle,
  chords,
}: {
  current: NavKey | null;
  /** The address held, whose analysis scope the analysis entries keep. */
  route?: Route;
  collapsed: boolean;
  onToggle: () => void;
  /** Whether the single-key shortcuts are on, so the chords work and are shown. */
  chords: boolean;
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
              const keys = chords ? `g ${entry.chord}` : undefined;
              const name = t(entry.title);
              return (
                <li key={entry.key}>
                  <NavLink
                    href={route ? write(carryScope(route, parse(entry.href))) : entry.href}
                    tab={entry.key}
                    current={selected}
                    title={collapsed ? (keys ? `${name}   ${keys}` : name) : undefined}
                    keys={keys}
                    icon={<RailGlyph icon={entry.icon} selected={selected} />}
                    label={<span className="label">{name}</span>}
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
