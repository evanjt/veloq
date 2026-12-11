// The bulk actions that export a table's selection as one zip of GPX or FIT. A format the phone
// does not list has no action. A selection of activities the export builder takes opens it, with
// the selection and the format chosen; any other selection is exported row by row here. A run
// shows its progress and can be cancelled, a second run cannot start while one is in flight, and
// the outcome is one toast that names a read that failed apart from a row that has no file.

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { exportDay } from './exportArchive';
import { go, parse } from './router';
import {
  builderHrefOf,
  exportSelection,
  selectionListed,
  type SelectionFormat,
  type SelectionKind,
  type SelectionOutcome,
  type SelectionRow,
} from './selectionExport';
import { useToast } from './ui';
import type { BulkAction } from './ui/DataTable';
import { useQueries } from './useRead';

const FORMATS: readonly SelectionFormat[] = ['gpx', 'fit'];

type Running = { format: SelectionFormat; done: number; total: number };

export function useSelectionExport<Row>(
  kind: SelectionKind,
  rowOf: (row: Row) => SelectionRow
): BulkAction<Row>[] {
  const { t } = useTranslation();
  const toast = useToast();
  const queries = useQueries();
  const [running, setRunning] = useState<Running | null>(null);
  const controller = useRef<AbortController | null>(null);

  const start = async (format: SelectionFormat, rows: readonly SelectionRow[]) => {
    if (controller.current) return;
    const builder = builderHrefOf(queries, kind, format, rows);
    if (builder !== null) {
      go(parse(builder));
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    setRunning({ format, done: 0, total: rows.length });
    let outcome: SelectionOutcome | null = null;
    try {
      outcome = await exportSelection(queries, kind, format, rows, {
        day: exportDay(new Date()),
        signal: abort.signal,
        onProgress: (done, total) => setRunning({ format, done, total }),
      });
    } finally {
      controller.current = null;
      setRunning(null);
    }
    report(format, outcome);
  };

  const report = (format: SelectionFormat, outcome: SelectionOutcome) => {
    if (outcome.cancelled) {
      toast(t('connectPage.selectionExport.cancelled'));
      return;
    }
    const retry =
      outcome.failedRows.length > 0
        ? {
            label: t('connectPage.selectionExport.retry'),
            run: () => void start(format, outcome.failedRows),
          }
        : undefined;
    const summary = t('connectPage.selectionExport.summary', {
      saved: outcome.saved,
      noFile: outcome.noFile.length,
      failed: outcome.failed.length,
    });
    const names = [...outcome.noFile, ...outcome.failed];
    if (names.length === 0) {
      toast(summary);
      return;
    }
    toast(summary, {
      label: t('connectPage.selectionExport.details'),
      run: () =>
        toast(
          [
            outcome.noFile.length > 0
              ? t('connectPage.selectionExport.noFileNames', { names: outcome.noFile.join(', ') })
              : '',
            outcome.failed.length > 0
              ? t('connectPage.selectionExport.failedNames', { names: outcome.failed.join(', ') })
              : '',
          ]
            .filter(Boolean)
            .join(' '),
          retry
        ),
    });
  };

  return FORMATS.filter((format) => selectionListed(queries, kind, format)).map((format) => {
    const active = running?.format === format ? running : null;
    const action: BulkAction<Row> = {
      key: `export-${format}`,
      label: t(format === 'gpx' ? 'connectPage.export.bulkGpx' : 'connectPage.export.bulkFit'),
      countLabel: (count) =>
        t(
          format === 'gpx' ? 'connectPage.export.bulkGpxCount' : 'connectPage.export.bulkFitCount',
          {
            count,
          }
        ),
      run: (rows) => start(format, rows.map(rowOf)),
      busy: active !== null,
    };
    if (active) {
      action.running = {
        status: t('connectPage.selectionExport.progress', {
          done: active.done,
          total: active.total,
        }),
        done: active.done,
        total: active.total,
        cancel: {
          label: t('connectPage.selectionExport.cancel'),
          run: () => controller.current?.abort(),
        },
      };
    }
    return action;
  });
}
