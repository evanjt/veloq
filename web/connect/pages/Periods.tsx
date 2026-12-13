// The Periods page: two chosen ranges side by side. Both ranges are in the address; one
// `fitness.periods` read answers the summary and the per-sport rows with each change and its mark,
// and three paired panels each read their own figure for the two ranges. The page places what the
// reads answer and works out no figure.

import type { ParseKeys } from 'i18next';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DURATION_TICKS } from '../charts/scale';
import { settledNow } from '../fitness';
import { totalClock, dayTextOf, groupedNumber, km } from '../format';
import {
  comparisonScopes,
  curveAsk,
  partial,
  periodsAsk,
  periodsChoices,
  periodsQuery,
  periodsSpans,
  swapChoices,
  totalsAsk,
  volumeRows,
  zoneRows,
  zonesAsk,
  type MetricId,
  type PeriodsChoices,
  type Second,
  type Span,
} from '../periods';
import { go } from '../router';
import type { Methods } from '../schema';
import { ReadNotice, Reading } from '../shell/StatePanes';
import { registerShortcuts, useSingleKeyShortcuts } from '../shortcuts';
import { Button, Dialog, EmptyState, Menu, PageHeader, Skeleton } from '../ui';
import { DateRangePicker, type DayRange } from '../ui/DateRangePicker';
import { PeriodPicker } from '../ui/PeriodPicker';
import { useRead } from '../useRead';
import type { PageProps } from './types';

const FAMILY_LABEL = (family: string) => `connectPage.families.${family}` as ParseKeys;

const METRIC_LABEL: Record<MetricId, ParseKeys> = {
  count: 'connectPage.fitness.colActivities',
  duration: 'connectPage.facts.time',
  distance: 'connectPage.facts.distance',
  climb: 'connectPage.explore.figure.climb',
  load: 'connectPage.fitness.colLoad',
};

/** A figure as the table writes it; no figure is a dash. */
function figureText(id: MetricId, value: number | null): string {
  if (value === null) return '–';
  switch (id) {
    case 'duration':
      return totalClock(value) ?? '';
    case 'distance':
      return km(value) ?? '';
    case 'climb':
      return `${groupedNumber(Math.round(value))} m`;
    default:
      return groupedNumber(Math.round(value));
  }
}

const isTyping = (target: EventTarget | null): boolean => {
  const element = target as HTMLElement | null;
  return (
    !!element &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) ||
      element.isContentEditable === true)
  );
};

export function PeriodsPage({ route }: PageProps) {
  const { t } = useTranslation();
  const choices = periodsChoices(route);
  const now = useMemo(() => settledNow(), []);
  const key = JSON.stringify(choices);
  const spans = useMemo(
    () => periodsSpans(choices, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now]
  );
  const choose = (next: PeriodsChoices) => go(periodsQuery(route, next));
  const swap = () => {
    const swapped = swapChoices(choices, now);
    if (swapped) choose(swapped);
  };
  // The menu of whichever picker is open: one at a time, so a second key closes the first.
  const [menu, setMenu] = useState<Picker | null>(null);
  const [singleKeys] = useSingleKeyShortcuts();
  useEffect(() => {
    if (!singleKeys) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented || isTyping(event.target)) return;
      if (event.key === 'x') {
        event.preventDefault();
        swap();
      } else if (event.key === 'a') {
        event.preventDefault();
        setMenu('a');
      } else if (event.key === 'b' && spans.a) {
        event.preventDefault();
        setMenu('b');
      }
    };
    document.addEventListener('keydown', onKey);
    const offKeys = registerShortcuts([
      { keys: ['x'], label: 'connectPage.periods.swapKey', group: 'page' },
      { keys: ['a'], label: 'connectPage.periods.openAKey', group: 'page' },
      { keys: ['b'], label: 'connectPage.periods.openBKey', group: 'page' },
    ]);
    return () => {
      document.removeEventListener('keydown', onKey);
      offKeys();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [singleKeys, key, now]);
  const ask = useMemo(() => periodsAsk(spans), [spans]);
  const read = useRead('fitness.periods', ask);
  return (
    <div id="periods" className="periods">
      <Header
        choices={choices}
        spans={spans}
        choose={choose}
        swap={swap}
        menu={menu}
        setMenu={setMenu}
      />
      {ask === null ? (
        <EmptyState title={t('connectPage.periods.noSecond')} />
      ) : (
        <>
          <Reading read={read} subject="connectPage.read.subject.fitness" shape="rows">
            {(answer) => <Summary answer={answer} />}
          </Reading>
          <Panels spans={spans} now={now} />
        </>
      )}
    </div>
  );
}

