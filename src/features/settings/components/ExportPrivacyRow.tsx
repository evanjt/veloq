/**
 * How much of a track around home a bulk export leaves behind.
 *
 * The engine trims the ends of a track around a configured home and does
 * nothing without one, so this row is the only thing that turns the protection
 * on. The home is offered rather than assumed: the densest cluster of track
 * endpoints is a good guess and not an answer, and a trim aimed at the wrong
 * place protects nothing while looking as though it does.
 */

import { settings } from 'veloqrs';
import React, { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useMetricSystem } from '@/shared/app';
import { formatElevation } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import { HomeRadiusMap, type LngLat } from '@/features/maps';
import { engineErrorTag } from '@/shared/native/engineError';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useEngineReady } from '@/shared/native/useEngineReady';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import type { ExportPrivacyPreview } from 'veloqrs';
import { spacing } from '@/theme';
import { Button, ToggleButtonRow } from '@/shared/ui/Button';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { InfoButton } from '@/shared/ui/InfoButton';
import { NavRow } from '@/shared/ui/NavRow';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { writeSettingNow, writeSettingsNow } from '@/shared/storage/settingsStorage';

const HOME_LAT_KEY = '__export_home_lat';
const HOME_LNG_KEY = '__export_home_lng';
const RADIUS_KEY = '__export_privacy_radius_m';
/** The radius the trim last had on, kept while the radius row reads 0 for off. */
const LAST_RADIUS_KEY = '__export_privacy_last_radius_m';
/** Set when the athlete chose to leave the start and end out with no home. */
const HOME_CHOSEN_KEY = '__export_home_chosen';

/** Measured: 100 m touches 2 sections of 177 and dissolves none. */
const DEFAULT_RADIUS_M = 100;

/**
 * The radii offered. Metres alone say nothing, so each one is shown with the
 * number of rides it reaches, which is what makes the choice concrete.
 */
const RADIUS_CHOICES_M = [100, 250, 500] as const;

/**
 * The guess and the ride count only advise: the trim applies at export
 * whatever they say. A failed read leaves them off the row rather than taking
 * the backup screen around it to its fallback.
 */
function advisory<T>(what: string, read: () => T | null | undefined): T | null {
  try {
    return read() ?? null;
  } catch (error) {
    console.warn(`[ExportPrivacy] Could not ${what}:`, engineErrorTag(error) ?? error);
    return null;
  }
}

/** The stored home, radius and what goes with them: five settings rows, with nothing else on the backup screen read. */
function readStoredHome() {
  return {
    lat: settings.getSetting(HOME_LAT_KEY),
    lng: settings.getSetting(HOME_LNG_KEY),
    radius: settings.getSetting(RADIUS_KEY),
    chosen: settings.getSetting(HOME_CHOSEN_KEY),
    last: settings.getSetting(LAST_RADIUS_KEY),
  };
}

/** A whole percentage, never 0 for a share that is not zero. */
export function endpointSharePercent(share: number): number {
  if (!(share > 0)) return 0;
  return Math.min(100, Math.max(1, Math.round(share * 100)));
}

/**
 * The one row the backup screen shows for the export home: its value is the
 * state, the radius or Not set. It opens the map, suggestion and controls in a
 * sheet, and reads the state again when the sheet closes.
 */
export function HomePrivacyRow() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const openSheet = useSheetOpener();
  const readScreen = useEngineRead(['cutoverSettled']);
  const [generation, setGeneration] = useState(0);
  const trim = useMemo(() => {
    const stored = readScreen(readStoredHome);
    const homeSet = Boolean(stored.lat && stored.lng);
    const metres = Number(stored.radius ?? '0');
    // With no home, a radius the athlete chose leaves each end out, which the engine does too.
    const trims = homeSet || stored.chosen != null;
    return trims && metres > 0 ? { metres, aroundHome: homeSet } : null;
    // `generation` re-reads after the sheet closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `generation` is read by no line of the body, it only forces the re-read
  }, [readScreen, generation]);

  const open = useCallback(async () => {
    await openSheet('sheets/home-privacy', null);
    setGeneration((g) => g + 1);
  }, [openSheet]);

  return (
    <NavRow
      testID="export-privacy-nav"
      icon="home-map-marker"
      title={t('settings.exportPrivacyRowTitle', 'Leave home out')}
      subtitle={
        trim
          ? trim.aroundHome
            ? formatElevation(trim.metres, isMetric)
            : t('settings.exportPrivacyEndsLeftOut', {
                defaultValue: 'Start and end left out, {{radius}}',
                radius: formatElevation(trim.metres, isMetric),
              })
          : t('settings.exportPrivacyNotSet', 'Not set')
      }
      onPress={() => void open()}
    />
  );
}

