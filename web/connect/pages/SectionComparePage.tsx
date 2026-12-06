// The sections compare view: two to four sections named by the address, one
// tile each with its map and its speed over time on one shared range, and the
// figures in one table below with the best of each row marked.

import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { compareLineColour } from '../charts/colours';
import { CompareAdd } from '../CompareAdd';
import { CompareExport, CompareLegend } from '../CompareLegend';
import { compareColour, droppedPast, withAdded, withoutCompared, writeIds } from '../compare';
import { SectionMap } from '../map/SectionMap';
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
} from '../sectionCompare';
import { Card, CardHeader, EmptyState, LinkButton } from '../ui';
import { useQueries, useRead, useReads, useRetryFailed } from '../useRead';
import type { Methods } from '../schema';
import { listRows, OPENING, queryOf } from '../sectionsList';
import { useState } from 'react';
import { dayText } from '../format';
import type { PageProps } from './types';

const NO_NAME = 'connectPage.routes.unnamedSection' as const;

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
  const details = useReads(detailAsks);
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
  const rows = sectionFigureRows(facts);

  return (
    <section id="compare-page" data-compare-kind="sections">
      {dropped.length ? (
        <p id="compare-note" role="status">
          {t('connectPage.compare.droppedItems', { names: dropped.join(', '), max: MAX_SECTIONS })}
        </p>
      ) : null}
      <CompareLegend
        entries={facts.map((section, at) => ({
          id: section.id,
          name: section.name ?? t(NO_NAME),
          colour: compareColour(at),
          href: write({ screen: 'section', id: section.id, query: [] }),
        }))}
        onRemove={(id) =>
          replaceRoute(withQuery(route, { ids: writeIds(withoutCompared(ids, [], id).ids) }))
        }
      />
      {adder}
      <CompareExport
        kind="section"
        rows={facts.map((section) => ({ id: section.id, label: section.name ?? section.id }))}
      />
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
      <div id="section-compare-tiles">
        {facts.map((section, at) => {
          const points = charted[at] ?? [];
          return (
            <Card key={section.id} label={section.name ?? section.id}>
              <CardHeader title={section.name ?? t(NO_NAME)} />
              <div className="section-compare-map" data-section={section.id}>
                <SectionMap
                  label={`${section.name ?? t(NO_NAME)} · ${t('connectPage.screens.map')}`}
                  queries={queries}
                  id={section.id}
                  hoveredActivity={null}
                  selected={[]}
                  candidates={[]}
                  versions={[]}
                  litCandidate={null}
                  onHoverActivity={() => undefined}
                  onHoverCandidate={() => undefined}
                  onPickCandidate={() => undefined}
                />
              </div>
              <div className="section-compare-chart" data-section={section.id}>
                <Chart
                  kind="line"
                  categories={points.map((p) => dayText(p.date))}
                  x={{ values: points.map((p) => p.date * 1000), kind: 'time' }}
                  series={[
                    {
                      name: section.name ?? t(NO_NAME),
                      colour: compareLineColour(compareColour(at)),
                      values: points.map((p) => p.speed * 3.6),
                    },
                  ]}
                  format={(value) => `${Math.round(value * 10) / 10} km/h`}
                  yTitle="km/h"
                  label={t('connectPage.compare.chart')}
                  empty={t('connectPage.compare.noSeries')}
                  none="–"
                />
              </div>
            </Card>
          );
        })}
      </div>
      <Card label={t('connectPage.compare.figures')}>
        <table id="section-compare-figures">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">{t('connectPage.compare.fact')}</span>
              </th>
              {facts.map((section) => (
                <th key={section.id} scope="col">
                  {section.name ?? t(NO_NAME)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{t(row.label)}</th>
                {row.cells.map((cell, at) => (
                  <td key={facts[at]?.id} data-best={cell.best ? 'true' : undefined}>
                    {cell.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </section>
  );
}
