/**
 * A part of a sheet's body that moves the sheet on a drag. A sheet offers its drag through
 * `SheetDragProvider`; a row with no control that takes its own touches, such as a slider or a
 * range bar, is wrapped in a region, and a row that holds one is left out, so its touches stay
 * with the control. Outside a sheet a region renders its children unchanged.
 */

import React, { createContext, useContext } from 'react';
import { GestureDetector, type GestureType } from 'react-native-gesture-handler';

type SheetDragFactory = (testID: string) => GestureType;

const SheetDragContext = createContext<SheetDragFactory | null>(null);

export const SheetDragProvider = SheetDragContext.Provider;

export function SheetDragRegion({
  testID,
  children,
}: {
  testID: string;
  children: React.ReactNode;
}) {
  const drag = useContext(SheetDragContext);
  if (!drag) return <>{children}</>;
  return <GestureDetector gesture={drag(testID)}>{children as React.ReactElement}</GestureDetector>;
}
