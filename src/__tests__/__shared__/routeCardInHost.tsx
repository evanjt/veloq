/**
 * The route's card as its sheet screen renders it, inside a host whose entry is open while it is
 * mounted and whose header options are handed to `onHeaderOptions`, for a suite that renders the
 * card without the navigators. With `inSheet`, the card sits in the host's sheet screen, the
 * fill and Android's drawn handle around it, which needs `useNavigation` from `expo-router`. With `opensCards`, the card sits in a stack that
 * opens every kind, so a row that opens a subject pushes it onto the host's entry.
 */
import React, { useMemo } from 'react';
import { useLocalSearchParams } from 'expo-router';

import { RouteDetailCard } from '@/features/routes/screens/RouteDetailCard';
import {
  MapSheetCardContext,
  MapSheetHostContext,
  MapSheetHostSheet,
  useMapSheetHostEntry,
  type MapSheetHostValue,
} from '@/shared/app/MapSheetHost';

export function routeCardInHost(
  onHeaderOptions: (options: object) => void = () => {},
  { inSheet = false, opensCards = false }: { inSheet?: boolean; opensCards?: boolean } = {}
) {
  return function RouteCardInHost() {
    const { id, activityId } = useLocalSearchParams<{ id: string; activityId?: string }>();
    const key = useMapSheetHostEntry('route', id);
    const host = useMemo<MapSheetHostValue>(
      () => ({
        kind: 'route',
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
        <RouteDetailCard id={id} activityId={activityId} />
      </MapSheetCardContext.Provider>
    ) : (
      <RouteDetailCard id={id} activityId={activityId} />
    );
    return (
      <MapSheetHostContext.Provider value={host}>
        {inSheet ? <MapSheetHostSheet>{card}</MapSheetHostSheet> : card}
      </MapSheetHostContext.Provider>
    );
  };
}
