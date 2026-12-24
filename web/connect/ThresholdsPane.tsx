// The thresholds pane: each sport's figures as text, with the source each is
// read from and the value every other source gives, and each sport's zone edges
// with their source. The values are changed where the athlete's sources hold
// them, so nothing here is written.

import { useTranslation } from 'react-i18next';

import { formatPercent } from '@/shared/format/number';
import { unitSystemNow } from './format';
import { ReadNotice } from './shell/StatePanes';
import {
  listedFigures,
  THRESHOLD_FIELDS,
  THRESHOLD_SPORT_KEYS,
  thresholdReadings,
  thresholdUnit,
  ZONE_SOURCE_KEYS,
  type Figure,
  type Reading,
} from './thresholdSettings';
import { SOURCE_KEYS, type ListedSource } from './figureSources';
import { Skeleton } from './ui';
import { ThresholdTimeline, type NowCell } from './ThresholdTimeline';
import { useQueries, useRead } from './useRead';

/** The value intervals.icu puts last in a list of power zones for a top zone with no upper edge. */
const POWER_ZONE_OPEN_TOP_PERCENT = 999;

export function ThresholdsPane() {
  const { t } = useTranslation();
  const read = useRead('settings.thresholds', {} as never);
  // The history read is newer than the table: a phone that does not list it keeps today's tables.
  const history = useRead(
    'settings.thresholdHistory',
    useQueries().lists('settings.thresholdHistory') ? { oldest: null, newest: null } : null
  );
  const held = read.data;

  if (read.error && !held)
    return (
      <ReadNotice
        error={read.error}
        subject={t('connectPage.read.subject.thresholds')}
        onRetry={read.retry}
      />
    );
  if (!held) {
    return (
      <div id="thresholds-loading">
        <Skeleton lines={6} label={t('connectPage.read.loading')} />
      </div>
    );
  }

  const sourceText = (reading: Reading) => t(SOURCE_KEYS[reading.source as ListedSource]);
  const valueText = (
    reading: Reading,
    field: (typeof THRESHOLD_FIELDS)[number]['field'],
    sport: string
  ) => {
    const unit = thresholdUnit(field, sport, unitSystemNow());
    return unit ? `${reading.text} ${unit}` : reading.text;
  };

  // The figure in force is the first reading when the figure has a value, and the rest are the
  // other sources'; a figure with no value of its own lists only the others.
  const readingsOf = (figure: Figure, sport: string) => {
    const all = thresholdReadings(figure, sport, unitSystemNow());
    const own = figure.value !== null && figure.source !== null;
    return { inForce: own ? all[0] : undefined, others: own ? all.slice(1) : all };
  };
  const inForceOf = (figure: Figure, sport: string) => readingsOf(figure, sport).inForce;

  // Today's figure of a sport as text in the change table's first rows.
  const nowCell: NowCell = (sport, field) => {
    const figure = held.sports
      .find((entry) => entry.sport === sport)
      ?.figures.find((candidate) => candidate.field === field);
    const first = figure ? inForceOf(figure, sport) : undefined;
    return first ? valueText(first, field, sport) : null;
  };

  return (
    <div id="thresholds-pane">
      <p className="note">{t('connectPage.settings.thresholds.note')}</p>
      {history.data ? <ThresholdTimeline history={history.data} now={nowCell} /> : null}
      {[
        {
          key: 'profile',
          caption: t('connectPage.settings.thresholds.profile'),
          figures: listedFigures(held.profile),
        },
        ...held.sports.map((entry) => ({
          key: entry.sport,
          caption: t(
            THRESHOLD_SPORT_KEYS[entry.sport] ?? 'connectPage.settings.thresholds.otherSport'
          ),
          figures: entry.figures,
        })),
      ].map((entry) => (
        <table key={entry.key} className="settings-table" id={`settings-thresholds-${entry.key}`}>
          <caption>{entry.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{t('connectPage.settings.columns.setting')}</th>
              <th scope="col">{t('connectPage.settings.columns.value')}</th>
              <th scope="col">{t('connectPage.settings.columns.source')}</th>
              <th scope="col">{t('connectPage.settings.thresholds.otherSources')}</th>
            </tr>
          </thead>
          <tbody>
            {THRESHOLD_FIELDS.map(({ field, label }) => {
              const figure = entry.figures.find((candidate) => candidate.field === field);
              if (!figure) return null;
              const { inForce, others } = readingsOf(figure, entry.key);
              return (
                <tr key={field}>
                  <th scope="row">{t(label)}</th>
                  <td>{inForce ? valueText(inForce, field, entry.key) : null}</td>
                  <td className="settings-source">{inForce ? sourceText(inForce) : null}</td>
                  <td className="settings-source">
                    {others.length > 0 ? (
                      <ul>
                        {others.map((other, at) => (
                          <li key={`${other.source}-${at}`}>
                            {valueText(other, field, entry.key)}, {sourceText(other)}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
      {held.sports.map((entry) => {
        const sport = t(
          THRESHOLD_SPORT_KEYS[entry.sport] ?? 'connectPage.settings.thresholds.otherSport'
        );
        // The athlete's and the sport settings' heart rate edges are bpm, the
        // defaults percents of maximum heart rate.
        const inBpm = entry.hrZones.source !== 'default';
        const pace = entry.paceZones;
        return (
          <div key={entry.sport}>
            <table id={`settings-zones-${entry.sport}`} className="settings-table">
              <caption>{t('connectPage.settings.thresholds.zones.title', { sport })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('connectPage.settings.thresholds.zones.zone')}</th>
                  <th scope="col">{t('connectPage.settings.thresholds.zones.upper')}</th>
                  <th scope="col">{t('connectPage.settings.columns.source')}</th>
                </tr>
              </thead>
              <tbody>
                {entry.hrZones.upper.map((upper, at) => (
                  <tr key={at} data-zone>
                    <th scope="row">
                      {t('connectPage.settings.thresholds.zones.name', { n: at + 1 })}
                    </th>
                    <td>
                      {entry.hrZoneBpm?.[at] !== undefined
                        ? t('connectPage.settings.thresholds.zones.bpm', {
                            value: entry.hrZoneBpm[at],
                          })
                        : inBpm
                          ? t('connectPage.settings.thresholds.zones.bpm', { value: upper })
                          : t('connectPage.settings.thresholds.zones.percentOfMaxHr', {
                              percent: formatPercent(upper),
                            })}
                    </td>
                    <td className="settings-source">{t(ZONE_SOURCE_KEYS[entry.hrZones.source])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {entry.powerZones.length > 0 ? (
              <table id={`settings-power-zones-${entry.sport}`} className="settings-table">
                <caption>
                  {t('connectPage.settings.thresholds.zones.powerTitle', { sport })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t('connectPage.settings.thresholds.zones.zone')}</th>
                    <th scope="col">{t('connectPage.settings.thresholds.zones.upper')}</th>
                    <th scope="col">{t('connectPage.settings.columns.source')}</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.powerZones.map((upper, at) => (
                    <tr key={at} data-power-zone>
                      <th scope="row">
                        {t('connectPage.settings.thresholds.zones.name', { n: at + 1 })}
                      </th>
                      <td>
                        {upper >= POWER_ZONE_OPEN_TOP_PERCENT
                          ? t('connectPage.settings.thresholds.zones.openTop')
                          : typeof entry.powerZoneWatts?.[at] === 'number'
                            ? t('connectPage.settings.thresholds.zones.watts', {
                                value: entry.powerZoneWatts[at],
                              })
                            : t('connectPage.settings.thresholds.zones.percentOfFtp', {
                                percent: formatPercent(upper),
                              })}
                      </td>
                      <td className="settings-source">
                        {t(ZONE_SOURCE_KEYS[entry.powerZoneSource])}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {pace ? (
              <table id={`settings-pace-zones-${entry.sport}`} className="settings-table">
                <caption>{t('connectPage.settings.thresholds.zones.paceTitle', { sport })}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('connectPage.settings.thresholds.zones.zone')}</th>
                    <th scope="col">{t('connectPage.settings.thresholds.zones.upper')}</th>
                    <th scope="col">{t('connectPage.settings.columns.source')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pace.upper.map((upper, at) => (
                    <tr key={at} data-pace-zone>
                      <th scope="row">
                        {t('connectPage.settings.thresholds.zones.name', { n: at + 1 })}
                      </th>
                      <td>
                        {upper >= POWER_ZONE_OPEN_TOP_PERCENT
                          ? t('connectPage.settings.thresholds.zones.openTop')
                          : t('connectPage.settings.thresholds.zones.percentOfPace', {
                              percent: formatPercent(upper),
                            })}
                      </td>
                      <td className="settings-source">{t(ZONE_SOURCE_KEYS[pace.source])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </div>
        );
      })}
      <p className="note">{t('connectPage.settings.thresholds.zones.note')}</p>
    </div>
  );
}
