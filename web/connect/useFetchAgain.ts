// The bulk action that fetches the selected activities from the source again as one stoppable
// job on the phone. It reads from the source and writes nothing to it. The bar shows how many
// are done of the total with a way to stop, and the run ends with one toast; the rows that still
// fail are then handed back so the page keeps them selected.

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { needsAttention, type Marked } from './feedAttention';
import { useToast } from './ui';
import type { BulkAction } from './ui/DataTable';
import { useQueries, useWrite } from './useRead';

/** How often the job's progress is read while it runs. */
const FETCH_POLL_MS = 1000;

/** Polls that find the job neither running nor ended before the run is given up as never started. */
const IDLE_POLLS = 5;

type Queries = ReturnType<typeof useQueries>;

/** The fetch-again job's row of the jobs list, `null` when the read fails or the row is absent. */
async function readRow(queries: Queries) {
  try {
    const jobs = await queries.ask('status.jobsList', { unused: null });
    return jobs.rows.find((row) => row.job === 'activityRefetch') ?? null;
  } catch {
    return null;
  }
}

type Running = { done: number; total: number };

export function useFetchAgain<Row extends Marked & { id: string }>(
  /** Called when the job ends, with the ids it was run for. */
  onEnded: (ids: readonly string[]) => void
): BulkAction<Row> {
  const { t } = useTranslation();
  const toast = useToast();
  const queries = useQueries();
  const write = useWrite();
  const [running, setRunning] = useState<Running | null>(null);
  const live = useRef(false);

  const stop = () => {
    void queries.write('activity.stopReadyMany', {}).catch(() => undefined);
  };

  const start = async (rows: readonly Row[]) => {
    if (live.current) return;
    const ids = rows.filter(needsAttention).map((row) => row.id);
    if (ids.length === 0) return;
    live.current = true;
    setRunning({ done: 0, total: ids.length });
    try {
      const baseline = (await readRow(queries))?.lastRun?.finishedAt;
      try {
        await write.run('activity.readyMany', { activityIds: ids });
      } catch {
        toast(t('connectPage.fetchAgain.refused'), undefined, 'error');
        return;
      }
      let last = { done: 0, failed: 0, left: ids.length };
      let idle = 0;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, FETCH_POLL_MS));
        const row = await readRow(queries);
        if (!row) continue;
        if (row.state === 'running') {
          idle = 0;
          setRunning({ done: row.done, total: ids.length });
          continue;
        }
        const run = row.lastRun;
        if (run && run.finishedAt !== baseline) {
          last = {
            done: run.changed,
            failed: run.failed,
            left: Math.max(ids.length - run.handled, 0),
          };
          break;
        }
        idle += 1;
        if (idle >= IDLE_POLLS) break;
      }
      toast(
        t(last.left > 0 ? 'connectPage.fetchAgain.stopped' : 'connectPage.fetchAgain.summary', last)
      );
      queries.invalidate(['feed.page', 'feed.highlights']);
      onEnded(ids);
    } finally {
      live.current = false;
      setRunning(null);
    }
  };

  const action: BulkAction<Row> = {
    key: 'fetchAgain',
    label: t('connectPage.fetchAgain.label'),
    when: (rows) => rows.some(needsAttention),
    run: start,
    busy: running !== null,
    disabledReason: write.blocked ? t(write.blocked) : undefined,
  };
  if (running) {
    action.running = {
      status: t('connectPage.fetchAgain.progress', running),
      done: running.done,
      total: running.total,
      cancel: { label: t('connectPage.fetchAgain.stop'), run: stop },
    };
  }
  return action;
}
