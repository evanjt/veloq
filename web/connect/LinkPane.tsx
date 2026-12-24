// The link pane: how this page reaches the phone. The route in use, the switches and the
// addresses kept for a direct connection. Direct connection and its addresses are kept in this
// browser, so the pane reads and writes through the session and never asks the phone.

import { Alert, Button, Switch, TextField } from './ui';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { PATH_KEY, SET_UP_KEY } from '../../src/shared/link/linkPath';
import { routeInUse, type Facts } from './connection';
import { phoneAddressText, type PhoneAddress } from './link';
import { readLocalPhones, type LocalPhone } from './localPhones';
import { servedElsewhere } from './relay';
import type { Session } from './session';

type Draft = { direct: boolean; directOnly: boolean; address: string };

export function LinkPane({
  session,
  open,
}: {
  session: Session;
  /** The advanced group starts open, where the address is what the athlete came to type. */
  open?: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [refused, setRefused] = useState(false);
  const [found, setFound] = useState<LocalPhone[]>([]);
  const [kept, setKept] = useState<PhoneAddress[]>([]);
  const [facts, setFacts] = useState<Facts | null>(null);
  const { state } = useSyncExternalStore(session.subscribe, session.get);
  const connected = state.name === 'connected';
  const trying = state.name === 'waiting' || state.name === 'connecting';
  const setUp = state.name === 'connected' ? state.setUp : undefined;

  useEffect(() => {
    let alive = true;
    void readLocalPhones(fetch, location.hostname).then((phones) => {
      if (alive) setFound(phones);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void session.linkSettings().then((settings) => {
      if (!alive) return;
      setDraft({
        direct: settings.direct,
        directOnly: settings.directOnly,
        address: '',
      });
    });
    return () => {
      alive = false;
    };
  }, [session]);

  const readKept = useCallback(() => session.keptAddresses().then(setKept), [session]);

  useEffect(() => {
    let alive = true;
    void session.keptAddresses().then((list) => {
      if (alive) setKept(list);
    });
    return () => {
      alive = false;
    };
  }, [session]);

  // The path is read again each time the link connects, since a reconnect may use another route.
  useEffect(() => {
    if (!connected) return undefined;
    let alive = true;
    void session.connectionFacts().then((next) => {
      if (alive) setFacts(next);
    });
    return () => {
      alive = false;
    };
  }, [session, connected, setUp]);

  const save = useCallback(
    async (next: Draft) => {
      setDraft(next);
      const result = await session.setLinkSettings(next);
      setRefused(result === 'badAddress');
      if (result === 'saved' && next.address.trim() !== '') {
        setDraft({ ...next, address: '' });
        // A phone being waited for is dialled at the address just typed, not at the next attempt.
        if (trying) session.retry();
      }
      await readKept();
    },
    [session, readKept, trying]
  );

  const forget = useCallback(
    async (address: PhoneAddress) => {
      await session.forgetAddress(address);
      await readKept();
    },
    [session, readKept]
  );

  if (!draft) return <div id="link-pane" />;
  const route = routeInUse(state, facts);
  const routeLine =
    route.route === 'open'
      ? [t(PATH_KEY[route.path]), t(SET_UP_KEY[route.setUp]), route.address]
          .filter(Boolean)
          .join(' · ')
      : route.route === 'checking'
        ? t('connectPage.connection.checking')
        : t('connectPage.settings.link.inUse.none');
  return (
    <div id="link-pane">
      {typeof location !== 'undefined' && servedElsewhere(location.origin) ? (
        <p className="note" id="link-own-host">
          {t('connectPage.settings.link.ownHostNote')}
        </p>
      ) : null}
      <p className="note" id="link-route">
        {routeLine}
      </p>
      <div className="settings-row">
        <Switch
          id="link-direct"
          label={t('connectPage.settings.link.direct')}
          checked={draft.direct}
          onChange={(direct) =>
            void save({ ...draft, direct, directOnly: direct && draft.directOnly })
          }
        />
      </div>
      <p className="note">{t('connectPage.settings.link.directNote')}</p>
      <details id="link-advanced" className="link-advanced" open={open}>
        <summary>{t('connectPage.settings.link.advanced')}</summary>
        <div className="settings-row">
          <p className="note">{t('connectPage.settings.link.kept')}</p>
          {kept.length === 0 ? (
            <p className="note" id="link-kept-empty">
              {t('connectPage.settings.link.keptEmpty')}
            </p>
          ) : (
            <ul id="link-kept" className="link-kept">
              {kept.map((address, index) => (
                <li key={phoneAddressText(address)}>
                  <span>{phoneAddressText(address)}</span>
                  <Button
                    id={`link-forget-${index}`}
                    size="sm"
                    variant="ghost"
                    aria-label={t('connectPage.settings.link.removeAddress', {
                      address: phoneAddressText(address),
                    })}
                    onClick={() => void forget(address)}
                  >
                    {t('connectPage.settings.link.remove')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="settings-row">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save(draft);
            }}
          >
            <TextField
              id="link-address"
              label={t('connectPage.settings.link.address')}
              beside
              disabled={!draft.direct}
              autoComplete="off"
              spellCheck={false}
              value={draft.address}
              onChange={(address) => {
                setRefused(false);
                setDraft({ ...draft, address });
              }}
              onBlur={() => void save(draft)}
            />
          </form>
          {found.length > 0 ? (
            <div className="note" id="link-found">
              {t('connectPage.settings.link.found')}
              {found.map((phone) => (
                <Button
                  key={phone.address}
                  size="sm"
                  disabled={!draft.direct}
                  onClick={() => void save({ ...draft, address: phone.address })}
                >
                  {phone.address}
                </Button>
              ))}
            </div>
          ) : null}
          {refused ? (
            <Alert tone="error" id="link-address-notice">
              {t('connectPage.settings.link.badAddress')}
            </Alert>
          ) : (
            <p className="note">{t('connectPage.settings.link.addressNote')}</p>
          )}
        </div>
        <div className="settings-row">
          <Switch
            id="link-direct-only"
            label={t('connectPage.settings.link.directOnly')}
            checked={draft.directOnly}
            disabled={!draft.direct}
            onChange={(directOnly) => void save({ ...draft, directOnly })}
          />
        </div>
        {draft.directOnly ? (
          <Alert tone="info" id="link-direct-only-notice">
            {t('connectPage.settings.link.directOnlyOn')}
          </Alert>
        ) : (
          <p className="note" id="link-direct-only-note">
            {t('connectPage.settings.link.directOnlyOff')}
          </p>
        )}
      </details>
    </div>
  );
}
