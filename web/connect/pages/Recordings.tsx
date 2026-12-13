// The recordings on this phone: one table, newest first, sorted by the column
// the hash names, with the focused recording previewed at the right. Uploads and
// deletes stay on the phone, so the page only reads, and says so once.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { totalClock, km, localDateTime } from '../format';
import { go, replaceRoute, write, type Route } from '../router';
import {
  nextOrder,
  orderRows,
  readTableOrder,
  sortProp,
  writeTableOrder,
  type OrderValue,
} from '../tableOrder';
import type { Methods } from '../schema';
import { useSportName, useUploadStatusName } from '../names';
import { knownStatus, uploadTone } from '../recordingStatus';
import { Reading } from '../shell/StatePanes';
import {
  Badge,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  LinkButton,
  PreviewFrame,
  type Column,
} from '../ui';
import { useSelectionExport } from '../useSelectionExport';
import { filterCount, matchesFilter, readFilterText, withFilterText } from '../ui/filterText';
import { useFilterDraft } from '../useFilterDraft';
import { useTableLabels } from '../tableLabels';
import { useRead } from '../useRead';
import { LibraryFrame } from './LibraryFrame';

type Recording = Methods['recordings.list']['result']['recordings'][number];

const COLUMNS = ['name', 'started', 'sport', 'distance', 'duration', 'upload', 'error'] as const;
type RecordingColumn = (typeof COLUMNS)[number];

/** Newest first, which is the order the phone answers in. */
const DEFAULT = { column: 'started', descending: true } as const;

/** The columns whose first sort is largest first. */
const DESCENDING_FIRST: readonly RecordingColumn[] = ['started', 'distance', 'duration'];

