// The thresholds pane's history: a sport switch, one chart of the sport's
// figures over time with the changes as steps, and beside it the change table.
// Each row links to the activity that carried the change, and the row under
// the pointer or focus is the step drawn highlighted, and the other way round.

import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';

import { Chart } from './charts/Chart';
import { streamColour, wellnessColour } from './charts/colours';
import { Lanes } from './charts/Lanes';
import { wellnessLanes } from './dashboard';
import { dayText, paceText, unitSystemNow, weightUnit, weightValue } from './format';
import { THRESHOLD_SPORT_KEYS } from './thresholdSettings';
import { useQueries, useRead } from './useRead';
import { Chip, ChipGroup } from './ui';
import {
  changeRows,
  eftpMarks,
  eftpPoints,
  figureSteps,
  historySports,
  historyWindow,
  paceSteps,
  type ChangeField,
  type LaneField,
  type ThresholdHistory,
} from './thresholdHistory';

const FIELD_KEYS: Readonly<Record<ChangeField, ParseKeys>> = {
  thresholdPace: 'connectPage.settings.thresholds.fields.thresholdPace',
  eftp: 'connectPage.settings.thresholds.history.eftp',
  ftp: 'connectPage.settings.thresholds.fields.ftp',
  thresholdHr: 'connectPage.settings.thresholds.fields.thresholdHr',
  maxHr: 'connectPage.settings.thresholds.fields.maxHr',
};

const CHART_HEIGHT = 240;

/** Weight and resting heart rate over the days the history draws, from the wellness the phone holds. */
function WellnessLanes({ history }: { history: ThresholdHistory }) {
  const { t } = useTranslation();
  const window = useMemo(() => historyWindow(history), [history]);
  const wellness = useRead(
    'fitness.wellness',
    useQueries().lists('fitness.wellness') ? window : null
  );
  const days = wellness.data?.days ?? [];
  const lanes = wellnessLanes(days).filter(
    (lane) => lane.key === 'restingHr' || lane.key === 'weight'
  );
  if (lanes.length === 0) return null;
  const meta = {
    restingHr: {
      name: t('connectPage.fitness.restingHr'),
      unit: 'bpm',
      colour: wellnessColour('restingHr'),
    },
    weight: {
      name: t('connectPage.fitness.weight'),
      unit: weightUnit(),
      colour: 'var(--colour-chart-series)',
    },
  } as const;
  return (
    <Lanes
      xs={days.map((day) => Date.parse(day.date))}
      xKind="time"
      xFormat={(time) => dayText(time / 1000)}
      xTitle={t('connectPage.fitness.axisDate')}
      lanes={lanes.map((lane) => ({
        key: lane.key,
        ...meta[lane.key as 'restingHr' | 'weight'],
        values: lane.key === 'weight' ? lane.values.map(weightValue) : lane.values,
      }))}
      label={t('connectPage.fitness.wellnessLanes')}
      none={t('connectPage.fitness.none')}
    />
  );
}

/**
 * The edit cell of a sport's figure as it stands today, or null when the phone
 * holds no such figure. The table's first rows are these, one per figure with a
 * history lane, so a change is made where the changes are listed.
 */
export type NowCell = (sport: string, field: LaneField) => ReactNode;

