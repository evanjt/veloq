// The linked devices pane: a table of the devices linked to the phone with this browser first and
// marked, and beside it this browser's rights, connection history and unlink. Another device is a
// row only: removing it or changing its rights is on the phone.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys, TFunction } from 'i18next';

import { localDateTime } from './format';
import { connectionRows, deviceRows } from './linkedDevices';
import type { Methods } from './schema';
import { Button } from './ui';
import { UnlinkDialog } from './UnlinkDialog';
import { useRead } from './useRead';

/** The page's words for each right the phone names, and what it allows; any other word is shown as given. */
const RIGHT_WORDS: Record<string, { name: ParseKeys; allows: ParseKeys }> = {
  read: { name: 'connectPage.devices.right.read', allows: 'connectPage.devices.allows.read' },
  edit: { name: 'connectPage.devices.right.edit', allows: 'connectPage.devices.allows.edit' },
  import: {
    name: 'connectPage.devices.right.import',
    allows: 'connectPage.devices.allows.import',
  },
  delete: {
    name: 'connectPage.devices.right.delete',
    allows: 'connectPage.devices.allows.delete',
  },
};

const END_REASONS: Record<string, ParseKeys> = {
  closed: 'connectPage.devices.ended.closed',
  backgrounded: 'connectPage.devices.ended.backgrounded',
  switched_off: 'connectPage.devices.ended.switchedOff',
  removed: 'connectPage.devices.ended.removed',
  disconnected: 'connectPage.devices.ended.disconnected',
  refused: 'connectPage.devices.ended.refused',
  window_closed: 'connectPage.devices.ended.windowClosed',
};

/** How a connection ended, in words, or the engine's own word for a reason the page does not name. */
function endReasonLabel(reason: string, t: TFunction): string {
  const key = END_REASONS[reason];
  return key ? t(key) : reason;
}

const moment = (seconds: number | null) => localDateTime(seconds === null ? null : seconds * 1000);

export function DevicesPane({
  answer,
  connected,
  onUnlink,
}: {
  answer: Methods['status.linkedDevices']['result'] | undefined;
  /** Whether the phone is connected now, so unlinking can ask it to drop this browser. */
  connected: boolean;
  onUnlink: ((alsoPhone: boolean) => void) | undefined;
}) {
  const { t } = useTranslation();
  const rightName = (right: string) => (RIGHT_WORDS[right] ? t(RIGHT_WORDS[right].name) : right);
  const history = useRead('status.connections', { limit: null });
  const [confirming, setConfirming] = useState(false);
  if (!answer) return <div id="settings-devices" />;
  const rows = deviceRows(answer);
  const mine = rows.find((row) => row.thisBrowser);
  const connections = history.data && mine ? connectionRows(history.data, mine.id) : null;
  return (
    <div id="settings-devices" className="devices-pane">
      <table id="device-table" className="devices-table">
        <thead>
          <tr>
            <th>{t('connectPage.devices.name')}</th>
            <th>{t('connectPage.devices.kind')}</th>
            <th>{t('connectPage.devices.rights')}</th>
            <th>{t('connectPage.devices.lastSeen')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              id={`device-row-${row.id}`}
              data-this-browser={row.thisBrowser ? true : undefined}
            >
              <td>
                {row.thisBrowser
                  ? t('connectPage.settings.deviceThisBrowser', { name: row.name })
                  : row.name}
              </td>
              <td>{row.kind}</td>
              <td>{row.rights.map(rightName).join(', ')}</td>
              <td>
                {row.connectedSince !== null
                  ? t('connectPage.devices.connectedNow')
                  : (moment(row.lastSeenAt) ?? t('connectPage.devices.neverSeen'))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">{t('connectPage.devices.onPhone')}</p>
      {mine ? (
        <section id="device-panel" className="devices-panel">
          <h3>{t('connectPage.devices.thisBrowser')}</h3>
          {mine.readOnly ? <p id="device-read-only">{t('connectPage.devices.readOnly')}</p> : null}
          <ul id="device-rights">
            {mine.rights.map((right) => (
              <li key={right}>
                <strong>{rightName(right)}</strong>
                {RIGHT_WORDS[right] ? ` ${t(RIGHT_WORDS[right].allows)}` : null}
              </li>
            ))}
          </ul>
          <p>{t('connectPage.devices.linkedOn', { when: moment(mine.createdAt) })}</p>
          {connections ? (
            <div id="connection-history">
              <h4>{t('connectPage.devices.history')}</h4>
              <ul>
                {connections.map((row) => (
                  <li key={row.startedAt} id={`connection-row-${row.startedAt}`}>
                    {moment(row.startedAt)}
                    {' · '}
                    {t(
                      row.network === 'thisNetwork'
                        ? 'connectPage.devices.network.this'
                        : 'connectPage.devices.network.internet'
                    )}
                    {row.country ? ` (${row.country})` : ''}
                    {' · '}
                    {row.endReason
                      ? endReasonLabel(row.endReason, t)
                      : t('connectPage.devices.connectedNow')}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {onUnlink ? (
            <>
              <Button
                id="device-unlink"
                variant="destructive"
                size="sm"
                onClick={() => setConfirming(true)}
              >
                {t('connectPage.unlink')}
              </Button>
              <UnlinkDialog
                open={confirming}
                title={t('connectPage.unlinkConfirm.untitled')}
                connected={connected}
                onUnlink={onUnlink}
                onClose={() => setConfirming(false)}
              />
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
