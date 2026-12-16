// The thresholds pane: each sport's figures with where the phone got each, an
// editable value per cell, and each sport's zone edges with an editable list
// of them per kind.
// An edit is one `settings.setThreshold` from the day beside it, today unless
// the athlete chose another; a blank cell, or the button
// beside a figure the athlete set, clears the figure in force and hands its days
// back to the one before it. The phone
// refuses a value that is not a positive number, and the pane says so before
// asking.

import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';

import { formatPercent } from '@/shared/format/number';
import { readEffectiveDay } from '@/shared/format/thresholdPace';
import { formatLocalDate } from '@/shared/time/localDay';
import { unitSystemNow } from './format';
import { ReadNotice } from './shell/StatePanes';
import {
  listedFigures,
  THRESHOLD_FIELDS,
  thresholdText,
  ZONE_SOURCE_KEYS,
  thresholdUndo,
  thresholdWrite,
  zonesText,
  zonesUndo,
  zonesWrite,
  type Figure,
  type ThresholdField,
  type ZoneKind,
  type ZoneSource,
} from './thresholdSettings';
import { SOURCE_KEYS, type ListedSource } from './figureSources';
import { Alert, Button, Skeleton, TextField, WriteReason } from './ui';
import { ThresholdTimeline, type NowCell } from './ThresholdTimeline';
import { useQueries, useRead } from './useRead';
import { useSavedWrite } from './useSavedWrite';

const SPORT_KEYS: Readonly<Record<string, ParseKeys>> = {
  Ride: 'connectPage.settings.thresholds.sports.Ride',
  Run: 'connectPage.settings.thresholds.sports.Run',
};

/** The value intervals.icu puts last in a list of power zones for a top zone with no upper edge. */
const POWER_ZONE_OPEN_TOP_PERCENT = 999;

/** The unit each figure is entered in, shown at the end of its field rather than in its label. */
const FIGURE_UNITS: Readonly<Partial<Record<ThresholdField, string>>> = {
  ftp: 'W',
  thresholdHr: 'bpm',
  maxHr: 'bpm',
  restingHr: 'bpm',
  weightKg: 'kg',
};

/** The key of the athlete's own figures, which hold for every sport. */
const PROFILE = 'profile';

const cellId = (sport: string, field: string) => `threshold-${sport}-${field}`;
const dayId = (cell: string) => `${cell}-day`;

/** The unit a figure is entered in: a pace per kilometre or mile by the page's units. */
function figureUnit(field: ThresholdField, units: 'metric' | 'imperial'): string | undefined {
  if (field === 'thresholdPace') return units === 'metric' ? '/km' : '/mi';
  return FIGURE_UNITS[field];
}

type SavedWrite = ReturnType<typeof useSavedWrite>;

/**
 * One sport's zone edges of a kind as an editable list: the athlete's own
 * edges, or a blank cell when the sport settings or the defaults answer. An
 * edit is one `settings.setZones` when the cell is left, and the button beside
 * the athlete's own edges clears them.
 */
function ZoneEdges({
  sport,
  kind,
  upper,
  source,
  saved,
}: {
  sport: string;
  kind: ZoneKind;
  upper: number[];
  source: ZoneSource;
  saved: SavedWrite;
}) {
  const { t } = useTranslation();
  const { save, refusal, clearRefusal, blocked } = saved;
  const why = blocked ? t(blocked) : undefined;
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<ParseKeys | null>(null);
  const [asked, setAsked] = useState(false);
  const id = `zones-${sport}-${kind}`;
  const label =
    kind === 'power'
      ? t('connectPage.settings.thresholds.zones.editPower')
      : kind === 'pace'
        ? t('connectPage.settings.thresholds.zones.editPace')
        : t('connectPage.settings.thresholds.zones.editHr');

  const commit = async (raw: string) => {
    const write = zonesWrite(sport, kind, upper, source, raw);
    setAsked(true);
    if (!write.ok) {
      clearRefusal();
      setInvalid(write.error);
      if (!write.error) setDraft(null);
      return;
    }
    setInvalid(null);
    const taken = await save(
      { method: write.method, params: write.params },
      { previous: zonesUndo(sport, kind, upper, source) }
    );
    if (taken) setDraft(null);
  };
  const text = draft ?? zonesText(upper, source);

  return (
    <form
      className="zone-edges"
      onSubmit={(event) => {
        event.preventDefault();
        void commit(text);
      }}
    >
      <TextField
        id={id}
        label={label}
        inputMode="decimal"
        disabled={blocked !== null}
        value={text}
        onChange={setDraft}
        onBlur={() => {
          if (draft !== null) void commit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          clearRefusal();
          setInvalid(null);
          setDraft(null);
        }}
      />
      {source === 'athlete' ? (
        <Button
          id={`zones-clear-${sport}-${kind}`}
          size="sm"
          variant="ghost"
          disabledReason={why}
          onClick={() => void commit('')}
        >
          {t('connectPage.settings.thresholds.zones.clear')}
        </Button>
      ) : null}
      {asked && (invalid || refusal) ? (
        <Alert tone="error" id={`zones-notice-${sport}-${kind}`}>
          {invalid ? t(invalid) : refusal}
        </Alert>
      ) : null}
    </form>
  );
}

