// The layout one route's or one section's page shares: the header, a hero row with the map beside
// the primary chart, and the page's tables below at full width. The hero is a fixed share of the
// window's height, so a short line is not lost in a tall pane and the tables start in view.

import { Group } from '@mantine/core';
import type { ReactNode } from 'react';

/** The row of controls above a detail page's chart. */
export function ChartControls(props: { children: ReactNode }) {
  return (
    <Group gap="var(--web-space-sm)" data-kit="detail-chart-controls">
      {props.children}
    </Group>
  );
}

export function DetailPage(props: {
  id: string;
  header: ReactNode;
  mapLabel: string;
  map: ReactNode;
  /** The primary chart and the switch between its views. */
  chart: ReactNode;
  /** Everything below the hero: the attempts table first, then the tabs. */
  children: ReactNode;
}) {
  return (
    <section id={props.id} data-kit="detail-page">
      <div id="detail-header">{props.header}</div>
      <div id="detail-hero" data-kit="detail-hero">
        <div id="detail-map" className="pane" data-kit="detail-map" aria-label={props.mapLabel}>
          {props.map}
        </div>
        <div id="detail-chart" className="pane" data-kit="detail-chart">
          {props.chart}
        </div>
      </div>
      <div id="detail-body" data-kit="detail-body">
        {props.children}
      </div>
    </section>
  );
}
