// The Zones over time page: time in each zone for each week or month of a range, as time or as
// shares. One `fitness.zoneSeries` read names the scope's sport, zone kind, bucket and period, and
// the answer is placed as it comes; the whole range's distribution stands beside it from
// `fitness.zones`. A click or Enter on a bar opens that bucket's activities.

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { zoneColour } from '../charts/colours';
import { settledNow } from '../fitness';
import { totalClock, dayText, plainNumber } from '../format';
import { go } from '../router';
import { THRESHOLDS_SCREEN } from '../settings';
import { Reading } from '../shell/StatePanes';
import { EmptyState, PageHeader, PreviewFrame, SegmentedControl, Select } from '../ui';
import { PeriodPicker } from '../ui/PeriodPicker';
import { useRead } from '../useRead';
import type { Methods } from '../schema';
import { SCOPE_SPORTS } from '../scope';
import {
  bucketActivitiesAsk,
  bucketActivitiesHref,
  hasPowerZones,
  zonesAsk,
  zonesChoices,
  zonesQuery,
  type ZoneBucket,
  type ZoneKind,
  type ZoneMode,
  type ZonesChoices,
} from '../zones';
import type { PageProps } from './types';

type Series = Methods['fitness.zoneSeries']['result'];
type Window = Methods['fitness.zoneSeries']['params'];

export function ZonesPage({ route }: PageProps) {
  const choices = zonesChoices(route);
  const now = useMemo(() => settledNow(), []);
  const key = JSON.stringify(choices);
  const ask = useMemo(
    () => zonesAsk(choices, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now]
  );
  const read = useRead('fitness.zoneSeries', ask);
  const choose = (next: Partial<ZonesChoices>) => {
    const merged = { ...choices, ...next };
    const kind: ZoneKind = hasPowerZones(merged.sport) ? merged.kind : 'hr';
    go(zonesQuery(route, { ...merged, kind }));
  };
  return (
    <div id="zones" className="zones">
      <Header choices={choices} choose={choose} />
      <Reading read={read} subject="connectPage.read.subject.fitness">
        {(series) => <Body series={series} choices={choices} window={ask} key={key} />}
      </Reading>
    </div>
  );
}

function Header({
  choices,
  choose,
}: {
  choices: ZonesChoices;
  choose: (next: Partial<ZonesChoices>) => void;
}) {
  const { t } = useTranslation();
  return (
    <PageHeader
      start={
        <>
          <PeriodPicker value={choices.period} onChange={(period) => choose({ period })} />
          <Select
            id="zones-sport"
            label={t('connectPage.fitness.sport')}
            value={choices.sport}
            options={SCOPE_SPORTS.map((sport) => ({
              value: sport,
              label: t(`activityTypes.${sport}`),
            }))}
            onChange={(sport) => choose({ sport: sport as ZonesChoices['sport'] })}
          />
          <SegmentedControl<ZoneKind>
            label={t('connectPage.zones.kind')}
            value={choices.kind}
            options={[
              {
                value: 'power',
                label: t('connectPage.zones.power'),
                disabled: !hasPowerZones(choices.sport),
                reason: t('connectPage.zones.noPower'),
              },
              { value: 'hr', label: t('connectPage.zones.heartRate') },
            ]}
            onChange={(kind) => choose({ kind })}
          />
          <SegmentedControl<ZoneBucket>
            label={t('connectPage.zones.bucket')}
            value={choices.bucket}
            options={[
              { value: 'week', label: t('connectPage.zones.week') },
              { value: 'month', label: t('connectPage.zones.month') },
            ]}
            onChange={(bucket) => choose({ bucket })}
          />
          <SegmentedControl<ZoneMode>
            label={t('connectPage.zones.view')}
            value={choices.mode}
            options={[
              { value: 'time', label: t('connectPage.zones.time') },
              { value: 'share', label: t('connectPage.zones.share') },
            ]}
            onChange={(mode) => choose({ mode })}
          />
        </>
      }
    />
  );
}