/** The map, suggestion and controls for the export home, the body of the home privacy sheet. */
export function ExportPrivacyRow() {
  const isMetric = useMetricSystem();
  const { t } = useTranslation();

  // Read through, rather than copied into state on mount: what is stored is
  // the truth until the athlete changes it, and the two edits below are the
  // only things that do.
  const ready = useEngineReady();
  const readScreen = useEngineRead(['cutoverSettled']);
  const stored = useMemo(() => {
    const data = readScreen(readStoredHome);
    const lat = data.lat;
    const lng = data.lng;
    const hasHome = Boolean(lat && lng);
    const radius = Number(data.radius ?? '0');
    const last = Number(data.last ?? '0');
    return {
      hasHome,
      home: lat && lng ? { lat: Number(lat), lng: Number(lng) } : null,
      radius,
      // The radius the switch turns back on, held while the trim is off.
      last: last > 0 ? last : null,
      // No radius row is a question never answered, which the engine answers by cutting each end.
      unanswered: data.radius == null,
      // With no home, a chosen radius cuts the ends, so it is on whether or not a home is set.
      enabled: radius > 0 && (hasHome || data.chosen != null),
      // Clustering every ride's start is worked out only for the sheet that offers it.
      suggestion: hasHome
        ? null
        : advisory('read the suggested home', () => settings.getExportHomeSuggestion()),
    };
  }, [readScreen]);

  const [confirmedHome, setConfirmedHome] = useState<LngLat | null>(null);
  const [toggled, setToggled] = useState<boolean | null>(null);

  const [radius, setRadius] = useState<number | null>(null);

  const confirmed = stored.hasHome || confirmedHome !== null;
  const enabled = toggled ?? stored.enabled;
  const suggestion = stored.suggestion;
  const activeRadius = enabled ? (radius ?? stored.radius ?? DEFAULT_RADIUS_M) : 0;

  // The home the preview is measured against: what is stored, or what was just
  // confirmed in this render pass and not yet read back.
  const home = useMemo(() => {
    if (confirmedHome) return { lat: confirmedHome[1], lng: confirmedHome[0] };
    return stored.home;
  }, [stored.home, confirmedHome]);

  // What the map draws: the home if there is one, else the guess on offer. The
  // circle in the off position is what turning it on would cover.
  const mapHome = useMemo<LngLat | null>(() => {
    if (home) return [home.lng, home.lat];
    return suggestion ? [suggestion.longitude, suggestion.latitude] : null;
  }, [home, suggestion]);
  // Off, the row describes and draws the radius the switch would turn back on.
  const mapRadius = activeRadius > 0 ? activeRadius : (radius ?? stored.last ?? DEFAULT_RADIUS_M);

  // Measured at the radius the map draws, so off it still shows the zone the
  // switch would apply; the count is only worded when the trim is on.
  const preview: ExportPrivacyPreview | null = useMemo(() => {
    if (!mapHome || !ready) return null;
    return advisory('preview the trim', () =>
      settings.exportPrivacyPreview(mapHome[1], mapHome[0], mapRadius)
    );
  }, [ready, mapHome, mapRadius]);
  const zone = useMemo(
    () =>
      preview && preview.zoneRadiusM > 0
        ? { centre: [preview.zoneLng, preview.zoneLat] as LngLat, radiusM: preview.zoneRadiusM }
        : undefined,
    [preview]
  );

  // Placing the pin and confirming the guess are the same two writes.
  const handleMove = useCallback((next: LngLat) => {
    if (!writeSettingsNow({ [HOME_LAT_KEY]: String(next[1]), [HOME_LNG_KEY]: String(next[0]) }))
      return;
    setConfirmedHome(next);
  }, []);

  const handleConfirm = useCallback(() => {
    if (!suggestion) return;
    handleMove([suggestion.longitude, suggestion.latitude]);
  }, [suggestion, handleMove]);

  const handleToggle = useCallback(
    (next: boolean) => {
      // Off is a zero radius, which is the engine's own off, and needs no home. On needs one,
      // since a radius with no home and no choice trims nothing.
      if (next && !confirmed) return;
      if (next) {
        if (!writeSettingNow(RADIUS_KEY, String(mapRadius))) return;
        setRadius(mapRadius);
      } else {
        // The radius being left is kept beside the zero, so the switch can put it back.
        if (!writeSettingsNow({ [RADIUS_KEY]: '0', [LAST_RADIUS_KEY]: String(mapRadius) })) return;
        setRadius(mapRadius);
      }
      setToggled(next);
    },
    [confirmed, mapRadius]
  );

  const handleRadius = useCallback((metres: number) => {
    if (!writeSettingNow(RADIUS_KEY, String(metres))) return;
    setRadius(metres);
    setToggled(true);
  }, []);

  return (
    <View style={styles.block} testID="export-privacy-row">
      {/* A switch held off by a missing home looks like any switch that is off, so
          the row reads as inactive until there is a home to trim around. */}
      <SwitchRow
        icon="home-map-marker"
        title={t('settings.exportPrivacyTitle', 'Leave home out of exports')}
        description={
          confirmed
            ? undefined
            : enabled
              ? t('settings.exportPrivacyEndsDescription', {
                  defaultValue:
                    'The start and end of every activity file are left out, {{radius}} each. Set a home to trim around it instead.',
                  radius: formatElevation(activeRadius, isMetric),
                })
              : mapHome
                ? t(
                    'settings.exportPrivacyNeedsHome',
                    'Off until a home is set. Use the suggested place below, or tap the map.'
                  )
                : t('settings.exportPrivacyNeedsHomeNoSuggestion', 'Off until a home is set.')
        }
        value={enabled}
        onValueChange={handleToggle}
        disabled={!confirmed && !enabled}
        accessory={
          <InfoButton
            testID="export-privacy-info"
            title={t('settings.exportPrivacyTitle', 'Leave home out of exports')}
            message={[
              t('settings.exportPrivacyDescription', {
                defaultValue:
                  'Trims the start and end of each track within {{radius}} of home. Only the exported copy is shortened.',
                radius: formatElevation(mapRadius, isMetric),
              }),
              t('settings.exportPrivacyMoveHint', 'Tap the map to move home.'),
            ].join('\n\n')}
          />
        }
        testID="export-privacy-switch"
        titleTestID="export-privacy-title"
        descriptionTestID="export-privacy-needs-home"
      />

      {mapHome ? (
        <View style={styles.indented}>
          <HomeRadiusMap
            home={mapHome}
            radiusM={mapRadius}
            zone={zone}
            onMove={handleMove}
            testID="export-privacy-map"
          />
        </View>
      ) : null}

      {!confirmed && suggestion ? (
        <Stack row gap="sm" style={styles.indented} testID="export-privacy-home">
          <Txt role="caption" tone="secondary" style={styles.suggestionText}>
            {t('settings.exportPrivacySuggested', {
              defaultValue:
                'Most of your rides start near one place, {{count}} of them. {{share}} of all ride ends.',
              count: suggestion.activityCount,
              share: formatPercent(endpointSharePercent(suggestion.endpointShare), 0),
            })}
          </Txt>
          <Button
            testID="export-privacy-confirm"
            label={t('settings.exportPrivacyConfirm', 'Use it as home')}
            variant="secondary"
            size="sm"
            onPress={handleConfirm}
          />
        </Stack>
      ) : null}

      {confirmed && preview ? (
        <Txt role="caption" tone="secondary" style={styles.indented} testID="export-privacy-count">
          {enabled
            ? t('settings.exportPrivacyCount', {
                defaultValue:
                  'Shortens {{touched}} of {{total}} rides at {{radius}}. Nothing is deleted.',
                touched: preview.touched,
                total: preview.withTrack,
                radius: formatElevation(activeRadius, isMetric),
              })
            : stored.unanswered
              ? t(
                  'settings.exportPrivacyUnanswered',
                  'Not chosen yet. Until you choose, each activity file leaves out its start and end.'
                )
              : t(
                  'settings.exportPrivacyNothingTrimmed',
                  'Nothing is trimmed. Exports carry the full track.'
                )}
        </Txt>
      ) : null}

      {confirmed && enabled ? (
        <View style={styles.indented} testID="export-privacy-radius">
          <ToggleButtonRow
            value={String(activeRadius)}
            onValueChange={(value) => handleRadius(Number(value))}
            options={RADIUS_CHOICES_M.map((metres) => ({
              value: String(metres),
              testID: `export-privacy-radius-${metres}`,
              label: formatElevation(metres, isMetric),
            }))}
          />
        </View>
      ) : null}

      {!confirmed && !suggestion && (
        <Txt
          role="caption"
          tone="secondary"
          style={styles.indented}
          testID="export-privacy-no-home"
        >
          {t(
            'settings.exportPrivacyNoSuggestion',
            'Not enough rides yet to work out where home is.'
          )}
        </Txt>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingBottom: spacing.sm, gap: spacing.sm },
  indented: { paddingHorizontal: spacing.md },
  suggestionText: { flex: 1 },
});
