/**
 * Where an activity sits: the "Where it is" row at the foot of its first tab, and the sheet the
 * row opens, which lists this phone's copy and each service or store with its status. The engine
 * picks every status (`activityPlaces`) and this file picks only the words.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  activities,
  sync,
  FfiPlaceStatus,
  FfiSourceKind,
  FfiThresholdField,
  type FfiScoredAgainst,
  type FfiActivityChange,
  type FfiActivityPlace,
  type FfiActivityPlaces,
  type FfiPlaceHere,
  type FfiPlacesSummary,
  type FfiWatchPlace,
} from 'veloqrs';

import { readAppLabel } from '@/shared/app/appLabel';
import { navigateTo } from '@/shared/app/navigation';
import { openSheet } from '@/shared/app/sheetRequest';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatHeartRate,
  formatLoad,
  formatPower,
  formatShortDate,
} from '@/shared/format/format';
import { useGarminAccountShown } from '@/features/settings/light';
import { uploadRecordingNow } from '@/features/recording';
import {
  readUsbWatchFile,
  useUsbWatchActive,
  useUsbWatchSession,
  usbWatchListing,
} from '@/shared/native/usbWatch';
import { Button } from '@/shared/ui/Button';
import { inform } from '@/shared/ui/dialog';
import { Row } from '@/shared/ui/Row';
import { Stack } from '@/shared/ui/Stack';
import { MetaLine, Txt } from '@/shared/ui/Txt';
import type { TranslationResource } from '@/i18n/types';
import { useOpenOnIntervals } from '../hooks/useOpenOnIntervals';
import {
  PLACE_NAME,
  STATUS_WORDS,
  placesLineOf,
  type PlaceName,
  type StatusName,
} from '../lib/placesLine';
import { listedFileOf, watchRowOf, type WatchHeldFile } from '../lib/watchPlace';

type StatusKey =
  `activity.places.status.${keyof TranslationResource['activity']['places']['status']}`;
type PartKey = keyof TranslationResource['activity']['places']['part'];

/** The link's name for each place, which the shared words are keyed by. */
const KIND_NAME: Record<FfiSourceKind, PlaceName> = {
  [FfiSourceKind.Intervals]: 'intervals',
  [FfiSourceKind.Garmin]: 'garmin',
  [FfiSourceKind.Files]: 'files',
  [FfiSourceKind.Phone]: 'phone',
  [FfiSourceKind.HealthConnect]: 'healthConnect',
  [FfiSourceKind.AppleHealth]: 'appleHealth',
};

/** The link's name for each status, which the shared words are keyed by. */
const STATUS_NAME: Record<FfiPlaceStatus, StatusName> = {
  [FfiPlaceStatus.NotUploaded]: 'notUploaded',
  [FfiPlaceStatus.Waiting]: 'waiting',
  [FfiPlaceStatus.WaitingForWatch]: 'waitingForWatch',
  [FfiPlaceStatus.Uploading]: 'uploading',
  [FfiPlaceStatus.SentNotConfirmed]: 'sentNotConfirmed',
  [FfiPlaceStatus.NeedsPermission]: 'needsPermission',
  [FfiPlaceStatus.UploadFailed]: 'uploadFailed',
  [FfiPlaceStatus.Uploaded]: 'uploaded',
  [FfiPlaceStatus.Listed]: 'listed',
  [FfiPlaceStatus.Gone]: 'gone',
  [FfiPlaceStatus.OtherAccount]: 'otherAccount',
  [FfiPlaceStatus.NotConnected]: 'notConnected',
  [FfiPlaceStatus.CameFromGarmin]: 'cameFromGarmin',
  [FfiPlaceStatus.Read]: 'read',
};

/** The words of a status that names a day, with `{{day}}` in them. */
const DATED_WORDS: Partial<Record<FfiPlaceStatus, StatusKey>> = {
  [FfiPlaceStatus.Uploaded]: 'activity.places.status.uploaded',
  [FfiPlaceStatus.Listed]: 'activity.places.status.listed',
  [FfiPlaceStatus.Gone]: 'activity.places.status.gone',
  [FfiPlaceStatus.Read]: 'activity.places.status.read',
};

