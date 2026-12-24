// The sections compare view: two to four sections named by the address, their
// chips with the Add menu, one map drawing every section's line in its compare
// colour beside a chart per section of its speed over time on one shared range,
// and the figures as one table of the sections, the best of each column marked.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { compareLineColour } from '../charts/colours';
import { CompareAdd } from '../CompareAdd';
import { CompareExport, CompareLegend } from '../CompareLegend';
import { compareColour, droppedPast, withAdded, withoutCompared, writeIds } from '../compare';
import type { LatLng } from '../fit';
import { CompareMap } from '../map/CompareMap';
import { boundsOfGeoText, sectionLineUrl } from '../map/routeLayers';
import { queryValue, replaceRoute, withQuery, write } from '../router';
import { ReadNotice } from '../shell/StatePanes';
import { preset } from '../period';
import { askOf, pointsOf, type Performance } from '../sectionDetail';
import {
  MAX_SECTIONS,
  readSectionIds,
  sectionChartPoints,
  sectionFactsOf,
  sectionFigureRows,
  type SectionFacts,
} from '../sectionCompare';
import { useTableLabels } from '../tableLabels';
import { Card, CardHeader, DataTable, EmptyState, LinkButton, type Column } from '../ui';
import { useQueries, useRead, useReads, useRetryFailed } from '../useRead';
import type { Methods } from '../schema';
import { listRows, OPENING, queryOf } from '../sectionsList';
import { dayText, oneDecimal, speedUnit, speedValue } from '../format';
import type { PageProps } from './types';

const NO_NAME = 'connectPage.routes.unnamedSection' as const;

/** A section's line as its two bounding corners, enough for the map to frame every line together. */
function cornersOf(text: unknown): LatLng[] {
  const box = typeof text === 'string' ? boundsOfGeoText(text) : null;
  return box
    ? [
        [box[1], box[0]],
        [box[3], box[2]],
      ]
    : [];
}

/** The GeoJSON text a line read answered, or nothing while it is out. */
const lineText = (read: { data?: unknown } | undefined) =>
  (read?.data as { text?: unknown } | undefined)?.text;