/** Which picker's menu the page has open. */
type Picker = 'a' | 'b';

function Header(props: {
  choices: PeriodsChoices;
  spans: { a: Span | null; b: Span | null };
  choose: (next: PeriodsChoices) => void;
  swap: () => void;
  menu: Picker | null;
  setMenu: (menu: Picker | null) => void;
}) {
  const { t } = useTranslation();
  const { choices, spans } = props;
  return (
    <PageHeader
      start={
        <>
          <div data-range="a">
            <span>{t('connectPage.periods.a')}</span>
            <PeriodPicker
              value={choices.a}
              onChange={(a) => props.choose({ ...choices, a })}
              open={props.menu === 'a'}
              onOpenChange={(open) => props.setMenu(open ? 'a' : null)}
            />
          </div>
          <Button
            variant="secondary"
            size="sm"
            id="periods-swap"
            disabled={!spans.a || !spans.b}
            onClick={props.swap}
          >
            {t('connectPage.periods.swap')}
          </Button>
          <div data-range="b">
            <span>{t('connectPage.periods.b')}</span>
            <SecondPicker
              value={choices.b}
              span={spans.b}
              disabled={!spans.a}
              onChange={(b) => props.choose({ ...choices, b })}
              open={props.menu === 'b'}
              onOpenChange={(open) => props.setMenu(open ? 'b' : null)}
            />
          </div>
        </>
      }
    />
  );
}