export function ThresholdsPane() {
  const { t } = useTranslation();
  const read = useRead('settings.thresholds', {} as never);
  // The history read is newer than the table: a phone that does not list it keeps today's tables.
  const history = useRead(
    'settings.thresholdHistory',
    useQueries().lists('settings.thresholdHistory') ? { oldest: null, newest: null } : null
  );
  const saved = useSavedWrite(['settings.thresholds']);
  const { save, refusal, clearRefusal, blocked } = saved;
  const why = blocked ? t(blocked) : undefined;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [days, setDays] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<ParseKeys | null>(null);
  // The cell the last refused edit came from, so its notice sits under it.
  const [noticeAt, setNoticeAt] = useState<string | null>(null);
  const held = read.data;

  const commit = useCallback(
    async (sport: string, figure: Figure, raw: string) => {
      const id = cellId(sport, figure.field);
      const today = formatLocalDate(new Date());
      const day = readEffectiveDay(days[id] ?? '', today);
      setNoticeAt(id);
      if (day === null) {
        clearRefusal();
        setInvalid('connectPage.settings.thresholds.invalidDay');
        return;
      }
      const write = thresholdWrite(figure, sport, raw, day, unitSystemNow());
      if (!write.ok) {
        clearRefusal();
        setInvalid(write.error);
        if (!write.error) setDrafts(({ [id]: _unchanged, ...rest }) => rest);
        return;
      }
      setInvalid(null);
      const taken = await save(
        { method: write.method, params: write.params },
        { previous: thresholdUndo(sport, figure, write.params.effectiveFrom) }
      );
      if (taken) {
        setDrafts(({ [id]: _taken, ...rest }) => rest);
        setDays(({ [id]: _day, ...rest }) => rest);
      }
    },
    [save, clearRefusal, days]
  );

  if (read.error && !held)
    return (
      <ReadNotice
        error={read.error}
        subject={t('connectPage.read.subject.thresholds')}
        onRetry={read.retry}
      />
    );
  if (!held) {
    return (
      <div id="thresholds-loading">
        <Skeleton lines={6} label={t('connectPage.read.loading')} />
      </div>
    );
  }

  // Today's figure of a sport as an edit cell in the change table's first rows. It shares the
  // draft and the write with the figure tables, so either one edits the same figure.
  const nowCell: NowCell = (sport, field) => {
    const figure = held.sports
      .find((entry) => entry.sport === sport)
      ?.figures.find((candidate) => candidate.field === field);
    if (!figure) return null;
    const draftId = cellId(sport, field);
    const id = `threshold-now-${sport}-${field}`;
    const draft = drafts[draftId] ?? thresholdText(figure, unitSystemNow());
    const submit = () => void commit(sport, figure, draft);
    return (
      <>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <TextField
            id={id}
            label={t(
              THRESHOLD_FIELDS.find((entry) => entry.field === field)?.label ??
                'connectPage.settings.thresholds.fields.ftp'
            )}
            hideLabel
            width="figure"
            unit={figureUnit(field, unitSystemNow())}
            inputMode="decimal"
            disabled={blocked !== null}
            value={draft}
            onChange={(next) => setDrafts((current) => ({ ...current, [draftId]: next }))}
            onBlur={submit}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              clearRefusal();
              setInvalid(null);
              setDrafts(({ [draftId]: _typed, ...rest }) => rest);
            }}
          />
        </form>
        {noticeAt === draftId && (invalid || refusal) ? (
          <Alert tone="error">{invalid ? t(invalid) : refusal}</Alert>
        ) : null}
      </>
    );
  };

  return (
    <div id="thresholds-pane">
      <p className="note">{t('connectPage.settings.thresholds.note')}</p>
      <WriteReason reason={why} />
      {history.data ? <ThresholdTimeline history={history.data} now={nowCell} /> : null}
      {[
        {
          key: 'profile',
          caption: t('connectPage.settings.thresholds.profile'),
          figures: listedFigures(held.profile),
        },
        ...held.sports.map((entry) => ({
          key: entry.sport,
          caption: t(SPORT_KEYS[entry.sport] ?? 'connectPage.settings.thresholds.otherSport'),
          figures: entry.figures,
        })),
      ].map((entry) => (
        <table key={entry.key} className="settings-table" id={`settings-thresholds-${entry.key}`}>
          <caption>{entry.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{t('connectPage.settings.columns.setting')}</th>
              <th scope="col">{t('connectPage.settings.columns.value')}</th>
              <th scope="col">{t('connectPage.settings.thresholds.holdsFrom')}</th>
              <th scope="col">{t('connectPage.settings.columns.source')}</th>
              <th scope="col">{t('connectPage.table.rowMenu')}</th>
            </tr>
          </thead>
          <tbody>
            {THRESHOLD_FIELDS.map(({ field, label }) => {
              const figure = entry.figures.find((candidate) => candidate.field === field);
              if (!figure) return null;
              const id = cellId(entry.key, field);
              const draft = drafts[id] ?? thresholdText(figure, unitSystemNow());
              const submit = () =>
                void commit(entry.key === PROFILE ? 'Ride' : entry.key, figure, draft);
              return (
                <tr key={field}>
                  <th scope="row">{t(label)}</th>
                  <td>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        submit();
                      }}
                    >
                      <TextField
                        id={id}
                        label={t(label)}
                        hideLabel
                        width="figure"
                        unit={figureUnit(field, unitSystemNow())}
                        inputMode={field === 'thresholdPace' ? 'text' : 'decimal'}
                        disabled={blocked !== null}
                        value={draft}
                        onChange={(next) => setDrafts((current) => ({ ...current, [id]: next }))}
                        onBlur={submit}
                        onKeyDown={(event) => {
                          if (event.key !== 'Escape') return;
                          event.preventDefault();
                          clearRefusal();
                          setInvalid(null);
                          setDrafts(({ [id]: _typed, ...rest }) => rest);
                        }}
                      />
                    </form>
                    {noticeAt === id && (invalid || refusal) ? (
                      <Alert tone="error" id="threshold-notice">
                        {invalid ? t(invalid) : refusal}
                      </Alert>
                    ) : null}
                  </td>
                  <td>
                    <TextField
                      id={dayId(id)}
                      label={t('connectPage.settings.thresholds.holdsFrom')}
                      hideLabel
                      width="figure"
                      placeholder={formatLocalDate(new Date())}
                      disabled={blocked !== null}
                      value={days[id] ?? ''}
                      onChange={(next) => setDays((current) => ({ ...current, [id]: next }))}
                    />
                  </td>
                  <td className="settings-source">
                    {figure.source === 'athlete' && figure.effectiveFrom
                      ? t('connectPage.settings.thresholds.source.athleteFrom', {
                          day: figure.effectiveFrom,
                        })
                      : figure.source
                        ? t(SOURCE_KEYS[figure.source as ListedSource])
                        : t('connectPage.settings.notSet')}
                  </td>
                  <td>
                    {figure.source === 'athlete' ? (
                      <Button
                        id={`threshold-clear-${entry.key}-${field}`}
                        size="sm"
                        variant="ghost"
                        disabledReason={why}
                        onClick={() =>
                          void commit(entry.key === PROFILE ? 'Ride' : entry.key, figure, '')
                        }
                      >
                        {t('connectPage.settings.thresholds.useFiles')}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
      {held.sports.map((entry) => {
        const sport = t(SPORT_KEYS[entry.sport] ?? 'connectPage.settings.thresholds.otherSport');
        // The athlete's and the sport settings' heart rate edges are bpm, the
        // defaults percents of maximum heart rate.
        const inBpm = entry.hrZones.source !== 'default';
        const pace = entry.paceZones;
        return (
          <div key={entry.sport}>
            <table id={`settings-zones-${entry.sport}`} className="settings-table">
              <caption>{t('connectPage.settings.thresholds.zones.title', { sport })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('connectPage.settings.thresholds.zones.zone')}</th>
                  <th scope="col">{t('connectPage.settings.thresholds.zones.upper')}</th>
                  <th scope="col">{t('connectPage.settings.columns.source')}</th>
                </tr>
              </thead>
              <tbody>
                {entry.hrZones.upper.map((upper, at) => (
                  <tr key={at} data-zone>
                    <th scope="row">
                      {t('connectPage.settings.thresholds.zones.name', { n: at + 1 })}
                    </th>
                    <td>
                      {entry.hrZoneBpm?.[at] !== undefined
                        ? t('connectPage.settings.thresholds.zones.bpm', {
                            value: entry.hrZoneBpm[at],
                          })
                        : inBpm
                          ? t('connectPage.settings.thresholds.zones.bpm', { value: upper })
                          : t('connectPage.settings.thresholds.zones.percentOfMaxHr', {
                              percent: formatPercent(upper),
                            })}
                    </td>
                    <td className="settings-source">{t(ZONE_SOURCE_KEYS[entry.hrZones.source])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ZoneEdges
              sport={entry.sport}
              kind="heartRate"
              upper={entry.hrZones.upper}
              source={entry.hrZones.source}
              saved={saved}
            />
            {entry.powerZones.length > 0 ? (
              <table id={`settings-power-zones-${entry.sport}`} className="settings-table">
                <caption>
                  {t('connectPage.settings.thresholds.zones.powerTitle', { sport })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t('connectPage.settings.thresholds.zones.zone')}</th>
                    <th scope="col">{t('connectPage.settings.thresholds.zones.upper')}</th>
                    <th scope="col">{t('connectPage.settings.columns.source')}</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.powerZones.map((upper, at) => (
                    <tr key={at} data-power-zone>
                      <th scope="row">
                        {t('connectPage.settings.thresholds.zones.name', { n: at + 1 })}
                      </th>
                      <td>
                        {upper >= POWER_ZONE_OPEN_TOP_PERCENT
                          ? t('connectPage.settings.thresholds.zones.openTop')
                          : typeof entry.powerZoneWatts?.[at] === 'number'
                            ? t('connectPage.settings.thresholds.zones.watts', {
                                value: entry.powerZoneWatts[at],
                              })
                            : t('connectPage.settings.thresholds.zones.percentOfFtp', {
                                percent: formatPercent(upper),
                              })}
                      </td>
                      <td className="settings-source">
                        {t(ZONE_SOURCE_KEYS[entry.powerZoneSource])}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <ZoneEdges
              sport={entry.sport}
              kind="power"
              upper={entry.powerZones}
              source={entry.powerZoneSource}
              saved={saved}
            />
            {pace ? (
              <>
                <table id={`settings-pace-zones-${entry.sport}`} className="settings-table">
                  <caption>
                    {t('connectPage.settings.thresholds.zones.paceTitle', { sport })}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('connectPage.settings.thresholds.zones.zone')}</th>
                      <th scope="col">{t('connectPage.settings.thresholds.zones.upper')}</th>
                      <th scope="col">{t('connectPage.settings.columns.source')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pace.upper.map((upper, at) => (
                      <tr key={at} data-pace-zone>
                        <th scope="row">
                          {t('connectPage.settings.thresholds.zones.name', { n: at + 1 })}
                        </th>
                        <td>
                          {upper >= POWER_ZONE_OPEN_TOP_PERCENT
                            ? t('connectPage.settings.thresholds.zones.openTop')
                            : t('connectPage.settings.thresholds.zones.percentOfPace', {
                                percent: formatPercent(upper),
                              })}
                        </td>
                        <td className="settings-source">{t(ZONE_SOURCE_KEYS[pace.source])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ZoneEdges
                  sport={entry.sport}
                  kind="pace"
                  upper={pace.upper}
                  source={pace.source}
                  saved={saved}
                />
              </>
            ) : null}
          </div>
        );
      })}
      <p className="note">{t('connectPage.settings.thresholds.zones.note')}</p>
      <p className="note">{t('connectPage.settings.thresholds.zones.ownFirst')}</p>
    </div>
  );
}
