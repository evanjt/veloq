// The sport families the engine groups activities into, in the order every chip row lists them.

import type { ParseKeys } from 'i18next';

import type { SportFamily } from './feedReads';

const ORDER: Record<SportFamily, true> = {
  ride: true,
  winter: true,
  run: true,
  water: true,
  foot: true,
  strength: true,
  other: true,
};

/** Every family, and the one order they are listed in. A new family is a type error until named here. */
export const SPORT_FAMILIES = Object.keys(ORDER) as readonly SportFamily[];

/** The translation key of a family's name. */
export const familyLabel = (family: string) => `connectPage.families.${family}` as ParseKeys;
