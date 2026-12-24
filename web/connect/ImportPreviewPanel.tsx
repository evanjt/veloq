// What the phone's scan of a sent archive found, drawn from `import.summary`: the new rides with
// their span, distance and time, a table of years newest first with a row per month under an
// expanded year, the counts of the other classes, and the refused files by reason. Each count
// opens a table of its entries under it, read from `import.entries` with that class and paged.
// No figure is computed here beyond formatting.

import type { ParseKeys } from 'i18next';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { dayText, distanceUnit, distanceValue, totalClock } from './format';
import { reasonKey } from './importResult';
import { useSportName } from './names';
import { write } from './router';
import { Button } from './ui';
import { useRead } from './useRead';

type Summary = NonNullable<
  NonNullable<ReturnType<typeof useRead<'import.summary'>>['data']>['summary']
>;
type Page = NonNullable<NonNullable<ReturnType<typeof useRead<'import.entries'>>['data']>['page']>;
type Class = Page['entries'][number]['kind'];
type Addition = Page['entries'][number]['adds'][number];

/** Each class the scan counts, in the order the preview lists them. */
const CLASSES = [
  ['new', 'connectPage.import.classNew'],
  ['enhances', 'connectPage.import.classEnhances'],
  ['held', 'connectPage.import.classHeld'],
  ['notActivity', 'connectPage.import.classNotActivity'],
  ['unsupported', 'connectPage.import.classUnsupported'],
  ['unreadable', 'connectPage.import.classUnreadable'],
] as const satisfies readonly (readonly [Class, ParseKeys])[];

const ADDITION_KEY = {
  original: 'connectPage.import.addsOriginal',
  track: 'connectPage.import.addsTrack',
  series: 'connectPage.import.addsSeries',
} as const satisfies Record<Addition, ParseKeys>;

/** The entries read at a time; `import.entries` answers at most 500. */
const PAGE = 50;

