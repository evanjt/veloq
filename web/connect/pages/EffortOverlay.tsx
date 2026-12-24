// The fourth chart view of a section's and a route's page: the laps chosen in the table, at most
// ten, drawn along the line one series at a time over the line's elevation profile. Each lap is in
// the colour its row and its pass on the map share. The chart's cursor puts one dot per lap on the
// map, and a brush zooms the chart and frames the map on that stretch. The engine projects and
// resamples every lap; this places what `section.series` or `route.series` answered.

import type { ParseKeys } from 'i18next';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { compareLineColour } from '../charts/colours';
import { MAX_COMPARED } from '../compare';
import type { IndexRange } from '../charts/scale';
import {
  GRADE_BANDS,
  lapKey,
  gradeRuns,
  OVERLAY_KEY,
  OVERLAY_SERIES,
  overlayLaps,
  overlayOf,
  SERIES_KEYS,
  seriesAsk,
  type ChosenLap,
  type GradeBand,
  type MissingLap,
  type Overlay,
  type OverlaySeries,
} from '../effortOverlay';
import { distanceUnit, distanceValue, speedUnit, speedValue, climb } from '../format';
import type { MapOverlay } from '../map/overlayLayers';
import { inField } from '../router';
import { Reading } from '../shell/StatePanes';
import { registerShortcuts, useSingleKeyShortcuts } from '../shortcuts';
import { EmptyState, SegmentedControl } from '../ui';
import { useRead } from '../useRead';

/** The name each series goes by in the switch and on the axis. */
const SERIES_NAMES: Readonly<Record<OverlaySeries, ParseKeys>> = {
  speed: 'connectPage.chart.speed',
  heartRate: 'connectPage.chart.heartRate',
  power: 'connectPage.chart.power',
  cadence: 'connectPage.chart.cadence',
  timeGap: 'connectPage.overlay.timeGap',
};

/** What the keys sheet says each series key does. */
const SERIES_KEY_LABELS: Readonly<Record<OverlaySeries, ParseKeys>> = {
  speed: 'connectPage.keys.overlaySpeed',
  heartRate: 'connectPage.keys.overlayHeartRate',
  power: 'connectPage.keys.overlayPower',
  cadence: 'connectPage.keys.overlayCadence',
  timeGap: 'connectPage.keys.overlayTimeGap',
};

/** The colour each grade band shades the profile in. */
const BAND_COLOURS: Readonly<Record<GradeBand, string>> = {
  gentle: 'var(--colour-chart-muted)',
  moderate: 'var(--colour-warning-text)',
  steep: 'var(--colour-error-text)',
};

/** The words the grade key gives each band. */
const BAND_NAMES: Readonly<Record<GradeBand, ParseKeys>> = {
  gentle: 'connectPage.overlay.grade.gentle',
  moderate: 'connectPage.overlay.grade.moderate',
  steep: 'connectPage.overlay.grade.steep',
};

/** Why a chosen lap is not drawn, by the reason the read or the page gives. */
const MISSING_REASONS: Readonly<Record<MissingLap['reason'], ParseKeys>> = {
  noTimeStream: 'connectPage.overlay.reason.noTimeStream',
  misalignedTimeStream: 'connectPage.overlay.reason.misalignedTimeStream',
  notProjectable: 'connectPage.overlay.reason.notProjectable',
  noStream: 'connectPage.overlay.reason.noStream',
};

/** The overlay's plot height: the pane above it also holds the series switch and the legend. */
const CHART_HEIGHT = 180;

/** A series' values as the axis reads them, and the unit its title names. */
function scaleOf(
  series: OverlaySeries,
  cadenceUnit: string | null
): {
  value: (raw: number) => number;
  unit: string | null;
  digits: number;
} {
  if (series === 'speed') return { value: speedValue, unit: speedUnit(), digits: 1 };
  if (series === 'heartRate') return { value: (raw) => raw, unit: 'bpm', digits: 0 };
  if (series === 'power') return { value: (raw) => raw, unit: 'W', digits: 0 };
  if (series === 'timeGap') return { value: (raw) => raw, unit: 's', digits: 1 };
  if (series === 'cadence') return { value: (raw) => raw, unit: cadenceUnit, digits: 0 };
  return { value: (raw) => raw, unit: null, digits: 0 };
}

