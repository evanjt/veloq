// The panels below a section's or a route's chart that the performance read already answers:
// the years table, the splits, what moves with the time and the efficiency trend. One set of
// components serves both pages. Each only places the rows `panelsOf` hands it.

import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatDecimal, formatSigned } from '@/shared/format';
import { efficiencyReference } from '@/shared/format/efficiencyReference';
import { formatDateSpan } from '@/shared/format/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { attemptTime } from '../format';
import { experimentalPanels, INSIGHT_SETTING_KEYS, insightsSettings } from '../insights';
import { panelsOf, yearPeriod, type EfficiencyRow, type Performance } from '../routesDetail';
import type { Direction } from '../sectionDetail';
import type { Period } from '../period';
import { useRead } from '../useRead';
import { Badge, Button } from '../ui';

/** Label keys per correlation variable token; a token with none is written as it is. */
export const VARIABLE_LABELS: Record<string, string> = {
  ctl: 'connectPage.fitness.ctl',
  atl: 'connectPage.fitness.atl',
  hrv: 'connectPage.fitness.hrv',
  resting_hr: 'connectPage.fitness.restingHr',
  weight: 'connectPage.fitness.weight',
  sleep_secs: 'connectPage.fitness.sleep',
  sleep_score: 'connectPage.fitness.sleepScore',
  soreness: 'sections.correlationVarSoreness',
  fatigue: 'sections.correlationVarFatigue',
  stress: 'sections.correlationVarStress',
  mood: 'sections.correlationVarMood',
  motivation: 'sections.correlationVarMotivation',
};

/** The engine's strength tokens, each to the phone's own wording. */
const STRENGTH_LABELS: Record<string, string> = {
  none: 'sections.correlationNoClearLink',
  very_weak: 'sections.correlationStrengthVeryWeak',
  weak: 'sections.correlationStrengthWeak',
  moderate: 'sections.correlationStrengthModerate',
  strong: 'sections.correlationStrengthStrong',
  very_strong: 'sections.correlationStrengthVeryStrong',
};

const FASTER_WHEN_LABELS: Record<string, string> = {
  higher: 'sections.correlationFasterWhenHigher',
  lower: 'sections.correlationFasterWhenLower',
};