function SecondPicker(props: {
  value: Second;
  span: Span | null;
  disabled: boolean;
  onChange: (value: Second) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<DayRange>([null, null]);
  const names: Record<Second['kind'], ParseKeys> = {
    previous: 'connectPage.periods.previous',
    lastYear: 'connectPage.periods.lastYear',
    custom: 'connectPage.periods.custom',
  };
  const [from, to] = draft;
  const trigger = props.span
    ? t('connectPage.period.span', {
        from: dayTextOf(props.span.from),
        to: dayTextOf(props.span.to),
      })
    : t(names[props.value.kind]);
  return (
    <>
      <Menu
        label={t('connectPage.periods.b')}
        trigger={trigger}
        items={[
          {
            id: 'previous',
            label: t(names.previous),
            checked: props.value.kind === 'previous',
            onSelect: () => props.onChange({ kind: 'previous' }),
          },
          {
            id: 'lastYear',
            label: t(names.lastYear),
            checked: props.value.kind === 'lastYear',
            onSelect: () => props.onChange({ kind: 'lastYear' }),
          },
          {
            id: 'custom',
            label: t(names.custom),
            checked: props.value.kind === 'custom',
            onSelect: () => {
              setDraft(
                props.value.kind === 'custom' ? [props.value.from, props.value.to] : [null, null]
              );
              setChoosing(true);
            },
          },
        ]}
        {...(props.disabled ? { disabled: true } : {})}
        open={props.open}
        onOpenChange={props.onOpenChange}
      />
      <Dialog
        open={choosing}
        title={t('connectPage.periods.custom')}
        onClose={() => setChoosing(false)}
        actions={
          <>
            <Button onClick={() => setChoosing(false)}>{t('connectPage.period.cancel')}</Button>
            <Button
              variant="primary"
              disabled={from === null || to === null}
              onClick={() => {
                if (from === null || to === null) return;
                props.onChange({
                  kind: 'custom',
                  ...(from <= to ? { from, to } : { from: to, to: from }),
                });
                setChoosing(false);
              }}
            >
              {t('connectPage.period.apply')}
            </Button>
          </>
        }
      >
        <DateRangePicker label={t('connectPage.periods.b')} value={draft} onChange={setDraft} />
      </Dialog>
    </>
  );
}

type Answer = Methods['fitness.periods']['result'];

function Summary({ answer }: { answer: Answer }) {
  const { t } = useTranslation();
  const scopes = comparisonScopes(answer);
  return (
    <section aria-label={t('connectPage.periods.summary')}>
      {partial(answer) ? (
        <p className="periods-note" data-note="partial">
          {t('connectPage.periods.partial')}
        </p>
      ) : null}
      <table className="periods-table">
        <thead>
          <tr>
            <th scope="col">{t('connectPage.periods.figure')}</th>
            <th scope="col">{t('connectPage.periods.a')}</th>
            <th scope="col">{t('connectPage.periods.b')}</th>
            <th scope="col">{t('connectPage.periods.change')}</th>
          </tr>
        </thead>
        {scopes.map((scope) => (
          <tbody key={scope.id} data-scope={scope.id}>
            <tr>
              <th scope="rowgroup" colSpan={4}>
                {scope.id === 'total' ? t('connectPage.periods.total') : t(FAMILY_LABEL(scope.id))}
              </th>
            </tr>
            {scope.rows.map((row) => (
              <tr key={row.id} data-metric={row.id}>
                <th scope="row">{t(METRIC_LABEL[row.id])}</th>
                <td>{figureText(row.id, row.a)}</td>
                <td>{figureText(row.id, row.b)}</td>
                <td>
                  {row.mark
                    ? `${row.mark.glyph}${row.mark.percent === null ? '' : ` ${Math.round(row.mark.percent)}%`}`
                    : ''}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}

const COLOURS = { a: 'var(--colour-chart-series)', b: 'var(--colour-stream-speed)' } as const;

function Panels({ spans, now }: { spans: { a: Span | null; b: Span | null }; now: Date }) {
  return (
    <div className="periods-panels">
      <VolumePanel spans={spans} />
      <ZonesPanel spans={spans} />
      <CurvesPanel spans={spans} now={now} />
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <p className="periods-legend">
      <span style={{ color: COLOURS.a }}>■ {t('connectPage.periods.a')}</span>{' '}
      <span style={{ color: COLOURS.b }}>■ {t('connectPage.periods.b')}</span>
    </p>
  );
}

function Bar({ share, colour }: { share: number | null; colour: string }) {
  return share === null ? null : (
    <span
      className="periods-bar"
      style={{ width: `${Math.round(share * 100)}%`, background: colour }}
    />
  );
}

function VolumePanel({ spans }: { spans: { a: Span | null; b: Span | null } }) {
  const { t } = useTranslation();
  const a = useRead('fitness.totals', spans.a ? totalsAsk(spans.a) : null);
  const b = useRead('fitness.totals', spans.b ? totalsAsk(spans.b) : null);
  const failed = a.error ?? b.error;
  return (
    <section data-panel="volume" aria-label={t('connectPage.periods.volume')}>
      <h3>{t('connectPage.periods.volume')}</h3>
      {a.data && b.data ? (
        (() => {
          const rows = volumeRows(a.data, b.data);
          const top = Math.max(1, ...rows.flatMap((row) => [row.a ?? 0, row.b ?? 0]));
          return (
            <>
              <Legend />
              <table className="periods-pairs">
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.week}>
                      <th scope="row">{t('connectPage.periods.week', { n: row.week })}</th>
                      <td>
                        <Bar share={row.a === null ? null : row.a / top} colour={COLOURS.a} />
                        {row.a === null ? '–' : (totalClock(row.a) ?? '')}
                      </td>
                      <td>
                        <Bar share={row.b === null ? null : row.b / top} colour={COLOURS.b} />
                        {row.b === null ? '–' : (totalClock(row.b) ?? '')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          );
        })()
      ) : failed ? (
        <ReadNotice
          error={failed}
          subject={t('connectPage.periods.volume')}
          onRetry={() => {
            a.retry();
            b.retry();
          }}
        />
      ) : (
        <Skeleton shape="chart" lines={4} label={t('connectPage.read.loading')} />
      )}
    </section>
  );
}

function ZonesPanel({ spans }: { spans: { a: Span | null; b: Span | null } }) {
  const { t } = useTranslation();
  const a = useRead('fitness.zones', spans.a ? zonesAsk(spans.a) : null);
  const b = useRead('fitness.zones', spans.b ? zonesAsk(spans.b) : null);
  const failed = a.error ?? b.error;
  return (
    <section data-panel="zones" aria-label={t('connectPage.periods.zones')}>
      <h3>{t('connectPage.periods.zones')}</h3>
      {a.data && b.data ? (
        (() => {
          const rows = zoneRows(a.data, b.data);
          return rows.length === 0 ? (
            <EmptyState title={t('connectPage.periods.zonesEmpty')} />
          ) : (
            <>
              <Legend />
              <table className="periods-pairs">
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.name}>
                      <th scope="row">{row.name}</th>
                      <td>
                        <Bar share={row.a === null ? null : row.a / 100} colour={COLOURS.a} />
                        {row.a === null ? '–' : `${Math.round(row.a)}%`}
                      </td>
                      <td>
                        <Bar share={row.b === null ? null : row.b / 100} colour={COLOURS.b} />
                        {row.b === null ? '–' : `${Math.round(row.b)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          );
        })()
      ) : failed ? (
        <ReadNotice
          error={failed}
          subject={t('connectPage.periods.zones')}
          onRetry={() => {
            a.retry();
            b.retry();
          }}
        />
      ) : (
        <Skeleton shape="chart" lines={4} label={t('connectPage.read.loading')} />
      )}
    </section>
  );
}

const WIDTH = 720;
const HEIGHT = 280;
const PAD = { left: 48, right: 16, top: 12, bottom: 28 };

function CurvesPanel({ spans, now }: { spans: { a: Span | null; b: Span | null }; now: Date }) {
  const { t } = useTranslation();
  const ask = useMemo(() => curveAsk(spans, now), [spans, now]);
  const read = useRead('fitness.curveSet', ask);
  return (
    <section data-panel="curves" aria-label={t('connectPage.periods.curves')}>
      <h3>{t('connectPage.periods.curves')}</h3>
      <Reading read={read} subject="connectPage.read.subject.fitness" shape="chart">
        {(answer) => <PairedCurve answer={answer} />}
      </Reading>
    </section>
  );
}

function PairedCurve({ answer }: { answer: Methods['fitness.curveSet']['result'] }) {
  const { t } = useTranslation();
  const lines = answer.curves.slice(0, 2).map((curve) => ({
    xs: curve.power?.secs ?? [],
    ys: curve.power?.watts ?? [],
  }));
  const xs = lines.flatMap((line) => line.xs).filter((x) => x > 0);
  const ys = lines.flatMap((line) => line.ys);
  if (xs.length === 0) return <EmptyState title={t('connectPage.periods.curvesEmpty')} />;
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  const top = Math.max(1, ...ys);
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const px = (x: number) =>
    PAD.left +
    (hi === lo ? 0 : ((Math.log(x) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * plotW);
  const py = (y: number) => PAD.top + plotH - (y / top) * plotH;
  const path = (line: { xs: number[]; ys: number[] }) =>
    line.xs
      .map((x, at) => ({ x, y: line.ys[at] }))
      .filter((p): p is { x: number; y: number } => p.x > 0 && p.y !== undefined)
      .map((p, at) => `${at === 0 ? 'M' : 'L'}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`)
      .join('');
  const ticks = DURATION_TICKS.filter((tick) => tick >= lo && tick <= hi);
  return (
    <>
      <Legend />
      <svg
        className="periods-curves"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t('connectPage.periods.curves')}
      >
        {ticks.map((tick) => (
          <text key={tick} x={px(tick)} y={HEIGHT - 8} textAnchor="middle" className="periods-tick">
            {totalClock(tick) ?? ''}
          </text>
        ))}
        <text x={PAD.left - 6} y={PAD.top + 8} textAnchor="end" className="periods-tick">
          {Math.round(top)}
        </text>
        {lines.map((line, at) => (
          <path
            key={at === 0 ? 'a' : 'b'}
            data-curve={at === 0 ? 'a' : 'b'}
            d={path(line)}
            fill="none"
            stroke={at === 0 ? COLOURS.a : COLOURS.b}
            strokeWidth={2}
          />
        ))}
      </svg>
    </>
  );
}
