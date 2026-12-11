// The actions the page on view offers the command palette. A page registers
// them while it is mounted and the palette lists them beside the shell's own,
// so a page's actions are found by name without the shell knowing them.

import { useEffect, useRef, useSyncExternalStore } from 'react';

import { EXPORT_HREF } from './library';
import { SETTING_ROWS, settingRowHref, type SettingRow } from './settings';

export type PageAction = { id: string; label: string; run: () => void };

/** Open an address of the page. */
export function openAddress(href: string): void {
  location.hash = href;
}

/** The palette action that opens the import and export pane. */
export function exportLibraryAction(label: string, navigate: (href: string) => void): PageAction {
  return { id: 'export-library', label, run: () => navigate(EXPORT_HREF) };
}

/** One palette action per setting row, each opening the row's section with the row in focus. */
export function settingRowActions(
  label: (row: SettingRow) => string,
  navigate: (href: string) => void
): PageAction[] {
  return SETTING_ROWS.map((row) => ({
    id: `setting-${row.id}`,
    label: label(row),
    run: () => navigate(settingRowHref(row)),
  }));
}

let held: readonly PageAction[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly PageAction[]) {
  held = next;
  for (const listener of listeners) listener();
}

/** Register page actions; the returned function removes exactly these. */
export function registerPageActions(actions: readonly PageAction[]): () => void {
  const entries = actions.map((action) => ({ ...action }));
  publish([...held, ...entries]);
  return () => publish(held.filter((candidate) => !entries.includes(candidate)));
}

/** The actions registered now, in registration order. */
export function listPageActions(): readonly PageAction[] {
  return held;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The registered page actions, redrawn as pages register and unregister theirs. */
export function usePageActions(): readonly PageAction[] {
  return useSyncExternalStore(subscribe, listPageActions, listPageActions);
}

/**
 * Offer actions to the palette while the calling page is mounted. Each runs
 * the latest function given, so a page need not re-register when its state
 * changes; the list re-registers when an id or a label changes.
 */
export function usePageActionsRegistered(actions: readonly PageAction[]): void {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  const signature = actions.map((action) => `${action.id}\u0000${action.label}`).join('\u0001');
  useEffect(
    () =>
      registerPageActions(
        latest.current.map((action) => ({
          id: action.id,
          label: action.label,
          run: () => latest.current.find((candidate) => candidate.id === action.id)?.run(),
        }))
      ),
    [signature]
  );
}
