// The base and terrain choice a map carries, kept in this browser under one key so every map on
// the page reads the same one and a reload keeps it. A kept choice wins over the phone's map
// style, and clearing it returns the maps to the phone's.

import { useSyncExternalStore } from 'react';

import { readStored, removeStored, STORAGE_KEYS, writeStored } from '../storage';
import { BASES } from './view';
import { baseForScheme, type PageBase } from './base';

/** Where the browser keeps the choice. */
export const MAP_CHOICE_KEY = STORAGE_KEYS.map.key;

export interface MapChoice {
  base?: PageBase;
  terrain?: boolean;
}

/** The phone's map preferences, as far as the page draws them. */
export interface PhoneMapStyle {
  defaultStyle: string;
  terrainMode: string;
}

const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return readStored(MAP_CHOICE_KEY);
  } catch {
    return null;
  }
}

/** The choice a stored string holds; anything it cannot read is no choice. */
export function parseMapChoice(raw: string | null): MapChoice {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as { base?: unknown; terrain?: unknown } | null;
    const choice: MapChoice = {};
    const base = BASES.find((candidate) => candidate === value?.base);
    if (base) choice.base = base;
    if (typeof value?.terrain === 'boolean') choice.terrain = value.terrain;
    return choice;
  } catch {
    return {};
  }
}

/**
 * The base and terrain a map starts from: the kept choice where there is one, else the phone's
 * style, else the colour scheme. A phone base the page cannot draw falls to the scheme's, and
 * terrain is on only where the phone asks for it always.
 */
export function resolveMapStyle(
  kept: MapChoice,
  phone: PhoneMapStyle | undefined,
  dark: boolean
): { base: PageBase; terrain: boolean } {
  const phoneBase = BASES.find((candidate) => candidate === phone?.defaultStyle);
  return {
    base: kept.base ?? phoneBase ?? baseForScheme(dark),
    terrain: kept.terrain ?? phone?.terrainMode === 'always',
  };
}

function keep(next: MapChoice) {
  try {
    if (next.base === undefined && next.terrain === undefined) {
      removeStored(MAP_CHOICE_KEY);
    } else {
      writeStored(MAP_CHOICE_KEY, JSON.stringify(next));
    }
  } catch {
    // Storage that is blocked leaves the choice for this visit only.
  }
  listeners.forEach((listener) => listener());
}

/** Keeps part of the choice, leaving the rest as it was. */
export function keepMapChoice(part: MapChoice) {
  keep({ ...parseMapChoice(readRaw()), ...part });
}

/** Forgets the choice, so the maps follow the phone again. */
export function clearMapChoice() {
  keep({});
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === MAP_CHOICE_KEY || event.key === null) listener();
  };
  if (typeof addEventListener === 'function') addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof removeEventListener === 'function') removeEventListener('storage', onStorage);
  };
}

/** The kept choice, re-read when any map on the page, or another tab, changes it. */
export function useKeptMapChoice(): MapChoice {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  return parseMapChoice(raw);
}