export function ThresholdTimeline({ history, now }: { history: ThresholdHistory; now?: NowCell }) {
  const { t, i18n } = useTranslation();
  const sports = historySports(history);
  const [chosen, setChosen] = useState<string | null>(null);
  const [tableLit, setLit] = useState<number | null>(null);
  const [under, setUnder] = useState<{ ms: number; field?: ChangeField } | null>(null);
  const sport = chosen && sports.includes(chosen) ? chosen : (sports[0] ?? null);

  const units = unitSystemNow();
  const rows = sport ? changeRows(history, sport, units) : [];
  const ftp = sport ? figureSteps(history, sport, 'ftp', null) : [];
  const eftp = sport ? eftpPoints(history, sport) : [];

  if (!sport) return null;

  const marks = eftpMarks(history, sport);
  // The watts chart is drawn only when the sport has an FTP step or an eFTP point to show.
  const watts = ftp.length > 0 || eftp.length > 0 || marks.length > 0;
  const pace = paceSteps(history, sport, units);
  const xs = [
    ...new Set([...ftp.map(([x]) => x), ...eftp.map(([x]) => x), ...marks.map(([x]) => x)]),
  ].sort((a, b) => a - b);
  const heldAt = (x: number) =>
    ftp.reduce<number | null>((held, [at, value]) => (at <= x ? value : held), null);
  const eftpAt = new Map([...marks, ...eftp]);
  const chartLit = under
    ? rows.findIndex(
        (row) => row.date * 1000 === under.ms && (!under.field || row.field === under.field)
      )
    : -1;
  const lit = tableLit ?? (chartLit >= 0 ? chartLit : null);
  const litRow = lit === null ? null : rows[lit];
  const nowRows = (
    history.sports?.find((entry) => entry.sport === sport)?.lanes.map((lane) => lane.field) ?? []
  ).flatMap((field) => {
    const cell = now?.(sport, field as LaneField);
    return cell ? [{ field: field as LaneField, cell }] : [];
  });

  return (
    <section
      id="thresholds-timeline"
      aria-label={t('connectPage.settings.thresholds.history.title')}
    >
      <h3>{t('connectPage.settings.thresholds.history.title')}</h3>
      {sports.length > 1 ? (
        <ChipGroup label={t('connectPage.settings.thresholds.history.sport')}>
          {sports.map((entry) => (
            <Chip key={entry} selected={entry === sport} onToggle={() => setChosen(entry)}>
              {t(THRESHOLD_SPORT_KEYS[entry] ?? 'connectPage.settings.thresholds.otherSport')}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      <div className="thresholds-history">
        <div>
          {watts ? (
            <Chart
              kind="line"
              label={t('connectPage.settings.thresholds.history.chart')}
              empty={t('connectPage.settings.thresholds.history.empty')}
              none={t('connectPage.settings.notSet')}
              categories={xs.map((x) => dayText(x / 1000))}
              x={{ values: xs, kind: 'time', locale: i18n.language }}
              series={[
                {
                  name: t(FIELD_KEYS.ftp),
                  colour: streamColour('power'),
                  unit: 'W',
                  values: xs.map(heldAt),
                },
                {
                  name: t('connectPage.settings.thresholds.history.eftp'),
                  colour: streamColour('speed'),
                  unit: 'W',
                  values: xs.map((x) => eftpAt.get(x) ?? null),
                },
              ]}
              steps={{
                name: t('connectPage.settings.thresholds.history.changes'),
                colour: streamColour('power'),
                points: ftp,
              }}
              {...(marks.length > 0
                ? {
                    marks: {
                      name: t('connectPage.settings.thresholds.history.eftpChanges'),
                      colour: streamColour('speed'),
                      points: marks,
                    },
                  }
                : {})}
              onAt={(index) => setUnder(index === null ? null : { ms: xs[index] ?? NaN })}
              picked={litRow ? xs.indexOf(litRow.date * 1000) : null}
              format={(value) => String(Math.round(value))}
              height={CHART_HEIGHT}
            />
          ) : null}
          {pace ? (
            <Chart
              kind="line"
              label={t('connectPage.settings.thresholds.history.paceChart')}
              empty={t('connectPage.settings.thresholds.history.empty')}
              none={t('connectPage.settings.notSet')}
              categories={pace.points.map(([x]) => dayText(x / 1000))}
              x={{
                values: pace.points.map(([x]) => x),
                kind: 'time',
                locale: i18n.language,
              }}
              series={[
                {
                  name: t(FIELD_KEYS.thresholdPace),
                  colour: streamColour('pace'),
                  unit: pace.unit,
                  values: pace.points.map(([, minutes]) => minutes),
                },
              ]}
              steps={{
                name: t('connectPage.settings.thresholds.history.changes'),
                colour: streamColour('pace'),
                points: pace.points,
              }}
              onAt={(index) =>
                setUnder(
                  index === null
                    ? null
                    : { ms: pace.points[index]?.[0] ?? NaN, field: 'thresholdPace' }
                )
              }
              picked={
                litRow?.field === 'thresholdPace'
                  ? pace.points.findIndex(([x]) => x === litRow.date * 1000)
                  : null
              }
              format={paceText}
              height={CHART_HEIGHT}
            />
          ) : null}
          <WellnessLanes history={history} />
        </div>
        {rows.length > 0 || nowRows.length > 0 ? (
          <table className="settings-table" id="thresholds-changes">
            <caption>{t('connectPage.settings.thresholds.history.changes')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('connectPage.settings.thresholds.history.date')}</th>
                <th scope="col">{t('connectPage.settings.columns.setting')}</th>
                <th scope="col">{t('connectPage.settings.thresholds.history.before')}</th>
                <th scope="col">{t('connectPage.settings.thresholds.history.after')}</th>
                <th scope="col">{t('connectPage.settings.thresholds.history.activity')}</th>
              </tr>
            </thead>
            <tbody>
              {nowRows.map(({ field, cell }) => (
                <tr key={`now-${field}`} data-threshold-now>
                  <td>{t('connectPage.settings.thresholds.history.now')}</td>
                  <th scope="row">{t(FIELD_KEYS[field])}</th>
                  <td />
                  <td>{cell}</td>
                  <td />
                </tr>
              ))}
              {rows.map((row, at) => (
                <tr
                  key={`${row.field}-${row.activityId ?? row.date}`}
                  data-threshold-change
                  aria-current={lit === at ? 'true' : undefined}
                  onMouseEnter={() => setLit(at)}
                  onMouseLeave={() => setLit(null)}
                  onFocus={() => setLit(at)}
                  onBlur={() => setLit(null)}
                >
                  <td>{dayText(row.date)}</td>
                  <th scope="row">{t(FIELD_KEYS[row.field])}</th>
                  <td>{row.before ?? t('connectPage.settings.notSet')}</td>
                  <td>{row.after}</td>
                  <td>
                    {row.activityId === null ? null : (
                      <a href={`#/activity/${encodeURIComponent(row.activityId)}`}>
                        {t('connectPage.settings.thresholds.history.open')}
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          ) : null}
      </div>
    </section>
  );
}
