// One recording on the shared detail layout: its head, the track on a map beside its key figures,
// where its upload stands and its notes. Nothing here uploads or deletes.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { chartDataOf, DETAIL_STREAM_TYPES } from '../activity';
import { activityFormatListed, exportActivityFile, type ActivityFormat } from '../activityFiles';
import { useSingleExport } from '../useSingleExport';
import { ActivityLanes, withPace, type Position } from '../charts/ActivityLanes';
import type { IndexRange } from '../charts/scale';
import { clock, km, localDateTime } from '../format';
import { ActivityMap } from '../map/ActivityMap';
import { useSportName, useUploadStatusName } from '../names';
import { sportMark } from '../preview';
import { knownStatus, uploadTone, type UploadStatus } from '../recordingStatus';
import type { Methods } from '../schema';
import { write, type Route } from '../router';
import { SportGlyph } from '../SportGlyph';
import { Reading } from '../shell/StatePanes';
import { usePageName } from '../shell/pageName';
import {
  Badge,
  Button,
  DetailHeader,
  DetailPage,
  EmptyState,
  Skeleton,
  StatStrip,
  StatTile,
} from '../ui';
import { useQueries, useRead } from '../useRead';

type Recording = NonNullable<Methods['recordings.get']['result']['recording']>;

/** One recording's key figures as tiles, each shown when the phone has it. */
function Figures({ recording }: { recording: Recording }) {
  const { t } = useTranslation();
  const figures: [label: string, value: string | null][] = [
    [t('connectPage.recordings.duration'), clock(recording.durationSeconds)],
    [t('connectPage.facts.distance'), km(recording.distanceMeters)],
    [
      t('connectPage.facts.climbing'),
      recording.elevationGain == null ? null : `${Math.round(recording.elevationGain)} m`,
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
    <section id="recording-status" className="recording-status">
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
      <p className="recording-phone">{t('connectPage.recordings.phoneActions')}</p>
    </section>
  );
}

/**
 * A link to the activity the recording was written under, which opens its own page. A recording
 * the engine holds no activity for has none to open.
 */
function RecordingActivityLink({ recording }: { recording: Recording }) {
  const { t } = useTranslation();
  const key = recording.engineActivityId;
  if (!key) return null;
  return (
    <a id="recording-activity" href={write({ screen: 'activity', id: key, query: [] })}>
      {t('connectPage.library.open')}
    </a>
  );
}

const FORMAT_LABEL = {
  gpx: 'connectPage.activity.exportGpx',
  fit: 'connectPage.activity.exportFit',
} as const satisfies Record<ActivityFormat, ParseKeys>;

/**
 * The activity's GPX and FIT, read from the phone by the key the recording was written under. A
 * recording the engine holds no activity for has no track to ask for, so neither is offered.
 */
function RecordingExports({ recording }: { recording: Recording }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const { busy, run } = useSingleExport();
  const key = recording.engineActivityId;
  if (!key) return null;
  return (
    <>
      {(['gpx', 'fit'] as const).map((format) =>
        activityFormatListed(queries, format) ? (
          <Button
            key={format}
            size="sm"
            busy={busy === format}
            onClick={() => void run(format, () => exportActivityFile(queries, format, key))}
          >
            {t(FORMAT_LABEL[format])}
          </Button>
        ) : null
      )}
    </>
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
  const streams = useRead(
    'activity.streams',
    key === null ? null : { id: key, types: DETAIL_STREAM_TYPES }
  );
  const summary = useRead('activity.summary', key === null ? null : { id: key });
  if (key === null) return null;
  const data = withPace(chartDataOf(streams.data), recording.activityType);
  return (
    <div id="recording-lanes">
      <ActivityLanes
        data={data}
        cadenceUnit={summary.data?.cadenceUnit}
        series={{ loading: streams.loading, error: streams.error, retry: streams.retry }}
        position={props.position}
        onPosition={props.onPosition}
        onRange={props.onRange}
        range={props.range}
        focus={null}
      />
    </div>
  );
}

function RecordingPane({ answer }: { answer: Methods['recordings.get']['result'] }) {
  const { t } = useTranslation();
  const sportName = useSportName();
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
    <DetailPage
      id="recording"
      header={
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
          primary={[
            <RecordingActivityLink key="activity" recording={recording} />,
            <RecordingExports key="exports" recording={recording} />,
          ]}
        />
      }
      mapLabel={t('connectPage.activity.map')}
      map={
        <RecordingMap
          recording={recording}
          position={position}
          onPosition={setPosition}
          range={range}
        />
      }
      chart={<Figures recording={recording} />}
    >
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
    </DetailPage>
  );
}

export function RecordingPage({ route }: { route: Route }) {
  const read = useRead('recordings.get', route.id === null ? null : { id: route.id });
  usePageName(read.data?.recording?.name);
  return <Reading read={read} subject="connectPage.read.subject.recording">
      {(answer) => <RecordingPane answer={answer} />}
    </Reading>;
}