/** The name of each part the engine names a giver for. */
const PART_NAME: Record<PartKey, `activity.places.part.${PartKey}`> = {
  body: 'activity.places.part.body',
  cadence: 'activity.places.part.cadence',
  figures: 'activity.places.part.figures',
  heartrate: 'activity.places.part.heartrate',
  laps: 'activity.places.part.laps',
  series: 'activity.places.part.series',
  strength: 'activity.places.part.strength',
  track: 'activity.places.part.track',
  watts: 'activity.places.part.watts',
  zones: 'activity.places.part.zones',
};

/** A part's name, or the engine's word for one this build has no name for. */
function partName(t: TFunction, part: string): string {
  return part in PART_NAME ? t(PART_NAME[part as PartKey]) : part;
}

function day(seconds: number): string {
  return formatShortDate(new Date(seconds * 1000)); // true-instant: when it was read, sent or found gone
}

/** A place's status as the sheet's right-hand side reads it. */
function statusWords(t: TFunction, place: FfiActivityPlace): string {
  if (place.status === FfiPlaceStatus.CameFromGarmin && place.canConnect) {
    return t('activity.places.status.notConnectedShort');
  }
  const dated = DATED_WORDS[place.status];
  if (dated && place.day != null) return t(dated, { day: day(place.day) });
  return t(STATUS_WORDS[STATUS_NAME[place.status]]);
}

/** The row's one line: the one thing needing attention, or every place that holds it. */
function placesLine(t: TFunction, summary: FfiPlacesSummary, garminShown: boolean): string {
  return placesLineOf(
    t,
    {
      heldAt: summary.heldAt.map((kind) => KIND_NAME[kind]),
      attention: summary.attention == null ? null : STATUS_NAME[summary.attention],
    },
    garminShown
  );
}

interface RowProps {
  activityId: string;
  /** The detail read's summary, null until it answers, when the row keeps its place with no value. */
  summary: FfiPlacesSummary | null | undefined;
  /** An unpair in the sheet moved the lift: the page opens the key it answers. */
  onPairingChanged?: ((key: string) => void) | undefined;
}

/** The "Where it is" row, one fixed line at the foot of an activity's first tab. */
export function ActivityPlacesRow({ activityId, summary, onPairingChanged }: RowProps) {
  const { t } = useTranslation();
  const garminShown = useGarminAccountShown();
  const value = summary ? placesLine(t, summary, garminShown) : undefined;
  const open = useCallback(async () => {
    const answer = await openSheet('sheets/activity-changes', { activityId });
    if (answer.kind === 'selected') onPairingChanged?.(answer.value);
  }, [activityId, onPairingChanged]);
  return (
    <Row
      testID="activity-places-row"
      behaviour="navigate"
      value={value}
      valueTestID="activity-places-value"
      accessibilityLabel={
        value ? `${t('activity.places.title')}, ${value}` : t('activity.places.title')
      }
      onPress={() => void open()}
    >
      <Txt role="body" numberOfLines={1}>
        {t('activity.places.title')}
      </Txt>
    </Row>
  );
}

function gaveLine(t: TFunction, gave: readonly string[], only: boolean): string | null {
  if (gave.length === 0) return null;
  if (only) return t('activity.places.gaveEverything');
  return t('activity.places.gave', { parts: gave.map((part) => partName(t, part)).join(', ') });
}

function HereRow({ here, only }: { here: FfiPlaceHere; only: boolean }) {
  const { t } = useTranslation();
  const value =
    here.originalFrom != null
      ? t('activity.places.originalKept')
      : here.addedOn != null
        ? t('activity.places.added', { day: day(here.addedOn) })
        : undefined;
  const gave = gaveLine(t, here.gave, only);
  return (
    <Stack gap="xs" testID="activity-place-here">
      <Row value={value}>
        <Txt role="body">{t('activity.places.onThisPhone')}</Txt>
      </Row>
      {here.recordedHere ? (
        <MetaLine>
          {here.recordedOn != null
            ? t('activity.places.recordedOn', { day: day(here.recordedOn) })
            : t('activity.places.recorded')}
        </MetaLine>
      ) : null}
      {gave ? <MetaLine>{gave}</MetaLine> : null}
    </Stack>
  );
}

interface PlaceRowProps {
  activityId: string;
  place: FfiActivityPlace;
  only: boolean;
  garminUnresolved: boolean;
  onUploaded: () => void;
}

