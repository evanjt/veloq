/**
 * Store listing variants: one compositor option changed against the shipped
 * set, for the store listing experiments. A variant changes its framing, its
 * background or the lead of the first shots, and nothing else. The compositor
 * renders a variant under `--out` (`npm run store:render -- --variant <name>`),
 * so the shipped set and config/fastlane are never written.
 *
 * The shipped variant is the set as it is: each shot keeps its layout from
 * scripts/store/store-shots.ts, the light stage and the captured order.
 */
import type { ShotLayout } from './store-device';
import { SHOT_LAYOUTS } from './store-shots';
import { storePaletteFor, type StoreBackground, type StorePalette } from './store-theme';

export interface StoreVariant {
  name: string;
  /** `shipped` keeps each shot's own layout from the shot list. */
  framing: 'shipped' | ShotLayout;
  background: StoreBackground;
  /** Captured stems placed first, in this order. The rest keep the shipped order. */
  lead: readonly string[];
}

export const SHIPPED_VARIANT: StoreVariant = {
  name: 'shipped',
  framing: 'shipped',
  background: 'light',
  lead: [],
};

/** Every variant the experiments render. Each changes one variable from the shipped set. */
export const VARIANTS: readonly StoreVariant[] = [
  SHIPPED_VARIANT,
  { name: 'framing-detail', framing: 'detail', background: 'light', lead: [] },
  { name: 'framing-whole', framing: 'whole', background: 'light', lead: [] },
  { name: 'background-dark', framing: 'shipped', background: 'dark', lead: [] },
  {
    name: 'lead-map',
    framing: 'shipped',
    background: 'light',
    lead: ['03-map', '01-feed', '02-section'],
  },
];

/** The variant a name names. An unknown name is refused, listing the names held. */
export function variantNamed(name: string): StoreVariant {
  const variant = VARIANTS.find((v) => v.name === name);
  if (!variant) {
    throw new Error(
      `No store variant ${name}. The variants are ${VARIANTS.map((v) => v.name).join(', ')}.`
    );
  }
  return variant;
}

/**
 * The captured stems of a target in the order a variant puts them: its lead
 * first, then the rest as the list gives them. Throws when a lead names a stem
 * the target does not capture, or names one twice.
 */
export function variantStems(variant: StoreVariant, stems: readonly string[]): string[] {
  if (new Set(variant.lead).size !== variant.lead.length) {
    throw new Error(`${variant.name} leads with a shot twice`);
  }
  for (const stem of variant.lead) {
    if (!stems.includes(stem)) {
      throw new Error(`${variant.name} leads with ${stem}, which is not a captured shot`);
    }
  }
  return [...variant.lead, ...stems.filter((stem) => !variant.lead.includes(stem))];
}

/** The layout a variant draws a shot in. A layout travels with its shot. */
export function variantLayout(variant: StoreVariant, stem: string): ShotLayout {
  if (variant.framing !== 'shipped') return variant.framing;
  return SHOT_LAYOUTS[stem] ?? 'whole';
}

/** The stage and type a variant composes on. */
export function variantPalette(variant: StoreVariant): StorePalette {
  return storePaletteFor(variant.background);
}
