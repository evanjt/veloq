/**
 * The watch screen: what the session says about the watch on the cable, in one fixed line per
 * state, and the action that state offers. Veloq reads the watch and never writes to it.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FfiWatchFile } from 'veloqrs';

import {
  type UsbWatchState,
  cancelUsbWatch,
  readUsbWatch,
  tapUsbWatch,
  useUsbWatchSession,
} from '@/shared/native/usbWatch';
import { Button, Txt } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';

import {
  confirmWatchImport,
  readWatchListing,
  scanWatchFiles,
  type WatchListing,
} from '../lib/watchImport';
import { PREPARING_SLOW_MS, watchImportAction, watchImportLineKey } from '../lib/watchImportLines';
import { useDebugStore } from '../stores/DebugStore';
import { SettingsCard } from './SettingsCard';
import { WatchActivityList } from './WatchActivityList';

export function WatchImportPage() {
  const state = useUsbWatchSession((s) => s.state);
  const progress = useUsbWatchSession((s) => s.progress);
  const setFeature = useDebugStore((s) => s.setExperimentalFeature);
  const [slowFor, setSlowFor] = useState<typeof state | null>(null);
  const slow = slowFor === state;

  useEffect(() => {
    if (state !== 'preparing') return undefined;
    const timer = setTimeout(() => setSlowFor(state), PREPARING_SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlowFor(null);
    };
  }, [state]);

  const [listing, setListing] = useState<WatchListing | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (state !== 'ready') return undefined;
    let live = true;
    readWatchListing()
      .then((next) => {
        if (live) setListing(next);
      })
      .catch(() => {
        if (live) setListing(null);
      });
    return () => {
      live = false;
    };
  }, [state]);

  const importFiles = useCallback(
    async (files: readonly FfiWatchFile[]) => {
      if (!listing || importing) return;
      setImporting(true);
      try {
        const scan = await scanWatchFiles(listing.info, files);
        if (scan.runId !== undefined) confirmWatchImport(scan.runId);
      } catch {
        // The session state already says why the copy stopped.
      } finally {
        setImporting(false);
      }
    },
    [listing, importing]
  );

  const action = watchImportAction(state);

  const act = () => {
    if (action === 'connect') tapUsbWatch();
    else if (action === 'read') readUsbWatch();
    else if (action === 'cancel') cancelUsbWatch();
    else if (action === 'turnOn') {
      void setFeature('usbWatch', true);
    }
  };

  return (
    <WatchImportView
      state={state}
      slow={slow}
      progress={progress}
      listing={listing}
      importing={importing}
      onAct={act}
      onImport={importFiles}
    />
  );
}

interface ViewProps {
  state: UsbWatchState;
  slow: boolean;
  progress: { done: number; total: number } | null | undefined;
  listing: WatchListing | null;
  importing: boolean;
  onAct: () => void;
  onImport: (files: readonly FfiWatchFile[]) => void;
}

/** The screen drawn from the session's state, so a gallery picture needs no watch. */
export function WatchImportView({
  state,
  slow,
  progress,
  listing,
  importing,
  onAct,
  onImport,
}: ViewProps) {
  const { t } = useTranslation();
  const lineKey = watchImportLineKey(state, slow);
  const action = watchImportAction(state);

  return (
    <SettingsCard>
      <RowGroup>
        <Row icon="watch-variant">
          <Txt>{t('watchImport.title')}</Txt>
          <Txt testID="watch-import-line">
            {lineKey === null
              ? t('watchImport.line.absent')
              : lineKey === 'reading' && progress
                ? t('watchImport.line.readingProgress', progress)
                : t(`watchImport.line.${lineKey}`)}
          </Txt>
        </Row>
      </RowGroup>
      {action ? (
        <Button
          label={t(`watchImport.action.${action}`)}
          variant={action === 'cancel' ? 'secondary' : 'primary'}
          onPress={onAct}
          testID={`watch-import-${action}`}
        />
      ) : null}
      {state === 'ready' && listing ? (
        <WatchActivityList
          watchName={listing.info.name}
          fresh={listing.fresh}
          probablyHeld={listing.probablyHeld}
          busy={importing}
          onImport={onImport}
        />
      ) : null}
      {state === 'absent' ? (
        <Txt testID="watch-import-waiting">{t('watchImport.waiting')}</Txt>
      ) : null}
      {action === 'cancel' ? <Txt>{t('watchImport.cancelNote')}</Txt> : null}
      <Txt>{t('watchImport.tested')}</Txt>
    </SettingsCard>
  );
}