function PlaceRow({ activityId, place, only, garminUnresolved, onUploaded }: PlaceRowProps) {
  const { t } = useTranslation();
  const [uploading, setUploading] = useState(false);
  const gave = gaveLine(t, place.gave, only);
  const notes: string[] = [];
  if (place.status === FfiPlaceStatus.CameFromGarmin)
    notes.push(t('activity.places.cameFromGarmin'));
  if (place.kind === FfiSourceKind.Garmin && garminUnresolved) {
    notes.push(t('activity.places.garminUnresolved'));
  }
  if (place.reason && place.status === FfiPlaceStatus.UploadFailed) {
    notes.push(t('activity.places.failedReason', { reason: place.reason }));
  }
  const writer = place.writer ? readAppLabel(place.writer) : null;
  if (writer) notes.push(t('activity.places.writtenBy', { app: writer }));
  if (place.copies >= 2) notes.push(t('activity.places.twice'));
  if (place.withheld) notes.push(t('activity.places.withheld'));
  const openThere = useOpenOnIntervals(place.openRef);
  return (
    <Stack gap="xs" testID={`activity-place-${place.kind}`}>
      <Row value={statusWords(t, place)} valueTestID={`activity-place-${place.kind}-status`}>
        <Txt role="body">{t(PLACE_NAME[KIND_NAME[place.kind]])}</Txt>
      </Row>
      {notes.map((note) => (
        <MetaLine key={note}>{note}</MetaLine>
      ))}
      {gave ? <MetaLine>{gave}</MetaLine> : null}
      {openThere ? (
        <Button
          label={t('activity.places.open')}
          variant="secondary"
          size="sm"
          testID="activity-place-open"
          onPress={openThere}
        />
      ) : null}
      {place.canUpload ? (
        <Button
          label={
            place.status === FfiPlaceStatus.NotUploaded || place.status === FfiPlaceStatus.Gone
              ? t('activity.places.uploadNow')
              : t('activity.places.retryUpload')
          }
          variant="secondary"
          size="sm"
          loading={uploading}
          testID="activity-place-upload"
          onPress={async () => {
            setUploading(true);
            try {
              await uploadRecordingNow(activityId);
            } finally {
              setUploading(false);
              onUploaded();
            }
          }}
        />
      ) : null}
      {place.canConnect ? (
        <Button
          label={t('activity.places.connectGarmin')}
          variant="secondary"
          size="sm"
          testID="activity-place-connect"
          onPress={() => navigateTo('/garmin-connector')}
        />
      ) : null}
    </Stack>
  );
}

interface WatchProps {
  activityId: string;
  watch: FfiWatchPlace | undefined;
  originalKept: boolean;
}

/** The watch's row: when its file was read, whether the connected watch lists it now, and the download. */
function WatchPlaceRow({ activityId, watch, originalKept }: WatchProps) {
  const { t } = useTranslation();
  const active = useUsbWatchActive();
  const state = useUsbWatchSession((s) => s.state);
  // Answers carry the key they were read under, so a change of activity or watch state drops them without a reset in the effect.
  const key = `${activityId}|${active}|${state}`;
  const [answer, setAnswer] = useState<{ key: string; file: WatchHeldFile | null } | null>(null);
  const [askedKey, setAskedKey] = useState<string | null>(null);
  const listed = answer?.key === key ? answer.file : null;
  const asked = askedKey === key;
  useEffect(() => {
    const listing = active && state !== 'absent' ? usbWatchListing() : null;
    if (!listing) return undefined;
    let live = true;
    void sync.watchFiles(listing.device, listing.files).then((answers) => {
      if (live) setAnswer({ key, file: listedFileOf(activityId, answers) });
    });
    return () => {
      live = false;
    };
  }, [activityId, active, state, key]);
  const row = watchRowOf({ ...(watch && { watch }), originalKept }, state, active, listed);
  if (!row) return null;
  const words =
    row.say === 'onNow'
      ? t('activity.places.watch.onNow')
      : watch
        ? t('activity.places.watch.readOn', { day: day(watch.readAt) })
        : '';
  const file = row.download;
  return (
    <Stack gap="xs" testID="activity-place-watch">
      <Row value={words} valueTestID="activity-place-watch-status">
        <Txt role="body">{t('activity.places.watch.name')}</Txt>
      </Row>
      {file ? (
        <Button
          label={t(asked ? 'activity.places.watch.downloading' : 'activity.places.watch.download')}
          variant="secondary"
          size="sm"
          loading={asked}
          testID="activity-place-watch-download"
          onPress={() => {
            setAskedKey(key);
            readUsbWatchFile(file.folder, file.name);
          }}
        />
      ) : null}
    </Stack>
  );
}

