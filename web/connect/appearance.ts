// The page's colour scheme: system, light or dark, kept in this browser. The
// choice is written to the page root as `data-theme`, which the colour tokens
// and the page's native colour-scheme follow, and as the resolved
// `data-mantine-color-scheme`, which the component kit follows. A reader that draws once, such as
// a map base, asks `isDarkScheme`, so the choice has one reader in code.

import { useCallback, useEffect, useState } from 'react';

import { readStored, STORAGE_KEYS, writeStored } from './storage';

/** Where the browser keeps the choice. */
export const THEME_KEY = STORAGE_KEYS.theme.key;

export type ThemeChoice = 'system' | 'light' | 'dark';

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** The choice the browser kept, or the system choice when none is kept or storage is refused. */
export function readTheme(): ThemeChoice {
  try {
    const stored = readStored(THEME_KEY);
    return isThemeChoice(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

function keepTheme(choice: ThemeChoice) {
  try {
    writeStored(THEME_KEY, choice);
  } catch {
    // Storage that is blocked leaves the choice for this visit only.
  }
}

/** Whether the operating system asks for a dark scheme. */
export function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Whether the page is drawn dark for a choice, given what the system asks for. */
export function schemeIsDark(choice: ThemeChoice, systemDark: boolean): boolean {
  if (choice === 'system') return systemDark;
  return choice === 'dark';
}

/** Whether the page is drawn dark now, from the browser's choice and the system's. */
export function isDarkScheme(): boolean {
  return schemeIsDark(readTheme(), systemPrefersDark());
}

/** The choice the palette's toggle sets: the opposite of the scheme the page shows now. */
export function flipTheme(choice: ThemeChoice, systemDark: boolean): ThemeChoice {
  return schemeIsDark(choice, systemDark) ? 'light' : 'dark';
}

/** Sets the choice on the page root, where the tokens read it, and the scheme it resolves to for the kit. */
export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  root.dataset.theme = choice;
  root.dataset.mantineColorScheme = schemeIsDark(choice, systemPrefersDark()) ? 'dark' : 'light';
}

const listeners = new Set<(choice: ThemeChoice) => void>();

/** Keeps and applies a choice, and tells every reader of it. The one writer of the choice. */
export function setTheme(choice: ThemeChoice) {
  keepTheme(choice);
  applyTheme(choice);
  listeners.forEach((listen) => listen(choice));
}

/** Calls `listen` on every later choice; returns the call that stops it. */
export function onThemeChange(listen: (choice: ThemeChoice) => void): () => void {
  listeners.add(listen);
  return () => void listeners.delete(listen);
}

/** The choice as it is now, redrawn when any control changes it; applies nothing on its own. */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [theme, setChoice] = useState<ThemeChoice>(readTheme);
  useEffect(() => onThemeChange(setChoice), []);
  return [theme, setTheme];
}

/**
 * The page's choice and the setter that keeps it in the browser and applies it.
 * The choice starts from the browser's kept value, so a visit opens as it was left.
 */
export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [theme, setChoice] = useState<ThemeChoice>(readTheme);
  useEffect(() => {
    applyTheme(theme);
    return onThemeChange(setChoice);
  }, [theme]);
  const choose = useCallback((choice: ThemeChoice) => setTheme(choice), []);
  return [theme, choose];
}

/** Where the browser keeps the text size choice. */
export const TEXT_SIZE_KEY = STORAGE_KEYS.textSize.key;

export type TextSizeChoice = 'smaller' | 'default' | 'larger';

function isTextSizeChoice(value: unknown): value is TextSizeChoice {
  return value === 'smaller' || value === 'default' || value === 'larger';
}

/** The text size the browser kept, or the default when none is kept or storage is refused. */
export function readTextSize(): TextSizeChoice {
  try {
    const stored = readStored(TEXT_SIZE_KEY);
    return isTextSizeChoice(stored) ? stored : 'default';
  } catch {
    return 'default';
  }
}

/** Sets the choice on the page root, where the stylesheet turns it into the root size multiplier. */
export function applyTextSize(choice: TextSizeChoice) {
  document.documentElement.dataset.textSize = choice;
}

/** Keeps and applies a text size. The one writer of the choice. */
export function setTextSize(choice: TextSizeChoice) {
  try {
    writeStored(TEXT_SIZE_KEY, choice);
  } catch {
    // Storage that is blocked leaves the choice for this visit only.
  }
  applyTextSize(choice);
}

/** The page's text size and the setter that keeps it in the browser and applies it. */
export function useTextSize(): [TextSizeChoice, (choice: TextSizeChoice) => void] {
  const [size, setSize] = useState<TextSizeChoice>(readTextSize);
  const choose = useCallback((choice: TextSizeChoice) => {
    setTextSize(choice);
    setSize(choice);
  }, []);
  return [size, choose];
}
