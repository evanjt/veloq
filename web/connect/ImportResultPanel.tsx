// What a finished import did, drawn from `import.result`: the rides added with their span and
// totals, the link to them in the activity list, the possible duplicates, and the failed files
// grouped by reason. Each outcome opens a table of its entries under it, read from
// `import.resultPage` a page at a time and sorted by start or name within the pages read. No
// figure is computed here beyond formatting.

import type { ParseKeys } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { dayText, distanceUnit, distanceValue, totalClock } from './format';
import {
  DEFAULT_RESULT_SORT,
  RESULT_FILTERS,
  failuresText,
  nextResultSort,
  outcomeCounts,
  reasonKey,
  sortedEntries,
  type RefusalReason,
  type ResultEntry,
  type ResultFilter,
  type ResultSort,
  type ResultSortKey,
} from './importResult';
import { write } from './router';
import type { Methods } from './schema';
import { Badge, Button, SegmentedControl, type BadgeTone } from './ui';
import { useQueries, useRead, useReads } from './useRead';

type Result = NonNullable<Methods['import.result']['result']['result']>;
type Page = Methods['import.resultPage']['result'];

/** The entries read at a time. */
const PAGE = 100;

const FILTER_KEY = {
  stored: 'connectPage.import.outcomeStored',
  possibleDuplicate: 'connectPage.import.outcomeDuplicate',
  linked: 'connectPage.import.classEnhances',
  held: 'connectPage.import.classHeld',
  notActivity: 'connectPage.import.classNotActivity',
  failed: 'connectPage.import.outcomeFailed',
} as const satisfies Record<ResultFilter, ParseKeys>;

const FILTER_TONE = {
  stored: 'good',
  possibleDuplicate: 'warning',
  linked: 'good',
  held: 'neutral',
  notActivity: 'neutral',
  failed: 'bad',
} as const satisfies Record<ResultFilter, BadgeTone>;

const SORT_COLUMNS = [
  ['name', 'connectPage.import.columnFile'],
  ['date', 'connectPage.import.columnStart'],
] as const satisfies readonly (readonly [ResultSortKey, ParseKeys])[];

const ariaSort = (sort: ResultSort, key: ResultSortKey) =>
  sort.key !== key ? 'none' : sort.dir === 'asc' ? 'ascending' : 'descending';

export function ImportResultPanel({ importId }: { importId: number }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const read = useRead('import.result', { importId, runId: null });
  const [filter, setFilter] = useState<ResultFilter>('stored');
  const result = read.data?.result ?? null;
  if (!result) return null;
  const counts = outcomeCounts(result);
  const copyFailures = async () => {
    const text = await failuresText(
      result.failures,
      async (reason, offset, limit) => {
        const page = (await queries.ask('import.resultPage', {
          importId,
          runId: null,
          filter: 'failed',
          reason,
          offset,
          limit,
        })) as Page;
        return page.entries;
      },
      (reason) => t(reasonKey(reason))
    );
    await globalThis.navigator?.clipboard?.writeText(text);
  };
  return (
    <div id="import-result">
      <Headline result={result} />
      {result.stored > 0 ? (
        <a
          id="import-open-added"
          href={write({
            screen: 'activities',
            id: null,
            query: [['importRun', String(result.runId)]],
          })}
        >
          {t('connectPage.import.openAdded', { count: result.stored })}
        </a>
      ) : null}
      {result.wellnessDays > 0 ? (
        <p id="import-wellness-days">
          {t('connectPage.import.wellnessDaysAdded', { count: result.wellnessDays })}
        </p>
      ) : null}
      {result.wellnessFound > result.wellnessDays ? (
        <p id="import-wellness-not-stored" className="note">
          {t('connectPage.import.wellnessNotStored', {
            count: result.wellnessFound - result.wellnessDays,
          })}
        </p>
      ) : result.wellnessUnread ? (
        <p id="import-wellness-unread" className="note">
          {t('connectPage.import.wellnessUnread')}
        </p>
      ) : null}
      {result.possibleDuplicates > 0 ? (
        <p id="import-possible-duplicates" className="note">
          {t('connectPage.import.possibleDuplicates', { count: result.possibleDuplicates })}
        </p>
      ) : null}
      {result.copies > 0 ? (
        <p id="import-copies" className="note">
          {t('connectPage.import.copies')} {result.copies}
        </p>
      ) : null}
      {result.failures.length > 0 ? (
        <>
          <Button id="import-copy-failures" variant="secondary" onClick={() => void copyFailures()}>
            {t('connectPage.import.copyFailures', { count: result.failed })}
          </Button>
          <Failures importId={importId} failures={result.failures} />
        </>
      ) : null}
      <SegmentedControl
        id="import-filter"
        label={t('connectPage.import.filterLabel')}
        hideLabel
        value={filter}
        options={RESULT_FILTERS.map((value) => ({
          value,
          label: `${t(FILTER_KEY[value])} ${counts[value]}`,
        }))}
        onChange={setFilter}
      />
      <Entries
        key={filter}
        importId={importId}
        filter={filter}
        reason={null}
        total={counts[filter]}
      />
    </div>
  );
}