type LiftRefusal = Extract<
  Awaited<ReturnType<typeof activities.partLift>>,
  { ok: false }
>['reason'];

const REFUSAL_KEYS: Record<
  LiftRefusal,
  `strength.refusal.${keyof TranslationResource['strength']['refusal']}`
> = {
  notPhoneLift: 'strength.refusal.notPhoneLift',
  notPartner: 'strength.refusal.notPartner',
  notPaired: 'strength.refusal.notPaired',
  noFile: 'strength.refusal.noFile',
  notReady: 'strength.refusal.notReady',
  other: 'strength.refusal.other',
};

type FigureKey =
  `activity.places.changes.figure.${keyof TranslationResource['activity']['places']['changes']['figure']}`;
type CauseKey =
  `activity.places.changes.cause.${keyof TranslationResource['activity']['places']['changes']['cause']}`;

/** The name each recorded figure is listed under. */
const FIGURE_NAME: Record<string, FigureKey> = {
  distance: 'activity.places.changes.figure.distance',
  moving_time: 'activity.places.changes.figure.moving_time',
  climb: 'activity.places.changes.figure.climb',
  load: 'activity.places.changes.figure.load',
  average_heart_rate: 'activity.places.changes.figure.average_heart_rate',
  average_power: 'activity.places.changes.figure.average_power',
};

/** Why a change was made, by the engine's token. */
const CAUSE_WORDS: Record<string, CauseKey> = {
  source_sent: 'activity.places.changes.cause.source_sent',
  source_withdrew: 'activity.places.changes.cause.source_withdrew',
  measured_again: 'activity.places.changes.cause.measured_again',
  fuller_file: 'activity.places.changes.cause.fuller_file',
  section_drawn_from: 'activity.places.changes.cause.section_drawn_from',
  held_by_another_source: 'activity.places.changes.cause.held_by_another_source',
  athletes_own_words: 'activity.places.changes.cause.athletes_own_words',
};

/** A figure's value as the app shows it, in the athlete's units. */
function figureValue(field: string, raw: string, isMetric: boolean): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  switch (field) {
    case 'distance':
      return formatDistance(value, isMetric);
    case 'moving_time':
      return formatDuration(value);
    case 'climb':
      return formatElevation(value, isMetric);
    case 'load':
      return formatLoad(value);
    case 'average_heart_rate':
      return formatHeartRate(value);
    case 'average_power':
      return formatPower(value);
    default:
      return raw;
  }
}

/** One change as a sentence, or null for an event this build has no words for. */
function changeWords(t: TFunction, change: FfiActivityChange, isMetric: boolean): string | null {
  const causeKey =
    change.cause && Object.hasOwn(CAUSE_WORDS, change.cause)
      ? CAUSE_WORDS[change.cause]
      : undefined;
  const why = causeKey ? t(causeKey) : null;
  const named = change.source != null ? t(PLACE_NAME[KIND_NAME[change.source]]) : '';
  let line: string | null = null;
  switch (change.event) {
    case 'figure_changed': {
      const field = change.field ?? '';
      const figureKey = Object.hasOwn(FIGURE_NAME, field) ? FIGURE_NAME[field] : undefined;
      if (!figureKey || change.before == null) return null;
      line =
        change.after == null
          ? t('activity.places.changes.figureBlank', {
              figure: t(figureKey),
              before: figureValue(field, change.before, isMetric),
            })
          : t('activity.places.changes.figureNow', {
              figure: t(figureKey),
              before: figureValue(field, change.before, isMetric),
              after: figureValue(field, change.after, isMetric),
            });
      break;
    }
    case 'left_source':
      line = t('activity.places.changes.left', { source: named });
      break;
    case 'returned':
      line = t('activity.places.changes.returned', { source: named });
      break;
    case 'joined':
      line = t('activity.places.changes.joined');
      break;
    case 'separated':
      line = t('activity.places.changes.separated');
      break;
    default:
      return null;
  }
  return why ? `${line} ${why}` : line;
}

/** The threshold figures a scored-against line can name. */
const SCORED_FIELD: Partial<
  Record<FfiThresholdField, `activity.places.changes.scored.${'ftp' | 'thresholdHr' | 'maxHr'}`>
> = {
  [FfiThresholdField.Ftp]: 'activity.places.changes.scored.ftp',
  [FfiThresholdField.ThresholdHr]: 'activity.places.changes.scored.thresholdHr',
  [FfiThresholdField.MaxHr]: 'activity.places.changes.scored.maxHr',
};

