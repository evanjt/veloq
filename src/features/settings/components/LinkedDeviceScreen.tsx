import React, { useCallback, useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  FfiPutBackRefusal,
  remote,
  type FfiLinkedDevicesScreen,
  type FfiRemoteWrite,
} from 'veloqrs';
import { goBack } from '@/shared/app/navigation';
import { getEngine } from '@/shared/native/engine';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { confirmAction } from '@/shared/ui/dialog';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { useLinkedDeviceChanges } from '../hooks/useLinkedDeviceChanges';
import { changeLinkedDeviceScope } from '../lib/deviceLink/changeLinkedDeviceScope';
import { remoteLink } from '../lib/deviceLink/remoteLinkSession';
import { cancelLinkNotice, keepLinkNotices } from '../lib/notifications/notificationService';
import { LinkedDeviceDetail } from './LinkedDeviceDetail';

const CONNECTIONS_LISTED = 20;
const CHANGES_LISTED = 5;
/** The engine keeps this many ordinary changes for a device, so no longer list exists. */
const CHANGES_KEPT = 200;
const CHANGES_PAGE = 50;

/** The sentence that says why a change was not put back. */
const REFUSAL_KEYS = {
  [FfiPutBackRefusal.Gone]: 'remoteLink.putBackRefused.gone',
  [FfiPutBackRefusal.NotKept]: 'remoteLink.putBackRefused.notKept',
  [FfiPutBackRefusal.AlreadyPutBack]: 'remoteLink.putBackRefused.alreadyPutBack',
  [FfiPutBackRefusal.ChangedSince]: 'remoteLink.putBackRefused.changedSince',
} as const;

function readScreen(changes: number): FfiLinkedDevicesScreen {
  return remote.linkedDevicesScreen(changes, CONNECTIONS_LISTED);
}

/** One linked device's own screen: its name as the header, with rename, disconnect and remove. */
export function LinkedDeviceScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const [changesListed, setChangesListed] = useState(CHANGES_LISTED);
  const [screen, setScreen] = useState<FfiLinkedDevicesScreen>(() => readScreen(changesListed));
  const entry = screen.browsers.find(({ device }) => device.id === id);
  const { browsers } = screen;
  useEffect(() => {
    void keepLinkNotices(browsers.map(({ device }) => device.id));
  }, [browsers]);

  const reload = useCallback(() => {
    setScreen(readScreen(changesListed));
    remoteLink.refresh();
  }, [changesListed]);

  const reread = useCallback(() => setScreen(readScreen(changesListed)), [changesListed]);
  useLinkedDeviceChanges(reread);

  // A device removed elsewhere leaves nothing to show.
  const gone = entry === undefined;
  useEffect(() => {
    if (gone) goBack();
  }, [gone]);

  if (!entry) return null;
  const { device } = entry;

  const askRemove = () =>
    confirmAction({
      title: t('remoteLink.removeTitle', { name: device.name }),
      message: t('remoteLink.removeMessage'),
      confirmLabel: t('remoteLink.remove'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => {
        if (!runSettingCommand(() => remote.removeLinkedDevice(device.id))) return;
        void cancelLinkNotice(device.id);
        remoteLink.refresh();
        goBack();
      },
    });

  // The engine refuses a change that was edited again since, so a later edit is never overwritten.
  const putBack = (write: FfiRemoteWrite) => {
    const answer: { done?: ReturnType<typeof remote.putBackRemoteWrite> } = {};
    const ran = runSettingCommand(() => {
      answer.done = remote.putBackRemoteWrite(write.id);
    });
    const done = answer.done;
    if (!ran || done === undefined) return;
    if (done.refused != null) {
      showNotice({ message: t(REFUSAL_KEYS[done.refused]), duration: NOTICE_LONG_MS });
    } else {
      getEngine()?.notify(done.moved);
      showNotice({ message: t('remoteLink.putBackDone') });
    }
    reread();
  };

  // A full page may hide older changes; a short one is the whole kept log.
  const hasMore = entry.writes.length >= changesListed && changesListed < CHANGES_KEPT;
  const showMore = () => {
    const next = Math.min(changesListed + CHANGES_PAGE, CHANGES_KEPT);
    setChangesListed(next);
    setScreen(readScreen(next));
  };

  return (
    <>
      <Stack.Screen options={{ title: device.name }} />
      <LinkedDeviceDetail
        device={device}
        writes={entry.writes}
        connections={entry.connections}
        onRename={(name) => {
          if (runSettingCommand(() => remote.renameLinkedDevice(device.id, name))) reload();
        }}
        onSetScope={(scope) => {
          void changeLinkedDeviceScope(device.id, device.scope, scope).then(() => reload());
        }}
        onDisconnect={() => {
          if (runSettingCommand(() => remote.disconnectLinkedDevice(device.id))) reload();
        }}
        onRemove={askRemove}
        onPutBack={putBack}
        onShowMore={hasMore ? showMore : undefined}
      />
    </>
  );
}
