// The connection chip at the top right of the page, and the popover it opens.
// The popover asks the session for the browser's stats once a second while it
// is open, and never asks the phone.

import { ChipButton } from './ui/Controls';
import { PopoverFrame } from './ui/Popover';
import type { ParseKeys } from 'i18next';
import { Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  chipOf,
  STATUS,
  endpointText,
  trafficRates,
  trafficWindow,
  type Facts,
  type Rate,
  type Traffic,
} from './connection';
import { HeldCopyDetails, SyncLabel } from './syncLabelChunk';
import { Sparkline, SPARK_HEIGHT } from './charts/Sparkline';
import { elapsed, localDateTime, rate } from './format';
import type { State } from './link';
import type { Session } from './session';
import type { SyncView } from './sync';
import type { Woken } from './wake';

/** How often the popover reads the browser's stats while it is open. */
const SAMPLE_MS = 1000;

/** Every label the chip can show, drawn unseen beside the shown one so the chip keeps one width. */
const CHIP_LABELS: ParseKeys[] = [
  ...new Set<ParseKeys>([
    ...Object.values(STATUS),
    'connectPage.status.unsupported',
    'connectPage.status.phoneNeedsUpdate',
    'connectPage.status.directOnly',
    'connectPage.sync.current',
    'connectPage.sync.syncing',
  ]),
];

const PATH: Record<Facts['path'], ParseKeys> = {
  direct: 'connectPage.connection.pathDirect',
  stun: 'connectPage.connection.pathStun',
  unknown: 'connectPage.connection.pathUnknown',
};

export function ConnectionChip({
  session,
  state,
  failed,
  phoneLacks,
  since,
  copy,
  woken,
}: {
  session: Session;
  state: State;
  failed: boolean;
  phoneLacks: boolean;
  since: number | null;
  /** What the sync reports of the copy. */
  copy: SyncView;
  woken: Pick<Woken, 'answer'> | null;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [onlyDirect, setOnlyDirect] = useState(false);
  // The switch lives in the session's keys, so it is read again whenever the link changes state.
  useEffect(() => {
    let alive = true;
    void session.linkSettings().then((settings) => alive && setOnlyDirect(settings.directOnly));
    return () => {
      alive = false;
    };
  }, [session, state]);
  const { tone, label } = chipOf(state, failed, phoneLacks, onlyDirect);
  const synced = !failed && !phoneLacks && (copy.asOf !== null || copy.running);
  // A copy's age is written relative to now, so the clock is read again each minute while one shows.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!synced) return undefined;
    const timer = setInterval(() => setTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [synced]);
  const now = Math.max(tick, copy.asOf ?? 0);
  const text = t(label);
  const live = state.name === 'connected' && !failed && since !== null;
  const phone =
    state.name === 'connected' && state.device ? state.device : t('connectPage.yourPhone');
  // A held copy with no phone opens a short form of its own: its size and when it was current.
  const held = !live && synced && copy.asOf !== null;
  const showing = open && (live || held);

  return (
    <div id="connection" className="connection" data-testid="connection-chip">
      <PopoverFrame
        open={showing}
        onOpenChange={setOpen}
        label={t('connectPage.connection.heading')}
        align="end"
        className="details"
        trigger={
          <ChipButton disabled={!live && !held} onClick={() => setOpen(!showing)}>
            <span className={`dot ${tone}`} aria-hidden="true" />
            <span className="chip-label">
              <span id="status" role="status" aria-live="polite" data-state={state.name}>
                {synced ? (
                  <Suspense fallback={text}>
                    <SyncLabel
                      now={now}
                      state={state}
                      woken={woken}
                      copy={copy}
                      dateTime={localDateTime}
                      t={t}
                      language={i18n.language}
                    />
                  </Suspense>
                ) : (
                  text
                )}
              </span>
              {CHIP_LABELS.map((each) => (
                <span key={each} aria-hidden="true">
                  {t(each)}
                </span>
              ))}
            </span>
          </ChipButton>
        }
      >
        {held ? (
          <Suspense fallback={null}>
            <HeldCopyDetails
              copy={copy}
              dateTime={localDateTime}
              t={t}
              language={i18n.language}
              now={now}
            />
          </Suspense>
        ) : since !== null && live ? (
          <ConnectionDetails
            session={session}
            since={since}
            phone={phone}
            setUp={state.name === 'connected' ? state.setUp : undefined}
          />
        ) : null}
      </PopoverFrame>
    </div>
  );
}

function ConnectionDetails({
  session,
  since,
  phone,
  setUp,
}: {
  session: Session;
  since: number;
  phone: string;
  setUp: 'direct' | undefined;
}) {
  const { t } = useTranslation();
  const [facts, setFacts] = useState<Facts | null>(null);
  const [rates, setRates] = useState<Rate[]>([]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let series: Traffic[] = [];
    let alive = true;
    let busy = false;
    const sample = async () => {
      if (busy) return;
      busy = true;
      try {
        const next = await session.connectionFacts();
        if (!alive || !next) return;
        setFacts(next);
        setNow(Date.now());
        if (next.at !== null && next.sent !== null && next.received !== null) {
          series = trafficWindow(series, { at: next.at, sent: next.sent, received: next.received });
          setRates(trafficRates(series));
        }
      } finally {
        busy = false;
      }
    };
    void sample();
    const timer = setInterval(() => void sample(), SAMPLE_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [session]);

  const latest = rates[rates.length - 1];
  return (
    <div id="connection-details">
      <h2 id="connection-title">{t('connectPage.connection.heading')}</h2>
      <h3 id="connection-phone">{phone}</h3>
      <dl>
        <dt>{t('connectPage.connection.connectedFor')}</dt>
        <dd>{elapsed(now - since)}</dd>
        <dt>{t('connectPage.connection.path')}</dt>
        <dd>{facts ? t(PATH[facts.path]) : t('connectPage.connection.checking')}</dd>
        <dt>{t('connectPage.connection.setUp')}</dt>
        <dd id="connection-set-up">
          {t(
            setUp === 'direct'
              ? 'connectPage.connection.setUpDirect'
              : 'connectPage.connection.setUpRelay'
          )}
        </dd>
        <dt>{t('connectPage.connection.thisBrowser')}</dt>
        <dd>{endpointText(facts?.local ?? null) ?? t('connectPage.connection.notKnown')}</dd>
        <dt>{t('connectPage.connection.phone')}</dt>
        <dd>{endpointText(facts?.remote ?? null) ?? t('connectPage.connection.notKnown')}</dd>
        <dt>{t('connectPage.connection.roundTrip')}</dt>
        <dd>
          {facts?.rttMs == null ? t('connectPage.connection.notMeasured') : `${facts.rttMs} ms`}
        </dd>
      </dl>
      <figure>
        <Sparkline
          className="traffic"
          range="zero"
          height={SPARK_HEIGHT.panel}
          label={t('connectPage.connection.trafficLabel')}
          lines={[
            { values: rates.map((r) => r.received), className: 'received' },
            { values: rates.map((r) => r.sent), className: 'sent' },
          ]}
        />
        <figcaption>
          {t('connectPage.connection.traffic', {
            received: rate(latest?.received ?? 0),
            sent: rate(latest?.sent ?? 0),
          })}
        </figcaption>
      </figure>
    </div>
  );
}