/** The thresholds this activity was first scored against: the figures only, never a verdict. */
function ScoredAgainstGroup({ scored }: { scored: readonly FfiScoredAgainst[] }) {
  const { t } = useTranslation();
  const lines = scored.flatMap((figure) => {
    const key = SCORED_FIELD[figure.field];
    if (!key) return [];
    const heartRate = figure.field !== FfiThresholdField.Ftp;
    const show = heartRate ? formatHeartRate : formatPower;
    return [
      t('activity.places.changes.scored.line', {
        figure: t(key),
        after: show(figure.after),
        before: show(figure.before),
      }),
    ];
  });
  if (lines.length === 0) return null;
  return (
    <Stack gap="xs" testID="activity-scored-against">
      <Txt role="sectionTitle">{t('activity.places.changes.scored.title')}</Txt>
      {lines.map((line) => (
        <Txt key={line} role="body">
          {line}
        </Txt>
      ))}
      <MetaLine>{t('activity.places.changes.scored.first')}</MetaLine>
    </Stack>
  );
}

function ChangesGroup({ changes }: { changes: readonly FfiActivityChange[] }) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const lines = changes
    .map((change) => ({ change, words: changeWords(t, change, isMetric) }))
    .filter((line): line is { change: FfiActivityChange; words: string } => line.words != null);
  return (
    <Stack gap="xs" testID="activity-changes">
      <Txt role="sectionTitle">{t('activity.places.changes.title')}</Txt>
      {lines.length === 0 ? (
        <MetaLine testID="activity-changes-none">{t('activity.places.changes.none')}</MetaLine>
      ) : (
        lines.map(({ change, words }) => (
          <Row key={`${change.day}-${words}`} value={day(change.day)}>
            <Txt role="body">{words}</Txt>
          </Row>
        ))
      )}
    </Stack>
  );
}

interface SheetProps {
  activityId: string;
  /** The lift was unpaired: the key the page should open. */
  onUnpaired: (key: string) => void;
}

/** The places of one activity, read from the engine each time the sheet opens. */
export function ActivityPlacesList({ activityId, onUnpaired }: SheetProps) {
  const { t } = useTranslation();
  const garminShown = useGarminAccountShown();
  const [read, setRead] = useState<FfiActivityPlaces | null>(null);
  const reload = useCallback(() => {
    void activities.activityPlaces(activityId).then((answer) => setRead(answer ?? null));
  }, [activityId]);
  useEffect(reload, [reload]);
  if (!read) return null;

  const places = read.places.filter((place) => garminShown || place.kind !== FfiSourceKind.Garmin);
  const givers = [read.here.gave, ...places.map((place) => place.gave)].filter(
    (gave) => gave.length > 0
  );
  const only = givers.length === 1;
  return (
    <Stack gap="md" testID="activity-places">
      {read.linkedSources >= 2 ? (
        <Stack gap="xs">
          <Row
            testID="activity-places-linked"
            action={
              read.liftCanPart === true ? (
                <Button
                  label={t('strength.unpair')}
                  variant="secondary"
                  size="sm"
                  testID="lift-unpair"
                  onPress={async () => {
                    const parted = await activities.partLift(activityId);
                    if (parted.ok) onUnpaired(activityId);
                    else
                      inform({
                        title: t('strength.unpairFailed'),
                        message: t(REFUSAL_KEYS[parted.reason]),
                      });
                  }}
                />
              ) : undefined
            }
          >
            <Txt role="body">{t('activity.places.linked', { count: read.linkedSources })}</Txt>
          </Row>
          {read.liftCanPart === false ? (
            <MetaLine testID="lift-cannot-unpair">{t('strength.cannotUnpair')}</MetaLine>
          ) : null}
        </Stack>
      ) : null}
      <HereRow here={read.here} only={only} />
      {places.map((place) => (
        <PlaceRow
          key={place.kind}
          activityId={activityId}
          place={place}
          only={only}
          garminUnresolved={read.garminUnresolved}
          onUploaded={reload}
        />
      ))}
      <WatchPlaceRow
        activityId={activityId}
        watch={read.watch ?? undefined}
        originalKept={read.originalKept}
      />
      <ScoredAgainstGroup scored={read.scoredAgainst} />
      <ChangesGroup changes={read.changes} />
    </Stack>
  );
}