export function DetailPanels({
  performance,
  direction,
  onYear,
}: {
  performance: Performance;
  direction: Direction;
  /** Told the window a year row opens the page on. */
  onYear: (period: Period) => void;
}) {
  const { t } = useTranslation();
  const settings = useRead('settings.get', { keys: INSIGHT_SETTING_KEYS });
  const profile = useRead('settings.profile', { unused: null });
  const panels = panelsOf(performance, direction, experimentalPanels(settings.data));
  // The unit system the engine resolved for the athlete, as the insights cards read it.
  const isMetric = insightsSettings(settings.data, profile.data?.unitSystem).isMetric;
  const label = (key: string) => t(`connectPage.panels.${key}` as ParseKeys);
  // An interval that spans zero names no change.
  const wallClock = (seconds: number | null) =>
    seconds === null ? null : wallClockSecondsToLocalDate(seconds);
  const spansZero = (row: EfficiencyRow) => Math.abs(row.hrChangeBpm) <= row.hrChangeIntervalBpm;
  return (
    <div className="detail-panels">
      {panels.years.length > 0 ? (
        <table className="section-stats" data-testid="detail-years">
          <caption>{label('years')}</caption>
          <thead>
            <tr>
              <th scope="col">{label('year')}</th>
              <th scope="col">{label('passes')}</th>
              <th scope="col">{label('activities')}</th>
              <th scope="col">{label('bestTime')}</th>
            </tr>
          </thead>
          <tbody>
            {panels.years.map((row) => (
              <tr key={row.year}>
                <th scope="row">
                  <Button variant="ghost" size="sm" onClick={() => onYear(yearPeriod(row.year))}>
                    {row.year}
                  </Button>
                </th>
                <td data-numeric>{row.traversals}</td>
                <td data-numeric>{row.activities}</td>
                <td data-numeric>
                  {row.bestTime === null ? null : attemptTime(row.bestTime)}
                  {row.record ? <Badge tone="record">{label('record')}</Badge> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {panels.splits.length > 0 ? (
        <table className="section-stats" data-testid="detail-splits">
          <caption>{label('splits')}</caption>
          <thead>
            <tr>
              <th scope="col">{label('splitRange')}</th>
              <th scope="col">{label('median')}</th>
              <th scope="col">{label('spread')}</th>
            </tr>
          </thead>
          <tbody>
            {panels.splits.map((row) => (
              <tr key={row.fromM}>
                <th scope="row">{`${row.fromM}–${row.toM} m`}</th>
                <td data-numeric>{row.median.toFixed(1)} s</td>
                <td data-numeric>{`${row.lower.toFixed(1)}–${row.upper.toFixed(1)} s`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {panels.movesWith && panels.movesWith.length > 0 ? (
        <table className="section-stats" data-testid="detail-moves-with">
          <caption>
            {t('sections.correlationTitle')} <Badge tone="warning">{label('experimental')}</Badge>
          </caption>
          <thead>
            <tr>
              <th scope="col">{label('variable')}</th>
              <th scope="col">{label('correlation')}</th>
              <th scope="col">{label('pairs')}</th>
            </tr>
          </thead>
          <tbody>
            {panels.movesWith.every((row) => row.figures === null) ? (
              <tr>
                <td colSpan={3}>
                  {t('sections.correlationCollapsed', {
                    n: panels.movesWith[0]?.largestN ?? 0,
                    floor: performance.correlationFloor,
                  })}
                </td>
              </tr>
            ) : (
              panels.movesWith.map((row) => (
                <tr key={row.variable}>
                  <th scope="row">
                    {VARIABLE_LABELS[row.variable]
                      ? t(VARIABLE_LABELS[row.variable] as ParseKeys)
                      : row.variable}
                  </th>
                  <td data-numeric>
                    {row.figures === null
                      ? t('sections.correlationNotEnoughData', { n: row.n })
                      : [
                          row.reading === 'too_few_to_tell' && row.attemptsNeeded !== null
                            ? t('sections.correlationTooFewToTell', { n: row.attemptsNeeded })
                            : t(STRENGTH_LABELS[row.strength] as ParseKeys),
                          row.fasterWhen ? t(FASTER_WHEN_LABELS[row.fasterWhen] as ParseKeys) : '',
                        ]
                          .filter(Boolean)
                          .join(', ')}
                    {row.demoted ? `. ${t('sections.correlationNotHeldAfterAdjustment')}` : ''}
                  </td>
                  <td data-numeric>{row.n}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      ) : null}
      {panels.efficiency ? (
        <table className="section-stats" data-testid="detail-efficiency">
          <caption>{label('efficiency')}</caption>
          <tbody>
            <tr>
              <th scope="row">{panels.efficiency.sportType}</th>
              {panels.efficiency.effortsNeeded > 0 ? (
                <td colSpan={5}>
                  {t('sections.aerobicEfficiencyTooFew', {
                    count: panels.efficiency.effortsNeeded,
                  })}
                </td>
              ) : (
                <>
                  <td data-numeric>{efficiencyReference(panels.efficiency, isMetric)}</td>
                  <td data-numeric>
                    {label('hrChange')} {formatSigned(panels.efficiency.hrChangeBpm, 0)} bpm
                  </td>
                  <td data-numeric>
                    ±{formatDecimal(panels.efficiency.hrChangeIntervalBpm, 1)} bpm
                  </td>
                  <td data-numeric>
                    {label('efforts')} {panels.efficiency.effortCount}
                  </td>
                  <td data-testid="detail-efficiency-dates">
                    {formatDateSpan(
                      wallClock(panels.efficiency.firstDate),
                      wallClock(panels.efficiency.lastDate)
                    )}
                  </td>
                  {spansZero(panels.efficiency) ? (
                    <td>{t('sections.efficiencyVerdictFlat')}</td>
                  ) : null}
                </>
              )}
            </tr>
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