/** The focused recording: its name, when and what, its figures and the link that opens it. */
function RecordingPreview({ row }: { row: Recording }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const statusName = useUploadStatusName();
  const figures: [string, string | null][] = [
    [t('connectPage.columns.distance'), km(row.distanceMeters)],
    [t('connectPage.recordings.duration'), totalClock(row.durationSeconds)],
    [
      t('connectPage.facts.climbing'),
      row.elevationGain == null ? null : `${Math.round(row.elevationGain)} m`,
    ],
    [t('connectPage.recordings.upload'), statusName(knownStatus(row.uploadStatus))],
  ];
  return (
    <Card label={row.name}>
      <div className="recordings-preview-head">
        <h2>{row.name}</h2>
        <p className="meta">
          {[localDateTime(row.startTime), sportName(row.activityType)].filter(Boolean).join(' · ')}
        </p>
      </div>
      <dl className="recordings-preview-figures">
        {figures
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <LinkButton
        variant="primary"
        size="sm"
        href={write({ screen: 'recording', id: row.id, query: [] })}
      >
        {t('connectPage.recordings.open')}
      </LinkButton>
    </Card>
  );
}

function RecordingsTable({ rows, route }: { rows: Recording[]; route: Route }) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const sportName = useSportName();
  const statusName = useUploadStatusName();
  const exports = useSelectionExport<Recording>('activity', (row) => ({
    id: row.engineActivityId,
    label: row.name,
  }));
  const order = readTableOrder(route, 'recordings', COLUMNS, DEFAULT);
  const text = readFilterText(route);
  const [draft, setDraft] = useFilterDraft(text, (next) =>
    replaceRoute(withFilterText(route, next))
  );
  const shown = rows.filter((row) =>
    matchesFilter(text, [
      row.name,
      sportName(row.activityType),
      statusName(row.uploadStatus),
      row.lastError,
    ])
  );
  const values: Record<RecordingColumn, (row: Recording) => OrderValue> = {
    name: (row) => row.name,
    started: (row) => row.startTime,
    sport: (row) => row.activityType,
    distance: (row) => row.distanceMeters,
    duration: (row) => row.durationSeconds,
    upload: (row) => statusName(row.uploadStatus),
    error: (row) => row.lastError,
  };
  const columns: Column<Recording>[] = [
    {
      key: 'name',
      header: t('connectPage.columns.name'),
      sortable: true,
      cell: (row) => row.name,
    },
    {
      key: 'started',
      header: t('connectPage.recordings.started'),
      sortable: true,
      cell: (row) => localDateTime(row.startTime),
    },
    {
      key: 'sport',
      header: t('connectPage.columns.sport'),
      sortable: true,
      defaultHidden: true,
      cell: (row) => sportName(row.activityType),
    },
    {
      key: 'distance',
      header: t('connectPage.columns.distance'),
      sortable: true,
      numeric: true,
      cell: (row) => km(row.distanceMeters),
    },
    {
      key: 'duration',
      header: t('connectPage.recordings.duration'),
      sortable: true,
      numeric: true,
      cell: (row) => totalClock(row.durationSeconds),
    },
    {
      key: 'upload',
      header: t('connectPage.recordings.upload'),
      sortable: true,
      cell: (row) => {
        const status = knownStatus(row.uploadStatus);
        return <Badge tone={uploadTone(status)}>{statusName(status)}</Badge>;
      },
    },
    {
      key: 'error',
      header: t('connectPage.recordings.lastError'),
      sortable: true,
      clip: true,
      defaultHidden: true,
      cell: (row) => row.lastError ?? '',
    },
  ];
  const ordered = orderRows(shown, order, (row, column) => values[column](row));
  // The preview follows the row the keyboard or the pointer last focused, the first until then.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused = ordered.find((row) => row.id === focusedId) ?? ordered[0] ?? null;
  return (
    <div className="recordings-list">
      <Card label={t('connectPage.recordings.listTitle')}>
        <CardHeader title={t('connectPage.recordings.listTitle')} />
        <DataTable
          label={t('connectPage.recordings.heading')}
          tableId="recordings"
          labels={labels}
          filter={{
            id: 'search',
            label: t('connectPage.filter.recordings'),
            clearLabel: t('connectPage.filter.clear'),
            value: draft,
            onChange: setDraft,
            count: filterCount(shown.length, rows.length),
            countText: (count) => t('connectPage.filter.count', count),
          }}
          selectable
          bulkActions={exports}
          columns={columns}
          rows={ordered}
          rowKey={(row) => row.id}
          selectedKey={focused?.id ?? null}
          onRowClick={(row) => setFocusedId(row.id)}
          onActiveChange={(row) => setFocusedId(row.id)}
          rowAction="open"
          href={(row) => write({ screen: 'recording', id: row.id, query: [] })}
          sort={sortProp(order)}
          onSort={(key) =>
            go(
              writeTableOrder(
                route,
                'recordings',
                nextOrder(
                  order,
                  key as RecordingColumn,
                  DESCENDING_FIRST.includes(key as RecordingColumn)
                ),
                DEFAULT
              )
            )
          }
        />
      </Card>
      <PreviewFrame id="recordings-preview" label={t('connectPage.recordings.preview')}>
        {focused === null ? null : <RecordingPreview row={focused} />}
      </PreviewFrame>
    </div>
  );
}

export function RecordingsPage({ route }: { route: Route }) {
  const { t } = useTranslation();
  const read = useRead('recordings.list', {});
  return (
    <LibraryFrame current="#/recordings">
      <section id="recordings">
        <p className="page-intro">{t('connectPage.recordings.intro')}</p>
        <Reading read={read} subject="connectPage.recordings.heading">
          {(answer) =>
            answer.recordings.length === 0 ? (
              <EmptyState
                title={t('recording.library.empty')}
                detail={t('recording.library.emptyHint')}
              />
            ) : (
              <div id="recordings-list">
                <RecordingsTable rows={answer.recordings} route={route} />
              </div>
            )
          }
        </Reading>
      </section>
    </LibraryFrame>
  );
}
