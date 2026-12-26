// One recording: its facts line, its key figures as a strip of tiles, the track on a map at the
// page's width, where its upload stands, its lanes and its notes. Nothing here uploads or deletes;
// the recordings list says so once.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { chartDataOf, streamsAsk } from '../activity';
import { PACKED_STREAMS_FROM } from '../link';
import { activityExportItems } from '../activityExportItems';
import { useSingleExport } from '../useSingleExport';
import { ActivityLanes, withPace, type Position } from '../charts/ActivityLanes';
import type { IndexRange } from '../charts/scale';
import { totalClock, km, localDateTime, climb } from '../format';
import { ActivityMap } from '../map/ActivityMap';
import { useSportName, useUploadStatusName } from '../names';
import { sportMark } from '../preview';
import { knownStatus, uploadTone, type UploadStatus } from '../recordingStatus';
import { RangeFigures } from './ActivityPage';
import { LibraryFrame } from './LibraryFrame';
import type { Methods } from '../schema';
import { write, type Route } from '../router';
import { SportGlyph } from '../SportGlyph';
import { Reading } from '../shell/StatePanes';
import { usePageName } from '../shell/pageName';
import {
  Badge,
  Card,
  DetailHeader,
  EmptyState,
  Skeleton,
  StatStrip,
  StatTile,
  ExportMenu,
  type MenuItem,
} from '../ui';
import { useQueries, useRead } from '../useRead';

type Recording = NonNullable<Methods['recordings.get']['result']['recording']>;

/** One recording's key figures as tiles, each shown when the phone has it. */
function Figures({ recording }: { recording: Recording }) {
  const { t } = useTranslation();
  const figures: [label: string, value: string | null][] = [
    [t('connectPage.recordings.duration'), totalClock(recording.durationSeconds)],
    [t('connectPage.facts.distance'), km(recording.distanceMeters)],
    [
      t('connectPage.facts.climbing'),
      recording.elevationGain == null ? null : climb(recording.elevationGain),
    ],
    [
      t('connectPage.facts.averageHr'),
      recording.avgHeartrate == null ? null : `${Math.round(recording.avgHeartrate)} bpm`,
    ],
  ];
  return (
    <StatStrip id="recording-stats" label={t('connectPage.activity.facts')}>
      {figures
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <StatTile key={label} label={label} value={value} />
        ))}
    </StatStrip>
  );
}

/**
 * The track the engine holds under the recording's key. A recording the engine holds no activity
 * for has no track to draw, so the map pane says so rather than drawing nothing.
 */
function RecordingMap(props: {
  recording: Recording;
  position: Position | null;
  onPosition: (position: Position | null) => void;
  range: IndexRange | null;
}) {
  const { recording } = props;
  const { t } = useTranslation();
  const queries = useQueries();
  const key = recording.engineActivityId;
  if (!key) return <EmptyState title={t('connectPage.recordings.noTrack')} />;
  return (
    <ActivityMap
      id={key}
      revision={0}
      queries={queries}
      position={props.position}
      onPosition={props.onPosition}
      range={props.range}
      litSection={null}
      onLitSection={() => undefined}
      compare={[]}
    />
  );
}

/** Where the upload stands and what the phone does next. Nothing here changes it. */
function UploadPanel({ recording }: { recording: Recording }) {
  const { t } = useTranslation();
  const statusName = useUploadStatusName();
  const status: UploadStatus = knownStatus(recording.uploadStatus);
  return (
    <Card
      id="recording-status"
      className="recording-status"
      label={t('connectPage.recordings.upload')}
    >
      <h3 className="panel-title">{t('connectPage.recordings.upload')}</h3>
      <p>
        <Badge tone={uploadTone(status)}>{statusName(status)}</Badge>
      </p>
      <p>{t(`connectPage.recordings.next.${status}` as ParseKeys)}</p>
      {recording.lastError ? (
        <p className="recording-error">
          {t('connectPage.recordings.lastError')}: {recording.lastError}
        </p>
      ) : null}
    </Card>
  );
}

/**
 * The menu item that opens the activity the recording was written under. A recording
 * the engine holds no activity for has none to open, so the item is drawn disabled with
 * the reason, and the menu is still drawn.
 */
function recordingActivityItems(
  recording: Recording,
  label: string,
  unavailable: string
): MenuItem[] {
  const key = recording.engineActivityId;
  if (!key) {
    return [
      { id: 'recording-activity', label, disabled: true, hint: unavailable, onSelect: () => {} },
    ];
  }
  return [
    {
      id: 'recording-activity',
      label,
      href: write({ screen: 'activity', id: key, query: [] }),
      onSelect: () => {},
    },
  ];
}

