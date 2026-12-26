// The chart frame's controls, at its top right: a reset button while the chart is zoomed, and a
// More menu that every chart carries. The menu swaps the drawing for its figures as a table,
// saves them as CSV or the drawing as an image, and zooms. The hint that dragging zooms sits in
// the reset button's tooltip.

import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { saveBytes, saveText } from '../download';
import { Button, DataTable, Menu, Tooltip, type MenuItem } from '../ui';
import { chartPng } from './chartImage';
import {
  chartColumns,
  chartCsv,
  chartFileName,
  chartRows,
  type ChartRow,
  type ChartTable,
} from './chartTable';

/** What a chart gives its menu: its figures, what to call its files, and how it zooms. */
export type ChartMenuProps = {
  table: ChartTable;
  /** The page and the period, which name the files. */
  names: readonly string[];
  /** The range a zoomed chart shows, written for a file name; null while whole. */
  zoomedTo: string | null;
  /** The chart's frame, whose drawing (the svg with role group) the image saves. */
  frame: RefObject<HTMLElement | null>;
  tabled: boolean;
  onTabled: (tabled: boolean) => void;
  onZoomIn?: (() => void) | undefined;
  onZoomOut?: (() => void) | undefined;
};

export type ChartToolbarProps = {
  zoomed: boolean;
  onReset: () => void;
  resetLabel?: string | undefined;
  data: ChartMenuProps;
};

export function ChartToolbar(props: ChartToolbarProps) {
  const { t } = useTranslation();
  const menu = props.data;
  const items: MenuItem[] = [
    {
      id: 'table',
      label: menu.tabled ? t('connectPage.chart.viewChart') : t('connectPage.chart.viewTable'),
      onSelect: () => menu.onTabled(!menu.tabled),
    },
    {
      id: 'csv',
      label: t('connectPage.chart.downloadCsv'),
      onSelect: () =>
        saveText(chartFileName('csv', menu.names, menu.zoomedTo), 'text/csv', chartCsv(menu.table)),
    },
    {
      id: 'image',
      label: t('connectPage.chart.downloadImage'),
      disabled: menu.tabled,
      onSelect: () => {
        const svg = menu.frame.current?.querySelector<SVGSVGElement>('svg[role="group"]');
        if (!svg) return;
        void chartPng(svg).then((bytes) =>
          saveBytes(chartFileName('png', menu.names, menu.zoomedTo), 'image/png', bytes)
        );
      },
    },
    ...(menu.onZoomIn
      ? [
          {
            id: 'in',
            label: t('connectPage.chart.zoomIn'),
            onSelect: menu.onZoomIn,
            dividerBefore: true,
          },
        ]
      : []),
    ...(menu.onZoomOut
      ? [{ id: 'out', label: t('connectPage.chart.zoomOut'), onSelect: menu.onZoomOut }]
      : []),
    ...(props.zoomed
      ? [
          {
            id: 'reset',
            label: props.resetLabel ?? t('connectPage.chart.reset'),
            onSelect: props.onReset,
            dividerBefore: !menu.onZoomIn,
          },
        ]
      : []),
  ];
  return (
    <div className="chart-toolbar">
      {props.zoomed ? (
        <Tooltip text={t('connectPage.chart.hint')}>
          <Button size="sm" variant="ghost" onClick={props.onReset}>
            {props.resetLabel ?? t('connectPage.chart.reset')}
          </Button>
        </Tooltip>
      ) : null}
      <Menu
        label={t('connectPage.chart.more')}
        trigger={t('connectPage.chart.more')}
        items={items}
        size="sm"
      />
    </div>
  );
}

/** A chart's figures in the kit's table: a row for each x and a column for each series. */
export function ChartTableView(props: { table: ChartTable; label: string }) {
  return (
    <DataTable<ChartRow>
      label={props.label}
      className="chart-table"
      columns={chartColumns(props.table)}
      rows={chartRows(props.table)}
      rowKey={(row) => String(row.n)}
      storage={null}
    />
  );
}