export function SectionComparePage({ route }: PageProps) {
  const { t } = useTranslation();
  const queries = useQueries();
  const ids = readSectionIds(queryValue(route, 'ids'));
  const dropped = droppedPast(queryValue(route, 'ids'), MAX_SECTIONS);
  const detailAsks = ids.map((id) => ({ method: 'section.detail', args: { id } }));
  const performanceAsks = ids.map((id) => ({
    method: 'section.performance',
    args: askOf(id, preset('allTime'), null, new Date()),
  }));
  const lineAsks = ids.map((id) => ({
    method: 'geo.section',
    args: { sectionId: id, maxPoints: 0, packed: false },
  }));
  const details = useReads(detailAsks);
  const lines = useReads(lineAsks);
  const labels = useTableLabels();
  const [lit, setLit] = useState<string | null>(null);
  const performances = useReads(performanceAsks);
  const retryDetails = useRetryFailed(detailAsks, details);
  const retryPerformances = useRetryFailed(performanceAsks, performances);

  const [needle, setNeedle] = useState('');
  const matches = useRead('routes.screen', queryOf({ ...OPENING, search: needle.trim() }) as never);
  const adder = (
    <CompareAdd
      label={t('connectPage.compare.addSection')}
      needle={needle}
      onNeedle={setNeedle}
      candidates={listRows(matches.data ?? null).map((row) => ({
        id: row.id,
        name: row.name ?? t(NO_NAME),
      }))}
      taken={ids}
      max={MAX_SECTIONS}
      menu={{ trigger: t('connectPage.compare.addSection') }}
      onAdd={(id) =>
        replaceRoute(withQuery(route, { ids: writeIds(withAdded(ids, id, MAX_SECTIONS)) }))
      }
    />
  );

  if (ids.length < 2) {
    return (
      <section id="compare-page">
        <EmptyState
          title={t('connectPage.compare.needTwoSections')}
          action={
            <LinkButton href={write({ screen: 'sections', id: null, query: [] })}>
              {t('connectPage.compare.chooseSections')}
            </LinkButton>
          }
        />
        {adder}
      </section>
    );
  }

  const answers = ids.map((id, at) => ({
    id,
    detail: details[at]?.data as Methods['section.detail']['result'] | undefined,
    performance: performances[at]?.data as Performance | undefined,
  }));
  const facts = answers.map((a) => sectionFactsOf(a.id, a.detail?.section, a.performance));
  const charted = answers.map((a) =>
    sectionChartPoints(a.performance ? pointsOf(a.performance, 'forward') : [])
  );
  const failed = [...details, ...performances].find((read) => read?.error);
  // The figures run across, one row per section, so a figure's best is marked down its column.
  const figureColumns: Column<{ section: SectionFacts; at: number }>[] = [
    {
      key: 'name',
      header: t('connectPage.columns.name'),
      clip: true,
      cell: (row) => row.section.name ?? t(NO_NAME),
    },
    ...sectionFigureRows(facts).map((figure) => ({
      key: figure.key,
      header: t(figure.label),
      numeric: true,
      cellProps: (row: { at: number }) => ({
        'data-best': figure.cells[row.at]?.best ? 'true' : undefined,
      }),
      cell: (row: { at: number }) => figure.cells[row.at]?.text ?? null,
    })),
  ];

  return (
    <section id="compare-page" data-compare-kind="sections">
      {dropped.length ? (
        <p id="compare-note" role="status">
          {t('connectPage.compare.droppedItems', { names: dropped.join(', '), max: MAX_SECTIONS })}
        </p>
      ) : null}
      <div id="compare-bar">
        <CompareLegend
          entries={facts.map((section, at) => ({
            id: section.id,
            name: section.name ?? t(NO_NAME),
            colour: compareColour(at),
            href: write({ screen: 'section', id: section.id, query: [] }),
          }))}
          lit={lit}
          onLit={setLit}
          onRemove={(id) =>
            replaceRoute(withQuery(route, { ids: writeIds(withoutCompared(ids, [], id).ids) }))
          }
        />
        {adder}
        <span className="compare-bar-end">
          <CompareExport
            kind="section"
            rows={facts.map((section) => ({ id: section.id, label: section.name ?? section.id }))}
          />
        </span>
      </div>
      {failed?.error ? (
        <ReadNotice
          error={failed.error}
          subject={t('connectPage.compare.title')}
          onRetry={() => {
            retryDetails();
            retryPerformances();
          }}
        />
      ) : null}
      <div id="section-compare-body">
        <div className="section-compare-map">
          <CompareMap
            queries={queries}
            compare={ids.map((id, at) => ({ id, colour: compareColour(at) }))}
            tracks={Object.fromEntries(ids.map((id, at) => [id, cornersOf(lineText(lines[at]))]))}
            lit={lit}
            onLit={setLit}
            lineUrl={sectionLineUrl}
          />
        </div>
        <div id="section-compare-tiles">
          {facts.map((section, at) => {
            const points = charted[at] ?? [];
            return (
              <Card key={section.id} label={section.name ?? section.id}>
                <CardHeader title={section.name ?? t(NO_NAME)} />
                <div className="section-compare-chart" data-section={section.id}>
                  <Chart
                    kind="scatter"
                    categories={points.map((p) => dayText(p.date))}
                    x={{ values: points.map((p) => p.date * 1000), kind: 'time' }}
                    series={[
                      {
                        name: section.name ?? t(NO_NAME),
                        colour: compareLineColour(compareColour(at)),
                        values: points.map((p) => speedValue(p.speed)),
                      },
                    ]}
                    format={(value) => `${oneDecimal(value)} ${speedUnit()}`}
                    yTitle={speedUnit()}
                    label={t('connectPage.compare.chart')}
                    empty={t('connectPage.compare.noSeries')}
                    none="–"
                  />
                </div>
              </Card>
            );
          })}
        </div>
      </div>
      <Card label={t('connectPage.compare.figures')}>
        <DataTable
          label={t('connectPage.compare.figures')}
          tableId="section-compare-figures"
          labels={labels}
          columns={figureColumns}
          rows={facts.map((section, at) => ({ section, at }))}
          rowKey={(row) => row.section.id}
        />
      </Card>
    </section>
  );
}
