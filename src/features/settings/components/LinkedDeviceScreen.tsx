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
import { confirmAction } from '@/shared/ui/dialog';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { useLinkedDeviceChanges } from '../hooks/useLinkedDeviceChanges';
import { changeLinkedDeviceScope } from '../lib/deviceLink/changeLinkedDeviceScope';
import { remoteLink } from '../lib/deviceLink/remoteLinkSession';
import { LinkedDeviceDetail } from './LinkedDeviceDetail';

const CONNECTIONS_LISTED = 20;
const CHANGES_LISTED = 5;

/** The sentence that says why a change was not put back. */
const REFUSAL_KEYS = {
  [FfiPutBackRefusal.Gone]: 'remoteLink.putBackRefused.gone',
  [FfiPutBackRefusal.NotKept]: 'remoteLink.putBackRefused.notKept',
  [FfiPutBackRefusal.AlreadyPutBack]: 'remoteLink.putBackRefused.alreadyPutBack',
  [FfiPutBackRefusal.ChangedSince]: 'remoteLink.putBackRefused.changedSince',
} as const;

function readScreen(): FfiLinkedDevicesScreen {
  return remote.linkedDevicesScreen(CHANGES_LISTED, CONNECTIONS_LISTED);
}

/** One linked device's own screen: its name as the header, with rename, disconnect and remove. */
export function LinkedDeviceScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const [screen, setScreen] = useState<FfiLinkedDevicesScreen>(readScreen);
  const entry = screen.browsers.find(({ device }) => device.id === id);

  const reload = useCallback(() => {
    setScreen(readScreen());
    remoteLink.refresh();
  }, []);

  const reread = useCallback(() => setScreen(readScreen()), []);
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
        remote.removeLinkedDevice(device.id);
        remoteLink.refresh();
        goBack();
      },
    });

  // The engine refuses a change that was edited again since, so a later edit is never overwritten.
  const putBack = (write: FfiRemoteWrite) => {
    const done = remote.putBackRemoteWrite(write.id);
    if (done.refused != null) {
      showNotice({ message: t(REFUSAL_KEYS[done.refused]), duration: NOTICE_LONG_MS });
    } else {
      getEngine()?.notify(done.moved);
      showNotice({ message: t('remoteLink.putBackDone') });
    }
    reread();
  };

  return (
    <>
      <Stack.Screen options={{ title: device.name }} />
      <LinkedDeviceDetail
        device={device}
        writes={entry.writes}
        connections={entry.connections}
        onRename={(name) => {
          remote.renameLinkedDevice(device.id, name);
          reload();
        }}
        onSetScope={(scope) => {
          void changeLinkedDeviceScope(device.id, device.scope, scope).then(reload);
        }}
        onDisconnect={() => {
          remote.disconnectLinkedDevice(device.id);
          reload();
        }}
        onRemove={askRemove}
        onPutBack={putBack}
      />
    </>
  );
}