function Headline({ result }: { result: Result }) {
  const { t } = useTranslation();
  if (result.stored === 0 || result.firstStart === null || result.lastStart === null) {
    return <p id="import-result-headline">{t('connectPage.import.headlineNone')}</p>;
  }
  return (
    <p id="import-result-headline">
      {t('connectPage.import.headline', {
        count: result.stored,
        from: dayText(result.firstStart),
        to: dayText(result.lastStart),
        distance: distanceValue(result.distance),
        unit: distanceUnit(),
        time: totalClock(result.elapsed) ?? '',
      })}
    </p>
  );
}

/** The failed files as one row per reason, each opening its files. */
function Failures({ importId, failures }: { importId: number; failures: Result['failures'] }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<RefusalReason | undefined>(undefined);
  return (
    <aside id="import-failed-panel">
      <h3>{t('connectPage.import.outcomeFailed')}</h3>
      <ul>
        {failures.map((group) => (
          <li key={group.reason ?? ''} className="import-failure-group">
            <Button
              className="import-failure-toggle"
              variant="ghost"
              size="sm"
              aria-expanded={opened === group.reason}
              onClick={() => setOpened(opened === group.reason ? undefined : group.reason)}
            >
              <span className="import-failed-why">{t(reasonKey(group.reason))}</span>{' '}
              <span className="import-failed-count">
                {t('connectPage.import.refusalCount', { count: group.count })}
              </span>
            </Button>
            {group.names.length > 0 ? (
              <span className="import-failed-name">{` (${group.names.join(', ')})`}</span>
            ) : null}
            {opened === group.reason ? (
              <Entries
                importId={importId}
                filter="failed"
                reason={group.reason}
                total={group.count}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** One outcome's entries, as many pages of them as the athlete has asked for. */
function Entries({
  importId,
  filter,
  reason,
  total,
}: {
  importId: number;
  filter: ResultFilter;
  reason: RefusalReason;
  total: number;
}) {
  const { t } = useTranslation();
  const [pages, setPages] = useState(1);
  const [sort, setSort] = useState<ResultSort>(DEFAULT_RESULT_SORT);
  const reads = useReads(
    Array.from({ length: pages }, (_, page) => ({
      method: 'import.resultPage',
      args: { importId, runId: null, filter, reason, offset: page * PAGE, limit: PAGE },
    }))
  );
  const loaded = reads.flatMap((state) => (state.data as Page | undefined)?.entries ?? []);
  if (loaded.length === 0 && reads[0]?.data === undefined) {
    return <p className="note import-entries-loading">{t('connectPage.import.previewLoading')}</p>;
  }
  const shown = sortedEntries(loaded, sort);
  return (
    <div className="import-result-entries">
      <table
        className="import-result-table"
        id={reason === null ? 'import-result-table' : undefined}
      >
        <thead>
          <tr>
            {SORT_COLUMNS.map(([key, label]) => (
              <th key={key} scope="col" aria-sort={ariaSort(sort, key)}>
                <Button
                  id={reason === null ? `import-sort-${key}` : undefined}
                  variant="ghost"
                  size="sm"
                  onClick={() => setSort(nextResultSort(sort, key))}
                >
                  {t(label)}
                </Button>
              </th>
            ))}
            <th scope="col">{t('connectPage.import.columnOutcome')}</th>
            <th scope="col">{t('connectPage.import.columnHeldRide')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((entry) => (
            <Line key={entry.index} entry={entry} filter={filter} />
          ))}
        </tbody>
      </table>
      {loaded.length < total ? (
        <Button
          className="import-entries-more"
          id={reason === null ? 'import-entries-more' : undefined}
          variant="secondary"
          disabled={loaded.length < pages * PAGE}
          onClick={() => setPages(pages + 1)}
        >
          {t('connectPage.import.showMore', { count: total - loaded.length })}
        </Button>
      ) : null}
    </div>
  );
}

function Line({ entry, filter }: { entry: ResultEntry; filter: ResultFilter }) {
  const { t } = useTranslation();
  return (
    <tr className={`import-${filter}`}>
      <td>
        {entry.rideId !== null ? (
          <a
            className="import-activity"
            href={write({ screen: 'activity', id: entry.rideId, query: [] })}
          >
            {entry.name}
          </a>
        ) : (
          entry.name
        )}
      </td>
      <td>{entry.start === null ? '' : dayText(entry.start)}</td>
      <td>
        <Badge tone={FILTER_TONE[filter]}>{t(FILTER_KEY[filter])}</Badge>
      </td>
      <td>
        {entry.reason !== null ? (
          <span className="import-reason">{t(reasonKey(entry.reason))}</span>
        ) : null}
        {entry.rivals.map((rival) => (
          <a
            key={rival}
            className="import-rival"
            href={write({ screen: 'activity', id: rival, query: [] })}
          >
            {t('connectPage.import.openHeldRide')}
          </a>
        ))}
      </td>
    </tr>
  );
}
