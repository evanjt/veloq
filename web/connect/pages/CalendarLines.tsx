// The athlete's own week plan on the calendar: a line's panel, the form that adds one, the fill
// from another week and the row of lines that sit on no day. Every write is one of the engine's
// week-plan commands, sent through `calendarLines`, and each says what it did with an undo.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  acceptFill,
  addLine,
  lineSportChoices,
  moveLine,
  placeLine,
  removeLine,
  typedDraft,
  type LineEdit,
} from '../calendarLines';
import { addDays, lineName, type WeekLine } from '../calendarPage';
import { dayTextOf, weekdayOf } from '../format';
import { useSportName } from '../names';
import type { FfiWeekPlanSource } from '../schema';
import { Alert, Button, Checkbox, ConfirmDialog, Select, TextField, TitleButton } from '../ui';
import { useBatch } from '../useBatch';
import { useQueries, useRead } from '../useRead';

const LINE_READS = ['calendar.screen'];

/** Sends line edits one at a time, each with its toast and undo; `busy` while one is out. */
function useLineWrites() {
  const { t } = useTranslation();
  const queries = useQueries();
  const batch = useBatch(queries, t('connectPage.calendar.line.failed'), LINE_READS);
  const [busy, setBusy] = useState(false);
  const send = async (edit: LineEdit, message: string) => {
    setBusy(true);
    try {
      return await batch.run(edit.writes, message, edit.undo, t('connectPage.calendar.line.undo'));
    } finally {
      setBusy(false);
    }
  };
  return { send, busy, batch };
}