/**
 * The overlay's single keys, while the phone lists the read and the single-key shortcuts are on:
 * `O` opens the overlay, and each series key opens it on that series. Listed in the keys sheet.
 */
export function useOverlayKeys(
  enabled: boolean,
  open: (series: OverlaySeries | null) => void
): void {
  const [singleKeys] = useSingleKeyShortcuts();
  const latest = useRef(open);
  useEffect(() => {
    latest.current = open;
  });
  const on = enabled && singleKeys;
  useEffect(() => {
    if (!on) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (inField(event.target as HTMLElement | null)) return;
      const key = event.key.toLowerCase();
      const series = OVERLAY_SERIES.find((candidate) => SERIES_KEYS[candidate] === key) ?? null;
      if (key !== OVERLAY_KEY && series === null) return;
      event.preventDefault();
      latest.current(series);
    };
    document.addEventListener('keydown', onKey);
    const off = registerShortcuts([
      { keys: [OVERLAY_KEY.toUpperCase()], label: 'connectPage.keys.overlay', group: 'page' },
      ...OVERLAY_SERIES.map((series) => ({
        keys: [SERIES_KEYS[series].toUpperCase()],
        label: SERIES_KEY_LABELS[series],
        group: 'page' as const,
      })),
    ]);
    return () => {
      document.removeEventListener('keydown', onKey);
      off();
    };
  }, [on]);
}

export function EffortOverlay(props: {
  method: 'section.series' | 'route.series';
  id: string;
  sportType: string | null;
  /** The laps chosen in the table, in the order chosen; the first ten are drawn. */
  chosen: readonly ChosenLap[];
  series: OverlaySeries;
  onSeries: (series: OverlaySeries) => void;
  /** Told the dots and the framed stretch the map draws, and null once the view closes. */
  onMap: (overlay: MapOverlay | null) => void;
  /** Told the chosen laps the series is missing from, and empty once the view closes. */
  onMissing: (laps: readonly { activityId: string; startIndex: number }[]) => void;
  /** The switch's id, unique on the page. */
  switchId: string;
  /** The distance axis's title, which names the section or the route. */
  xTitle: string;
}) {
  const { t } = useTranslation();
  const ask = seriesAsk(props.id, props.sportType, props.chosen);
  const read = useRead(props.method, ask);
  const onMap = useRef(props.onMap);
  useEffect(() => {
    onMap.current = props.onMap;
  });
  useEffect(() => () => onMap.current(null), []);
  const onMissing = useRef(props.onMissing);
  useEffect(() => {
    onMissing.current = props.onMissing;
  });
  useEffect(() => () => onMissing.current([]), []);
  const switcher = (
    <SegmentedControl
      hideLabel
      id={props.switchId}
      label={t('connectPage.overlay.series')}
      value={props.series}
      options={OVERLAY_SERIES.map((series) => ({
        value: series,
        label: t(SERIES_NAMES[series]),
      }))}
      onChange={(next) => props.onSeries(next)}
    />
  );
  return (
    <div className="section-view effort-overlay">
      {props.chosen.length === 0 ? (
        <>
          {switcher}
          <EmptyState title={t('connectPage.overlay.choose')} />
        </>
      ) : (
        <Reading read={read} subject="connectPage.read.subject.section">
          {(loaded) => (
            <OverlayChart
              head={switcher}
              overlay={overlayOf(loaded, overlayLaps(props.chosen), props.series)}
              lengthKey={`${props.id}:${loaded.lengthM}`}
              series={props.series}
              chosenCount={props.chosen.length}
              xTitle={props.xTitle}
              onMap={(next) => onMap.current(next)}
              onMissing={(laps) => onMissing.current(laps)}
            />
          )}
        </Reading>
      )}
    </div>
  );
}

