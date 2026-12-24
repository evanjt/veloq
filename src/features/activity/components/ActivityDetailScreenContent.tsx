import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { DetailCardStack, DetailMapHost } from '@/features/routes';
import { useTheme } from '@/shared/app';
import { MapSheetHostMap, useMapSheetHost, useMapSheetHostHeader } from '@/shared/app/MapSheetHost';
import { replaceTo } from '@/shared/app/navigation';
import { overMapHeaderOptions } from '@/shared/app/screenHeaders';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { useActivity, useActivityDetailStreams } from '../hooks';
import { ActivityDetailCard } from './ActivityDetailCard';
import { ActivityDetailLoading } from './ActivityDetailLoading';

export interface ActivityDetailScreenContentProps {
  /** The route's opening transition has ended, read by the route that mounted before this */
  transitionSettled: boolean;
}

/**
 * The activity screen's map screen inside its host. An activity with a track is the map filling
 * the window, under the sheet that holds the activity's card or beside its side panel, the map
 * following whichever card is on top. One with no track, an indoor ride or strength without GPS,
 * has no map to show, so the card is drawn as a plain screen and no sheet is presented.
 *
 * An alert or a bookmark can name an activity under a key that was since merged into another, and
 * the record read answers it under the key it is stored by now. The route takes that key once, so
 * the map, the sheet and every read and write after it use the stored key. Until the record read
 * has answered, nothing is read under a key no row may hold.
 */
export function ActivityDetailScreenContent({
  transitionSettled,
}: ActivityDetailScreenContentProps) {
  const perfEnd = logScreenRender('ActivityDetailScreen');
  useEffect(() => {
    perfEnd();
  });

  const { id = '', tab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const { isDark } = useTheme();
  const { data: activity, isLoading } = useActivity(id);
  const storedId = activity && activity.id !== id ? activity.id : null;
  const readId = storedId ?? (isLoading ? '' : id);
  useEffect(() => {
    if (!storedId) return;
    replaceTo({
      pathname: '/activity/[id]',
      params: tab ? { id: storedId, tab } : { id: storedId },
    });
  }, [storedId, tab]);
  const { isLoading: streamsLoading, coordinates } = useActivityDetailStreams(readId);
  const loading = isLoading || streamsLoading || storedId !== null;
  const onMap = !loading && !!activity && coordinates.length > 0;

  // Over the map the status bar draws light; a plain screen takes the theme's.
  const setMapless = useMapSheetHost()?.setMapless;
  const mapless = !loading && !onMap;
  useEffect(() => {
    setMapless?.(mapless);
  }, [setMapless, mapless]);

  // The skeleton stands where the map will be, under the floating header and its back chip.
  const loadingHeader = useMemo(
    () => (loading ? overMapHeaderOptions({ title: undefined, isDark }) : null),
    [loading, isDark]
  );
  useMapSheetHostHeader(loadingHeader);

  const rootParams = useMemo(() => ({ tab }), [tab]);

  if (loading) {
    return (
      <View testID="activity-detail-loading" style={styles.container}>
        <ActivityDetailLoading activityId={id} />
      </View>
    );
  }

  if (onMap) {
    return (
      <MapSheetHostMap panel={<DetailCardStack rootParams={rootParams} />}>
        <DetailMapHost rootParams={rootParams} />
      </MapSheetHostMap>
    );
  }

  return (
    <ActivityDetailCard id={id} tab={tab} variant="screen" transitionSettled={transitionSettled} />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
