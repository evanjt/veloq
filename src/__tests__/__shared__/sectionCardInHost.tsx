/**
 * The section's card as its sheet screen renders it, inside a host whose entry is open while it
 * is mounted and whose header options are handed to `onHeaderOptions`, for a suite that renders
 * the card without the navigators. With `inSheet`, the card sits in the host's sheet screen, the
 * fill and Android's drawn handle around it, which needs `useNavigation` from `expo-router`. With `opensCards`, the card sits in a stack that
 * opens every kind, so a row that opens a subject pushes it onto the host's entry.
 */
import React, { useMemo } from 'react';
import { useLocalSearchParams } from 'expo-router';

import { SectionDetailCard } from '@/features/routes/screens/SectionDetailCard';
import {
  MapSheetCardContext,
  MapSheetHostContext,
  MapSheetHostSheet,
  useMapSheetHostEntry,
  type MapSheetHostValue,
} from '@/shared/app/MapSheetHost';

export function sectionCardInHost(
  onHeaderOptions: (options: object) => void = () => {},
  { inSheet = false, opensCards = false }: { inSheet?: boolean; opensCards?: boolean } = {}
) {
  return function SectionCardInHost() {
    const { id, activityId, origin } = useLocalSearchParams<{
      id: string;
      activityId?: string;
      origin?: string;
    }>();
    const key = useMapSheetHostEntry('section', id);
    const host = useMemo<MapSheetHostValue>(
      () => ({
        kind: 'section',
        id,
        key,
        focused: true,
        setHeaderOptions: onHeaderOptions,
      }),
      [id, key]
    );
    const cardValue = useMemo(
      () => ({ hostKey: key, index: 0, onTop: true, opens: () => opensCards }),
      [key]
    );
    const card = opensCards ? (
      <MapSheetCardContext.Provider value={cardValue}>
        <SectionDetailCard id={id} activityId={activityId} origin={origin} />
      </MapSheetCardContext.Provider>
    ) : (
      <SectionDetailCard id={id} activityId={activityId} origin={origin} />
    );
    return (
      <MapSheetHostContext.Provider value={host}>
        {inSheet ? <MapSheetHostSheet>{card}</MapSheetHostSheet> : card}
      </MapSheetHostContext.Provider>
    );
  };
}