function OverlayChart({
  head,
  overlay,
  lengthKey,
  series,
  chosenCount,
  xTitle,
  onMap,
  onMissing,
}: {
  /** The series switch, which shares its row with the grade key. */
  head: ReactNode;
  overlay: Overlay;
  /** Changes with the line, so a brush on another line does not carry over. */
  lengthKey: string;
  series: OverlaySeries;
  chosenCount: number;
  xTitle: string;
  onMap: (overlay: MapOverlay | null) => void;
  onMissing: (laps: readonly { activityId: string; startIndex: number }[]) => void;
}) {
  const { t } = useTranslation();
  const [at, setAt] = useState<number | null>(null);
  const [range, setRange] = useState<IndexRange | null>(null);
  // A new key draws the chart afresh, which is how Escape takes its zoom away.
  const [drawn, setDrawn] = useState(0);
  const scale = scaleOf(series, overlay.cadenceUnit);
  const name = t(SERIES_NAMES[series]);

  const sharesOf = (index: number) => overlay.lines.map((line) => line.shareAt(index));
  const dotsKey = overlay.lines.map((line) => `${line.id}:${line.colour}`).join(',');
  useEffect(() => {
    const dots =
      at === null
        ? []
        : overlay.lines.map((line) => ({ colour: line.colour, share: line.shareAt(at) }));
    const shares = range ? [...sharesOf(range.from), ...sharesOf(range.to)] : [];
    onMap({
      dots,
      range: shares.length ? { from: Math.min(...shares), to: Math.max(...shares) } : null,
    });
    // The lines are rebuilt each render; their key says what they hold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, range?.from, range?.to, dotsKey, lengthKey]);

  const missingKey = overlay.missing.map(lapKey).join(',');
  useEffect(() => {
    onMissing(overlay.missing);
    // The list is rebuilt each render; its key says what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey]);

  // Escape anywhere on the page takes the brush away while one is set.
  useEffect(() => {
    if (range === null) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setRange(null);
      setDrawn((count) => count + 1);
    };
    document.addEventListener('keydown', onKey);
    const off = registerShortcuts([
      { keys: ['Esc'], label: 'connectPage.keys.overlayClear', group: 'page' },
    ]);
    return () => {
      document.removeEventListener('keydown', onKey);
      off();
    };
  }, [range]);

  const along = (metres: number) => `${distanceValue(metres)} ${distanceUnit()}`;
  const format = (value: number) =>
    `${value.toFixed(scale.digits)}${scale.unit ? ` ${scale.unit}` : ''}`;
  const backdrop = overlay.backdrop;
  return (
    <>
      <div className="overlay-head">
        {head}
        {backdrop ? (
          <p className="meta grade-key">
            {t('connectPage.overlay.grade.key')}
            {GRADE_BANDS.map(({ band }) => (
              <span key={band} className="grade-key-entry">
                <span
                  className="swatch"
                  style={{ background: BAND_COLOURS[band] }}
                  aria-hidden="true"
                />
                {t(BAND_NAMES[band])}
              </span>
            ))}
          </p>
        ) : (
          <p className="meta">{t('connectPage.overlay.noProfile')}</p>
        )}
      </div>
      <Chart
        key={`${lengthKey}:${drawn}`}
        kind="line"
        label={t('connectPage.overlay.chart')}
        empty={t('connectPage.overlay.noSeries', { series: name })}
        none={t('connectPage.sections.noValue')}
        categories={overlay.metres.map(along)}
        x={{ values: overlay.metres, kind: 'number', format: along }}
        series={overlay.lines.map((line) => ({
          id: line.id,
          name: line.name,
          colour: compareLineColour(line.colour),
          values: line.values.map((value) => (value === null ? null : scale.value(value))),
        }))}
        {...(backdrop
          ? {
              backdrop: {
                name: t('connectPage.chart.elevation'),
                x: backdrop.metres,
                values: backdrop.elevation,
                runs: gradeRuns(backdrop.grade).map((run) => ({
                  from: run.from,
                  to: run.to,
                  colour: BAND_COLOURS[run.band],
                })),
                format: (metres: number) => climb(metres) ?? '',
              },
            }
          : {})}
        format={format}
        xTitle={xTitle}
        yTitle={scale.unit ? `${name} (${scale.unit})` : name}
        onAt={setAt}
        onRange={setRange}
        resetLabel={t('connectPage.chart.reset')}
        height={CHART_HEIGHT}
      />
      {chosenCount > MAX_COMPARED ? (
        <p className="meta">{t('connectPage.overlay.firstTen', { chosen: chosenCount })}</p>
      ) : null}
      {overlay.reverse ? <p className="meta">{t('connectPage.overlay.reverse')}</p> : null}
      {overlay.missing.length > 0 ? (
        <ul className="overlay-missing meta">
          {overlay.missing.map((lap) => (
            <li key={`${lap.activityId}@${lap.startIndex}`} data-testid="overlay-missing">
              {`${lap.name} · ${t(MISSING_REASONS[lap.reason], { series: name })}`}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