export function ImportPreviewPanel({ importId }: { importId: number }) {
  const { t } = useTranslation();
  const read = useRead('import.summary', { importId });
  const [opened, setOpened] = useState<Class | null>(null);
  const summary = read.data?.summary ?? null;
  if (!summary) {
    return (
      <p id="import-summary-loading" className="note">
        {t('connectPage.import.previewLoading')}
      </p>
    );
  }
  return (
    <div id="import-summary">
      <Headline summary={summary} />
      <Years summary={summary} />
      <ul id="import-counts-by-class">
        {CLASSES.map(([kind, label]) => (
          <li key={kind}>
            <Button
              id={`import-count-${kind}`}
              variant="ghost"
              size="sm"
              disabled={summary.totals[kind] === 0}
              aria-expanded={opened === kind}
              onClick={() => setOpened(opened === kind ? null : kind)}
            >
              {t(label)} {summary.totals[kind]}
            </Button>
          </li>
        ))}
      </ul>
      {summary.totals.enhances > 0 ? (
        <p id="import-fills-in-only" className="note">
          {t('connectPage.import.fillsInOnly')}
        </p>
      ) : null}
      {summary.totals.copies > 0 ? (
        <p id="import-copies" className="note">
          {t('connectPage.import.copies')} {summary.totals.copies}
        </p>
      ) : null}
      {summary.wellnessDays > 0 ? (
        <p id="import-wellness-days">
          {t('connectPage.import.wellnessDays', { count: summary.wellnessDays })}
        </p>
      ) : null}
      {summary.possibleDuplicates > 0 ? (
        <p id="import-possible-duplicates" className="note">
          {t('connectPage.import.possibleDuplicates', { count: summary.possibleDuplicates })}
        </p>
      ) : null}
      {opened ? <Entries key={opened} importId={importId} kind={opened} /> : null}
      {summary.refusals.length > 0 ? (
        <aside id="import-refusals">
          <h3>{t('connectPage.import.refusalsTitle')}</h3>
          <ul>
            {summary.refusals.map((refusal) => (
              <li key={`${refusal.kind}:${refusal.reason}`} className="import-refusal">
                <span>{t('connectPage.import.refusalCount', { count: refusal.count })}</span>{' '}
                <span>{t(reasonKey(refusal.reason))}</span>
                {refusal.names.length > 0 ? <span>{` (${refusal.names.join(', ')})`}</span> : null}
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
    </div>
  );
}

function Headline({ summary }: { summary: Summary }) {
  const { t } = useTranslation();
  if (summary.totals.new === 0 || summary.firstStart === null || summary.lastStart === null) {
    return <p id="import-summary-headline">{t('connectPage.import.headlineNone')}</p>;
  }
  return (
    <p id="import-summary-headline">
      {t('connectPage.import.headline', {
        count: summary.totals.new,
        from: dayText(summary.firstStart),
        to: dayText(summary.lastStart),
        distance: distanceValue(summary.distance),
        unit: distanceUnit(),
        time: totalClock(summary.elapsed) ?? '',
      })}
    </p>
  );
}

function Years({ summary }: { summary: Summary }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<number | null>(null);
  if (summary.years.length === 0) return null;
  const monthName = (month: number) =>
    new Date(2000, month - 1, 1).toLocaleDateString(i18n.language, { month: 'long' });
  return (
    <table id="import-years">
      <caption>{t('connectPage.import.yearsTitle')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('connectPage.import.columnYear')}</th>
          <th scope="col">{t('connectPage.import.classNew')}</th>
          <th scope="col">{t('connectPage.import.classEnhances')}</th>
          <th scope="col">{t('connectPage.import.classHeld')}</th>
        </tr>
      </thead>
      <tbody>
        {summary.years.map((year) => (
          <Fragment key={year.year}>
            <tr id={`import-year-${year.year}`}>
              <th scope="row">
                <Button
                  id={`import-year-toggle-${year.year}`}
                  variant="ghost"
                  size="sm"
                  aria-expanded={open === year.year}
                  onClick={() => setOpen(open === year.year ? null : year.year)}
                >
                  {year.year}
                </Button>
              </th>
              <td>{year.counts.new}</td>
              <td>{year.counts.enhances}</td>
              <td>{year.counts.held}</td>
            </tr>
            {open === year.year
              ? year.months.map((month) => (
                  <tr key={month.month} id={`import-month-${year.year}-${month.month}`}>
                    <th scope="row">{monthName(month.month)}</th>
                    <td>{month.counts.new}</td>
                    <td>{month.counts.enhances}</td>
                    <td>{month.counts.held}</td>
                  </tr>
                ))
              : null}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** One class's entries, as many pages of them as the athlete has asked for. */
function Entries({ importId, kind }: { importId: number; kind: Class }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const [shown, setShown] = useState(PAGE);
  const read = useRead('import.entries', {
    importId,
    filter: { kind, reason: null },
    offset: 0,
    limit: shown,
  });
  const page = read.data?.page ?? null;
  if (!page) {
    return (
      <p id="import-entries-loading" className="note">
        {t('connectPage.import.previewLoading')}
      </p>
    );
  }
  const total = page.count;
  return (
    <div id="import-entries">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('connectPage.import.columnStart')}</th>
            <th scope="col">{t('connectPage.import.columnSport')}</th>
            <th scope="col">{t('connectPage.import.columnFile')}</th>
            <th scope="col">{t('connectPage.columns.distance')}</th>
            <th scope="col">{t('connectPage.columns.time')}</th>
            <th scope="col">{t('connectPage.import.columnAdds')}</th>
            <th scope="col">{t('connectPage.import.columnHeldRide')}</th>
          </tr>
        </thead>
        <tbody>
          {page.entries.map((entry) => (
            <tr key={entry.index} className="import-entry">
              <td>{entry.startLocal === null ? '' : dayText(entry.startLocal)}</td>
              <td>{entry.sport === null ? '' : sportName(entry.sport)}</td>
              <td>{entry.name}</td>
              <td className="import-distance">
                {entry.distance === null
                  ? ''
                  : `${distanceValue(entry.distance)} ${distanceUnit()}`}
              </td>
              <td className="import-elapsed">{totalClock(entry.elapsed) ?? ''}</td>
              <td>{entry.adds.map((add) => t(ADDITION_KEY[add])).join(', ')}</td>
              <td>
                {entry.matched !== null ? (
                  <a
                    className="import-held-ride"
                    href={write({ screen: 'activity', id: entry.matched.id, query: [] })}
                  >
                    {`${entry.matched.name}${entry.matched.start === null ? '' : `, ${dayText(entry.matched.start)}`}`}
                  </a>
                ) : entry.reason !== null ? (
                  t(reasonKey(entry.reason))
                ) : (
                  ''
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {page.entries.length < total ? (
        <Button
          id="import-entries-more"
          variant="secondary"
          onClick={() => setShown(Math.min(shown + PAGE, 500))}
          disabled={shown >= 500}
        >
          {t('connectPage.import.showMore', { count: total - page.entries.length })}
        </Button>
      ) : null}
    </div>
  );
}
