// The Curves tab of a comparison: each compared activity's own stored best-figure curve, one
// chart apiece in its compare colour, from the one `compare.curves` read.

import { useTranslation } from 'react-i18next';

import { Curve } from './charts/Curve';
import { compareLineColour } from './charts/colours';
import { DISTANCE_TICKS, DURATION_TICKS, durationAxisFormat } from './charts/scale';
import { CURVE_KINDS, type CompareView, type Compared, type CurveKind } from './compare';
import { attemptTime } from './format';
import { ReadNotice } from './shell/StatePanes';
import { EmptyState, SegmentedControl, Skeleton } from './ui';
import { floatsOf } from './link';
import { useRead } from './useRead';

const distanceText = (metres: number) => (metres >= 1000 ? `${metres / 1000} km` : `${metres} m`);

export function CompareCurves(props: {
  set: readonly Compared[];
  view: CompareView;
  onView: (view: CompareView) => void;
  nameOf: (id: string) => string;
  lit: string | null;
  onLit: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const kind = props.view.curve;
  const read = useRead('compare.curves', {
    ids: props.set.map((entry) => entry.id),
    kind,
  });
  const names: Record<CurveKind, string> = {
    power: t('connectPage.compare.curve.power'),
    pace: t('connectPage.compare.curve.pace'),
    hr: t('connectPage.compare.curve.hr'),
  };
  const shape = {
    power: {
      ticks: DURATION_TICKS,
      xFormat: durationAxisFormat(DURATION_TICKS),
      yFormat: (value: number) => String(Math.round(value)),
      xTitle: t('connectPage.fitness.axisDuration'),
      yTitle: `${t('connectPage.chart.power')} (W)`,
    },
    hr: {
      ticks: DURATION_TICKS,
      xFormat: durationAxisFormat(DURATION_TICKS),
      yFormat: (value: number) => String(Math.round(value)),
      xTitle: t('connectPage.fitness.axisDuration'),
      yTitle: `${t('connectPage.chart.heartRate')} (bpm)`,
    },
    pace: {
      ticks: DISTANCE_TICKS,
      xFormat: distanceText,
      yFormat: attemptTime,
      xTitle: `${t('connectPage.facts.distance')} (m)`,
      yTitle: t('connectPage.facts.time'),
    },
  }[kind];
  const held = new Map((read.data?.curves ?? []).map((curve) => [curve.id, curve]));
  return (
    <div id="compare-curves" data-kind={kind}>
      <SegmentedControl<CurveKind>
        hideLabel
        label={t('connectPage.compare.curve.label')}
        value={kind}
        options={CURVE_KINDS.map((value) => ({ value, label: names[value] }))}
        onChange={(next) => props.onView({ ...props.view, curve: next })}
      />
      {read.error ? (
        <ReadNotice
          error={read.error}
          subject={t('connectPage.compare.curve.label')}
          onRetry={read.retry}
        />
      ) : read.data === undefined ? (
        <Skeleton shape="chart" lines={4} label={t('connectPage.read.loading')} />
      ) : held.size === 0 ? (
        <EmptyState title={t('connectPage.compare.curve.none', { kind: names[kind] })} />
      ) : (
        props.set.map((entry) => {
          const curve = held.get(entry.id);
          const name = props.nameOf(entry.id);
          return (
            <div
              key={entry.id}
              data-curve={entry.id}
              data-lit={props.lit === entry.id ? 'true' : undefined}
              onMouseEnter={() => props.onLit(entry.id)}
              onMouseLeave={() => props.onLit(null)}
            >
              <h3>{name}</h3>
              {curve ? (
                <Curve
                  xs={Array.from(floatsOf(curve.xs))}
                  ys={Array.from(floatsOf(curve.values))}
                  xTicks={shape.ticks}
                  xFormat={shape.xFormat}
                  yFormat={shape.yFormat}
                  {...(kind === 'pace' ? { yUnit: { kind: 'duration' as const } } : {})}
                  xTitle={shape.xTitle}
                  yTitle={shape.yTitle}
                  colour={compareLineColour(entry.colour)}
                  label={`${names[kind]}: ${name}`}
                  empty={t('connectPage.compare.curve.none', { kind: names[kind] })}
                  readout={(x, y) => `${shape.xFormat(x)} · ${shape.yFormat(y)}`}
                />
              ) : (
                <EmptyState title={t('connectPage.compare.curve.none', { kind: names[kind] })} />
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
