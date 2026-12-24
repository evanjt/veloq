// The Garmin connector's pane: a link to Garmin's key page, a field to paste
// the key into, and Connect. The key goes to the phone in one write, which the
// athlete allows on the phone before anything is kept. The field is cleared as
// the key is sent, and the key is held nowhere else on the page: not in the
// read cache, a toast or an undo. The pane then shows where the connector
// stands, with Remove. A held key also shows the Garmin pull's status and
// counts, in the words the settings screen uses.

import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { GARMIN_KEY_PAGE } from '../../src/shared/net/garminKeyPage';
import { formatPullMonth, garminPullKey } from '../../src/shared/net/garminPullKey';
import { canSend, removalText, resultKey, wasKept } from './garminSettings';
import { refusalText } from './notices';
import type { FfiGarminPull } from './schema';
import { Alert, Button, ConfirmDialog, ExternalLink, TextField } from './ui';
import { useRead, useWrite } from './useRead';

/** The Garmin pull's status line and its counts, as the settings screen words them. */
function PullStatus({ pull, locale }: { pull: FfiGarminPull; locale: string }) {
  const { t } = useTranslation();
  const key = garminPullKey(pull.phase, pull.halt ?? null, pull.backfillDone);
  const time =
    pull.phase === 'paused' && pull.resumeAt != null
      ? new Date(pull.resumeAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
      : '';
  const detail = [
    t('garmin.pullStored', { count: pull.stored }),
    pull.reachedMonth
      ? t('garmin.pullReached', { month: formatPullMonth(pull.reachedMonth, locale) })
      : null,
    pull.givenUp > 0 ? t('garmin.pullGivenUp', { count: pull.givenUp }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <p id="garmin-pull">{t(key, { time })}</p>
      <p id="garmin-pull-detail">{detail}</p>
    </>
  );
}

export function GarminPane() {
  const { t, i18n } = useTranslation();
  const state = useRead('garmin.state', { unused: null });
  const { run, pending, blocked } = useWrite();
  const why = blocked ? t(blocked) : undefined;
  const [pasted, setPasted] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [replaced, setReplaced] = useState<number | null>(null);

  const connect = useCallback(async () => {
    if (!canSend(pasted)) return;
    const key = pasted;
    setPasted('');
    setNotice(null);
    setReplaced(null);
    setWaiting(true);
    try {
      const { result } = await run('garmin.connectKey', { key }, { invalidates: ['garmin.state'] });
      const word = resultKey(result.status);
      setNotice(word && !wasKept(result) ? t(word) : null);
      if (wasKept(result)) {
        setReplacing(false);
        setReplaced(result.replaced ?? null);
      }
    } catch (error) {
      setNotice(refusalText(error, t));
      state.retry();
    } finally {
      setWaiting(false);
    }
  }, [pasted, run, state, t]);

  const [confirming, setConfirming] = useState(false);
  const disconnect = useCallback(async () => {
    setConfirming(false);
    setNotice(null);
    try {
      await run('garmin.disconnect', { unused: null }, { invalidates: ['garmin.state'] });
    } catch (error) {
      setNotice(refusalText(error, t));
    }
  }, [run, t]);

  const standing = state.data;
  const connected = standing?.status === 'connected';
  // The key field is open only while no key is held, or while the athlete asks to replace one.
  const keyOpen = !connected || replacing;
  return (
    <section id="garmin-pane">
      {standing ? (
        <p id="garmin-state">
          {connected
            ? standing.account
              ? t('connectPage.settings.garmin.connectedAs', { account: standing.account })
              : t('connectPage.settings.garmin.connected')
            : standing.status === 'keyNeeded'
              ? t('connectPage.settings.garmin.keyNeeded')
              : standing.status === 'off'
                ? t('connectPage.settings.garmin.off')
                : t('connectPage.settings.garmin.stateUnknown')}
        </p>
      ) : null}
      {standing?.pull ? <PullStatus pull={standing.pull} locale={i18n.language} /> : null}
      {connected ? (
        <Button
          id="garmin-disconnect"
          variant="destructive"
          disabled={pending}
          disabledReason={why}
          onClick={() => setConfirming(true)}
        >
          {t('connectPage.settings.garmin.remove')}
        </Button>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          open
          title={t('sources.removeTitle', { name: t('garmin.title') })}
          description={removalText(t, standing?.removal)}
          confirmLabel={t('connectPage.settings.garmin.remove')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void disconnect()}
          onClose={() => setConfirming(false)}
        />
      ) : null}
      {connected && !replacing ? (
        <Button
          id="garmin-replace"
          variant="secondary"
          disabledReason={why}
          onClick={() => setReplacing(true)}
        >
          {t('connectPage.settings.garmin.replaceKey')}
        </Button>
      ) : null}
      {keyOpen ? (
        <>
          <p className="note">{t('connectPage.settings.garmin.intro')}</p>
          <p>
            <ExternalLink href={GARMIN_KEY_PAGE}>
              {t('connectPage.settings.garmin.getKey')}
            </ExternalLink>
          </p>
          <TextField
            id="garmin-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            label={t('connectPage.settings.garmin.keyLabel')}
            value={pasted}
            onChange={setPasted}
          />
          <Button
            id="garmin-connect"
            variant="primary"
            busy={waiting}
            disabled={!canSend(pasted) || pending}
            disabledReason={why}
            onClick={() => void connect()}
          >
            {t('connectPage.settings.garmin.connect')}
          </Button>
        </>
      ) : null}
      {waiting ? (
        <p id="garmin-waiting" role="status">
          {t('connectPage.settings.garmin.waiting')}
        </p>
      ) : null}
      {replaced !== null ? (
        <Alert tone="info" id="garmin-replaced">
          <strong>
            {t('alerts.accountReplacedTitle', {
              defaultValue: 'Library kept from another account',
            })}
          </strong>{' '}
          {t('alerts.garminAccountReplacedMessage', {
            count: replaced,
            defaultValue_one:
              'This library kept {{count}} activity from the other Garmin account. It stays on this phone and is no longer updated from Garmin. You can delete the library under Settings.',
            defaultValue_other:
              'This library kept {{count}} activities from the other Garmin account. They stay on this phone and are no longer updated from Garmin. You can delete the library under Settings.',
          })}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="error" id="garmin-notice">
          {notice}
        </Alert>
      ) : null}
    </section>
  );
}
