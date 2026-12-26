// The chip's short form of a sync state, loaded once a copy or a sync exists so the first open
// does not carry it: what the copy is doing, and for a held copy when it was last current.

import type { TFunction } from 'i18next';

import type { State } from './link';
import type { SyncView } from './sync';
import type { Woken } from './wake';
import { Button } from './ui';

/**
 * What the copy is doing, which the chip, the banner and the panels all read.
 * `current`: a pass ended with nothing owed and the phone is connected.
 * `syncing`: a pass or the fill is running. `asOf`: a copy is held and there is no phone.
 * `waking` and `unreached`: as `asOf`, with a wake sent and then unanswered.
 * `empty`: no copy is held and no phone is connected.
 */
export type SyncKind = 'current' | 'syncing' | 'asOf' | 'waking' | 'unreached' | 'empty';

export type SyncState = {
  kind: SyncKind;
  /** When the copy was last brought up to date, for the kinds that show a copy. */
  asOf: number | null;
  /** What the fill still has to ask while it runs. */
  owed: number | null;
};

/**
 * The one sync state, from the link, the wake the page sent and what the sync reports. A phone
 * connected is `syncing` while it runs and `current` otherwise; with none, a held copy is `asOf`,
 * and a wake sent for it changes the word to waking, then to unreached once it ran out unanswered.
 */
export function syncView(facts: {
  state: State;
  woken: Pick<Woken, 'answer'> | null;
  sync: Pick<SyncView, 'running' | 'fill' | 'asOf'>;
}): SyncState {
  const { state, woken, sync } = facts;
  const asOf = sync.asOf;
  if (state.name === 'connected') {
    const filling = sync.fill !== null && sync.fill > 0;
    return sync.running || filling
      ? { kind: 'syncing', asOf, owed: sync.fill }
      : { kind: 'current', asOf, owed: null };
  }
  if (PAIRING.has(state.name) || asOf === null) return { kind: 'empty', asOf: null, owed: null };
  if (woken?.answer === 'unanswered') return { kind: 'unreached', asOf, owed: null };
  return { kind: woken && woken.answer !== 'refused' ? 'waking' : 'asOf', asOf, owed: null };
}

/** The states of pairing a browser that has no phone linked yet. */
const PAIRING: ReadonlySet<State['name']> = new Set([
  'unpaired',
  'inviting',
  'proving',
  'confirming',
]);

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** When a copy was last current: relative under a day, then the day and time as the page writes them. */
export function asOfText(
  at: number,
  now: number,
  locale: string,
  dateTime: (at: number) => string | null
): string {
  const age = Math.max(0, now - at);
  if (age >= DAY_MS) return dateTime(at) ?? '';
  const words = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  return age >= HOUR_MS
    ? words.format(-Math.floor(age / HOUR_MS), 'hour')
    : words.format(-Math.floor(age / 60_000), 'minute');
}

export default function SyncLabel({
  state,
  woken,
  copy,
  dateTime,
  t,
  language,
  now,
}: {
  state: State;
  woken: Pick<Woken, 'answer'> | null;
  copy: SyncView;
  /** The page's writer of a moment as a day and time. */
  dateTime: (at: number) => string | null;
  t: TFunction;
  language: string;
  /** The clock, which the chip reads again each minute. */
  now: number;
}) {
  const sync = syncView({ state, woken, sync: copy });
  if (sync.kind === 'current') return t('connectPage.sync.current');
  if (sync.kind === 'syncing')
    return sync.owed
      ? t('connectPage.sync.syncingOwed', { count: sync.owed })
      : t('connectPage.sync.syncing');
  const time = sync.asOf === null ? '' : asOfText(sync.asOf, now, language, dateTime);
  if (sync.kind === 'waking') return t('connectPage.sync.waking', { time });
  if (sync.kind === 'unreached') return t('connectPage.sync.unreached', { time });
  return t('connectPage.sync.asOf', { time });
}

/** A size as the locale writes it, in the largest of kilobytes and megabytes it reaches. */
function sizeText(bytes: number, locale: string): string {
  const mega = bytes >= 1_000_000;
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: mega ? 'megabyte' : 'kilobyte',
    maximumFractionDigits: 1,
  }).format(bytes / (mega ? 1_000_000 : 1000));
}

/** What a held copy says of itself in the chip's popover: its size and when it was last current. */
export function HeldCopyDetails({
  copy,
  dateTime,
  t,
  language,
  now,
  onNotify,
}: {
  copy: SyncView;
  dateTime: (at: number) => string | null;
  t: TFunction;
  language: string;
  now: number;
  /** Ask the phone for a notification, given while the link waits. */
  onNotify?: () => void;
}) {
  return (
    <div id="held-copy-details">
      <h2 id="connection-title">{t('connectPage.sync.copyHeading')}</h2>
      <dl>
        <dt>{t('connectPage.sync.copySize')}</dt>
        <dd id="held-copy-size">
          {copy.bytes === null
            ? t('connectPage.connection.notKnown')
            : sizeText(copy.bytes, language)}
        </dd>
        <dt>{t('connectPage.sync.copyLastSync')}</dt>
        <dd id="held-copy-as-of">
          {copy.asOf === null
            ? t('connectPage.connection.notKnown')
            : t('connectPage.sync.asOf', { time: asOfText(copy.asOf, now, language, dateTime) })}
        </dd>
      </dl>
      {onNotify ? (
        <Button id="held-copy-notify" size="sm" onClick={onNotify}>
          {t('connectPage.sync.notifyPhone')}
        </Button>
      ) : null}
    </div>
  );
}
