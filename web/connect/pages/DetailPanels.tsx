// The panels below a section's or a route's chart that the performance read already answers:
// the years table, the splits, what moves with the time and the efficiency trend. One set of
// components serves both pages. Each only places the rows `panelsOf` hands it.

import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { elapsed } from '../format';
import { experimentalPanels, INSIGHT_SETTING_KEYS } from '../insights';
import { panelsOf, yearPeriod, type Performance } from '../routesDetail';
import type { Direction } from '../sectionDetail';
import type { Period } from '../period';
import { useRead } from '../useRead';
import { Badge } from '../ui';

/** Label keys per correlation variable token; a token with none is written as it is. */
const VARIABLE_LABELS: Record<string, string> = {
  ctl: 'fitnessScreen.ctl',
  atl: 'fitnessScreen.atl',
  hrv: 'metrics.hrv',
  resting_hr: 'wellness.restingHR',
  weight: 'metrics.weight',
  sleep_secs: 'wellness.sleep',
  sleep_score: 'wellness.sleepScore',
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
  const panels = panelsOf(performance, direction, experimentalPanels(settings.data));
  const label = (key: string) => t(`connectPage.panels.${key}` as ParseKeys);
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
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => onYear(yearPeriod(row.year))}
                  >
                    {row.year}
                  </button>
                </th>
                <td data-numeric>{row.traversals}</td>
                <td data-numeric>{row.activities}</td>
                <td data-numeric>
                  {row.bestTime === null ? null : elapsed(row.bestTime * 1000)}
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
            {label('movesWith')} <Badge tone="warning">{label('experimental')}</Badge>
          </caption>
          <thead>
            <tr>
              <th scope="col">{label('variable')}</th>
              <th scope="col">{label('correlation')}</th>
              <th scope="col">{label('pairs')}</th>
            </tr>
          </thead>
          <tbody>
            {panels.movesWith.map((row) => (
              <tr key={row.variable}>
                <th scope="row">
                  {VARIABLE_LABELS[row.variable]
                    ? t(VARIABLE_LABELS[row.variable] as ParseKeys)
                    : row.variable}
                </th>
                <td
                  data-numeric
                >{`${row.r.toFixed(2)} (${row.low.toFixed(2)} – ${row.high.toFixed(2)})`}</td>
                <td data-numeric>{row.n}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {panels.efficiency ? (
        <table className="section-stats" data-testid="detail-efficiency">
          <caption>
            {label('efficiency')} <Badge tone="warning">{label('experimental')}</Badge>
          </caption>
          <tbody>
            <tr>
              <th scope="row">{panels.efficiency.sportType}</th>
              <td>{label(panels.efficiency.direction)}</td>
              <td data-numeric>
                {label('hrChange')} {panels.efficiency.hrChangeBpm.toFixed(1)} bpm
              </td>
              <td data-numeric>
                {label('efforts')} {panels.efficiency.effortCount}
              </td>
            </tr>
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
