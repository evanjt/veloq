import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  FfiFitAnchor,
  FfiFitTerrain,
  FfiNearbyKind,
  FfiPlaceFit_Tags,
  routes,
  type FfiFittingPlace,
  type FfiPlaceFit,
} from 'veloqrs';

import { lineName } from '@/features/fitness';
import { planEntryHref, useRecordingLiveStore } from '@/features/recording';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { useUserLocation } from '@/shared/app/useUserLocation';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { Button, Row, SegmentedSwitch, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

/** The most the sheet draws: the engine answers no more, so this only names the held height. */
const LINE_ASK = { maxPoints: 2, packed: false } as const;

type Terrain = 'all' | 'flat' | 'climbs';

const TERRAIN: Record<Terrain, FfiFitTerrain> = {
  all: FfiFitTerrain.All,
  flat: FfiFitTerrain.Flat,
  climbs: FfiFitTerrain.Climbs,
};

/**
 * The athlete's routes and sections that fit one planned session, in the engine's order. Opening
 * it asks for nothing: a held fix is used, else the engine looks around the usual start, and only
 * the Near me tap may ask for location.
 */
export function PlanPlacesSheet() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-places'>();
  const { location, requestPermission } = useUserLocation();
  const [terrain, setTerrain] = useState<Terrain>('all');
  const read = useEngineRead(['groups', 'calendar', 'activities']);
  const entry = input?.entry;
  const answer = useMemo(
    () =>
      entry
        ? read(() =>
            routes.getFittingPlaces(
              entry.owner,
              entry.key,
              location?.lat,
              location?.lng,
              TERRAIN[terrain],
              LINE_ASK
            )
          )
        : null,
    [entry, read, location, terrain]
  );
  if (!input || !entry) return null;

  const name = entry.line ? lineName(entry.line, t) : entry.name;
  const anchor = answer?.anchor ?? FfiFitAnchor.None;
  const places = answer?.places ?? [];

  const reason = (fit: FfiPlaceFit): string => {
    switch (fit.tag) {
      case FfiPlaceFit_Tags.Distance:
        return t('weekPlan.fitDistance', {
          place: formatDistance(fit.inner.placeMeters, isMetric),
          planned: formatDistance(fit.inner.plannedMeters, isMetric),
        });
      case FfiPlaceFit_Tags.WorkDistance:
        return t('weekPlan.fitWorkDistance', {
          place: formatDistance(fit.inner.placeMeters, isMetric),
          planned: formatDistance(fit.inner.plannedMeters, isMetric),
        });
      case FfiPlaceFit_Tags.Time:
        return t('weekPlan.fitTime', {
          place: formatDuration(fit.inner.lastSeconds),
          planned: formatDuration(fit.inner.plannedSeconds),
        });
      case FfiPlaceFit_Tags.WorkTime:
        return t('weekPlan.fitWorkTime', {
          place: formatDuration(fit.inner.bestSeconds),
          planned: formatDuration(fit.inner.plannedSeconds),
        });
      default:
        return t('weekPlan.fitNearest');
    }
  };

  const open = ({ place }: FfiFittingPlace) => {
    goBack();
    navigateTo(place.kind === FfiNearbyKind.Route ? `/route/${place.id}` : `/section/${place.id}`);
  };

  // The route is held as the sport's followed one before Record opens, so it follows at once.
  const startHere = ({ place }: FfiFittingPlace) => {
    useRecordingLiveStore.getState().setRouteChoice(entry.sport, place.id);
    goBack();
    navigateTo(planEntryHref(entry));
  };

  // The choice is the athlete's word on the entry, written by the plan with its own Undo.
  const choose = ({ place, chosen }: FfiFittingPlace) => {
    resolve(
      chosen
        ? { kind: 'clear' }
        : { kind: 'choose', place: { kind: place.kind, id: place.id }, name: place.name }
    );
  };

  const where =
    anchor === FfiFitAnchor.Fix
      ? t('weekPlan.placesNearYou')
      : anchor === FfiFitAnchor.UsualStart
        ? t('weekPlan.placesNearStart')
        : t('weekPlan.placesNowhere');

  return (
    <SheetScrollView testID="plan-places-sheet">
      <SheetHeader
        title={t('weekPlan.placesFor', { name })}
        onCancel={() => goBack()}
        cancelTestID="plan-places-cancel"
      />
      <View style={styles.body}>
        <Stack gap="sm">
          <Stack row gap="sm" justify="between">
            <Txt
              role="caption"
              tone="secondary"
              fit
              style={styles.where}
              testID="plan-places-where"
            >
              {where}
            </Txt>
            {anchor !== FfiFitAnchor.Fix ? (
              <Button
                testID="plan-places-near-me"
                label={t('weekPlan.placesNearMe')}
                variant="ghost"
                onPress={() => void requestPermission()}
              />
            ) : null}
          </Stack>
          <SegmentedSwitch<Terrain>
            testID="plan-places-terrain"
            value={terrain}
            onChange={setTerrain}
            options={[
              { value: 'all', label: t('weekPlan.placesAll') },
              { value: 'flat', label: t('weekPlan.placesFlat') },
              { value: 'climbs', label: t('weekPlan.placesClimbs') },
            ]}
          />
          {places.length === 0 ? (
            <Txt role="body" tone="secondary" testID="plan-places-empty">
              {t('weekPlan.placesEmpty')}
            </Txt>
          ) : null}
          {places.map((row) => {
            const { place } = row;
            const line = [
              place.name,
              formatDistance(place.distanceMeters, isMetric),
              formatDistance(place.awayMeters, isMetric),
              reason(row.fit),
            ].join(' \u00B7 ');
            return (
              <Stack key={`${place.kind}-${place.id}`} gap="xs">
                <Row
                  testID={`plan-places-${place.id}`}
                  behaviour="navigate"
                  accessibilityLabel={line}
                  onPress={() => open(row)}
                >
                  <Txt role="body" fit>
                    {line}
                  </Txt>
                </Row>
                <Stack row gap="sm">
                  <Button
                    testID={`plan-places-choose-${place.id}`}
                    label={t(row.chosen ? 'weekPlan.placeClear' : 'weekPlan.placeChoose')}
                    variant="ghost"
                    onPress={() => choose(row)}
                  />
                  {place.kind === FfiNearbyKind.Route ? (
                    <Button
                      testID={`plan-places-start-${place.id}`}
                      label={t('weekPlan.startHere')}
                      variant="ghost"
                      onPress={() => startHere(row)}
                    />
                  ) : null}
                </Stack>
              </Stack>
            );
          })}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  where: { flex: 1 },
});
