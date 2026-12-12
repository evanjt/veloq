import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { useMapSheetCard } from '@/shared/app/MapSheetHost';
import { focusOnMap } from '@/shared/app/mapSelection';
import { confirmAction } from '@/shared/ui/dialog';
import { DetailFallback } from '../components';
import { SectionHistoryPanel } from '../components/section';
import { useLedgerActivityNames } from '../hooks/useLedgerActivityNames';
import { useSectionDetailData } from '../hooks/useSectionDetailData';
import { useSectionLedger } from '../hooks/useSectionLedger';
import { versionSelection } from '../lib/sectionFocusSubject';
import { type CardPlacement } from './cardPlacement';
import { SheetCardScroll } from './SheetCardScroll';

interface SectionHistoryCardProps {
  /** The section's id. */
  id: string;
  /** Where the card sits: a map sheet names it, a route's stack header does. */
  placement?: CardPlacement;
}

/** A section's history: the versions of its line, what changed it, and the activities each holds. */
export function SectionHistoryCard({ id, placement = 'sheet' }: SectionHistoryCardProps) {
  const { t } = useTranslation();
  const titled = placement === 'sheet';
  const { isDark } = useTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const { data: detail, status } = useSectionDetailData(id, refreshKey);
  const bundledLedger = useMemo(
    () =>
      detail
        ? {
            history: detail.history,
            geometryVersions: detail.geometryVersions,
            pinnedVersion: detail.pinnedVersion,
          }
        : undefined,
    [detail]
  );
  const ledger = useSectionLedger(id, bundledLedger);
  const activityNames = useLedgerActivityNames(ledger.history);
  const revert = useCallback(
    (version: number) => {
      if (ledger.isReverting) return;
      confirmAction({
        title: t('sectionHistory.revert'),
        message: t('sectionHistory.revertConfirm', { version }),
        confirmLabel: t('sectionHistory.revert'),
        cancelLabel: t('common.cancel'),
        onConfirm: async () => {
          if (await ledger.revert(version)) refresh();
        },
      });
    },
    [ledger, refresh, t]
  );
  const unpin = useCallback(() => {
    if (ledger.isReverting) return;
    if (ledger.unpin()) refresh();
  }, [ledger, refresh]);
  const openDetail = useOpenDetail();
  const mapCard = useMapSheetCard();
  // Over a map the version is shown on it from where History sits; with no map it opens a card.
  const showVersion = useCallback(
    (version: number | null) => {
      if (version === null) return;
      if (mapCard) {
        focusOnMap(mapCard.hostKey, mapCard.index, versionSelection(version));
        return;
      }
      openDetail({ kind: 'section', id, params: { previewVersion: String(version) } });
    },
    [id, openDetail, mapCard]
  );

  if (!detail?.section) {
    return (
      <DetailFallback
        isDark={isDark}
        status={status}
        onRetry={refresh}
        notFoundMessage={t('sections.sectionNotFound')}
      />
    );
  }

  const body = (
    <SectionHistoryPanel
      isDark={isDark}
      showTitle={titled}
      history={ledger.history}
      versions={ledger.versions}
      pinnedVersion={ledger.pinnedVersion}
      shownVersion={null}
      onShowVersion={showVersion}
      onRevert={revert}
      onUnpin={unpin}
      isReverting={ledger.isReverting}
      activityNames={activityNames}
    />
  );

  // A route's screen holds the scroll, so the card sits in it without one of its own.
  return placement === 'screen' ? body : <SheetCardScroll reserveClose>{body}</SheetCardScroll>;
}