function Body({
  series,
  choices,
  window,
}: {
  series: Series;
  choices: ZonesChoices;
  window: Window;
}) {
  const { t, i18n } = useTranslation();
  const [opened, setOpened] = useState<number | null>(null);
  const count = Math.max(series.names.length, ...series.buckets.map((b) => b.seconds.length), 0);
  if (count === 0) return <NoZones />;
  const names = Array.from(
    { length: count },
    (_, at) => series.names[at] || t('connectPage.fitness.zone', { n: at + 1 })
  );
  const share = choices.mode === 'share';
  const categories = series.buckets.map((bucket) =>
    choices.bucket === 'month'
      ? new Date(bucket.startTs * 1000).toLocaleDateString(i18n.language, {
          // true-instant: wall-clock digits stored as UTC, read in UTC
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        })
      : dayText(bucket.startTs)
  );
  const bucketName = t(
    choices.bucket === 'month' ? 'connectPage.zones.month' : 'connectPage.zones.week'
  );
  const startTs = opened === null ? null : (series.buckets[opened]?.startTs ?? null);
  return (
    <div className="zones-body">
      <div className="zones-main">
        <Chart
          kind="stacked"
          categories={categories}
          series={names.map((name, zone) => ({
            name,
            colour: zoneColour(zone + 1),
            values: series.buckets.map((bucket) =>
              share ? (bucket.shares[zone] ?? 0) : (bucket.seconds[zone] ?? 0) / 3600
            ),
          }))}
          format={(value) => (share ? `${Math.round(value)}%` : `${plainNumber(value)} h`)}
          label={t(
            choices.kind === 'power'
              ? 'connectPage.zones.powerChart'
              : 'connectPage.zones.heartRateChart'
          )}
          xTitle={bucketName}
          yTitle={share ? t('connectPage.zones.axisShare') : t('connectPage.zones.axisTime')}
          empty={t('connectPage.fitness.noZones')}
          none={t('connectPage.fitness.none')}
          picked={opened}
          onPick={setOpened}
        />
        {series.buckets.length === 0 ? (
          <p data-note="no-buckets">{t('connectPage.fitness.noZones')}</p>
        ) : null}
        <BucketPanel choices={choices} window={window} startTs={startTs} />
      </div>
      <Distribution window={window} />
    </div>
  );
}

function NoZones() {
  const { t } = useTranslation();
  return (
    <div data-note="no-zones">
      <EmptyState
        title={t('connectPage.zones.noneSet')}
        detail={t('connectPage.zones.noneSetDetail')}
        action={<a href={`#/settings/${THRESHOLDS_SCREEN}`}>{t('connectPage.zones.thresholds')}</a>}
      />
    </div>
  );
}

/** The side panel of the picked bucket: its activities, and the link to Activities. */
function BucketPanel({
  choices,
  window,
  startTs,
}: {
  choices: ZonesChoices;
  window: Window;
  startTs: number | null;
}) {
  const { t } = useTranslation();
  const ask = useMemo(
    () => (startTs === null ? null : bucketActivitiesAsk(choices, window, startTs)),
    [choices, window, startTs]
  );
  const read = useRead('feed.page', ask);
  return (
    <PreviewFrame id="zones-bucket" label={t('connectPage.zones.bucketActivities')}>
      {startTs === null ? null : (
        <>
          <a href={bucketActivitiesHref(choices, window, startTs)}>
            {t('connectPage.zones.openInActivities')}
          </a>
          <Reading read={read} subject="connectPage.read.subject.fitness">
            {(page) =>
              page.rows.length === 0 ? (
                <p>{t('connectPage.zones.noActivities')}</p>
              ) : (
                <ul>
                  {page.rows.map((row) => (
                    <li key={row.id}>
                      <a href={`#/activity/${row.id}`}>{row.name}</a>{' '}
                      <span>{dayText(Date.parse(`${row.startDateLocal}Z`) / 1000)}</span>
                      {row.movingTime === null ? null : <span> {totalClock(row.movingTime)}</span>}
                    </li>
                  ))}
                </ul>
              )
            }
          </Reading>
        </>
      )}
    </PreviewFrame>
  );
}

/** The whole range's distribution, from the existing `fitness.zones` read. */
function Distribution({ window }: { window: Window }) {
  const { t } = useTranslation();
  const read = useRead('fitness.zones', {
    sportType: window.sportType,
    zoneType: window.zoneType,
    startTs: window.startTs,
    endTs: window.endTs,
  });
  return (
    <aside className="zones-distribution" aria-label={t('connectPage.zones.distribution')}>
      <Reading read={read} subject="connectPage.read.subject.fitness">
        {(data) => {
          const names = data.seconds.map(
            (_, at) => data.names[at] || t('connectPage.fitness.zone', { n: at + 1 })
          );
          return (
            <Chart
              kind="stacked"
              categories={names}
              series={data.seconds.map((seconds, at) => ({
                name: names[at] ?? '',
                colour: zoneColour(at + 1),
                values: data.seconds.map((_, i) => (i === at ? seconds / 3600 : null)),
              }))}
              format={(hours) => `${plainNumber(hours)} h`}
              label={t('connectPage.zones.distribution')}
              xTitle={t('connectPage.fitness.axisZone')}
              yTitle={t('connectPage.zones.axisTime')}
              empty={t('connectPage.fitness.noZones')}
              none={t('connectPage.fitness.none')}
            />
          );
        }}
      </Reading>
    </aside>
  );
}