/** The panel of one own line: its text and sport, the days it can sit on, and Remove. */
export function LinePanel({ line, onGone }: { line: WeekLine; onGone: () => void }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const { send, busy, batch } = useLineWrites();
  const [withLater, setWithLater] = useState(false);
  const [removing, setRemoving] = useState(false);
  const days = Array.from({ length: 7 }, (_, at) => addDays(line.week, at));
  const disabledReason = batch.blocked ? t(batch.blocked) : undefined;
  const common = { disabled: busy, ...(disabledReason ? { disabledReason } : {}) };
  return (
    <section className="calendar-line-panel" aria-labelledby="calendar-panel-title">
      <p className="calendar-line-text">{lineName(line, sportName)}</p>
      <p className="calendar-note">{sportName(line.sport)}</p>
      <div
        role="group"
        aria-label={t('connectPage.calendar.line.days')}
        className="calendar-line-days"
      >
        {days.map((day) => (
          <Button
            key={day}
            size="sm"
            aria-pressed={line.day === day}
            {...common}
            onClick={() => void send(placeLine(line, day), t('connectPage.calendar.line.placed'))}
          >
            {`${weekdayOf(day)} ${dayTextOf(day)}`}
          </Button>
        ))}
        <Button
          size="sm"
          aria-pressed={line.day === null}
          {...common}
          onClick={() => void send(placeLine(line, null), t('connectPage.calendar.line.placed'))}
        >
          {t('connectPage.calendar.line.anyDay')}
        </Button>
      </div>
      {line.day !== null ? (
        <div className="calendar-line-moves">
          <Button
            size="sm"
            {...common}
            onClick={() =>
              void send(moveLine(line, -1, withLater), t('connectPage.calendar.line.moved'))
            }
          >
            {t('connectPage.calendar.line.dayBefore')}
          </Button>
          <Button
            size="sm"
            {...common}
            onClick={() =>
              void send(moveLine(line, 1, withLater), t('connectPage.calendar.line.moved'))
            }
          >
            {t('connectPage.calendar.line.dayAfter')}
          </Button>
          <Checkbox
            label={t('connectPage.calendar.line.withLater')}
            checked={withLater}
            onChange={setWithLater}
          />
        </div>
      ) : null}
      <Button variant="destructive" size="sm" {...common} onClick={() => setRemoving(true)}>
        {t('connectPage.calendar.line.remove')}
      </Button>
      {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
      <ConfirmDialog
        open={removing}
        title={t('connectPage.calendar.line.confirmRemove', {
          name: lineName(line, sportName),
        })}
        description={t('connectPage.calendar.line.confirmRemoveBody')}
        confirmLabel={t('connectPage.calendar.line.remove')}
        cancelLabel={t('connectPage.calendar.line.cancel')}
        variant="destructive"
        onConfirm={() => {
          setRemoving(false);
          void batch
            .run(
              [removeLine(line)],
              t('connectPage.calendar.line.removed'),
              [],
              t('connectPage.calendar.line.undo')
            )
            .then((done) => {
              if (done) onGone();
            });
        }}
        onClose={() => setRemoving(false)}
      />
    </section>
  );
}

/** A form that adds a line to a week, on a day of it or on none. */
export function AddLine({
  week,
  day,
  sport,
  onDone,
}: {
  week: string;
  day: string | null;
  sport: string;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const { send, busy, batch } = useLineWrites();
  const [text, setText] = useState('');
  const [kind, setKind] = useState(sport);
  const ready = text.trim() !== '' && kind.trim() !== '';
  return (
    <form
      className="calendar-line-add"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void send(
          addLine(typedDraft(week, day, kind, text)),
          t('connectPage.calendar.line.added')
        ).then((done) => {
          if (done) {
            setText('');
            onDone?.();
          }
        });
      }}
    >
      <TextField
        label={t('connectPage.calendar.line.text')}
        value={text}
        maxLength={200}
        onChange={setText}
      />
      <Select
        id="calendar-line-sport"
        label={t('connectPage.calendar.line.sport')}
        value={kind}
        options={lineSportChoices(sport).map((known) => ({
          value: known,
          label: sportName(known),
        }))}
        onChange={setKind}
        disabled={busy}
      />
      <Button
        type="submit"
        size="sm"
        disabled={!ready || busy}
        {...(batch.blocked ? { disabledReason: t(batch.blocked) } : {})}
      >
        {t('connectPage.calendar.line.add')}
      </Button>
      {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
    </form>
  );
}

/** The fill of a week from one before it: the week to copy from, the lines on offer, and the one step that adds them. */
export function FillWeek({ week }: { week: string }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const { send, busy, batch } = useLineWrites();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [source, setSource] = useState<FfiWeekPlanSource | null>(null);
  const fromWeek = chosen ?? addDays(week, -7);
  const read = useRead('calendar.weekFillPreview', open ? { week, fromWeek, source } : null);
  const weeks = read.data?.weeks ?? [];
  const lines = read.data?.lines ?? [];
  const picked = weeks.find((w) => w.week === fromWeek);
  const sources: { value: FfiWeekPlanSource; label: string }[] = [
    ...(picked && picked.planned > 0
      ? [{ value: 'planned' as const, label: t('connectPage.calendar.line.sourcePlanned') }]
      : []),
    ...(picked && picked.done > 0
      ? [{ value: 'done' as const, label: t('connectPage.calendar.line.sourceDone') }]
      : []),
    ...(picked && picked.received > 0
      ? [{ value: 'received' as const, label: t('connectPage.calendar.line.sourceReceived') }]
      : []),
  ];
  const weekOption = (w: { week: string; planned: number; done: number }) =>
    t('connectPage.calendar.line.weekOption', {
      start: dayTextOf(w.week),
      end: dayTextOf(addDays(w.week, 6)),
      planned: w.planned,
      done: w.done,
    });
  return (
    <div className="calendar-line-fill">
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('connectPage.calendar.line.fill')}
      </Button>
      {open && read.data ? (
        weeks.length === 0 ? (
          <p className="calendar-note">{t('connectPage.calendar.line.noEarlier')}</p>
        ) : (
          <>
            <Select
              id="calendar-fill-week"
              label={t('connectPage.calendar.line.weekPick')}
              value={fromWeek}
              options={[
                ...weeks.map((w) => ({ value: w.week, label: weekOption(w) })),
                ...(picked
                  ? []
                  : [
                      {
                        value: fromWeek,
                        label: weekOption({ week: fromWeek, planned: 0, done: 0 }),
                      },
                    ]),
              ]}
              onChange={(value) => {
                setChosen(value);
                setSource(null);
              }}
              disabled={busy}
            />
            {sources.length > 1 ? (
              <Select
                id="calendar-fill-source"
                label={t('connectPage.calendar.line.sourcePick')}
                value={source ?? sources[0]?.value ?? 'planned'}
                options={sources}
                onChange={(value) => setSource(value as FfiWeekPlanSource)}
                disabled={busy}
              />
            ) : null}
            {lines.length === 0 ? (
              <p className="calendar-note">{t('connectPage.calendar.line.fillNone')}</p>
            ) : (
              <ul>
                {lines.map((line, at) => (
                  <li key={`${line.day ?? 'any'}-${at}`}>
                    {`${line.day ? weekdayOf(line.day) : t('connectPage.calendar.line.anyDay')}: ${lineName(line, sportName)}`}
                  </li>
                ))}
              </ul>
            )}
            {lines.length > 0 ? (
              <Button
                size="sm"
                disabled={busy}
                {...(batch.blocked ? { disabledReason: t(batch.blocked) } : {})}
                onClick={() =>
                  void send(acceptFill(week, lines), t('connectPage.calendar.line.filled')).then(
                    (done) => {
                      if (done) setOpen(false);
                    }
                  )
                }
              >
                {t('connectPage.calendar.line.fillAdd', { count: lines.length })}
              </Button>
            ) : null}
          </>
        )
      ) : null}
      {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
    </div>
  );
}

/** The week's lines that sit on no day, above the day columns, each opening its own panel. */
export function UndatedRow({
  lines,
  onOpen,
}: {
  lines: readonly WeekLine[];
  onOpen: (key: string) => void;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  if (lines.length === 0) return null;
  return (
    <section className="calendar-undated" aria-label={t('connectPage.calendar.line.undated')}>
      <h3 className="calendar-undated-head">{t('connectPage.calendar.line.undated')}</h3>
      <ul className="calendar-items calendar-undated-list">
        {lines.map((line) => (
          <li key={line.id} className="calendar-item" data-kind="line">
            <TitleButton onClick={() => onOpen(line.id)}>
              <span className="calendar-item-mark" aria-hidden="true">
                ◇
              </span>
              <span className="visually-hidden">{`${t('connectPage.calendar.line.own')}: `}</span>
              <span className="calendar-item-name">{lineName(line, sportName)}</span>
            </TitleButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