/**
 * The recording's header. Its Export menu is read from the phone by the key the recording was
 * written under; a recording the engine holds no activity for has no track to ask for, so none is
 * offered.
 */
function RecordingHeader({ recording }: { recording: Recording }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const queries = useQueries();
  const { busy, run } = useSingleExport();
  const key = recording.engineActivityId;
  const preview = useRead('activity.preview', key ? { id: key } : null);
  const exportItems = key
    ? activityExportItems({ t, queries, id: key, facts: preview.data, run })
    : [];
  return (
    <DetailHeader
      id="recording-header"
      metaId="recording-when"
      glyph={
        <SportGlyph
          family={sportMark(recording.activityType).family}
          label={recording.activityType}
        />
      }
      meta={[localDateTime(recording.startTime), sportName(recording.activityType)]
        .filter(Boolean)
        .join(' · ')}
      note={t('connectPage.recordings.provenance')}
      actionsLabel={t('connectPage.activity.actions')}
      exportItems={exportItems}
      exports={
        <ExportMenu
          label={t('connectPage.exportMenu.label')}
          busy={busy !== null}
          items={exportItems}
        />
      }
      menu={{
        label: t('connectPage.activity.actions'),
        trigger: t('connectPage.activity.more'),
        groups: {
          open: recordingActivityItems(
            recording,
            t('connectPage.library.open'),
            t('connectPage.recordings.noActivity')
          ),
        },
      }}
    />
  );
}

/**
 * The recording's streams as lanes, read for the engine activity it was written under. A
 * recording with no engine activity has no streams, and no lanes are drawn.
 */
function RecordingLanes(props: {
  recording: Recording;
  position: Position | null;
  onPosition: (position: Position | null) => void;
  range: IndexRange | null;
  onRange: (range: IndexRange | null) => void;
}) {
  const { recording } = props;
  const key = recording.engineActivityId ?? null;
  const queries = useQueries();
  const streams = useRead('activity.streams', key === null ? null : streamsAsk(queries, key));
  const summary = useRead('activity.summary', key === null ? null : { id: key });
  if (key === null) return null;
  const data = withPace(
    chartDataOf(streams.data, queries.speaks(PACKED_STREAMS_FROM)),
    recording.activityType
  );
  return (
    <div id="recording-lanes">
      <ActivityLanes
        data={data}
        cadenceUnit={summary.data?.cadenceUnit}
        sportType={recording.activityType}
        series={{ loading: streams.loading, error: streams.error, retry: streams.retry }}
        position={props.position}
        onPosition={props.onPosition}
        onRange={props.onRange}
        focus={null}
      />
      {props.range ? <RangeFigures id={key} range={props.range} /> : null}
    </div>
  );
}

function RecordingPane({ answer }: { answer: Methods['recordings.get']['result'] }) {
  const { t } = useTranslation();
  const recording = answer?.recording;
  const [position, setPosition] = useState<Position | null>(null);
  const [range, setRange] = useState<IndexRange | null>(null);
  if (!recording) {
    return (
      <section id="recording">
        {answer ? (
          <EmptyState title={t('connectPage.recordings.notFound')} />
        ) : (
          <Skeleton label={t('connectPage.routes.reading')} />
        )}
      </section>
    );
  }
  return (
    <section id="recording" data-kit="detail-page">
      <div id="detail-header">
        <RecordingHeader recording={recording} />
      </div>
      <Figures recording={recording} />
      <div id="recording-map" className="pane" aria-label={t('connectPage.activity.map')}>
        <RecordingMap
          recording={recording}
          position={position}
          onPosition={setPosition}
          range={range}
        />
      </div>
      <UploadPanel recording={recording} />
      <RecordingLanes
        recording={recording}
        position={position}
        onPosition={setPosition}
        range={range}
        onRange={setRange}
      />
      {recording.notes ? (
        <section id="recording-notes">
          <h3 className="panel-title">{t('connectPage.recordings.notes')}</h3>
          <p>{recording.notes}</p>
        </section>
      ) : null}
    </section>
  );
}

export function RecordingPage({ route }: { route: Route }) {
  const read = useRead('recordings.get', route.id === null ? null : { id: route.id });
  usePageName(read.data?.recording?.name);
  return (
    <LibraryFrame current="#/recordings">
      <Reading read={read} subject="connectPage.read.subject.recording">
        {(answer) => <RecordingPane key={route.id ?? ''} answer={answer} />}
      </Reading>
    </LibraryFrame>
  );
}
