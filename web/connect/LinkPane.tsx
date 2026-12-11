// The link pane: how this page reaches the phone. Direct connection and its
// address are kept in this browser, so the pane reads and writes through the
// session and never asks the phone.

import { Alert, Button, Switch, TextField } from './ui';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { phoneAddressText } from './link';
import { readLocalPhones, type LocalPhone } from './localPhones';
import { servedElsewhere } from './relay';
import type { Session } from './session';

type Draft = { direct: boolean; directOnly: boolean; address: string };

export function LinkPane({ session }: { session: Session }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [refused, setRefused] = useState(false);
  const [found, setFound] = useState<LocalPhone[]>([]);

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
    void session.linkSettings().then((kept) => {
      if (!alive) return;
      setDraft({
        direct: kept.direct,
        directOnly: kept.directOnly,
        address: kept.address ? phoneAddressText(kept.address) : '',
      });
    });
    return () => {
      alive = false;
    };
  }, [session]);

  const save = useCallback(
    async (next: Draft) => {
      setDraft(next);
      const result = await session.setLinkSettings(next);
      setRefused(result === 'badAddress');
    },
    [session]
  );

  if (!draft) return <div id="link-pane" />;
  return (
    <div id="link-pane">
      {typeof location !== 'undefined' && servedElsewhere(location.origin) ? (
        <p className="note" id="link-own-host">
          {t('connectPage.settings.link.ownHostNote')}
        </p>
      ) : null}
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
      <p className="note">{t('connectPage.settings.link.directOnlyNote')}</p>
    </div>
  );
}
