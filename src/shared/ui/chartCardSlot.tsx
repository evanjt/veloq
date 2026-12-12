import React, { createContext, useContext, useMemo, useState } from 'react';

import { TextLink } from './TextLink';

/** What a chart hands its card to draw in the card's free header accessory. */
export interface ChartCardAction {
  label: string;
  onPress: () => void;
  testID?: string | undefined;
}

export interface ChartCardSlot {
  /** True where the card's header carries an accessory of its own. */
  accessoryTaken: boolean;
  /** Offers the action to the header; null withdraws it. Stable across renders. */
  offer: (action: ChartCardAction | null) => void;
}

const ChartCardSlotContext = createContext<ChartCardSlot | null>(null);

export const ChartCardSlotProvider = ChartCardSlotContext.Provider;

/** The slot of the card a chart sits in, or null for a chart in no card header. */
export function useChartCardSlot(): ChartCardSlot | null {
  return useContext(ChartCardSlotContext);
}

/**
 * A header a feature draws itself, outside `ChartCard`: the slot its charts offer Show data to,
 * and the action offered. Wrap the header's charts in `slot`'s provider and draw `action` at
 * the header's trailing edge with `OfferedAction`.
 */
export function useOfferedSlot(): { slot: ChartCardSlot; action: ChartCardAction | null } {
  const [action, setAction] = useState<ChartCardAction | null>(null);
  const slot = useMemo<ChartCardSlot>(() => ({ accessoryTaken: false, offer: setAction }), []);
  return { slot, action };
}

/** The link a header draws for the action its charts offered, or nothing while none is. */
export function OfferedAction({ action }: { action: ChartCardAction | null }) {
  if (!action) return null;
  return (
    <TextLink
      label={action.label}
      onPress={action.onPress}
      size="caption"
      accessibilityRole="button"
      {...(action.testID ? { testID: action.testID } : {})}
    />
  );
}
